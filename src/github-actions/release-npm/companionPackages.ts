export { getCompanionPlatformPackages }
export { getCompanionPlatformPackageOwners }
export { isPlatformPackageName }

import { getPackageJson, type ReleaseMePackage } from '../../releaseMe.ts'

// Standard Node/esbuild/Rollup/napi-rs <os>-<cpu>[-<abi>] platform binary package suffix
const PLATFORM_PACKAGE_SUFFIX =
  /(?:\/|-)(aix|android|darwin|freebsd|linux|netbsd|openbsd|openharmony|sunos|win32)-(arm64|arm|ia32|loong64|mips64el|ppc64le|ppc64|riscv64|s390x|sparc64|x64|x86)(?:-(eabi|eabihf|gnu|gnuabi64|gnueabi|gnueabihf|msvc|musl|musleabi|musleabihf))?$/

function isPlatformPackageName(packageName: string): boolean {
  return PLATFORM_PACKAGE_SUFFIX.test(packageName)
}

/**
 * Maps each companion platform binary package listed in `optionalDependencies` of `packages` with the exact same
 * version as its package (excluding packages already released directly by release-me) to its owning main package name.
 */
function getCompanionPlatformPackageOwners(packages: ReleaseMePackage[]): Map<string, string> {
  const knownNames = new Set(packages.map(({ packageName }) => packageName))
  const owners = new Map<string, string>()
  for (const { packageName, packageRootDir } of packages) {
    const { version, optionalDependencies } = getPackageJson(packageRootDir).packageJson
    if (!version || !optionalDependencies) continue
    for (const [depName, depVersion] of Object.entries(optionalDependencies)) {
      if (
        depVersion === version &&
        isPlatformPackageName(depName) &&
        !knownNames.has(depName) &&
        !owners.has(depName)
      ) {
        owners.set(depName, packageName)
      }
    }
  }
  return owners
}

/**
 * Companion platform binary packages listed in `optionalDependencies` of `packages` with the exact same version as the
 * package itself (excluding packages already released directly by release-me).
 */
function getCompanionPlatformPackages(packages: ReleaseMePackage[]): string[] {
  return [...getCompanionPlatformPackageOwners(packages).keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}
