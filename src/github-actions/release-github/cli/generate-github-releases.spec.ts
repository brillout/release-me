import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../cli.ts')
const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function createFixtureRepo(workflowFiles: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-me-gh-rel-'))
  dirs.push(dir)
  const binDir = path.join(dir, 'bin')
  fs.mkdirSync(binDir, { recursive: true })
  const ghStub = path.join(binDir, 'gh')
  fs.writeFileSync(ghStub, '#!/bin/sh\nexit 1\n')
  fs.chmodSync(ghStub, 0o755)

  const repoDir = path.join(dir, 'repo')
  fs.mkdirSync(path.join(repoDir, '.github/workflows'), { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir })
  fs.writeFileSync(
    path.join(repoDir, 'package.json'),
    JSON.stringify({ name: 'cli', version: '1.0.0', repository: 'https://github.com/acme/cli' }, null, 2) + '\n',
  )
  fs.writeFileSync(path.join(repoDir, 'CHANGELOG.md'), '## 1.0.0 (2026-01-01)\n* initial\n')
  for (const [fileName, content] of Object.entries(workflowFiles)) {
    fs.writeFileSync(path.join(repoDir, '.github/workflows', fileName), content)
  }
  execFileSync('git', ['add', '.'], { cwd: repoDir })
  return { repoDir, binDir }
}

function runGenerateGithubReleases(repoDir: string, binDir: string, env: Record<string, string | undefined>) {
  const mergedEnv: Record<string, string | undefined> = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
    GITHUB_REPOSITORY: 'acme/cli',
    GITHUB_TOKEN: undefined,
    GITHUB_ACTIONS: undefined,
    GITHUB_REF_TYPE: undefined,
    GITHUB_REF_NAME: undefined,
    GITHUB_EVENT_NAME: undefined,
    GITHUB_EVENT_PATH: undefined,
    GITHUB_SHA: undefined,
    ...env,
  }
  for (const [k, v] of Object.entries(mergedEnv)) {
    if (v === undefined) delete mergedEnv[k]
  }
  const result = spawnSync(process.execPath, [cliPath, 'generate-github-releases'], {
    cwd: repoDir,
    env: mergedEnv as NodeJS.ProcessEnv,
    encoding: 'utf8',
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

describe('generate-github-releases CLI guards', () => {
  it('fails fast in GitHub Actions when triggered on a tag or non-default branch', () => {
    const { repoDir, binDir } = createFixtureRepo({
      'release.yml': [
        'on:',
        '  push:',
        '    tags: ["v*"]',
        'jobs:',
        '  sync:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me generate-github-releases',
      ].join('\n'),
    })

    const onTag = runGenerateGithubReleases(repoDir, binDir, {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'tag',
      GITHUB_REF_NAME: 'v1.0.0',
    })
    expect(onTag.status).toBe(1)
    expect(onTag.output).toContain(
      "if: github.event_name == 'push' && github.ref_type == 'branch' && github.ref_name == 'main'",
    )
    expect(onTag.output).toContain('tag v1.0.0')

    const onOtherBranch = runGenerateGithubReleases(repoDir, binDir, {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'old-release',
    })
    expect(onOtherBranch.status).toBe(1)
    expect(onOtherBranch.output).toContain('branch old-release')

    const onStaleMainRerun = runGenerateGithubReleases(repoDir, binDir, {
      GITHUB_ACTIONS: 'true',
      GITHUB_TOKEN: 'dummy',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'main',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_RUN_ATTEMPT: '2',
    })
    expect(onStaleMainRerun.status).toBe(1)
    expect(onStaleMainRerun.output).toContain('workflow rerun')
  })

  it('does not offer Run workflow locally when a combined workflow sits alongside managed release-npm.yml', () => {
    const combinedWithManaged = createFixtureRepo({
      'release-npm.yml': [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
      ].join('\n'),
      'release.yml': [
        'on:',
        '  push:',
        '    branches: [main]',
        '  workflow_dispatch:',
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
        '  sync:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me generate-github-releases',
      ].join('\n'),
    })
    const res = runGenerateGithubReleases(combinedWithManaged.repoDir, combinedWithManaged.binDir, {})
    expect(res.status).toBe(1)
    expect(res.output).toContain('GITHUB_TOKEN')
    expect(res.output).not.toContain('Run workflow')
  })

  it('does not offer Run workflow locally when the GitHub release workflow is combined with npm publishing or lacks workflow_dispatch', () => {
    const combined = createFixtureRepo({
      'release.yml': [
        'on:',
        '  push:',
        '    branches: [main]',
        '  workflow_dispatch:',
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm',
        '      - run: pnpm exec release-me generate-github-releases',
      ].join('\n'),
    })
    const combinedRes = runGenerateGithubReleases(combined.repoDir, combined.binDir, {})
    expect(combinedRes.status).toBe(1)
    expect(combinedRes.output).toContain('GITHUB_TOKEN')
    expect(combinedRes.output).not.toContain('Run workflow')

    const noDispatch = createFixtureRepo({
      'sync-releases.yml': [
        'on:',
        '  push:',
        '    branches: [main]',
        'jobs:',
        '  sync:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me generate-github-releases',
      ].join('\n'),
    })
    const noDispatchRes = runGenerateGithubReleases(noDispatch.repoDir, noDispatch.binDir, {})
    expect(noDispatchRes.status).toBe(1)
    expect(noDispatchRes.output).toContain('GITHUB_TOKEN')
    expect(noDispatchRes.output).not.toContain('Run workflow')

    const standaloneDispatch = createFixtureRepo({
      'sync-releases.yml': [
        'on:',
        '  push:',
        '    branches: [main]',
        '  workflow_dispatch:',
        'jobs:',
        '  sync:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me generate-github-releases',
      ].join('\n'),
    })
    const standaloneRes = runGenerateGithubReleases(standaloneDispatch.repoDir, standaloneDispatch.binDir, {})
    expect(standaloneRes.status).toBe(0)
    expect(standaloneRes.output).toContain('sync-releases.yml')
    expect(standaloneRes.output).toContain('Run workflow')
  })
})
