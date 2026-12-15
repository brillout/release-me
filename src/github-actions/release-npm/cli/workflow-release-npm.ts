export { workflowReleaseNpm }
export { pack }

// `$ pnpm exec release-me workflow-release-npm`, run by the GitHub Action (see ../../workflowFiles.ts), builds the released packages and publishes them to npm.

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { execFileSync } from 'node:child_process'
import execa from 'execa'
import pc from '@brillout/picocolors'
import * as semver from 'semver'
import { formatHint, highlightCommand, logTitle, run } from '../../../utils.ts'
import { npmConnectionCommand } from '../../commands.ts'
import { fail } from '../../utils/fail.ts'
import {
  getNpmReleaseWorkflow,
  isWorkflowFileUpToDate,
  releaseNpmWorkflowFile,
  type WorkflowFileRef,
} from '../../workflowFiles.ts'
import { getNotOnNpmReason } from '../githubAction.ts'
import { isMissingOnNpm } from '../npmRegistry.ts'
import { getPackagesToBuild, type WorkspacePackage } from '../buildOrder.ts'
import {
  applyExtraPackagesForCommitRelease,
  planExtraPackagesForCommitRelease,
  resolveExtraPackages,
  validateExtraPackageVersions,
  type ExtraPackage,
} from '../extraPackages.ts'
import { readPackedPackageJson, type PackedManifest } from '../readPackedPackageJson.ts'
import {
  build,
  getCommitHash,
  getCommitReleaseVersion,
  getFilesInsideDir,
  getFilesMonorepoPackageJson,
  getMonorepoRootDir,
  getPackageJson,
  getReleaseMePackages,
  updatePackageJsonVersion,
  updateVersionMacro,
  type ReleaseMePackage,
} from '../../../releaseMe.ts'

async function workflowReleaseNpm(options?: { extraPackages?: string[] }) {
  const monorepoRootDir = await getMonorepoRootDir()
  const npmWorkflow = getNpmReleaseWorkflow(monorepoRootDir)
  // E.g. after upgrading release-me without re-running `$ pnpm exec release-me init`
  if (!npmWorkflow || (npmWorkflow.isManaged && !isWorkflowFileUpToDate(monorepoRootDir, releaseNpmWorkflowFile))) {
    fail(releaseNpmWorkflowFile.outdated)
  }
  // Stable release: its Git tag (`v1.2.3` or `some-package@1.2.3`). Commit release: empty.
  const releaseTag = getEnv('RELEASE_TAG')
  const isCommitRelease = !releaseTag
  // The input `commit_release__package_name` (commit release only, empty: all packages)
  const selectedPackage = getEnv('COMMIT_RELEASE__PACKAGE_NAME')
  if (!isCommitRelease && selectedPackage) {
    fail(
      `The package field (${selectedPackage}) is only for commit releases, but this run re-publishes the stable release ${releaseTag} (the tag selected in "Use workflow from"). To re-publish ${releaseTag}, run the workflow again with an empty package field. To commit-release ${selectedPackage} instead, run it again with ${releaseTag} in the commit field.`,
    )
  }
  const filesMonorepo = await getFilesInsideDir(monorepoRootDir)
  const packages = getReleaseMePackages(filesMonorepo)
  const extraPackages = runExtraPrep(() => resolveExtraPackages(options?.extraPackages ?? []))
  const { toPublish, extrasToPublish, expectedBatch } = isCommitRelease
    ? await prepareCommitRelease(packages, selectedPackage, extraPackages)
    : prepareStableRelease(packages, releaseTag, extraPackages)
  // Also the workspace packages they depend on, first: this fresh checkout has no build output yet
  for (const packageRootDir of getPackagesToBuild(toPublish, getWorkspacePackages(filesMonorepo))) {
    await build(packageRootDir)
  }
  // Ensure the build didn't overwrite any staged extra package's validated version
  for (const extra of extrasToPublish) {
    const versionAfterBuild = getPackageJson(extra.packageRootDir).packageJson.version
    if (versionAfterBuild !== extra.version) {
      fail(
        `Build overwrote staged extra package ${extra.packageName}'s version from ${extra.version} to ${versionAfterBuild}. Stage extra packages before running workflow-release-npm and don't regenerate them during pnpm run build.`,
      )
    }
  }
  const published: string[] = []
  if (extrasToPublish.length > 0) {
    // Pack and validate every unpublished archive before publishing any, catching build or prepack manifest rewrites
    const preparedBatch = await packAndValidateBatch(expectedBatch)
    for (const { expected, tarball, publishTag } of preparedBatch) {
      published.push(
        await publish(expected, isCommitRelease, npmWorkflow, {
          version: expected.version,
          tarball,
          publishTag,
        }),
      )
    }
  } else {
    for (const pkg of toPublish) {
      published.push(await publish(pkg, isCommitRelease, npmWorkflow))
    }
  }
  writeSummary(published, isCommitRelease)
}

