import { afterEach, describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { getCompanionPlatformPackages } from './companionPackages.ts'
import type { ReleaseMePackage } from '../../releaseMe.ts'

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

describe('getCompanionPlatformPackages()', () => {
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
    expect(getCompanionPlatformPackages([pkg])).toEqual([
      '@esbuild/darwin-arm64',
      '@scope/cli-darwin-arm64',
      '@scope/cli-linux-arm-eabihf',
      '@scope/cli-linux-x64-gnu',
      '@scope/cli-linux-x64-musl',
      '@scope/cli-win32-x64-msvc',
      'cli-android-arm64',
      'cli-freebsd-x64',
    ])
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

    expect(getCompanionPlatformPackages([main, inRepo, noOptDeps])).toEqual(['my-cli-darwin-arm64', 'my-cli-linux-x64'])
  })
})
