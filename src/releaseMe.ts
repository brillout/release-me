export { releaseMe }
export { releaseTypes }
export type { CliArgs }
export type { ReleaseType }
export type { ReleaseTarget }
// Used by ./github-actions/
export { build }
export { getCommitHash }
export { getCommitReleaseVersion }
export { getChangelogPath }
export { getFilesInsideDir }
export { getFilesMonorepoPackageJson }
export { getMonorepoRootDir }
export { getPackageJson }
export { assertInstalledAtRoot }
export { getReleaseMePackages }
export { hasReleaseScript }
export { isReleaseScript }
export { getPrivatePackageError }
export { noPackageToReleaseError }
export { thisPackageName }
export { updateCompanionOptionalDependencies }
export { updatePackageJsonVersion }
export { updateVersionMacro }
export type { Files }
export type { PackageJson }
export type { ReleaseMePackage }

import execa from 'execa'
import * as fs from 'fs'
import assert from 'assert'
import * as semver from 'semver'
import { runCommand, assertUsage, logCommand, logDetail, logTitle, run, run__return } from './utils.ts'
import { askConfirmation } from './utils/ask.ts'
import { getGitTagPrefix, type GitTag, type GitTagPrefix } from './utils/gitTag.ts'
import { getScopePackageNames } from './utils/commitScope.ts'
import { headerPattern, breakingHeaderPattern } from './utils/commitHeader.ts'
import {
  abortIfNotOnNpm,
  abortIfRepositoryMismatch,
  logStableRelease,
  triggerCommitRelease,
} from './github-actions/release-npm/githubAction.ts'
import { isPlatformPackageName } from './github-actions/release-npm/companionPackages.ts'
import {
  getNpmReleaseWorkflow,
  updateWorkflowFilesForCommitRelease,
  updateWorkflowFilesForStableRelease,
  workflowFileAlwaysUsesExtraPackages,
  type NpmReleaseWorkflow,
} from './github-actions/workflowFiles.ts'
import { DEFAULT_BRANCH } from './github-actions/utils/git.ts'
import * as path from 'path'
/*
//  "js-yaml": "4.1.0",
//  "@types/js-yaml": "4.0.7",
import yaml from 'js-yaml' */
import pc from '@brillout/picocolors'
import { ConventionalChangelog } from 'conventional-changelog'
import { createRequire } from 'module'
const require = createRequire(import.meta.url)

const thisPackageName = '@brillout/release-me'
const readmeGetStarted = 'https://github.com/brillout/release-me#get-started'
const thisCommand = '$ pnpm exec release-me'

process.on('uncaughtException', clean)
process.on('unhandledRejection', clean)
process.on('SIGINT', clean) // User hitting Ctrl-C https://stackoverflow.com/questions/20165605/detecting-ctrlc-in-node-js/20165643#20165643

const releaseTypes = ['minor', 'patch', 'major', 'commit'] as const
type ReleaseType = (typeof releaseTypes)[number]
type ReleaseTarget = ReleaseType | `v${string}`

