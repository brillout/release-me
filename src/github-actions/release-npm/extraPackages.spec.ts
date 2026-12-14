import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  resolveExtraPackages,
  updateExtraPackagesForCommitRelease,
  validateExtraPackageVersions,
} from './extraPackages.ts'
import { pack } from './cli/workflow-release-npm.ts'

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
})

describe('updateExtraPackagesForCommitRelease()', () => {
  it('bumps matching extra packages and exact-version optionalDependencies on the main package', () => {
    const root = makeTempDir()
    const mainDir = path.join(root, 'main')
    const linuxDir = path.join(root, 'npm-dist/cli-linux-x64')
    const darwinDir = path.join(root, 'npm-dist/cli-darwin-arm64')
    const otherDir = path.join(root, 'npm-dist/other-linux-x64')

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
    const otherPkgPath = writePkg(otherDir, { name: 'other-linux-x64', version: '9.9.9' })

    const extras = resolveExtraPackages([linuxDir, darwinDir, otherDir])
    updateExtraPackagesForCommitRelease(extras, [
      { packageRootDir: mainDir, versionOld: '1.2.3', versionNew: '1.2.3-commit-abc1234' },
    ])

    expect(JSON.parse(fs.readFileSync(linuxPkgPath, 'utf8')).version).toBe('1.2.3-commit-abc1234')
    expect(JSON.parse(fs.readFileSync(darwinPkgPath, 'utf8')).version).toBe('1.2.3-commit-abc1234')
    expect(JSON.parse(fs.readFileSync(otherPkgPath, 'utf8')).version).toBe('9.9.9')
    expect(JSON.parse(fs.readFileSync(mainPkgPath, 'utf8')).optionalDependencies).toEqual({
      'cli-linux-x64': '1.2.3-commit-abc1234',
      'cli-darwin-arm64': '1.2.3-commit-abc1234',
      'other-linux-x64': '9.9.9',
      'range-dep-linux-x64': '^1.2.3',
      fsevents: '1.2.3',
    })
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
})
