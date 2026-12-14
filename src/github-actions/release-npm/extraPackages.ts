export { resolveExtraPackages }
export { updateExtraPackagesForCommitRelease }
export { validateExtraPackageVersions }
export type { ExtraPackage }

import * as fs from 'node:fs'
import * as path from 'node:path'
import { getPackageJson } from '../../releaseMe.ts'
import { setPackageJsonFields } from '../packageJsonSteps.ts'

type ExtraPackage = {
  packageName: string
  packageRootDir: string
  version: string
}

/** Resolves `--extra-packages <dirs...>` directories to staged npm packages, sorted deterministically by package name. */
function resolveExtraPackages(dirs: string[], cwd: string = process.cwd()): ExtraPackage[] {
  const resolved: ExtraPackage[] = []
  const seenNames = new Set<string>()
  for (const dir of dirs) {
    const packageRootDir = path.resolve(cwd, dir)
    if (!fs.existsSync(packageRootDir) || !fs.statSync(packageRootDir).isDirectory()) {
      throw new Error(`Extra package directory not found: ${dir}`)
    }
    const packageJsonPath = path.join(packageRootDir, 'package.json')
    if (!fs.existsSync(packageJsonPath)) {
      throw new Error(`No package.json found in extra package directory: ${dir}`)
    }
    const { packageJson } = getPackageJson(packageRootDir)
    if (!packageJson.name) {
      throw new Error(`Missing package.json#name in extra package directory: ${dir}`)
    }
    if (!packageJson.version) {
      throw new Error(`Missing package.json#version in extra package directory: ${dir}`)
    }
    if (seenNames.has(packageJson.name)) {
      throw new Error(`Duplicate extra package: ${packageJson.name}`)
    }
    seenNames.add(packageJson.name)
    resolved.push({
      packageName: packageJson.name,
      packageRootDir,
      version: packageJson.version,
    })
  }
  return resolved.sort((a, b) => (a.packageName < b.packageName ? -1 : a.packageName > b.packageName ? 1 : 0))
}

/** Ensures every staged extra package matches the stable release tag's version. */
function validateExtraPackageVersions(
  extraPackages: ExtraPackage[],
  expectedVersion: string,
  releaseTag: string,
): void {
  for (const pkg of extraPackages) {
    if (pkg.version !== expectedVersion) {
      throw new Error(
        `Extra package ${pkg.packageName} has version ${pkg.version}, expected ${expectedVersion} (matching release tag ${releaseTag}).`,
      )
    }
  }
}

/**
 * Updates staged extra packages matching a released package's `versionOld` to its commit-release `versionNew`, and
 * bumps exact-version `optionalDependencies` references to those extra packages in the released packages.
 */
function updateExtraPackagesForCommitRelease(
  extraPackages: ExtraPackage[],
  mainReleases: { packageRootDir: string; versionOld: string; versionNew: string }[],
): void {
  if (extraPackages.length === 0) return
  const versionMap = new Map(mainReleases.map(({ versionOld, versionNew }) => [versionOld, versionNew]))
  for (const extra of extraPackages) {
    const versionNew = versionMap.get(extra.version)
    if (!versionNew) continue
    setPackageJsonFields(path.join(extra.packageRootDir, 'package.json'), { version: versionNew })
    extra.version = versionNew
  }
  const extraNames = new Set(extraPackages.map(({ packageName }) => packageName))
  for (const { packageRootDir, versionOld, versionNew } of mainReleases) {
    const { packageJson, packageJsonPath } = getPackageJson(packageRootDir)
    if (!packageJson.optionalDependencies) continue
    let hasChanged = false
    const optionalDependencies = { ...packageJson.optionalDependencies }
    for (const [depName, depVersion] of Object.entries(optionalDependencies)) {
      if (extraNames.has(depName) && depVersion === versionOld) {
        optionalDependencies[depName] = versionNew
        hasChanged = true
      }
    }
    if (hasChanged) {
      setPackageJsonFields(packageJsonPath, { optionalDependencies })
    }
  }
}