type CliArgs = {
  force: boolean
  yes: boolean
  releaseTarget: ReleaseTarget
}
async function releaseMe(args: CliArgs, packageRootDir: string) {
  // =======
  // Analyse
  // =======

  const monorepoRootDir = await getMonorepoRootDir()
  assertInstalledAtRoot(monorepoRootDir)

  const npmWorkflow = getNpmReleaseWorkflow(monorepoRootDir)
  const viaGitHubAction = npmWorkflow !== null

  await abortIfUncommitedChanges(monorepoRootDir)

  if (args.releaseTarget === 'commit') await updateWorkflowFilesForCommitRelease(monorepoRootDir)

  const { packageName, packageJsonPath } = getPackageName(packageRootDir)

  const commitHashBegin = await getCommitHash('HEAD')

  const { versionOld, versionNew, isCommitRelease } = await getVersion(
    packageRootDir,
    args.releaseTarget,
    commitHashBegin,
  )

  const filesMonorepo = await getFilesInsideDir(monorepoRootDir)
  const filesPackage = await getFilesInsideDir(packageRootDir)

  const monorepoInfo = analyzeMonorepo(filesMonorepo, packageRootDir, packageName)

  logAnalysis(monorepoInfo, monorepoRootDir, packageRootDir, npmWorkflow)

  if (viaGitHubAction) {
    // Before abortIfNotOnNpm(), so that the manual first publish it asks for has the right package.json#repository
    await abortIfRepositoryMismatch(packageName, getPackageJson(packageRootDir).packageJson.repository)
    await abortIfNotOnNpm(packageName)
  }

  if (!isCommitRelease && !args.force) await abortIfNotLatestMainCommit()

  if (isCommitRelease && npmWorkflow) {
    // The GitHub Action builds & publishes the commit release: there is nothing to do locally.
    await triggerCommitRelease(packageName, versionNew, commitHashBegin, monorepoRootDir, npmWorkflow)
    return
  }

  // No uncommitted changes => we can safely use `$ git reset` => we can enable cleaning (i.e. reverting the release).
  cleanEnabled = commitHashBegin

  if (!isCommitRelease) await updateWorkflowFilesForStableRelease(monorepoRootDir)

  // =============
  // Apply changes
  // =============

  await updateVersionMacro(versionOld, versionNew, filesPackage)

  if (isCommitRelease) {
    updatePackageJsonVersion(packageRootDir, versionNew)
    await build()
    await publishCommitRelease(packageRootDir, packageName)
    await revertChanges()
    return
  }

  // Update pacakge.json versions
  updatePackageJsonVersion(packageRootDir, versionNew)

  await updateDependencies(packageName, versionNew, versionOld, filesMonorepo)
  if (npmWorkflow && !npmWorkflow.isManaged && workflowFileAlwaysUsesExtraPackages(monorepoRootDir, npmWorkflow)) {
    updateCompanionOptionalDependencies(
      packageRootDir,
      versionOld,
      versionNew,
      new Set(monorepoInfo.monorepoPackages.map(({ packageName }) => packageName)),
    )
  }

  const gitTagPrefix = getGitTagPrefix(packageName, monorepoInfo.hasMultiplePackages)

  const { changeLogFilePath, changeLogFileAlreadyExisted } = getChangelogPath(
    packageRootDir,
    monorepoRootDir,
    monorepoInfo.hasMultiplePackages,
  )
  const { isMissingChangeLog } = await writeChangeLog(
    changeLogFilePath,
    monorepoInfo.hasMultiplePackages,
    packageRootDir,
    gitTagPrefix,
    packageName,
  )

  await showPreview(packageJsonPath, changeLogFilePath, changeLogFileAlreadyExisted)

  if (isMissingChangeLog && !args.force) {
    assert(changeLogFileAlreadyExisted)
    console.log(
      pc.red(
        `Release aborted — release doesn't have any CHANGELOG.md entry (use ${pc.bold(
          '--force',
        )} to release nevertheless).`,
      ),
    )
    await revertChanges()
    return
  }

  // =================
  // Ask confirmation
  // =================

  if (!args.yes) await confirmRelease()

  // =============================
  // Build
  // =============================

  // With a GitHub Action, the build only checks that the release builds before pushing it (the GitHub Action builds it again).
  await build()

  // =============================
  // npm publish
  // =============================

  // With a GitHub Action, it publishes to npm upon `git push` (see below).
  if (!viaGitHubAction) await npmPublish(packageRootDir)

  // ===================
  // Bump pnpm-lock.yaml
  // ===================

  await bumpPnpmLockFile(monorepoRootDir, viaGitHubAction ? packageName : null)

  // =============================
  // Git commit & push
  // =============================

  const gitTag = getGitTag(versionNew, gitTagPrefix)
  await makeGitCommit(monorepoRootDir, gitTag)
  await makeGitTag(gitTag)
  await gitPush(gitTag)
  if (npmWorkflow) await logStableRelease(gitTag, packageName, versionNew, npmWorkflow)
}

function getPackageName(packageRootDir: string): { packageName: string; packageJsonPath: string } {
  const hint = `Make sure to run ${pc.bold(
    thisCommand,
  )} at the root directory of the package you want to publish (the directory where its package.json file lives).`
  if (!fs.existsSync(path.join(packageRootDir, 'package.json')))
    throw new Error(
      [
        //
        `No ${pc.bold('package.json')} found at ${packageRootDir} ${logDetail('process.cwd()')}.`,
        hint,
      ].join(' '),
    )
  const { packageJson, packageJsonPath } = getPackageJson(packageRootDir)
  const packageName = packageJson.name
  if (!packageName)
    throw new Error(
      [
        //
        `${packageJsonPath} is missing package.json#${pc.cyan('name')}.`,
        hint,
      ].join(' '),
    )
  return { packageName, packageJsonPath }
}

type PackageJson = {
  name?: string
  version?: string
  private?: boolean
  repository?: string | { type?: string; url?: string; directory?: string }
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
  packageManager?: string
  devEngines?: { packageManager?: { name?: string; version?: string } }
  publishConfig?: { tag?: string }
}
function getPackageJson(dir: string): { packageJson: PackageJson; packageJsonPath: string } {
  const { fileJson, filePath } = readJson('package.json', dir)
  const packageJson = fileJson
  const packageJsonPath = filePath
  return { packageJson, packageJsonPath }
}

function readFile(filePathRelative: string, dir: string) {
  const filePathAbsolute = path.join(dir, filePathRelative)
  const fileContent = fs.readFileSync(filePathAbsolute, 'utf8')
  return { fileContent, filePath: filePathAbsolute }
}