type ExpectedPackedPackage = {
  packageName: string
  packageRootDir: string
  version: string
  expectedOptionalDeps?: Record<string, string>
}

type PreparedRelease = {
  toPublish: ReleaseMePackage[]
  extrasToPublish: ExtraPackage[]
  expectedBatch: ExpectedPackedPackage[]
}

function runExtraPrep<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    fail(err instanceof Error ? err.message : String(err))
  }
}

function prepareStableRelease(
  packages: ReleaseMePackage[],
  releaseTag: string,
  extraPackages: ExtraPackage[],
): PreparedRelease {
  const tagged = getTaggedPackage(releaseTag, packages)
  assertExtraPackagesDistinct(extraPackages, packages)
  const taggedPkgJson = getPackageJson(tagged.packageRootDir).packageJson
  const taggedVersion = taggedPkgJson.version!
  runExtraPrep(() => validateExtraPackageVersions(extraPackages, taggedVersion, releaseTag, tagged, packages))
  const expectedOptionalDeps: Record<string, string> = {}
  for (const extra of extraPackages) {
    const depVersion = taggedPkgJson.optionalDependencies?.[extra.packageName]
    if (depVersion && semver.valid(depVersion)) expectedOptionalDeps[extra.packageName] = taggedVersion
  }
  const expectedBatch: ExpectedPackedPackage[] = [
    ...extraPackages.map((extra) => ({
      packageName: extra.packageName,
      packageRootDir: extra.packageRootDir,
      version: taggedVersion,
    })),
    {
      packageName: tagged.packageName,
      packageRootDir: tagged.packageRootDir,
      version: taggedVersion,
      expectedOptionalDeps,
    },
  ]
  return { toPublish: [tagged], extrasToPublish: extraPackages, expectedBatch }
}

function assertExtraPackagesDistinct(extraPackages: ExtraPackage[], mainPackages: ReleaseMePackage[]) {
  const mainNames = new Set(mainPackages.map((p) => p.packageName))
  const overlap = extraPackages.find((p) => mainNames.has(p.packageName))
  if (overlap) fail(`Extra package ${overlap.packageName} is already one of the released packages.`)
}

function getWorkspacePackages(filesMonorepo: Awaited<ReturnType<typeof getFilesInsideDir>>): WorkspacePackage[] {
  return getFilesMonorepoPackageJson(filesMonorepo).map(({ filePathAbsolute }) => {
    const packageRootDir = path.dirname(filePathAbsolute)
    return { packageRootDir, packageJson: getPackageJson(packageRootDir).packageJson }
  })
}

/** The package that the Git tag releases */
function getTaggedPackage(tag: string, packages: ReleaseMePackage[]): ReleaseMePackage {
  const releaseTag = parseReleaseTag(tag)
  if (!releaseTag) fail(`${tag} isn't a release tag (v1.2.3 or some-package@1.2.3).`)
  const { packageName, version } = releaseTag
  if (!packageName && packages.length > 1) {
    fail(
      `The Git tag ${tag} is ambiguous: there are several packages (${list(
        packages,
      )}) and their release tags are some-package@1.2.3.`,
    )
  }
  const pkg = packageName ? packages.find((p) => p.packageName === packageName) : packages[0]
  if (!pkg) fail(`The Git tag ${tag} doesn't match any package released by release-me (packages: ${list(packages)}).`)
  const versionPackage = getPackageJson(pkg.packageRootDir).packageJson.version
  if (versionPackage !== version) {
    fail(`The Git tag ${tag} doesn't match the version of ${pkg.packageName}'s package.json (${versionPackage}).`)
  }
  return pkg
}

