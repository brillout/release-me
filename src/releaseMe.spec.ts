import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { triggerCommitRelease } from './github-actions/release-npm/githubAction.ts'
import { releaseNpmWorkflowFile } from './github-actions/workflowFiles.ts'
import { releaseMe } from './releaseMe.ts'

vi.mock('./github-actions/release-npm/githubAction.ts', () => ({
  abortIfNotOnNpm: vi.fn(),
  abortIfRepositoryMismatch: vi.fn(),
  triggerCommitRelease: vi.fn(),
}))

describe('releasing with a stale workflow', () => {
  const cwd = process.cwd()
  const workflow = releaseNpmWorkflowFile.filePath
  const template = readFileSync(new URL(`../${workflow}`, import.meta.url), 'utf8')
  const stale = template + '\n# Old version\n'
  let repo: string
  let pkg: string

  function git(...args: string[]) {
    return execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  }

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'release-me-workflow-'))
    pkg = path.join(repo, 'packages/example')
    mkdirSync(pkg, { recursive: true })
    mkdirSync(path.join(repo, '.github/workflows'), { recursive: true })
    writeFileSync(path.join(repo, workflow), stale)
    writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ devDependencies: { '@brillout/release-me': '*' } }))
    writeFileSync(
      path.join(pkg, 'package.json'),
      JSON.stringify({ name: 'example', version: '1.0.0', scripts: { release: 'release-me commit' } }),
    )
    git('init', '-q', '-b', 'main')
    git('config', 'user.name', 'test')
    git('config', 'user.email', 'test@example.com')
    git('config', 'commit.gpgsign', 'false')
    git('add', '.')
    git('commit', '-qm', 'fixture')
    const origin = path.join(repo, '.git', 'origin.git')
    git('init', '-q', '--bare', '-b', 'main', origin)
    git('remote', 'add', 'origin', origin)
    git('push', '-qu', 'origin', 'main')
    process.chdir(pkg)
  })

  afterEach(() => {
    process.chdir(cwd)
    rmSync(repo, { recursive: true, force: true })
    vi.resetAllMocks()
  })

  const args = { releaseTarget: 'commit', force: false, yes: true } as const

  it('pushes the workflow on the current branch before dispatching and reuses that commit on a retry', async () => {
    git('switch', '--quiet', '-c', 'feature')
    const parent = git('rev-parse', 'HEAD')
    vi.mocked(triggerCommitRelease).mockImplementation(async (_name, _version, sha) => {
      expect(git('ls-remote', 'origin', 'refs/heads/feature').split('\t')[0]).toBe(sha)
    })
    await releaseMe(args, pkg)
    const head = git('rev-parse', 'HEAD')
    expect(git('rev-parse', 'HEAD^')).toBe(parent)
    expect(git('diff', '--name-only', parent, head)).toBe(workflow)
    expect(readFileSync(path.join(repo, workflow), 'utf8')).toBe(template)
    expect(git('status', '--porcelain')).toBe('')
    const version = `1.0.0-commit-${head.slice(0, 7)}`
    expect(triggerCommitRelease).toHaveBeenCalledWith('example', version, head, 'feature')

    await releaseMe(args, pkg)
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(triggerCommitRelease).toHaveBeenCalledTimes(2)
    expect(triggerCommitRelease).toHaveBeenLastCalledWith('example', version, head, 'feature')
  })

  it('leaves the workflow and index alone when the user has staged changes', async () => {
    const head = git('rev-parse', 'HEAD')
    writeFileSync(path.join(repo, 'note'), 'work in progress')
    git('add', 'note')
    await expect(releaseMe(args, pkg)).rejects.toThrow('uncommitted changes')
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(path.join(repo, workflow), 'utf8')).toBe(stale)
    expect(git('status', '--porcelain')).toBe('A  note')
    expect(triggerCommitRelease).not.toHaveBeenCalled()
  })

  it('restores the workflow and index when a commit hook rejects the update', async () => {
    const head = git('rev-parse', 'HEAD')
    const hooks = path.join(repo, '.git', 'hooks')
    git('config', 'core.hooksPath', hooks)
    writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    await expect(releaseMe(args, pkg)).rejects.toThrow('git commit')
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(readFileSync(path.join(repo, workflow), 'utf8')).toBe(stale)
    expect(git('status', '--porcelain')).toBe('')
    expect(triggerCommitRelease).not.toHaveBeenCalled()
  })

  it('checks the release branch before committing a workflow update for a stable release', async () => {
    const head = git('rev-parse', 'HEAD')
    git('switch', '--quiet', '-c', 'feature')
    await expect(releaseMe({ ...args, releaseTarget: 'patch' }, pkg)).rejects.toThrow('current branch')
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(git('status', '--porcelain')).toBe('')
  })

  it('does not dispatch when origin rejects the workflow push', async () => {
    git('commit', '--allow-empty', '-qm', 'upstream change')
    git('push', '--quiet', 'origin', 'main')
    const upstream = git('rev-parse', 'HEAD')
    git('reset', '--quiet', '--hard', 'HEAD^')
    await expect(releaseMe(args, pkg)).rejects.toThrow()
    expect(triggerCommitRelease).not.toHaveBeenCalled()
    expect(git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0]).toBe(upstream)
  })

  it('keeps the legacy workflow for init to migrate with its npm trusted publisher', async () => {
    git('mv', workflow, '.github/workflows/release.yml')
    git('commit', '-qm', 'legacy workflow')
    const head = git('rev-parse', 'HEAD')
    await expect(releaseMe(args, pkg)).rejects.toThrow('release-me init')
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(git('status', '--porcelain')).toBe('')
    expect(triggerCommitRelease).not.toHaveBeenCalled()
  })

  it('keeps the workflow intact when the lockfile requires a different release-me version', async () => {
    writeFileSync(
      path.join(repo, 'pnpm-lock.yaml'),
      `lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      '@brillout/release-me':
        specifier: '*'
        version: 999.0.0
packages:
  '@brillout/release-me@999.0.0':
    resolution: {integrity: sha512-fixture}
snapshots:
  '@brillout/release-me@999.0.0': {}
`,
    )
    git('add', 'pnpm-lock.yaml')
    git('commit', '-qm', 'bump release-me')
    const head = git('rev-parse', 'HEAD')
    await expect(releaseMe(args, pkg)).rejects.toThrow('differs from pnpm-lock.yaml (999.0.0)')
    expect(git('rev-parse', 'HEAD')).toBe(head)
    expect(git('status', '--porcelain')).toBe('')
    expect(triggerCommitRelease).not.toHaveBeenCalled()
  })
})