function readJson(filePathRelative: string, dir: string) {
  const { fileContent, filePath } = readFile(filePathRelative, dir)
  const fileJson: Record<string, unknown> = JSON.parse(fileContent)
  return { fileJson, filePath }
}
/*
function getPnpmPackages() {
  const pnpmWorkspaceYaml = readYaml('pnpm-workspace.yaml', monorepoRootDir)
  const pnpmPackages = pnpmWorkspaceYaml.packages
  // TO-DO/eventually: resolve globbing:
  // ```yaml
  // packages:
  //   - 'packages/*'
  //   - 'examples/*'
  // ```
  return pnpmPackages
}
function readYaml(filePathRelative: string, dir: string): Record<string, unknown> {
  const { fileContent } = readFile(filePathRelative, dir)
  const fileParsed: Record<string, unknown> = yaml.load(fileContent) as any
  return fileParsed
}
*/

async function publishCommitRelease(packageRootDir: string, packageName: string) {
  await npmPublish(packageRootDir, 'commit')
  await removeNpmTag(packageRootDir, 'commit', packageName)
}
async function npmPublish(dir: string, tag?: string) {
  logTitle('Pnpm publish')
  const env = getNpmFix()
  let cmd = 'pnpm publish --no-git-checks'
  if (tag) {
    cmd = `${cmd} --tag ${tag}`
  }
  await run(cmd, { cwd: dir, env })
}
async function removeNpmTag(dir: string, tag: string, packageName: string) {
  const env = getNpmFix()
  const cmd = `npm dist-tag rm ${packageName} ${tag}`
  const [command, ...args] = cmd.split(' ')
  try {
    // Pipe output (instead of inheriting it) so that a 403 error isn't shown
    await execa(command!, args, { cwd: dir, env, all: true })
  } catch (err) {
    const output = (err as execa.ExecaError).all ?? ''
    if (/\bE403\b|403 Forbidden/.test(output)) {
      // Since August 2026, npm rejects `$ npm dist-tag rm` with `403 Forbidden` when using an access token that bypasses 2FA
      // - https://github.blog/changelog/2026-07-31-restricting-npm-bypass-2fa-granular-access-tokens/
      // - Removing a tag requires an interactive 2FA session (e.g. `$ npm login`)
      // - There is no `$ npm publish` option to publish without a tag, hence why we publish with a tag and remove the tag afterwards
      // - We just log: the version is already published — a lingering tag is harmless (it merely points to the latest commit release)
      console.log(`(No permission to remove the npm tag ${pc.cyan(tag)}.)`)
    } else {
      logCommand(`$ ${cmd}`)
      throw err
    }
  }
}

// Fix for: (see https://github.com/yarnpkg/yarn/issues/2935#issuecomment-487020430)
// > npm ERR! need auth You need to authorize this machine using `npm adduser`
function getNpmFix() {
  return { ...process.env, npm_config_registry: undefined }
}

async function writeChangeLog(
  changeLogFilePath: string,
  hasMultiplePackages: boolean,
  packageRootDir: string,
  gitTagPrefix: GitTagPrefix,
  packageName: string,
) {
  const generator = new ConventionalChangelog()
    //
    .readPackage()
    .loadPreset('angular')
    .tags({
      prefix: gitTagPrefix,
    })

  generator.commits(
    // No `path` filter (CLI argument `--commit-path`): it would filter out the commits scoped to the package that don't
    // modify a file within its root directory, such as empty release commits (`fix(my-package): `). transformCommit()
    // below filters the commits instead.
    {},
    {
      // Skip revert commits.
      // - Modify revertPattern set by node_modules/conventional-changelog-angular/parserOpts.js to skip the default commit message upon `$ git revert`.
      revertPattern: /^revert:\s"?([\s\S]+?)"?\s*This reverts commit (\w*)\./i,
      // Include the commits marked as breaking with `!`, e.g. `feat!: some feature` (see ./utils/commitHeader.ts)
      headerPattern,
      breakingHeaderPattern,
    },
  )

  // With several packages: the commits that modify a file within the package's root directory
  const commitsOfPackageRootDir = hasMultiplePackages ? await getCommitsModifying(packageRootDir) : null

  generator.options({
    // Which commits the package's CHANGELOG.md includes:
    // - A commit with a scope (e.g. `fix(some-package): some commit`, or `fix(some-package,other-package): some commit`):
    //   only if the scope names the package.
    // - A commit without scope (e.g. `fix: some commit`), with several packages: only if it modifies a file within the
    //   package's root directory.
    transformCommit(commit, params) {
      assert(params!.package!.name === packageName)
      const { scope } = commit
      assert(scope === null || scope === undefined || typeof scope === 'string')
      if (scope) {
        if (!getScopePackageNames(scope).includes(packageName)) return null
      } else if (commitsOfPackageRootDir && !commitsOfPackageRootDir.has(commit.hash!)) {
        return null
      }
      return { ...commit, scope: null } as any as typeof commit
    },
  })

  let changeLogNewContent = ''
  for await (const chunk of generator.write()) {
    changeLogNewContent += chunk
  }
  if (changeLogNewContent) changeLogNewContent = changeLogNewContent.trim() + '\n\n\n\n'

  const changeLogFileWasEmpty = prependFile(changeLogFilePath, changeLogNewContent)
  /*
  // Usage examples:
  //  - pnpm exec conventional-changelog --preset angular
  //  - pnpm exec conventional-changelog --preset angular --infile CHANGELOG.md --same-file
  //  - pnpm exec conventional-changelog --preset angular --infile CHANGELOG.md --same-file --pkg ./path/to/pkg
  await run(
    [
      'pnpm',
      'exec',
      'conventional-changelog',
      '--preset',
      'angular',
      '--infile',
      changeLogFilePath,
      '--same-file',
      '--pkg',
      packageRootDir
    ],
    { dir: packageRootDir
  )
  */

  const isMissingChangeLog = !changeLogNewContent.includes('*') && !changeLogFileWasEmpty
  return { isMissingChangeLog }
}