/**
 * `v1.2.3` => `{ packageName: null, version: '1.2.3' }`
 * `some-package@1.2.3` => `{ packageName: 'some-package', version: '1.2.3' }`
 * `@some-scope/some-package@1.2.3` => `{ packageName: '@some-scope/some-package', version: '1.2.3' }`
 */
function parseReleaseTag(tag: string): { packageName: string | null; version: string } | null {
  // 1.2.3, 1.2.3-beta.1, ...
  const version = '(\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.+-]+)?)'
  const single = new RegExp(`^v${version}$`).exec(tag)
  if (single) return { packageName: null, version: single[1]! }
  const monorepo = new RegExp(`^((?:@[\\w.~-]+/)?[\\w.~-]+)@${version}$`).exec(tag)
  if (monorepo) return { packageName: monorepo[1]!, version: monorepo[2]! }
  return null
}

/** Sets the commit release version of the package `packageName` (empty: of all packages), and returns these packages */
async function prepareCommitRelease(
  packages: ReleaseMePackage[],
  packageName: string,
  extraPackages: ExtraPackage[],
): Promise<PreparedRelease> {
  const selected = packageName ? packages.filter((p) => p.packageName === packageName) : packages
  if (selected.length === 0) fail(`No package ${packageName} is released by release-me (packages: ${list(packages)}).`)
  assertExtraPackagesDistinct(extraPackages, packages)
  const commitHash = await getCommitHash('HEAD')
  const mainReleases = selected.map(({ packageName: selectedName, packageRootDir }) => {
    const versionOld = getPackageJson(packageRootDir).packageJson.version!
    const versionNew = getCommitReleaseVersion(versionOld, commitHash)
    return { packageName: selectedName, packageRootDir, versionOld, versionNew }
  })
  // Validate extra packages before mutating any wrapper package.json or PROJECT_VERSION.ts
  const extraPlan = runExtraPrep(() => planExtraPackagesForCommitRelease(extraPackages, mainReleases, packages))
  // Set all versions first: builds include them (PROJECT_VERSION.ts), and `$ pnpm pack` uses them to replace `workspace:` dependency versions
  for (const { packageRootDir, versionOld, versionNew } of mainReleases) {
    await updateVersionMacro(versionOld, versionNew, await getFilesInsideDir(packageRootDir))
    updatePackageJsonVersion(packageRootDir, versionNew)
  }
  const extrasToPublish = applyExtraPackagesForCommitRelease(extraPlan)
  const expectedBatch: ExpectedPackedPackage[] = [
    ...extrasToPublish.map((extra) => ({
      packageName: extra.packageName,
      packageRootDir: extra.packageRootDir,
      version: extra.version,
    })),
    ...mainReleases.map((main) => {
      const pins = extraPlan.mainPinUpdates.get(main)
      return {
        packageName: main.packageName,
        packageRootDir: main.packageRootDir,
        version: main.versionNew,
        expectedOptionalDeps: pins ? Object.fromEntries(pins) : undefined,
      }
    }),
  ]
  return { toPublish: selected, extrasToPublish, expectedBatch }
}

async function packAndValidateBatch(
  batch: ExpectedPackedPackage[],
): Promise<{ expected: ExpectedPackedPackage; tarball: string | null; publishTag?: string }[]> {
  const prepared: { expected: ExpectedPackedPackage; tarball: string | null; publishTag?: string }[] = []
  for (const expected of batch) {
    if (isPublished(expected.packageName, expected.version)) {
      prepared.push({ expected, tarball: null })
      continue
    }
    const tarball = await pack(expected.packageRootDir)
    const manifest = await readPackedPackageJson(tarball).catch((err) =>
      fail(err instanceof Error ? err.message : String(err)),
    )
    runExtraPrep(() => assertPackedManifestMatches(manifest, expected))
    prepared.push({ expected, tarball, publishTag: manifest.publishConfig?.tag })
  }
  return prepared
}

