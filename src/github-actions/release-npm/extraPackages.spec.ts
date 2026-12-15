import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  applyExtraPackagesForCommitRelease,
  planExtraPackagesForCommitRelease,
  resolveExtraPackages,
  validateExtraPackageVersions,
} from './extraPackages.ts'
import { pack } from './cli/workflow-release-npm.ts'

const cliPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../cli.ts')

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function makeTempDir(prefix = 'release-me-extra-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function writePkg(dir: string, pkgJson: Record<string, unknown>, indent = 2): string {
  fs.mkdirSync(dir, { recursive: true })
  const pkgPath = path.join(dir, 'package.json')
  fs.writeFileSync(pkgPath, JSON.stringify(pkgJson, null, indent) + '\n')
  return pkgPath
}

describe('resolveExtraPackages()', () => {
  it('resolves directories and sorts deterministically by package name', () => {
    const root = makeTempDir()
    writePkg(path.join(root, 'npm-dist/cli-win32-x64'), { name: 'cli-win32-x64', version: '1.2.3' })
    writePkg(path.join(root, 'npm-dist/cli-darwin-arm64'), { name: 'cli-darwin-arm64', version: '1.2.3' })
    writePkg(path.join(root, 'npm-dist/cli-linux-x64'), { name: 'cli-linux-x64', version: '1.2.3' })

    expect(
      resolveExtraPackages(['npm-dist/cli-win32-x64', 'npm-dist/cli-linux-x64', 'npm-dist/cli-darwin-arm64'], root),
    ).toEqual([
      {
        packageName: 'cli-darwin-arm64',
        packageRootDir: path.join(root, 'npm-dist/cli-darwin-arm64'),
        version: '1.2.3',
      },
      { packageName: 'cli-linux-x64', packageRootDir: path.join(root, 'npm-dist/cli-linux-x64'), version: '1.2.3' },
      { packageName: 'cli-win32-x64', packageRootDir: path.join(root, 'npm-dist/cli-win32-x64'), version: '1.2.3' },
    ])
  })

  it('fails clearly on missing directory, missing package.json, missing fields, or duplicates', () => {
    const root = makeTempDir()
    expect(() => resolveExtraPackages(['does-not-exist'], root)).toThrow(/Extra package directory not found/)

    const noPkgDir = path.join(root, 'empty')
    fs.mkdirSync(noPkgDir)
    expect(() => resolveExtraPackages(['empty'], root)).toThrow(/No package\.json found/)

    writePkg(path.join(root, 'no-name'), { version: '1.0.0' })
    expect(() => resolveExtraPackages(['no-name'], root)).toThrow(/Missing package\.json#name/)

    writePkg(path.join(root, 'no-version'), { name: 'cli-linux-x64' })
    expect(() => resolveExtraPackages(['no-version'], root)).toThrow(/Missing package\.json#version/)

    writePkg(path.join(root, 'dup-a'), { name: 'cli-linux-x64', version: '1.0.0' })
    writePkg(path.join(root, 'dup-b'), { name: 'cli-linux-x64', version: '1.0.0' })
    expect(() => resolveExtraPackages(['dup-a', 'dup-b'], root)).toThrow(/Duplicate extra package: cli-linux-x64/)
  })
})

describe('validateExtraPackageVersions()', () => {
  it('passes when all extra packages match the release tag version', () => {
    const extras = [
      { packageName: 'cli-darwin-arm64', packageRootDir: '/a', version: '1.2.3' },
      { packageName: 'cli-linux-x64', packageRootDir: '/b', version: '1.2.3' },
    ]
    expect(() => validateExtraPackageVersions(extras, '1.2.3', 'v1.2.3')).not.toThrow()
  })

  it('throws a clear error on version mismatch', () => {
    const extras = [
      { packageName: 'cli-darwin-arm64', packageRootDir: '/a', version: '1.2.3' },
      { packageName: 'cli-linux-x64', packageRootDir: '/b', version: '1.2.2' },
    ]
    expect(() => validateExtraPackageVersions(extras, '1.2.3', 'v1.2.3')).toThrow(
      /Extra package cli-linux-x64 has version 1\.2\.2, expected 1\.2\.3 \(matching release tag v1\.2\.3\)/,
    )
  })

  it('rejects a stale exact optionalDependencies pin on the main package while allowing matching pins and ranges', () => {
    const root = makeTempDir()
    const mainDir = path.join(root, 'main')
    writePkg(mainDir, {
      name: 'cli',
      version: '1.0.1',
      optionalDependencies: {
        'cli-linux-x64': '1.0.0',
        'cli-darwin-arm64': '1.0.1',
        'cli-win32-x64': '^1.0.0',
      },
    })
    const mainPackage = { packageName: 'cli', packageRootDir: mainDir }
    expect(() =>
      validateExtraPackageVersions(
        [
          { packageName: 'cli-darwin-arm64', packageRootDir: '/a', version: '1.0.1' },
          { packageName: 'cli-win32-x64', packageRootDir: '/b', version: '1.0.1' },
        ],
        '1.0.1',
        'v1.0.1',
        mainPackage,
      ),
    ).not.toThrow()
    expect(() =>
      validateExtraPackageVersions(
        [{ packageName: 'cli-linux-x64', packageRootDir: '/c', version: '1.0.1' }],
        '1.0.1',
        'v1.0.1',
        mainPackage,
      ),
    ).toThrow(/cli's optionalDependencies pins cli-linux-x64 to 1\.0\.0, expected 1\.0\.1/)
  })

  it('rejects partial staging when an exact-version platform pin on the main package is omitted from --extra-packages', () => {
    const root = makeTempDir()
    const mainDir = path.join(root, 'main')
    writePkg(mainDir, {
      name: 'cli',
      version: '1.0.1',
      optionalDependencies: {
        'cli-linux-x64': '1.0.1',
        'cli-darwin-arm64': '1.0.1',
        fsevents: '1.0.1',
      },
    })
    expect(() =>
      validateExtraPackageVersions(
        [{ packageName: 'cli-linux-x64', packageRootDir: '/a', version: '1.0.1' }],
        '1.0.1',
        'v1.0.1',
        { packageName: 'cli', packageRootDir: mainDir },
      ),
    ).toThrow(/cli's optionalDependencies pins cli-darwin-arm64 to 1\.0\.1, but it wasn't passed to --extra-packages/)
  })
})

function updateExtraPackagesForCommitRelease(...args: Parameters<typeof planExtraPackagesForCommitRelease>) {
  return applyExtraPackagesForCommitRelease(planExtraPackagesForCommitRelease(...args))
}

describe('planExtraPackagesForCommitRelease() + applyExtraPackagesForCommitRelease()', () => {
  it('bumps matching extra packages and exact-version optionalDependencies on the main package', () => {
    const root = makeTempDir()
    const mainDir = path.join(root, 'main')
    const linuxDir = path.join(root, 'npm-dist/cli-linux-x64')
    const darwinDir = path.join(root, 'npm-dist/cli-darwin-arm64')

    const mainPkgPath = writePkg(mainDir, {
      name: 'cli',
      version: '1.2.3-commit-abc1234',
      optionalDependencies: {
        'cli-linux-x64': '1.2.3',
        'cli-darwin-arm64': '1.2.3',
        'other-linux-x64': '9.9.9',
        'range-dep-linux-x64': '^1.2.3',
        fsevents: '1.2.3',
      },
    })
    const linuxPkgPath = writePkg(linuxDir, { name: 'cli-linux-x64', version: '1.2.3' })
    const darwinPkgPath = writePkg(darwinDir, { name: 'cli-darwin-arm64', version: '1.2.3' })

    const extras = resolveExtraPackages([linuxDir, darwinDir])
    const toPublish = updateExtraPackagesForCommitRelease(extras, [
      { packageName: 'cli', packageRootDir: mainDir, versionOld: '1.2.3', versionNew: '1.2.3-commit-abc1234' },
    ])

    expect(toPublish.map((p) => p.packageName)).toEqual(['cli-darwin-arm64', 'cli-linux-x64'])
    expect(JSON.parse(fs.readFileSync(linuxPkgPath, 'utf8')).version).toBe('1.2.3-commit-abc1234')
    expect(JSON.parse(fs.readFileSync(darwinPkgPath, 'utf8')).version).toBe('1.2.3-commit-abc1234')
    expect(JSON.parse(fs.readFileSync(mainPkgPath, 'utf8')).optionalDependencies).toEqual({
      'cli-linux-x64': '1.2.3-commit-abc1234',
      'cli-darwin-arm64': '1.2.3-commit-abc1234',
      'other-linux-x64': '9.9.9',
      'range-dep-linux-x64': '^1.2.3',
      fsevents: '1.2.3',
    })
  })

  it('excludes extras owned exclusively by unselected workspace packages', () => {
    const root = makeTempDir()
    const cliDir = path.join(root, 'packages/cli')
    const anotherDir = path.join(root, 'packages/another')
    const linuxDir = path.join(root, 'npm-dist/cli-linux-x64')
    const darwinDir = path.join(root, 'npm-dist/cli-darwin-arm64')

    writePkg(cliDir, {
      name: 'cli',
      version: '1.0.0',
      optionalDependencies: { 'cli-linux-x64': '1.0.0', 'cli-darwin-arm64': '1.0.0' },
    })
    writePkg(anotherDir, { name: 'another', version: '2.3.4-commit-abc1234' })
    const linuxPkgPath = writePkg(linuxDir, { name: 'cli-linux-x64', version: '1.0.0' })
    const darwinPkgPath = writePkg(darwinDir, { name: 'cli-darwin-arm64', version: '1.0.0' })

    const extras = resolveExtraPackages([linuxDir, darwinDir])
    const allPackages = [
      { packageName: 'cli', packageRootDir: cliDir },
      { packageName: 'another', packageRootDir: anotherDir },
    ]
    const toPublish = updateExtraPackagesForCommitRelease(
      extras,
      [{ packageName: 'another', packageRootDir: anotherDir, versionOld: '2.3.4', versionNew: '2.3.4-commit-abc1234' }],
      allPackages,
    )

    expect(toPublish).toEqual([])
    expect(JSON.parse(fs.readFileSync(linuxPkgPath, 'utf8')).version).toBe('1.0.0')
    expect(JSON.parse(fs.readFileSync(darwinPkgPath, 'utf8')).version).toBe('1.0.0')
  })

  it('throws before mutating any manifest when a staged extra or pin version mismatches', () => {
    const root = makeTempDir()
    const mainDir = path.join(root, 'main')
    const linuxDir = path.join(root, 'npm-dist/cli-linux-x64')
    const darwinDir = path.join(root, 'npm-dist/cli-darwin-arm64')
    const unlistedDir = path.join(root, 'npm-dist/unlisted-extra')

    const mainPkgPath = writePkg(mainDir, {
      name: 'cli',
      version: '1.0.0-commit-abc1234',
      optionalDependencies: {
        'cli-linux-x64': '1.0.0',
        'cli-darwin-arm64': '1.0.0',
      },
    })
    writePkg(linuxDir, { name: 'cli-linux-x64', version: '0.9.9' })
    const darwinPkgPath = writePkg(darwinDir, { name: 'cli-darwin-arm64', version: '1.0.0' })
    writePkg(unlistedDir, { name: 'unlisted-extra', version: '0.9.9' })

    const mainRelease = {
      packageName: 'cli',
      packageRootDir: mainDir,
      versionOld: '1.0.0',
      versionNew: '1.0.0-commit-abc1234',
    }
    expect(() =>
      updateExtraPackagesForCommitRelease(resolveExtraPackages([darwinDir, linuxDir]), [mainRelease]),
    ).toThrow(/Extra package cli-linux-x64 has version 0\.9\.9, expected 1\.0\.0 \(matching cli\)/)
    // Nothing was mutated on disk before the error
    expect(JSON.parse(fs.readFileSync(darwinPkgPath, 'utf8')).version).toBe('1.0.0')
    expect(JSON.parse(fs.readFileSync(mainPkgPath, 'utf8')).optionalDependencies['cli-darwin-arm64']).toBe('1.0.0')

    expect(() => updateExtraPackagesForCommitRelease(resolveExtraPackages([unlistedDir]), [mainRelease])).toThrow(
      /Extra package unlisted-extra has version 0\.9\.9, expected 1\.0\.0/,
    )
  })
})

describe('pack()', () => {
  it('packs standalone and unlisted workspace-subdir staged packages into tarballs', async () => {
    const root = makeTempDir('release-me-pack-')
    // 1. Unlisted subdir inside a pnpm workspace
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n')
    writePkg(root, { name: 'monorepo-root', private: true })
    const unlistedDir = path.join(root, 'npm-dist/my-pkg-linux-x64')
    writePkg(unlistedDir, {
      name: '@scope/my-pkg-linux-x64',
      version: '1.2.3',
      os: ['linux'],
      cpu: ['x64'],
      files: ['bin'],
    })
    fs.mkdirSync(path.join(unlistedDir, 'bin'), { recursive: true })
    fs.writeFileSync(path.join(unlistedDir, 'bin/my-pkg'), '#!/bin/sh\necho hi\n')

    const tarballUnlisted = await pack(unlistedDir)
    dirs.push(path.dirname(tarballUnlisted))
    expect(tarballUnlisted).toMatch(/scope-my-pkg-linux-x64-1\.2\.3\.tgz$/)
    expect(fs.existsSync(tarballUnlisted)).toBe(true)

    // 2. Standalone directory outside any workspace
    const standaloneRoot = makeTempDir('release-me-standalone-')
    writePkg(standaloneRoot, { name: 'my-pkg-darwin-arm64', version: '1.2.3', os: ['darwin'], cpu: ['arm64'] })
    const tarballStandalone = await pack(standaloneRoot)
    dirs.push(path.dirname(tarballStandalone))
    expect(tarballStandalone).toMatch(/my-pkg-darwin-arm64-1\.2\.3\.tgz$/)
    expect(fs.existsSync(tarballStandalone)).toBe(true)
  })

  it('catches prepack manifest rewrites in packed tarballs before publishing any package', () => {
    const root = makeTempDir('release-me-prepack-cli-')
    const repoDir = path.join(root, 'repo')
    const binDir = path.join(root, 'bin')
    const tmpDir = path.join(root, 'tmp')
    const npmLogPath = path.join(root, 'npm-calls.log')
    fs.mkdirSync(path.join(repoDir, '.github/workflows'), { recursive: true })
    fs.mkdirSync(binDir, { recursive: true })
    fs.mkdirSync(tmpDir, { recursive: true })

    const npmStub = path.join(binDir, 'npm')
    fs.writeFileSync(
      npmStub,
      [
        '#!/bin/sh',
        `printf '%s\\n' "$*" >> ${JSON.stringify(npmLogPath)}`,
        'if [ "$1" = "view" ]; then',
        '  if [ -n "$ALREADY_PUBLISHED" ] && [ "$2" = "$ALREADY_PUBLISHED" ]; then',
        '    echo "${2##*@}"',
        '    exit 0',
        '  fi',
        '  exit 1',
        'fi',
        'exit 0',
        '',
      ].join('\n'),
    )
    fs.chmodSync(npmStub, 0o755)

    fs.writeFileSync(
      path.join(repoDir, '.github/workflows/release.yml'),
      [
        'jobs:',
        '  publish:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: pnpm exec release-me workflow-release-npm --extra-packages npm-dist/cli-linux-x64',
        '',
      ].join('\n'),
    )
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    }
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir, env: gitEnv })
    writePkg(repoDir, {
      name: 'cli',
      version: '1.0.0',
      files: ['index.js'],
      optionalDependencies: { 'cli-linux-x64': '1.0.0' },
      scripts: { build: 'true', release: 'release-me' },
    })
    fs.writeFileSync(path.join(repoDir, 'index.js'), 'export {}\n')
    execFileSync('git', ['add', '.'], { cwd: repoDir, env: gitEnv })
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: repoDir, env: gitEnv })
    const headShort = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: repoDir, encoding: 'utf8' }).trim()

    const extraDir = path.join(repoDir, 'npm-dist/cli-linux-x64')

    const runCli = (extraEnv: Record<string, string> = {}) => {
      fs.rmSync(npmLogPath, { force: true })
      const res = spawnSync(
        process.execPath,
        [cliPath, 'workflow-release-npm', '--extra-packages', 'npm-dist/cli-linux-x64'],
        {
          cwd: repoDir,
          env: {
            ...process.env,
            PATH: `${binDir}:${process.env.PATH ?? ''}`,
            TMPDIR: tmpDir,
            RELEASE_TAG: '',
            COMMIT_RELEASE__PACKAGE_NAME: '',
            ...extraEnv,
          },
          encoding: 'utf8',
        },
      )
      const npmCalls = fs.existsSync(npmLogPath) ? fs.readFileSync(npmLogPath, 'utf8').split('\n').filter(Boolean) : []
      return { status: res.status, output: `${res.stdout}${res.stderr}`, npmCalls }
    }

    // 1. Staged binary prepack resets its version back to 1.0.0 -> fails BEFORE any npm publish
    writePkg(extraDir, {
      name: 'cli-linux-x64',
      version: '1.0.0',
      os: ['linux'],
      cpu: ['x64'],
      scripts: {
        prepack:
          "node -e \"const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));p.version='1.0.0';fs.writeFileSync('package.json',JSON.stringify(p,null,2))\"",
      },
    })
    const binaryFailedRun = runCli()
    expect(binaryFailedRun.status).toBe(1)
    expect(binaryFailedRun.output).toContain(
      `Packed tarball for cli-linux-x64 contains cli-linux-x64@1.0.0, expected cli-linux-x64@1.0.0-commit-${headShort}`,
    )
    expect(binaryFailedRun.npmCalls.filter((c) => c.startsWith('publish '))).toEqual([])

    // 2. Wrapper prepack restores old optionalDependencies pin -> fails BEFORE any npm publish
    writePkg(repoDir, {
      name: 'cli',
      version: '1.0.0',
      files: ['index.js'],
      optionalDependencies: { 'cli-linux-x64': '1.0.0' },
      scripts: {
        build: 'true',
        release: 'release-me',
        prepack:
          "node -e \"const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));p.optionalDependencies['cli-linux-x64']='1.0.0';fs.writeFileSync('package.json',JSON.stringify(p,null,2))\"",
      },
    })
    writePkg(extraDir, { name: 'cli-linux-x64', version: '1.0.0', os: ['linux'], cpu: ['x64'] })
    const wrapperFailedRun = runCli()
    expect(wrapperFailedRun.status).toBe(1)
    expect(wrapperFailedRun.output).toContain('pins optionalDependency cli-linux-x64 to 1.0.0')
    expect(wrapperFailedRun.npmCalls.filter((c) => c.startsWith('publish '))).toEqual([])

    // 3. Clean run with cli-linux-x64 already published: skips cli-linux-x64 and publishes only cli once
    writePkg(repoDir, {
      name: 'cli',
      version: '1.0.0',
      files: ['index.js'],
      optionalDependencies: { 'cli-linux-x64': '1.0.0' },
      scripts: { build: 'true', release: 'release-me' },
    })
    writePkg(extraDir, { name: 'cli-linux-x64', version: '1.0.0', os: ['linux'], cpu: ['x64'] })
    const cleanRun = runCli({ ALREADY_PUBLISHED: `cli-linux-x64@1.0.0-commit-${headShort}` })
    expect(cleanRun.status, cleanRun.output).toBe(0)
    expect(cleanRun.output).toContain(`cli-linux-x64@1.0.0-commit-${headShort} is already published, skipping it.`)
    const publishCalls = cleanRun.npmCalls.filter((c) => c.startsWith('publish '))
    expect(publishCalls).toHaveLength(1)
    expect(publishCalls[0]).toContain(`cli-1.0.0-commit-${headShort}.tgz`)
  })
})