async function getCommitsModifying(dir: string): Promise<Set<string>> {
  const stdout = await run__return(['git', 'log', '--format=%H', '--', dir])
  return new Set(stdout.split('\n').filter(Boolean))
}

function prependFile(filePath: string, str: string) {
  let content = ''
  try {
    content = fs.readFileSync(filePath, 'utf8')
  } catch {}
  const fileWasEmtpy = content.trim() === ''
  content = str + content
  content = content.trim() + '\n'
  fs.writeFileSync(filePath, content)
  return fileWasEmtpy
}

const changlogFileName = 'CHANGELOG.md'
function getChangelogPath(packageRootDir: string, monorepoRootDir: string, hasMultiplePackages: boolean) {
  assert(path.isAbsolute(packageRootDir))
  assert(path.isAbsolute(monorepoRootDir))
  const packageChangelogPath = path.join(packageRootDir, changlogFileName)
  const monorepoChangelogPath = path.join(monorepoRootDir, changlogFileName)
  const changeLogFilePath =
    hasMultiplePackages || fs.existsSync(packageChangelogPath) || !fs.existsSync(monorepoChangelogPath)
      ? packageChangelogPath
      : monorepoChangelogPath
  const changeLogFileAlreadyExisted = fs.existsSync(changeLogFilePath)
  return { changeLogFilePath, changeLogFileAlreadyExisted }
}

async function showPreview(packageJsonPath: string, changeLogFilePath: string, changeLogFileAlreadyExisted: boolean) {
  logTitle('Confirm changes')
  await logCmd('git status')
  await logDiff(changeLogFilePath, changeLogFileAlreadyExisted)
  await logDiff(packageJsonPath, true)

  return

  async function logDiff(filePath: string, fileAlreadyExists: boolean) {
    const cmdReal = fileAlreadyExists
      ? `git --no-pager diff ${filePath}`
      : // https://stackoverflow.com/questions/855767/can-i-use-git-diff-on-untracked-files#comment35922182_856118
        `git --no-pager diff --no-index -- /dev/null ${filePath}`
    await logCmd(`git diff ${filePath}`, cmdReal, true)
  }

  async function logCmd(cmd: string, cmdReal?: string, swallowError?: boolean) {
    cmdReal ??= cmd
    logCommand(`$ ${cmd}`)
    await run(cmdReal, { swallowError })
    console.log()
  }
}

/** Resolves upon <ENTER>. Otherwise (any other answer such as `n`, <CTRL-C>, or the end of stdin): reverts the changes and exits. */
async function confirmRelease(): Promise<void> {
  if (await askConfirmation(pc.blue(pc.bold('Press <ENTER> to confirm release, or <CTRL-C> to abort.')))) return
  console.log(pc.red(pc.bold('Release aborted.')))
  // Exits
  await clean(null)
}

async function makeGitCommit(monorepoRootDir: string, gitTag: GitTag) {
  logTitle('Git commit')
  await run('git add .', { cwd: monorepoRootDir })
  await run(['git', 'commit', '-am', `release: ${gitTag}`])
}
async function makeGitTag(gitTag: GitTag) {
  await run(`git tag ${gitTag}`)
  cleanTag = gitTag
}
function getGitTag(versionNew: string, gitTagPrefix: GitTagPrefix): GitTag {
  const gitTag = `${gitTagPrefix}${versionNew}` as const
  return gitTag
}
async function gitPush(gitTag: GitTag) {
  logTitle('Git push')
  // - Push the release commit and its tag atomically: with the GitHub Actions, the tag triggers the publish to npm
  //   (release-npm.yml), and the release commit triggers the sync of the GitHub Releases (release-github.yml), which refuses
  //   to create the latest release if its tag isn't pushed yet.
  // - Only push this one tag: GitHub doesn't trigger any workflow when more than three tags are pushed at once.
  await run(['git', 'push', '--atomic', 'origin', 'HEAD', `refs/tags/${gitTag}`])
}
async function build(cwd?: string) {
  logTitle(`Build ${logDetail('$ pnpm run build')}`)
  await run('pnpm run build', { cwd })
}

