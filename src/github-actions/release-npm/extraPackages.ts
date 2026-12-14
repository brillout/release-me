export { applyExtraPackagesForCommitRelease }
export { planExtraPackagesForCommitRelease }
export { resolveExtraPackages }
export { updateExtraPackagesForCommitRelease }
export { validateExtraPackageVersions }
export type { CommitReleaseExtraPlan }
export type { ExtraPackage }

import * as fs from 'node:fs'
import * as path from 'node:path'
import * as semver from 'semver'
import { getPackageJson, type ReleaseMePackage } from '../../releaseMe.ts'
import { isPlatformPackageName } from './companionPackages.ts'
import { setPackageJsonFields } from '../packageJsonSteps.ts'

type ExtraPackage = {
  packageName: string
  packageRootDir: string
  version: string
}

type MainCommitRelease = {
  packageName: string
  packageRootDir: string
  versionOld: string
  versionNew: string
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

/**
 * Ensures every staged extra package matches the stable release tag's version, and that any exact-version
 * `optionalDependencies` pin to that extra package on `mainPackage` also matches `expectedVersion`.
 */
function validateExtraPackageVersions(
  extraPackages: ExtraPackage[],
  expectedVersion: string,
  releaseTag: string,
  mainPackage?: Pick<ReleaseMePackage, 'packageName' | 'packageRootDir'>,
  allPackages?: Pick<ReleaseMePackage, 'packageName'>[],
): void {
  const optionalDeps = mainPackage
    ? getPackageJson(mainPackage.packageRootDir).packageJson.optionalDependencies
    : undefined
  const extraNames = new Set(extraPackages.map(({ packageName }) => packageName))
  for (const pkg of extraPackages) {
    if (pkg.version !== expectedVersion) {
      throw new Error(
        `Extra package ${pkg.packageName} has version ${pkg.version}, expected ${expectedVersion} (matching release tag ${releaseTag}).`,
      )
    }
    const depVersion = optionalDeps?.[pkg.packageName]
    if (depVersion && semver.valid(depVersion) && depVersion !== expectedVersion) {
      throw new Error(
        `${mainPackage!.packageName}'s optionalDependencies pins ${
          pkg.packageName
        } to ${depVersion}, expected ${expectedVersion} (matching release tag ${releaseTag}).`,
      )
    }
  }
  if (extraPackages.length > 0 && mainPackage && optionalDeps) {
    const managedNames = new Set((allPackages ?? [mainPackage]).map(({ packageName }) => packageName))
    for (const [depName, depVersion] of Object.entries(optionalDeps)) {
      if (
        depVersion === expectedVersion &&
        isPlatformPackageName(depName) &&
        !managedNames.has(depName) &&
        !extraNames.has(depName)
      ) {
        throw new Error(
          `${mainPackage.packageName}'s optionalDependencies pins ${depName} to ${expectedVersion}, but it wasn't passed to --extra-packages.`,
        )
      }
    }
  }
}

type CommitReleaseExtraPlan = {
  extraUpdates: { extra: ExtraPackage; versionNew: string }[]
  mainPinUpdates: Map<MainCommitRelease, Map<string, string>>
}

/**
 * Validates and plans staged extra package updates for a commit release without mutating any files on disk.
 * - Excludes extras owned exclusively by unselected workspace release-me packages.
 * - For extras pinned in a selected package's `optionalDependencies`, requires both pin and staged version to match
 *   that package's `versionOld`, planning to bump the extra and that exact pin to `versionNew`.
 * - For unlisted extras, requires `extra.version` to match a selected package's `versionOld`.
 */
function planExtraPackagesForCommitRelease(
  extraPackages: ExtraPackage[],
  mainReleases: MainCommitRelease[],
  allPackages: Pick<ReleaseMePackage, 'packageName' | 'packageRootDir'>[] = mainReleases,
): CommitReleaseExtraPlan {
  const extraUpdates: { extra: ExtraPackage; versionNew: string }[] = []
  const mainPinUpdates = new Map<MainCommitRelease, Map<string, string>>()
  if (extraPackages.length === 0) return { extraUpdates, mainPinUpdates }

  const selectedNames = new Set(mainReleases.map(({ packageName }) => packageName))
  const selectedOptionalDeps = new Map(
    mainReleases.map((main) => [main, getPackageJson(main.packageRootDir).packageJson.optionalDependencies ?? {}]),
  )
  const unselectedOptionalDeps = allPackages
    .filter(({ packageName }) => !selectedNames.has(packageName))
    .map((pkg) => getPackageJson(pkg.packageRootDir).packageJson.optionalDependencies ?? {})
  const versionMap = new Map(mainReleases.map(({ versionOld, versionNew }) => [versionOld, versionNew]))

  for (const extra of extraPackages) {
    const selectedOwners = mainReleases.filter((main) => extra.packageName in selectedOptionalDeps.get(main)!)
    const hasUnselectedOwner = unselectedOptionalDeps.some((deps) => extra.packageName in deps)

    if (selectedOwners.length === 0 && hasUnselectedOwner) continue

    if (selectedOwners.length > 0) {
      let targetVersionNew: string | null = null
      for (const main of selectedOwners) {
        const depVersion = selectedOptionalDeps.get(main)![extra.packageName]!
        if (semver.valid(depVersion)) {
          if (depVersion !== main.versionOld) {
            throw new Error(
              `${main.packageName}'s optionalDependencies pins ${extra.packageName} to ${depVersion}, expected ${main.versionOld}.`,
            )
          }
          if (extra.version !== main.versionOld) {
            throw new Error(
              `Extra package ${extra.packageName} has version ${extra.version}, expected ${main.versionOld} (matching ${main.packageName}).`,
            )
          }
          if (targetVersionNew !== null && targetVersionNew !== main.versionNew) {
            throw new Error(
              `Extra package ${extra.packageName} is pinned by multiple released packages with different commit versions (${targetVersionNew} vs ${main.versionNew}).`,
            )
          }
          targetVersionNew = main.versionNew
          let pins = mainPinUpdates.get(main)
          if (!pins) {
            pins = new Map()
            mainPinUpdates.set(main, pins)
          }
          pins.set(extra.packageName, main.versionNew)
        } else {
          if (extra.version !== main.versionOld) {
            throw new Error(
              `Extra package ${extra.packageName} has version ${extra.version}, expected ${main.versionOld} (matching ${main.packageName}).`,
            )
          }
          if (targetVersionNew !== null && targetVersionNew !== main.versionNew) {
            throw new Error(
              `Extra package ${extra.packageName} is referenced by multiple released packages with different commit versions (${targetVersionNew} vs ${main.versionNew}).`,
            )
          }
          targetVersionNew = main.versionNew
        }
      }
      extraUpdates.push({ extra, versionNew: targetVersionNew! })
      continue
    }

    const versionNew = versionMap.get(extra.version)
    if (!versionNew) {
      const expected = [...versionMap.keys()].join(', ')
      throw new Error(
        `Extra package ${extra.packageName} has version ${extra.version}, expected ${expected} (matching the released package version).`,
      )
    }
    extraUpdates.push({ extra, versionNew })
  }

  return { extraUpdates, mainPinUpdates }
}

function applyExtraPackagesForCommitRelease({ extraUpdates, mainPinUpdates }: CommitReleaseExtraPlan): ExtraPackage[] {
  for (const { extra, versionNew } of extraUpdates) {
    setPackageJsonFields(path.join(extra.packageRootDir, 'package.json'), { version: versionNew })
    extra.version = versionNew
  }
  for (const [main, pins] of mainPinUpdates) {
    const { packageJson, packageJsonPath } = getPackageJson(main.packageRootDir)
    const optionalDependencies = { ...packageJson.optionalDependencies }
    for (const [depName, versionNew] of pins) {
      optionalDependencies[depName] = versionNew
    }
    setPackageJsonFields(packageJsonPath, { optionalDependencies })
  }
  return extraUpdates.map(({ extra }) => extra)
}

/** Validates and applies staged extra package updates for a commit release. */
function updateExtraPackagesForCommitRelease(
  extraPackages: ExtraPackage[],
  mainReleases: MainCommitRelease[],
  allPackages: Pick<ReleaseMePackage, 'packageName' | 'packageRootDir'>[] = mainReleases,
): ExtraPackage[] {
  return applyExtraPackagesForCommitRelease(planExtraPackagesForCommitRelease(extraPackages, mainReleases, allPackages))
}
