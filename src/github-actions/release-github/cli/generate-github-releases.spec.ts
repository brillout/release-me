import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../cli.ts')
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' }).trim()
}

function syncWorkflow(extraSteps: string[] = [], withDispatch = false): string {
  return [
    'on:',
    '  push:',
    '    branches: [main]',
    ...(withDispatch ? ['  workflow_dispatch:'] : []),
    'jobs:',
    '  sync:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...extraSteps.map((step) => `      ${step}`),
    '      - run: pnpm exec release-me generate-github-releases',
    '',
  ].join('\n')
}

function createFixtureRepo(workflowFiles: Record<string, string>, files: Record<string, string> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-me-gh-rel-'))
  dirs.push(dir)
  const binDir = path.join(dir, 'bin')
  fs.mkdirSync(binDir, { recursive: true })
  const ghStub = path.join(binDir, 'gh')
  fs.writeFileSync(ghStub, '#!/bin/sh\nexit 1\n')
  fs.chmodSync(ghStub, 0o755)

  const fetchLogPath = path.join(dir, 'fetch-log.jsonl')
  const fetchSpyPath = path.join(dir, 'fetch-spy.mjs')
  fs.writeFileSync(
    fetchSpyPath,
    [
      "import * as fs from 'node:fs'",
      'globalThis.fetch = async (url, init) => {',
      `  fs.appendFileSync(${JSON.stringify(
        fetchLogPath,
      )}, JSON.stringify({ url: String(url), method: init?.method ?? 'GET' }) + '\\n')`,
      "  return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })",
      '}',
      '',
    ].join('\n'),
  )

  const repoDir = path.join(dir, 'repo')
  fs.mkdirSync(path.join(repoDir, '.github/workflows'), { recursive: true })
  git(repoDir, ['init', '-q', '-b', 'main'])
  const allFiles: Record<string, string> = {
    'package.json':
      JSON.stringify({ name: 'cli', version: '1.0.0', repository: 'https://github.com/acme/cli' }, null, 2) + '\n',
    'CHANGELOG.md': '## 1.0.0 (2026-01-01)\n* initial\n',
    ...files,
  }
  for (const [relPath, content] of Object.entries(allFiles)) {
    const absPath = path.join(repoDir, relPath)
    fs.mkdirSync(path.dirname(absPath), { recursive: true })
    fs.writeFileSync(absPath, content)
  }
  for (const [fileName, content] of Object.entries(workflowFiles)) {
    fs.writeFileSync(path.join(repoDir, '.github/workflows', fileName), content)
  }
  git(repoDir, ['add', '.'])
  return { dir, repoDir, binDir, fetchSpyPath, fetchLogPath }
}

function attachBareRemote(dir: string, repoDir: string, remoteName = 'origin'): string {
  const bareDir = path.join(dir, 'remote.git')
  fs.mkdirSync(bareDir, { recursive: true })
  git(bareDir, ['init', '-q', '--bare', '-b', 'main'])
  git(repoDir, ['remote', 'add', remoteName, bareDir])
  return bareDir
}

function commitAndPush(repoDir: string, message: string, remoteName?: string): string {
  git(repoDir, ['add', '.'])
  git(repoDir, ['commit', '-q', '-m', message])
  const sha = git(repoDir, ['rev-parse', 'HEAD'])
  if (remoteName) git(repoDir, ['push', '-q', remoteName, 'HEAD:refs/heads/main'])
  return sha
}