async function getVersion(
  packageRootDir: string,
  releaseTarget: ReleaseTarget,
  commitHashBegin: string,
): Promise<{ versionNew: string; versionOld: string; isCommitRelease: boolean }> {
  const packageJson = require(`${packageRootDir}/package.json`) as PackageJson
  const versionOld = packageJson.version
  assert(versionOld)
  let isCommitRelease = false
  let versionNew: string
  if (releaseTarget === 'commit') {
    versionNew = getCommitReleaseVersion(versionOld, commitHashBegin)
    isCommitRelease = true
  } else if (releaseTarget === 'patch' || releaseTarget === 'minor' || releaseTarget === 'major') {
    versionNew = semver.inc(versionOld, releaseTarget) as string
  } else {
    assert(releaseTarget.startsWith('v'))
    versionNew = releaseTarget.slice(1)
  }
  return { versionNew, versionOld, isCommitRelease }
}
/** `1.2.3` => `1.2.3-commit-1234567`: a pre-release version, so that semver ranges such as `^1.2.3` never match it */
function getCommitReleaseVersion(version: string, commitHash: string): string {
  // Align with GitHub: GitHub (always?) picks the first 7 characters.
  return `${version}-commit-${commitHash.slice(0, 7)}`
}
async function updateVersionMacro(versionOld: string, versionNew: string, filesPackage: Files) {
  filesPackage
    .filter((f) => f.filePathAbsolute.endsWith(`/PROJECT_VERSION.ts`))
    .forEach(({ filePathAbsolute }) => {
      assert(path.isAbsolute(filePathAbsolute))
      const getCodeSnippet = (version: string) => `const PROJECT_VERSION = '${version}'`
      const codeSnippetOld = getCodeSnippet(versionOld)
      const codeSnippetNew = getCodeSnippet(versionNew)
      const contentOld = fs.readFileSync(filePathAbsolute, 'utf8')
      assertUsage(
        contentOld.includes(codeSnippetOld),
        [
          `${filePathAbsolute} is expected to contain ${pc.code(codeSnippetOld)} —`,
          `make sure it contains this string, or rename the file.`,
        ].join(' '),
      )
      /*
      if (!contentOld.includes(codeSnippetOld)) {
        assert(DEV_MODE)
        return
      }
      */
      const contentNew = contentOld.replace(codeSnippetOld, codeSnippetNew)
      assert(versionOld !== versionNew)
      assert(contentNew !== contentOld)
      fs.writeFileSync(filePathAbsolute, contentNew)
    })
}
function updatePackageJsonVersion(packageRootDir: string, versionNew: string) {
  modifyPackageJson(`${packageRootDir}/package.json`, (pkg) => {
    pkg.version = versionNew
  })
}
function updateCompanionOptionalDependencies(
  packageRootDir: string,
  versionOld: string,
  versionNew: string,
  managedPackageNames: ReadonlySet<string>,
) {
  const { packageJson, packageJsonPath } = getPackageJson(packageRootDir)
  if (!packageJson.optionalDependencies) return
  let hasChanged = false
  for (const [depName, depVersion] of Object.entries(packageJson.optionalDependencies)) {
    if (depVersion === versionOld && isPlatformPackageName(depName) && !managedPackageNames.has(depName)) {
      packageJson.optionalDependencies[depName] = versionNew
      hasChanged = true
    }
  }
  if (hasChanged) writePackageJson(packageJsonPath, packageJson)
}

function getFilesMonorepoPackageJson(filesMonorepo: Files): Files {
  const filesMonorepoPackageJson = filesMonorepo.filter((f) => f.filePathAbsolute.endsWith('/package.json'))
  return filesMonorepoPackageJson
}

/** @param unpublishedPackageName The released package, if it isn't on npm yet (the GitHub Action publishes it after the push) */
async function bumpPnpmLockFile(monorepoRootDir: string, unpublishedPackageName: string | null) {
  logTitle('Bump pnpm-lock.yaml')
  try {
    await run(
      [
        'pnpm install',
        // Only update pnpm-lock.yaml (which is what we commit) and leave node_modules untouched:
        // - A full `$ pnpm install` may show an interactive prompt (e.g. `The modules directory at "..." will be removed and reinstalled from scratch. Proceed?`) which stalls the release right after the npm package was published.
        // - There is no pnpm setting to skip that prompt (`--force` skips it but it also forces a full reinstall).
        // - `--lockfile-only` skips the node_modules validation altogether, and it's also faster (nothing is downloaded, no lifecycle script is run).
        '--lockfile-only',
      ].join(' '),
      { cwd: monorepoRootDir, timeout: 10 * 60 * 1000 },
    )
  } catch (err) {
    if (unpublishedPackageName) {
      console.log(
        pc.yellow(
          `Hint: the new version of ${unpublishedPackageName} isn't on npm yet (the GitHub Action publishes it after the release is pushed), so the packages of the monorepo that depend on ${unpublishedPackageName} must get it from the workspace (with the ${pc.bold(
            'workspace:',
          )} protocol, or with the pnpm setting ${pc.bold('link-workspace-packages')}).`,
        ),
      )
    }
    throw err
  }
}