function assertPackedManifestMatches(manifest: PackedManifest, expected: ExpectedPackedPackage): void {
  if (manifest.name !== expected.packageName || manifest.version !== expected.version) {
    throw new Error(
      `Packed tarball for ${expected.packageName} contains ${manifest.name}@${manifest.version}, expected ${expected.packageName}@${expected.version}. Check build and prepack/prepublishOnly scripts so they don't overwrite package.json.`,
    )
  }
  if (!expected.expectedOptionalDeps) return
  for (const [depName, expectedDepVersion] of Object.entries(expected.expectedOptionalDeps)) {
    const actualDepVersion = manifest.optionalDependencies?.[depName]
    if (actualDepVersion !== expectedDepVersion) {
      throw new Error(
        `Packed tarball for ${expected.packageName}@${expected.version} pins optionalDependency ${depName} to ${
          actualDepVersion ?? 'missing'
        }, expected ${expectedDepVersion}. Check build and prepack/prepublishOnly scripts so they don't overwrite optionalDependencies.`,
      )
    }
  }
}

/** @returns The published package, e.g. `vike@0.4.271` */
async function publish(
  { packageName, packageRootDir }: { packageName: string; packageRootDir: string },
  isCommitRelease: boolean,
  workflowFile: WorkflowFileRef,
  prepacked?: { version: string; tarball: string | null; publishTag?: string },
): Promise<string> {
  let version: string
  let publishTag: string | undefined
  let tarball: string | null
  if (prepacked) {
    version = prepacked.version
    publishTag = prepacked.publishTag
    tarball = prepacked.tarball
  } else {
    const { packageJson } = getPackageJson(packageRootDir)
    version = packageJson.version!
    publishTag = packageJson.publishConfig?.tag
    tarball = null
  }
  const spec = `${packageName}@${version}`
  logTitle(`Publish ${spec}`)
  if (prepacked ? tarball === null : isPublished(packageName, version)) {
    console.log(`${spec} is already published, skipping it.`)
    return spec
  }
  tarball ??= await pack(packageRootDir)
  if (!isCommitRelease) {
    // - npm requires an explicit tag for pre-release versions and for versions lower than the highest published version: use `latest`, as `$ pnpm publish` does (unless package.json#publishConfig.tag is set).
    // - Provenance (npm's default with trusted publishing): the workflow runs on the tag's commit (the pushed tag, or the tag selected in "Use workflow from").
    await npmPublish(packageName, spec, [tarball, ...(publishTag ? [] : ['--tag', 'latest'])], workflowFile)
  } else {
    // - `$ npm publish` always sets a dist-tag: use the dist-tag `commit` and remove it afterwards.
    // - No provenance: it would point to the commit the workflow run belongs to (the tip of the branch selected in "Use workflow from"), which isn't necessarily the released commit.
    //   (A CLI flag, because package.json#publishConfig.provenance overrides env variables, but not CLI flags.)
    await npmPublish(packageName, spec, [tarball, '--tag', 'commit', '--provenance=false'], workflowFile)
    try {
      npm(['dist-tag', 'rm', packageName, 'commit'])
    } catch {
      const npmVersion = execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim()
      // Info, not a warning: the release succeeded and the dist-tag `commit` is harmless (`$ npm install` uses `latest`)
      console.log(
        `(The npm dist-tag commit of ${packageName} wasn't removed: with trusted publishing, it requires npm >= 11.21.0 (this run uses npm ${npmVersion}) and, on npmjs.com, "Allow npm dist-tag" enabled for the trusted publisher ${workflowFile.fileName} of ${packageName}.)`,
      )
    }
  }
  return spec
}