function runGenerateGithubReleases(
  fixture: { repoDir: string; binDir: string; fetchSpyPath: string; fetchLogPath: string },
  env: Record<string, string | undefined>,
  args: string[] = [],
) {
  fs.rmSync(fixture.fetchLogPath, { force: true })
  const mergedEnv: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${fixture.binDir}:${process.env.PATH ?? ''}`,
    GITHUB_REPOSITORY: 'acme/cli',
    GITHUB_TOKEN: undefined,
    GITHUB_ACTIONS: undefined,
    GITHUB_REF_TYPE: undefined,
    GITHUB_REF_NAME: undefined,
    GITHUB_EVENT_NAME: undefined,
    GITHUB_EVENT_PATH: undefined,
    GITHUB_SHA: undefined,
    GITHUB_RUN_ATTEMPT: undefined,
    ...env,
  }
  for (const [k, v] of Object.entries(mergedEnv)) {
    if (v === undefined) delete mergedEnv[k]
  }
  const result = spawnSync(
    process.execPath,
    ['--import', pathToFileURL(fixture.fetchSpyPath).href, cliPath, 'generate-github-releases', ...args],
    {
      cwd: fixture.repoDir,
      env: mergedEnv as NodeJS.ProcessEnv,
      encoding: 'utf8',
    },
  )
  const apiRequests = fs.existsSync(fixture.fetchLogPath)
    ? fs
        .readFileSync(fixture.fetchLogPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { url: string; method: string })
    : []
  return { status: result.status, output: `${result.stdout}${result.stderr}`, apiRequests }
}

describe('generate-github-releases CLI guards', () => {
  it('fails fast in GitHub Actions on a tag or non-default branch before any API call', () => {
    const fixture = createFixtureRepo({ 'release.yml': syncWorkflow() })

    const onTag = runGenerateGithubReleases(fixture, {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF_NAME: 'v1.0.0',
    })
    expect(onTag.status).toBe(1)
    expect(onTag.apiRequests).toEqual([])
    expect(onTag.output).toContain(
      "if: github.event_name == 'push' && github.ref_type == 'branch' && github.ref_name == 'main'",
    )
    expect(onTag.output).toContain('tag v1.0.0')

    const onOtherBranch = runGenerateGithubReleases(fixture, {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'old-release',
    })
    expect(onOtherBranch.status).toBe(1)
    expect(onOtherBranch.apiRequests).toEqual([])
    expect(onOtherBranch.output).toContain('branch old-release')
  })

  it('fails closed in GitHub Actions on stale origin or upstream remotes and unreachable or missing remotes', () => {
    const fixture = createFixtureRepo({ 'release.yml': syncWorkflow([], true) })
    const bareDir = attachBareRemote(fixture.dir, fixture.repoDir, 'origin')
    const initialSha = commitAndPush(fixture.repoDir, 'initial', 'origin')

    // Advance bare remote main with a newer release while the checkout stays at initialSha
    const pusherDir = path.join(fixture.dir, 'pusher')
    git(fixture.dir, ['clone', '-q', bareDir, pusherDir])
    fs.writeFileSync(
      path.join(pusherDir, 'CHANGELOG.md'),
      '## 1.0.1 (2026-01-02)\n* newer\n\n## 1.0.0 (2026-01-01)\n* initial\n',
    )
    commitAndPush(pusherDir, 'release 1.0.1', 'origin')

    const ciEnv = {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_SHA: initialSha,
    }

    const staleOrigin = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
    expect(staleOrigin.status).toBe(1)
    expect(staleOrigin.apiRequests).toEqual([])
    expect(staleOrigin.output).toContain('origin/main')

    git(fixture.repoDir, ['remote', 'rename', 'origin', 'upstream'])
    const staleUpstream = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
    expect(staleUpstream.status).toBe(1)
    expect(staleUpstream.apiRequests).toEqual([])
    expect(staleUpstream.output).toContain('upstream/main')

    git(fixture.repoDir, ['remote', 'set-url', 'upstream', path.join(fixture.dir, 'missing.git')])
    const unreachableRemote = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
    expect(unreachableRemote.status).toBe(1)
    expect(unreachableRemote.apiRequests).toEqual([])
    expect(unreachableRemote.output).toContain('Could not verify')

    git(fixture.repoDir, ['remote', 'remove', 'upstream'])
    const noRemote = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
    expect(noRemote.status).toBe(1)
    expect(noRemote.apiRequests).toEqual([])
    expect(noRemote.output).toContain('No Git remote is configured')
  })

  it('allows a monorepo package sync when only another package changed on main, and rejects when the selected package changed', () => {
    const fixture = createFixtureRepo(
      { 'release.yml': syncWorkflow() },
      {
        'package.json':
          JSON.stringify({ name: 'root', private: true, repository: 'https://github.com/acme/cli' }, null, 2) + '\n',
        'packages/a/package.json':
          JSON.stringify({ name: 'a', version: '1.0.0', scripts: { release: 'release-me' } }, null, 2) + '\n',
        'packages/a/CHANGELOG.md': '',
        'packages/b/package.json':
          JSON.stringify({ name: 'b', version: '1.0.0', scripts: { release: 'release-me' } }, null, 2) + '\n',
        'packages/b/CHANGELOG.md': '',
      },
    )
    fs.rmSync(path.join(fixture.repoDir, 'CHANGELOG.md'))
    const bareDir = attachBareRemote(fixture.dir, fixture.repoDir, 'origin')
    const baseSha = commitAndPush(fixture.repoDir, 'base', 'origin')

    // Push 1: package A releases 1.0.0
    fs.writeFileSync(path.join(fixture.repoDir, 'packages/a/CHANGELOG.md'), '## 1.0.0 (2026-01-01)\n* release a\n')
    const pushASha = commitAndPush(fixture.repoDir, 'release a@1.0.0', 'origin')
    git(fixture.repoDir, ['tag', 'a@1.0.0'])

    // Push 2: package B releases 2.0.0 on remote main while A's job is still checked out at pushASha
    const pusherDir = path.join(fixture.dir, 'pusher')
    git(fixture.dir, ['clone', '-q', bareDir, pusherDir])
    fs.writeFileSync(path.join(pusherDir, 'packages/b/CHANGELOG.md'), '## 2.0.0 (2026-01-02)\n* release b\n')
    commitAndPush(pusherDir, 'release b@2.0.0', 'origin')

    const eventPath = path.join(fixture.dir, 'push-a-event.json')
    fs.writeFileSync(eventPath, JSON.stringify({ before: baseSha }))

    const syncA = runGenerateGithubReleases(
      fixture,
      {
        GITHUB_ACTIONS: 'true',
        GITHUB_TOKEN: 'dummy',
        GITHUB_REF_TYPE: 'branch',
        GITHUB_REF_NAME: 'main',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_SHA: pushASha,
      },
      ['--dry-run'],
    )
    expect(syncA.status, syncA.output).toBe(0)
    expect(syncA.apiRequests.length).toBeGreaterThan(0)
    expect(syncA.output).toContain('[dry-run] Would create release a@1.0.0')
    expect(syncA.output).not.toContain('b@')

    // Push 3: package A itself advances on remote main -> stale checkout of A must now fail before any API call
    fs.writeFileSync(
      path.join(pusherDir, 'packages/a/CHANGELOG.md'),
      '## 1.0.1 (2026-01-03)\n* hotfix a\n\n## 1.0.0 (2026-01-01)\n* release a\n',
    )
    commitAndPush(pusherDir, 'release a@1.0.1', 'origin')

    const staleA = runGenerateGithubReleases(
      fixture,
      {
        GITHUB_ACTIONS: 'true',
        GITHUB_TOKEN: 'dummy',
        GITHUB_REF_TYPE: 'branch',
        GITHUB_REF_NAME: 'main',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_SHA: pushASha,
      },
      ['--dry-run'],
    )
    expect(staleA.status).toBe(1)
    expect(staleA.apiRequests).toEqual([])
    expect(staleA.output).toContain('CHANGELOG.md has changed')

    // Empty changelog selection exits immediately without needing a Git remote
    fs.writeFileSync(path.join(fixture.repoDir, 'README.md'), 'docs\n')
    const docsSha = commitAndPush(fixture.repoDir, 'docs')
    git(fixture.repoDir, ['remote', 'remove', 'origin'])
    const docsEventPath = path.join(fixture.dir, 'push-docs-event.json')
    fs.writeFileSync(docsEventPath, JSON.stringify({ before: pushASha }))

    const noChanges = runGenerateGithubReleases(
      fixture,
      {
        GITHUB_ACTIONS: 'true',
        GITHUB_TOKEN: 'dummy',
        GITHUB_REF_TYPE: 'branch',
        GITHUB_REF_NAME: 'main',
        GITHUB_EVENT_NAME: 'push',
        GITHUB_EVENT_PATH: docsEventPath,
        GITHUB_SHA: docsSha,
      },
      ['--dry-run'],
    )
    expect(noChanges.status).toBe(0)
    expect(noChanges.apiRequests).toEqual([])
    expect(noChanges.output).toContain('No CHANGELOG.md changes detected')
  })

  it('rejects a modified working CHANGELOG.md even when HEAD matches remote main, while allowing unrelated dirty files', () => {
    const fixture = createFixtureRepo(
      { 'release.yml': syncWorkflow() },
      { 'CHANGELOG.md': '## 1.0.1 (2026-01-02)\n* newer\n\n## 1.0.0 (2026-01-01)\n* initial\n' },
    )
    attachBareRemote(fixture.dir, fixture.repoDir, 'origin')
    commitAndPush(fixture.repoDir, 'release 1.0.1', 'origin')
    git(fixture.repoDir, ['tag', 'v1.0.1'])

    // Unrelated dirty file is fine
    fs.writeFileSync(path.join(fixture.repoDir, 'README.md'), 'dirty note\n')
    const cleanChangelog = runGenerateGithubReleases(
      fixture,
      {
        GITHUB_ACTIONS: 'true',
        GITHUB_TOKEN: 'dummy',
        GITHUB_REF_TYPE: 'branch',
        GITHUB_REF_NAME: 'main',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
      },
      ['--dry-run'],
    )
    expect(cleanChangelog.status, cleanChangelog.output).toBe(0)
    expect(cleanChangelog.apiRequests.length).toBeGreaterThan(0)

    // Overwriting working CHANGELOG.md with an older snapshot must fail before any API call
    fs.writeFileSync(path.join(fixture.repoDir, 'CHANGELOG.md'), '## 1.0.0 (2026-01-01)\n* initial\n')
    const dirtyChangelog = runGenerateGithubReleases(
      fixture,
      {
        GITHUB_ACTIONS: 'true',
        GITHUB_TOKEN: 'dummy',
        GITHUB_REF_TYPE: 'branch',
        GITHUB_REF_NAME: 'main',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
      },
      ['--dry-run'],
    )
    expect(dirtyChangelog.status).toBe(1)
    expect(dirtyChangelog.apiRequests).toEqual([])
    expect(dirtyChangelog.output).toContain('differs from origin/main')
    expect(dirtyChangelog.output).toContain('in the working tree')
  })

  it('rejects an untracked or gitignored shadowing package CHANGELOG.md at equal HEAD and behind main, and detects remote shadowing', () => {
    const fixture = createFixtureRepo(
      { 'release.yml': syncWorkflow(['- run: pnpm exec release-me workflow-release-npm'], true) },
      {
        'package.json':
          JSON.stringify({ name: 'root', private: true, repository: 'https://github.com/acme/cli' }, null, 2) + '\n',
        'packages/cli/package.json':
          JSON.stringify({ name: 'cli', version: '1.0.1', scripts: { release: 'release-me' } }, null, 2) + '\n',
        'CHANGELOG.md': '## 1.0.1 (2026-01-02)\n* newer\n\n## 1.0.0 (2026-01-01)\n* initial\n',
      },
    )
    const bareDir = attachBareRemote(fixture.dir, fixture.repoDir, 'origin')
    const baseSha = commitAndPush(fixture.repoDir, 'release 1.0.1', 'origin')
    git(fixture.repoDir, ['tag', 'v1.0.0'])
    git(fixture.repoDir, ['tag', 'v1.0.1'])

    const ciEnv = {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_SHA: baseSha,
    }
    const shadowPath = path.join(fixture.repoDir, 'packages/cli/CHANGELOG.md')
    const gitignorePath = path.join(fixture.repoDir, '.gitignore')

    const assertShadowRejected = () => {
      for (const ignoreShadow of [false, true]) {
        fs.writeFileSync(shadowPath, '## 1.0.0 (2026-01-01)\n* initial\n')
        if (ignoreShadow) fs.writeFileSync(gitignorePath, 'packages/cli/CHANGELOG.md\n')
        else fs.rmSync(gitignorePath, { force: true })

        for (const args of [['--dry-run'], ['--dry-run', 'cli']]) {
          const res = runGenerateGithubReleases(fixture, ciEnv, args)
          expect(res.status, `ignore=${ignoreShadow} args=${args.join(' ')}\n${res.output}`).toBe(1)
          expect(res.apiRequests).toEqual([])
          expect(res.output).toContain('in the working tree')
        }
      }
      fs.rmSync(shadowPath, { force: true })
      fs.rmSync(gitignorePath, { force: true })
      const cleanRes = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
      expect(cleanRes.status, cleanRes.output).toBe(0)
      expect(cleanRes.apiRequests.length).toBeGreaterThan(0)
    }

    // Equal HEAD
    assertShadowRejected()

    // Remote main 1 unrelated README commit ahead
    const pusherDir = path.join(fixture.dir, 'pusher')
    git(fixture.dir, ['clone', '-q', bareDir, pusherDir])
    fs.writeFileSync(path.join(pusherDir, 'README.md'), 'docs\n')
    commitAndPush(pusherDir, 'docs', 'origin')
    assertShadowRejected()

    // Remote main newly commits packages/cli/CHANGELOG.md -> explicit `cli` fallback to root CHANGELOG.md must fail
    fs.writeFileSync(
      path.join(pusherDir, 'packages/cli/CHANGELOG.md'),
      '## 1.0.2 (2026-01-03)\n* moved\n\n## 1.0.1 (2026-01-02)\n* newer\n',
    )
    commitAndPush(pusherDir, 'add package changelog', 'origin')
    const remoteShadowRes = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run', 'cli'])
    expect(remoteShadowRes.status).toBe(1)
    expect(remoteShadowRes.apiRequests).toEqual([])
    expect(remoteShadowRes.output).toContain('CHANGELOG.md has changed')
  })

  it('rejects a missing tracked package CHANGELOG.md falling back to an older root CHANGELOG.md', () => {
    const fixture = createFixtureRepo(
      { 'release.yml': syncWorkflow([], true) },
      {
        'package.json':
          JSON.stringify({ name: 'root', private: true, repository: 'https://github.com/acme/cli' }, null, 2) + '\n',
        'packages/cli/package.json':
          JSON.stringify({ name: 'cli', version: '1.0.1', scripts: { release: 'release-me' } }, null, 2) + '\n',
        'packages/cli/CHANGELOG.md': '## 1.0.1 (2026-01-02)\n* newer\n\n## 1.0.0 (2026-01-01)\n* initial\n',
        'CHANGELOG.md': '## 1.0.0 (2026-01-01)\n* initial\n',
      },
    )
    const bareDir = attachBareRemote(fixture.dir, fixture.repoDir, 'origin')
    const baseSha = commitAndPush(fixture.repoDir, 'release 1.0.1', 'origin')
    git(fixture.repoDir, ['tag', 'v1.0.1'])

    const ciEnv = {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_SHA: baseSha,
    }
    const pkgChangelog = path.join(fixture.repoDir, 'packages/cli/CHANGELOG.md')
    const pkgContent = fs.readFileSync(pkgChangelog, 'utf8')

    const assertMissingRejected = () => {
      fs.rmSync(pkgChangelog)
      for (const args of [['--dry-run'], ['--dry-run', 'cli']]) {
        const res = runGenerateGithubReleases(fixture, ciEnv, args)
        expect(res.status, `args=${args.join(' ')}\n${res.output}`).toBe(1)
        expect(res.apiRequests).toEqual([])
        expect(res.output).toContain('in the working tree')
      }
      fs.writeFileSync(pkgChangelog, pkgContent)
      const cleanRes = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
      expect(cleanRes.status, cleanRes.output).toBe(0)
      expect(cleanRes.apiRequests.length).toBeGreaterThan(0)
    }

    assertMissingRejected()

    const pusherDir = path.join(fixture.dir, 'pusher')
    git(fixture.dir, ['clone', '-q', bareDir, pusherDir])
    fs.writeFileSync(path.join(pusherDir, 'README.md'), 'docs\n')
    commitAndPush(pusherDir, 'docs', 'origin')
    assertMissingRejected()
  })

  it('allows unrelated untracked CHANGELOG.md files in staging or unignored node_modules during full sync', () => {
    const fixture = createFixtureRepo(
      { 'release.yml': syncWorkflow([], true) },
      { 'CHANGELOG.md': '## 1.0.0 (2026-01-01)\n* initial\n' },
    )
    const bareDir = attachBareRemote(fixture.dir, fixture.repoDir, 'origin')
    const baseSha = commitAndPush(fixture.repoDir, 'initial', 'origin')
    git(fixture.repoDir, ['tag', 'v1.0.0'])

    fs.mkdirSync(path.join(fixture.repoDir, 'staging'), { recursive: true })
    fs.writeFileSync(path.join(fixture.repoDir, 'staging/CHANGELOG.md'), '## 0.0.1 (2026-01-01)\n* staging\n')
    fs.mkdirSync(path.join(fixture.repoDir, 'node_modules/somepkg'), { recursive: true })
    fs.writeFileSync(path.join(fixture.repoDir, 'node_modules/somepkg/CHANGELOG.md'), '## 0.1.0 (2026-01-01)\n* dep\n')

    const ciEnv = {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_SHA: baseSha,
    }

    const equalHeadRes = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
    expect(equalHeadRes.status, equalHeadRes.output).toBe(0)
    expect(equalHeadRes.apiRequests.length).toBeGreaterThan(0)

    const pusherDir = path.join(fixture.dir, 'pusher')
    git(fixture.dir, ['clone', '-q', bareDir, pusherDir])
    fs.writeFileSync(path.join(pusherDir, 'README.md'), 'docs\n')
    commitAndPush(pusherDir, 'docs', 'origin')

    const behindHeadRes = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
    expect(behindHeadRes.status, behindHeadRes.output).toBe(0)
    expect(behindHeadRes.apiRequests.length).toBeGreaterThan(0)
  })

  it('allows a lone preview-only --dry-run workflow in Actions only with --dry-run, and ignores it for local dispatch and alongside release.yml', () => {
    const previewWorkflow = [
      'on: [workflow_dispatch]',
      'jobs:',
      '  preview:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: pnpm exec release-me generate-github-releases --dry-run',
      '',
    ].join('\n')
    const fixture = createFixtureRepo({ 'preview.yml': previewWorkflow })
    attachBareRemote(fixture.dir, fixture.repoDir, 'origin')
    const headSha = commitAndPush(fixture.repoDir, 'initial', 'origin')
    git(fixture.repoDir, ['tag', 'v1.0.0'])

    const ciEnv = {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_SHA: headSha,
    }

    const dryRunRes = runGenerateGithubReleases(fixture, ciEnv, ['--dry-run'])
    expect(dryRunRes.status, dryRunRes.output).toBe(0)
    expect(dryRunRes.apiRequests).toHaveLength(1)
    expect(dryRunRes.apiRequests[0]?.method).toBe('GET')

    const realRunRes = runGenerateGithubReleases(fixture, ciEnv)
    expect(realRunRes.status).toBe(1)
    expect(realRunRes.apiRequests).toEqual([])
    expect(realRunRes.output).toContain("release-github.yml doesn't match")

    const localNoToken = runGenerateGithubReleases(fixture, {})
    expect(localNoToken.status).toBe(1)
    expect(localNoToken.apiRequests).toEqual([])
    expect(localNoToken.output).toContain('GITHUB_TOKEN')
    expect(localNoToken.output).not.toContain('Run workflow')
    expect(localNoToken.output).not.toContain('preview.yml')

    fs.writeFileSync(path.join(fixture.repoDir, '.github/workflows/release.yml'), syncWorkflow([], true))
    const combinedSha = commitAndPush(fixture.repoDir, 'add release.yml', 'origin')
    const alongsideRes = runGenerateGithubReleases(fixture, { ...ciEnv, GITHUB_SHA: combinedSha }, ['--dry-run'])
    expect(alongsideRes.status, alongsideRes.output).toBe(0)
    expect(alongsideRes.output).not.toContain('Multiple GitHub Actions')
    expect(alongsideRes.apiRequests).toHaveLength(1)
  })

  it.each([
    {
      name: 'combined workflow beside managed release-npm.yml',
      workflows: {
        'release-npm.yml': [
          'jobs:',
          '  publish:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - run: pnpm exec release-me workflow-release-npm',
        ].join('\n'),
        'release.yml': syncWorkflow(['- run: pnpm exec release-me workflow-release-npm'], true),
      },
      expectRunWorkflow: false,
    },
    {
      name: 'combined workflow alone',
      workflows: {
        'release.yml': syncWorkflow(['- run: pnpm exec release-me workflow-release-npm'], true),
      },
      expectRunWorkflow: false,
    },
    {
      name: 'standalone workflow without workflow_dispatch',
      workflows: {
        'sync-releases.yml': syncWorkflow([], false),
      },
      expectRunWorkflow: false,
    },
    {
      name: 'standalone workflow with workflow_dispatch',
      workflows: {
        'sync-releases.yml': syncWorkflow([], true),
      },
      expectRunWorkflow: true,
    },
  ])('local tokenless fallback ($name)', ({ workflows, expectRunWorkflow }) => {
    const fixture = createFixtureRepo(workflows)
    const res = runGenerateGithubReleases(fixture, {})
    if (expectRunWorkflow) {
      expect(res.status).toBe(0)
      expect(res.output).toContain('sync-releases.yml')
      expect(res.output).toContain('Run workflow')
    } else {
      expect(res.status).toBe(1)
      expect(res.output).toContain('GITHUB_TOKEN')
      expect(res.output).not.toContain('Run workflow')
    }
  })
})