type Files = {
  filePathRelative: string
  filePathAbsolute: string
}[]
async function getFilesInsideDir(dir: string): Promise<Files> {
  const stdout = await run__return('git ls-files', dir)
  let filesPathRelative = stdout.split(/\s/)
  const files = filesPathRelative.map((filePathRelative) => {
    assert(!filePathRelative.startsWith('/'))
    assert(!filePathRelative.includes('\\'))
    const filePathAbsolute = path.posix.join(dir, filePathRelative)
    assert(!filePathAbsolute.includes('\\'))
    return {
      filePathRelative,
      filePathAbsolute,
    }
  })
  return files
}

async function revertChanges() {
  // The value of `cleanEnabled` is the commit hash before we applied changes.
  assert(typeof cleanEnabled === 'string')
  const commitHashBegin = cleanEnabled
  const commitHashNow = await getCommitHash('HEAD')

  const hasUncommittedChanges = await repoHasUncommittedChanges()
  if (!hasUncommittedChanges && commitHashBegin === commitHashNow) return
  logTitle('Revert changes')

  if (hasUncommittedChanges) {
    await run(`git add ${cleanRootDir}`)
    await run(['git', 'commit', '-am', 'reverted release commit'])
  }

  if (cleanTag) {
    assert(typeof cleanTag === 'string')
    const gitTag: GitTag = cleanTag
    await run(`git tag -d ${gitTag}`)
  }

  await run(`git reset --hard ${commitHashBegin}`)
}

async function updateDependencies(packageName: string, versionNew: string, versionOld: string, filesMonorepo: Files) {
  filesMonorepo
    .filter((f) => f.filePathAbsolute.endsWith('package.json'))
    .forEach(({ filePathAbsolute }) => {
      modifyPackageJson(filePathAbsolute, (packageJson) => {
        let hasChanged = false
        ;(['dependencies', 'devDependencies'] as const).forEach((deps) => {
          const version = packageJson[deps]?.[packageName]
          if (!version) {
            return
          }
          hasChanged = true
          const hasRange = version.startsWith('^')
          const versionOld_range = !hasRange ? versionOld : `^${versionOld}`
          const versionNew_range = !hasRange ? versionNew : `^${versionNew}`
          if (!version.startsWith('link:') && !version.startsWith('workspace:')) {
            try {
              assert.strictEqual(version, versionOld_range)
            } catch (err) {
              assertUsage(false, `Wrong ${packageName} version in ${filePathAbsolute} — ${(err as Error).message}`)
            }
            packageJson[deps]![packageName] = versionNew_range
          }
        })
        if (!hasChanged) {
          return 'SKIP'
        }
      })
    })
}

function modifyPackageJson(pkgPath: string, updater: (pkg: PackageJson) => void | 'SKIP') {
  const pkg = require(pkgPath) as PackageJson
  const skip = updater(pkg)
  if (skip === 'SKIP') {
    return
  }
  writePackageJson(pkgPath, pkg)
}

function writePackageJson(pkgPath: string, pkg: object) {
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
}

async function abortIfUncommitedChanges(monorepoRootDir: string) {
  if (await repoHasUncommittedChanges()) {
    throw new Error(
      pc.red(
        pc.bold(
          `Release aborted, because the Git repository (${monorepoRootDir}) has uncommitted changes. Commit all changes before releasing a new version.`,
        ),
      ),
    )
  }
}
async function repoHasUncommittedChanges() {
  const stdout = await run__return(`git status --porcelain`)
  const hasUncommittedChanges = stdout !== ''
  return hasUncommittedChanges
}

