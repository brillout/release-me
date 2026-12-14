import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { getNpmPackagesWithCompanions, isPlatformPackageName } from './companionPackages.ts'
import { updateCompanionOptionalDependencies, type ReleaseMePackage } from '../../releaseMe.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function createPackage(packageJson: Record<string, unknown>, dirName = 'pkg'): ReleaseMePackage {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'release-me-companion-'))
  dirs.push(root)
  const packageRootDir = path.join(root, dirName)
  fs.mkdirSync(packageRootDir, { recursive: true })
  fs.writeFileSync(path.join(packageRootDir, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n')
  return {
    packageName: packageJson.name as string,
    packageRootDir,
    packageRootDirRelative: dirName,
  }
}

describe('getNpmPackagesWithCompanions()', () => {
  it('discovers exact-version platform binary optionalDependencies sorted and deduplicated', () => {
    const pkg = createPackage({
      name: '@scope/cli',
      version: '1.2.3',
      optionalDependencies: {
        '@scope/cli-win32-x64-msvc': '1.2.3',
        '@scope/cli-darwin-arm64': '1.2.3',
        '@esbuild/darwin-arm64': '1.2.3',
        '@scope/cli-linux-x64-gnu': '1.2.3',
        '@scope/cli-linux-x64-musl': '1.2.3',
        '@scope/cli-linux-arm-eabihf': '1.2.3',
        'cli-freebsd-x64': '1.2.3',
        'cli-android-arm64': '1.2.3',
      },
    })
    expect(getNpmPackagesWithCompanions([pkg], true).allNpmPackageNames).toEqual([
      '@scope/cli',
      '@esbuild/darwin-arm64',
      '@scope/cli-darwin-arm64',
      '@scope/cli-linux-arm-eabihf',
      '@scope/cli-linux-x64-gnu',
      '@scope/cli-linux-x64-musl',
      '@scope/cli-win32-x64-msvc',
      'cli-android-arm64',
      'cli-freebsd-x64',
    ])
    expect(getNpmPackagesWithCompanions([pkg], false)).toEqual({
      packageNames: ['@scope/cli'],
      companionOwners: new Map(),
      allNpmPackageNames: ['@scope/cli'],
    })
  })

  it('ignores non-platform optionalDependencies, non-exact versions, and already-managed packages', () => {
    const main = createPackage({
      name: 'my-cli',
      version: '0.4.0',
      optionalDependencies: {
        'my-cli-linux-x64': '0.4.0',
        'my-cli-darwin-arm64': '0.4.0',
        'my-cli-win32-x64': '^0.4.0',
        'other-linux-x64': '0.3.9',
        fsevents: '0.4.0',
        'my-cli-extra': '0.4.0',
        'in-repo-linux-x64': '0.4.0',
      },
    })
    const inRepo = createPackage({ name: 'in-repo-linux-x64', version: '0.4.0' }, 'in-repo')
    const noOptDeps = createPackage({ name: 'plain-pkg', version: '0.4.0' }, 'plain')

    const result = getNpmPackagesWithCompanions([main, inRepo, noOptDeps], true)
    expect(result.packageNames).toEqual(['my-cli', 'in-repo-linux-x64', 'plain-pkg'])
    expect(result.allNpmPackageNames).toEqual([
      'my-cli',
      'in-repo-linux-x64',
      'plain-pkg',
      'my-cli-darwin-arm64',
      'my-cli-linux-x64',
    ])
  })

  it('recognizes all Node/esbuild/Rollup/napi-rs platform suffixes and maps owners', () => {
    const cli = createPackage({
      name: 'cli',
      version: '1.0.0',
      optionalDependencies: {
        '@esbuild/aix-ppc64': '1.0.0',
        '@esbuild/netbsd-x64': '1.0.0',
        '@esbuild/darwin-arm64': '1.0.0',
        '@scope/cli-linux-x64-musl': '1.0.0',
        '@scope/cli-linux-arm-gnueabihf': '1.0.0',
        'cli-linux-arm-musleabihf': '1.0.0',
        'cli-openharmony-arm64': '1.0.0',
        'cli-linux-loong64-gnu': '1.0.0',
        'cli-linux-mips64el-gnuabi64': '1.0.0',
        'cli-linux-ppc64le-gnu': '1.0.0',
        'cli-sunos-sparc64': '1.0.0',
        'cli-win32-x86-msvc': '1.0.0',
        fsevents: '1.0.0',
        'cli-win32-x64': '^1.0.0',
      },
    })
    const another = createPackage({ name: 'another', version: '2.3.4' }, 'another')

    expect(isPlatformPackageName('@esbuild/aix-ppc64')).toBe(true)
    expect(isPlatformPackageName('@esbuild/netbsd-x64')).toBe(true)
    expect(isPlatformPackageName('@scope/cli-linux-arm-gnueabihf')).toBe(true)
    expect(isPlatformPackageName('cli-linux-arm-musleabihf')).toBe(true)
    expect(isPlatformPackageName('fsevents')).toBe(false)

    const { companionOwners, allNpmPackageNames } = getNpmPackagesWithCompanions([cli, another], true)
    expect(allNpmPackageNames).toEqual([
      'cli',
      'another',
      '@esbuild/aix-ppc64',
      '@esbuild/darwin-arm64',
      '@esbuild/netbsd-x64',
      '@scope/cli-linux-arm-gnueabihf',
      '@scope/cli-linux-x64-musl',
      'cli-linux-arm-musleabihf',
      'cli-linux-loong64-gnu',
      'cli-linux-mips64el-gnuabi64',
      'cli-linux-ppc64le-gnu',
      'cli-openharmony-arm64',
      'cli-sunos-sparc64',
      'cli-win32-x86-msvc',
    ])
    expect(companionOwners.get('@esbuild/aix-ppc64')).toBe('cli')
    expect(companionOwners.get('@scope/cli-linux-arm-gnueabihf')).toBe('cli')
    expect(companionOwners.has('fsevents')).toBe(false)
    expect(companionOwners.has('cli-win32-x64')).toBe(false)
  })
})

describe('updateCompanionOptionalDependencies()', () => {
  it('bumps exact-version companion platform optionalDependencies and leaves ranges, non-platform, and managed packages untouched', () => {
    const cli = createPackage({
      name: 'cli',
      version: '1.0.1',
      optionalDependencies: {
        'cli-linux-x64': '1.0.0',
        '@scope/cli-linux-arm-gnueabihf': '1.0.0',
        'cli-win32-x64': '^1.0.0',
        fsevents: '1.0.0',
        'managed-linux-x64': '1.0.0',
      },
    })
    updateCompanionOptionalDependencies(cli.packageRootDir, '1.0.0', '1.0.1', new Set(['cli', 'managed-linux-x64']))
    const updated = JSON.parse(fs.readFileSync(path.join(cli.packageRootDir, 'package.json'), 'utf8'))
    expect(updated.optionalDependencies).toEqual({
      'cli-linux-x64': '1.0.1',
      '@scope/cli-linux-arm-gnueabihf': '1.0.1',
      'cli-win32-x64': '^1.0.0',
      fsevents: '1.0.0',
      'managed-linux-x64': '1.0.0',
    })
  })
})
