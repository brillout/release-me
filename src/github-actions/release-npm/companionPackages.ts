export { getCompanionPlatformPackages }

import { getPackageJson, type ReleaseMePackage } from '../../releaseMe.ts'

// Standard Node <os>-<cpu>[-<abi>] platform binary package suffix (e.g. `@scope/pkg-linux-x64-gnu`, `@esbuild/darwin-arm64`)
const PLATFORM_PACKAGE_SUFFIX =
  /(?:\/|-)(linux|darwin|win32|freebsd|openbsd|sunos|android)-(x64|arm64|arm|ia32|ppc64|s390x|riscv64)(?:-(gnu|musl|msvc|eabihf))?$/

/**
 * Companion platform binary packages listed in `optionalDependencies` of `packages` with the exact same version as the
 * package itself (excluding packages already released directly by release-me).
 */
function getCompanionPlatformPackages(packages: ReleaseMePackage[]): string[] {
  const knownNames = new Set(packages.map(({ packageName }) => packageName))
  const companions = new Set<string>()
  for (const { packageRootDir } of packages) {
    const { version, optionalDependencies } = getPackageJson(packageRootDir).packageJson
    if (!version || !optionalDependencies) continue
    for (const [depName, depVersion] of Object.entries(optionalDependencies)) {
      if (depVersion === version && PLATFORM_PACKAGE_SUFFIX.test(depName) && !knownNames.has(depName)) {
        companions.add(depName)
      }
    }
  }
  return [...companions].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}