async function abortIfNotLatestMainCommit() {
  // Branch is main
  {
    const stdout = await getBranchName()
    const branch = stdout.trim()
    if (branch !== DEFAULT_BRANCH) {
      throw new Error(
        pc.red(
          pc.bold(
            [
              `Release aborted, because the current branch is ${pc.cyan(branch)}`,
              `but it should be ${pc.cyan(DEFAULT_BRANCH)} instead.`,
              `Make sure the current branch is ${pc.cyan(DEFAULT_BRANCH)},`,
              `or use ${pc.cyan('--force')} to skip this check.`,
            ].join(' '),
          ),
        ),
      )
    }
  }

  // HEAD is origin/main
  {
    await runCommand('git fetch', {
      // When `$ git fetch` fetches something, it prints information to stderr instead of stdout (I don't know why).
      // An alternative would to use the --quiet argument.
      // https://stackoverflow.com/questions/57016157/how-to-stop-git-from-writing-non-errors-to-stderr
      swallowError: true,
    })

    const commitHash = await getCommitHash('HEAD')
    const commitHashOriginMain = await getCommitHash(`origin/${DEFAULT_BRANCH}`)
    if (commitHashOriginMain !== commitHash) {
      throw new Error(
        pc.red(
          pc.bold(
            [
              `Release aborted, because ${pc.cyan('HEAD')}`,
              `isn't up-to-date with ${pc.cyan(`origin/${DEFAULT_BRANCH}`)}.`,
              `Make sure to push/pull all changes, or use ${pc.cyan('--force')} to skip this check.`,
            ].join(' '),
          ),
        ),
      )
    } else {
      const stdout = await run__return(`git status`)
      // Is this assert() too sensitive? Do we really need it? Should we remove it?
      assert(
        stdout.trim() ===
          `On branch ${DEFAULT_BRANCH}
Your branch is up to date with 'origin/${DEFAULT_BRANCH}'.

nothing to commit, working tree clean`,
      )
    }
  }
}

async function getCommitHash(commit: 'HEAD' | `origin/${typeof DEFAULT_BRANCH}`) {
  const commitHash = (await run__return(`git rev-parse ${commit}`)).trim()
  assert(commitHash)
  return commitHash
}

async function getBranchName() {
  // https://stackoverflow.com/questions/1417957/show-just-the-current-branch-in-git/1418022#1418022
  const branchName = (await run__return('git rev-parse --abbrev-ref HEAD')).trim()
  return branchName
}

function isSamePath(p1: string, p2: string) {
  assert(path.isAbsolute(p1))
  assert(path.isAbsolute(p2))
  p1 = path.normalize(p1)
  p2 = path.normalize(p2)
  assert(!p1.includes('\\'))
  assert(!p2.includes('\\'))
  assert(p1.startsWith('/'))
  assert(p2.startsWith('/'))
  assert(!p1.endsWith('/'))
  assert(!p2.endsWith('/'))
  return p1 === p2
}

const gitCmdMonorepoRootDir = 'git rev-parse --show-toplevel'
async function getMonorepoRootDir() {
  const monorepoRootDir = (await run__return(gitCmdMonorepoRootDir)).trim()
  cleanRootDir = monorepoRootDir
  return monorepoRootDir
}

function logAnalysis(
  monorepoInfo: MonorepoInfo,
  monorepoRootDir: string,
  packageRootDir: string,
  npmWorkflow: NpmReleaseWorkflow | null,
) {
  logTitle('Analysis result', true)
  console.log(`Package root directory: ${pc.bold(packageRootDir)} ${logDetail('process.cwd()')}`)
  console.log(
    `Publish to npm: ${
      npmWorkflow
        ? `GitHub Action ${pc.bold(npmWorkflow.fileName)} ${logDetail(npmWorkflow.filePath)}`
        : `locally ${logDetail('$ pnpm publish')}`
    }`,
  )
  const isMonorepo = !isSamePath(packageRootDir, monorepoRootDir) || monorepoInfo.hasMultiplePackages
  console.log(`Monorepo: ${logBoolean(isMonorepo)}`)
  if (isMonorepo) {
    console.log(`Monorepo root directory: ${pc.bold(monorepoRootDir)} ${logDetail(`$ ${gitCmdMonorepoRootDir}`)}`)
    console.log(`Has multiple packges: ${logBoolean(monorepoInfo.hasMultiplePackages)}`)
    console.log('Packages:')
    monorepoInfo.monorepoPackages.forEach((monorepoPkg) => {
      let line = `- ${pc.bold(monorepoPkg.packageName)} (${monorepoPkg.packageRootDirRelative})`
      if (monorepoPkg.isCurrentPackage) line = pc.cyan(line)
      console.log(line)
    })
  }
}

let cleanRootDir = process.cwd()
let cleanEnabled: false | string = false
let isCleaning = false
let cleanTag: false | GitTag = false
async function clean(err: unknown) {
  if (err) {
    logTitle('Error')
    console.error(err)
  }
  if (cleanEnabled && !isCleaning) {
    isCleaning = true
    // No guarentee that Node.js awaits this async function.
    // https://stackoverflow.com/questions/40574218/how-to-perform-an-async-operation-on-exit
    await revertChanges()
  }
  process.exit(1)
}

