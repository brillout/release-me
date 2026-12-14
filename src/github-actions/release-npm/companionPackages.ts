export { getNpmPackagesWithCompanions }
export { isPlatformPackageName }

import { getPackageJson, type ReleaseMePackage } from '../../releaseMe.ts'

// Standard Node/esbuild/Rollup/napi-rs <os>-<cpu>[-<abi>] platform binary package suffix
const PLATFORM_PACKAGE_SUFFIX =
  /(?:\/|-)(aix|android|darwin|freebsd|linux|netbsd|openbsd|openharmony|sunos|win32)-(arm64|arm|ia32|loong64|mips64el|ppc64le|ppc64|riscv64|s390x|sparc64|x64|x86)(?:-(eabi|eabihf|gnu|gnuabi64|gnueabi|gnueabihf|msvc|musl|musleabi|musleabihf))?$/

function isPlatformPackageName(packageName: string): boolean {
  return PLATFORM_PACKAGE_SUFFIX.test(packageName)
}

// Assembles main package names, companion owner map, and main + sorted companion names in one manifest pass.
function getNpmPackagesWithCompanions(
  packages: ReleaseMePackage[],
  includeCompanions: boolean,
): { packageNames: string[]; companionOwners: Map<string, string>; allNpmPackageNames: string[] } {
  const packageNames = packages.map(({ packageName }) => packageName)
  const companionOwners = includeCompanions ? getCompanionPlatformPackageOwners(packages) : new Map<string, string>()
  const allNpmPackageNames = [...packageNames, ...[...companionOwners.keys()].sort()]
  return { packageNames, companionOwners, allNpmPackageNames }
}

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