/** @returns The path of the tarball */
async function pack(packageRootDir: string): Promise<string> {
  // `$ pnpm publish` runs prepublishOnly, whereas `$ pnpm pack` doesn't
  await run('pnpm run --if-present prepublishOnly', { cwd: packageRootDir })
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-me-'))
  // `$ pnpm pack` replaces `workspace:` and `catalog:` dependency versions
  await run(['pnpm', 'pack', '--pack-destination', outDir], { cwd: packageRootDir })
  const [tarball, ...others] = fs.readdirSync(outDir).filter((file) => file.endsWith('.tgz'))
  if (!tarball || others.length > 0) fail(`$ pnpm pack didn't create one tarball in ${outDir}.`)
  return path.join(outDir, tarball)
}

/** The summary of the GitHub Action run */
function writeSummary(published: string[], isCommitRelease: boolean) {
  const { GITHUB_STEP_SUMMARY } = process.env
  if (!GITHUB_STEP_SUMMARY) return
  const lines = published.map((spec) => (isCommitRelease ? `- \`${spec}\` — \`npm install ${spec}\`` : `- \`${spec}\``))
  fs.appendFileSync(GITHUB_STEP_SUMMARY, `### Published to npm\n\n${lines.join('\n')}\n`)
}

function isPublished(packageName: string, version: string): boolean {
  try {
    const stdout = execFileSync('npm', ['view', `${packageName}@${version}`, 'version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return stdout.trim() === version
  } catch {
    return false
  }
}

function npm(args: string[]) {
  console.log(`$ npm ${args.join(' ')}`)
  execFileSync('npm', args, { stdio: 'inherit' })
}

/** `$ npm publish ${args}`, which fails with a helpful message if npm couldn't authenticate the GitHub Action */
async function npmPublish(packageName: string, spec: string, args: string[], workflowFile: WorkflowFileRef) {
  args = ['publish', ...args]
  console.log(`$ npm ${args.join(' ')}`)
  // Shows npm's stderr, and keeps it to read npm's error code
  const subprocess = execa('npm', args, { stdin: 'inherit', stdout: 'inherit', stderr: 'pipe', reject: false })
  subprocess.stderr!.pipe(process.stderr)
  const { failed, stderr } = await subprocess
  if (!failed) return
  // npm has no credentials: its trusted publishing failed (the workflow has the permission `id-token: write`, and no npm token)
  if (/^npm error code ENEEDAUTH$/m.test(stderr)) fail(await getNeedAuthMessage(packageName, spec, workflowFile))
  throw new Error(`Command failed: npm ${args.join(' ')}`)
}

/** Why npm couldn't authenticate the GitHub Action to publish `spec`, and how to fix it */
async function getNeedAuthMessage(packageName: string, spec: string, workflowFile: WorkflowFileRef): Promise<string> {
  if (await isMissingOnNpm(packageName)) return `npm can't publish ${spec}, because ${getNotOnNpmReason(packageName)}.`
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env
  // The page of this run, which has the button Re-run jobs
  const runLink =
    GITHUB_SERVER_URL && GITHUB_REPOSITORY && GITHUB_RUN_ID
      ? pc.underline(`${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`)
      : null
  const reRun = `${runLink ? `go to ${runLink} and press` : 'press'} ${pc.bold('Re-run jobs')}`
  // The connection is missing, or it doesn't match (e.g. another workflow file): `$ pnpm exec release-me npm-connection` fixes both
  return [
    `${pc.red('❌')} npm <=> GitHub connection missing: ${pc.cyan(packageName)} (${pc.bold(workflowFile.fileName)})`,
    formatHint(`Run ${highlightCommand(npmConnectionCommand)} to set it up, then re-run this GitHub Action: ${reRun}`),
    `ℹ️ Alternatively, set up the connection yourself, see ${highlightCommand(`${npmConnectionCommand} --manual`)}`,
  ].join('\n')
}

function list(packages: ReleaseMePackage[]): string {
  return packages.map((p) => p.packageName).join(', ')
}

function getEnv(name: string): string {
  const value = process.env[name]
  if (value === undefined) fail(`The environment variable ${name} is missing.`)
  return value
}