type MonorepoInfo = ReturnType<typeof analyzeMonorepo>
function analyzeMonorepo(filesMonorepo: Files, packageRootDir: string, packageName: string) {
  const monorepoPackages = getReleaseMePackages(filesMonorepo).map((pkg) => ({
    ...pkg,
    isCurrentPackage: isSamePath(packageRootDir, pkg.packageRootDir),
  }))
  const currentPackages = monorepoPackages.filter((pkg) => pkg.isCurrentPackage)
  const packageJsonPath = path.join(packageRootDir, 'package.json')
  assertUsage(
    currentPackages.length === 1,
    `${pc.cyan(packageName)} isn't enabled for ${pc.cyan(
      thisPackageName,
    )} — add a script that runs release-me to ${packageJsonPath} (e.g. ${pc.bold(
      '"release": "release-me patch"',
    )}), see ${pc.underline(readmeGetStarted)}`,
  )
  assert(currentPackages[0]!.packageName === packageName)
  return {
    hasMultiplePackages: monorepoPackages.length > 1,
    monorepoPackages,
  }
}

/** release-me must be installed at the root (e.g. the GitHub Action runs it from there): in the devDependencies (or the dependencies) of the root package.json */
function assertInstalledAtRoot(
  monorepoRootDir: string,
  /** `$ pnpm exec release-me init` adds it to the devDependencies (see getInstallSteps()): only the root package.json is required */
  { isInit = false }: { isInit?: boolean } = {},
) {
  const packageJsonPath = path.join(monorepoRootDir, 'package.json')
  const packageJson = fs.existsSync(packageJsonPath) ? getPackageJson(monorepoRootDir).packageJson : null
  const isInstalled =
    !!packageJson &&
    (isInit || !!packageJson.devDependencies?.[thisPackageName] || !!packageJson.dependencies?.[thisPackageName])
  assertUsage(
    isInstalled,
    `${pc.cyan(thisPackageName)} should be installed at the root: add it to the devDependencies of ${packageJsonPath}.`,
  )
}

type ReleaseMePackage = ReturnType<typeof getReleaseMePackages>[number]
/**
 * The packages that release-me releases: the ones with a script that runs release-me (e.g. `"release": "release-me patch"`).
 * If no package has such script: the root package (e.g. a repository with a single package, released with `$ pnpm exec release-me patch`).
 */
function getReleaseMePackages(
  filesMonorepo: Files,
  /** `$ pnpm exec release-me init` asks the user what to do with them (see resolvePrivatePackages()) */
  { allowPrivate = false }: { allowPrivate?: boolean } = {},
) {
  const packages: {
    packageName: string
    packageRootDir: string
    packageRootDirRelative: string
    /** It has a script that runs release-me but it's private (only with `allowPrivate`) */
    isPrivate?: true
  }[] = []
  let rootPackage: (typeof packages)[number] | null = null
  for (const { filePathAbsolute, filePathRelative } of getFilesMonorepoPackageJson(filesMonorepo)) {
    const packageRootDir = path.dirname(filePathAbsolute)
    const { packageJson, packageJsonPath } = getPackageJson(packageRootDir)
    const packageRootDirRelative = path.dirname(filePathRelative)
    if (hasReleaseScript(packageJson)) {
      // A script that runs release-me means the package is released: it must be releasable
      const seeReadme = `see ${pc.underline(readmeGetStarted)}`
      assertUsage(
        packageJson.name,
        `${packageJsonPath} has a script that runs release-me but no name — add a name, or remove the script, ${seeReadme}`,
      )
      assertUsage(allowPrivate || !packageJson.private, getPrivatePackageError(packageJson.name))
      packages.push({
        packageName: packageJson.name,
        packageRootDir,
        packageRootDirRelative,
        ...(packageJson.private ? { isPrivate: true as const } : {}),
      })
    } else if (packageRootDirRelative === '.' && packageJson.name && !packageJson.private) {
      rootPackage = { packageName: packageJson.name, packageRootDir, packageRootDirRelative }
    }
  }
  if (packages.length === 0 && rootPackage) packages.push(rootPackage)
  assertUsage(packages.length > 0, noPackageToReleaseError)
  return packages
}
const noPackageToReleaseError = `No package to release — add a script that runs release-me to the package.json of each package to release (e.g. ${pc.bold(
  '"release": "release-me patch"',
)}), see ${pc.underline(readmeGetStarted)}`
function getPrivatePackageError(packageName: string): string {
  return `${pc.cyan(
    packageName,
  )} has a script that runs release-me but it's private — make it public (remove package.json#private), or remove the script, see ${pc.underline(
    readmeGetStarted,
  )}`
}
/** Whether one of the scripts runs release-me, e.g. `"release": "release-me patch"` */
function hasReleaseScript(packageJson: PackageJson): boolean {
  return Object.values(packageJson.scripts ?? {}).some(isReleaseScript)
}
function isReleaseScript(script: unknown): boolean {
  return typeof script === 'string' && script.split(/[\s;&|()]+/).includes('release-me')
}

function logBoolean(bool: boolean): 'yes' | 'no' {
  return pc.bold(bool ? 'yes' : 'no')
}
