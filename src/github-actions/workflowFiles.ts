export { getGitHubReleaseWorkflow }
export { getNpmReleaseWorkflow }
export { getWorkflowFilesToInit }
export { isWorkflowFileUpToDate }
export { publishesViaGitHubAction }
export { releaseGitHubWorkflowFile }
export { releaseNpmWorkflowFile }
export { updateWorkflowFilesForCommitRelease }
export { updateWorkflowFilesForStableRelease }
export { writeWorkflowFiles }
export type { NpmReleaseWorkflow }
export type { WorkflowFile }
export type { WorkflowFileOptions }
export type { WorkflowFileRef }
export type { WriteResult }

// The GitHub Actions of release-me, see https://github.com/brillout/release-me#github-action-npm-release, https://github.com/brillout/release-me#github-action-github-release, and https://github.com/brillout/release-me#github-action-release-lint
// - .github/workflows/release-npm.yml publishes to npm.
// - .github/workflows/release-github.yml keeps GitHub Releases in sync with CHANGELOG.md.
// - .github/workflows/release-lint.yml checks that the title of PRs adds the right CHANGELOG.md entries.
// They're copies of release-me's own workflow files (shipped in the npm package): `$ pnpm exec release-me init` creates and updates them.
// A repository sets up all or only some of them (`$ pnpm exec release-me init --npm`, `--github`, or `--lint`).
// If the ones it sets up aren't copies of the installed release-me's (e.g. after upgrading release-me), releases update and commit them (stable releases also push the commit), except commit releases on a branch other than main, which abort.

import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import assert from 'assert'
import pc from '@brillout/picocolors'

import { initCommand } from './commands.ts'
import { logTitle, run } from '../utils.ts'
import { DEFAULT_BRANCH, getCurrentBranch } from './utils/git.ts'

type WorkflowFile = {
  fileName: string
  filePath: string
  /** The option of `$ pnpm exec release-me init` that sets it up */
  option: 'npm' | 'github' | 'lint'
  /** The command the workflow runs, which tells release-me's workflow file apart from a file of the same name that has nothing to do with release-me */
  command: string
  /** Why the workflow file is outdated, and how to fix it */
  outdated: string
  /** Only for repositories with several packages: `$ pnpm exec release-me init` doesn't set it up in a repository with a single package */
  monorepoOnly: boolean
}
function getWorkflowFile(
  fileName: string,
  option: WorkflowFile['option'],
  command: string,
  { monorepoOnly = false }: { monorepoOnly?: boolean } = {},
): WorkflowFile {
  const filePath = getWorkflowFilePath(fileName)
  // `$ pnpm install` first: if node_modules/ has an older release-me than the lockfile (e.g. after `$ git pull`), `$ pnpm exec release-me init` would downgrade the workflow file
  const outdated = `${filePath} doesn't match the installed release-me's (e.g. after upgrading release-me, or if it was modified): run ${pc.bold(
    '$ pnpm install',
  )} and ${pc.bold(initCommand)}, then push the commit it makes (if any).`
  return { fileName, filePath, option, command, outdated, monorepoOnly }
}
function getWorkflowFilePath(fileName: string) {
  return `.github/workflows/${fileName}`
}
const releaseNpmWorkflowFile = getWorkflowFile('release-npm.yml', 'npm', 'pnpm exec release-me workflow-release-npm')
const releaseGitHubWorkflowFile = getWorkflowFile(
  'release-github.yml',
  'github',
  'pnpm exec release-me generate-github-releases',
)
const releaseLintWorkflowFile = getWorkflowFile(
  'release-lint.yml',
  'lint',
  'pnpm exec release-me workflow-release-lint',
  // With a single package, a commit without scope can only add an entry to its CHANGELOG.md
  { monorepoOnly: true },
)
const workflowFiles = [releaseNpmWorkflowFile, releaseGitHubWorkflowFile, releaseLintWorkflowFile]

const thisPackageRootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..')

type WorkflowFileRef = Pick<WorkflowFile, 'fileName' | 'filePath'>
type NpmReleaseWorkflow = WorkflowFileRef & { isManaged: boolean }

/**
 * The GitHub Action that runs `workflowFile.command`: its managed default file, or a single custom
 * `.github/workflows/*.{yml,yaml}` workflow containing that command.
 */
function getResolvedWorkflow(monorepoRootDir: string, workflowFile: WorkflowFile): NpmReleaseWorkflow | null {
  if (isReleaseMeWorkflowFile(readWorkflowFile(monorepoRootDir, workflowFile), workflowFile)) {
    return {
      fileName: workflowFile.fileName,
      filePath: workflowFile.filePath,
      isManaged: true,
    }
  }
  const workflowsDir = path.join(monorepoRootDir, '.github/workflows')
  let fileNames: string[]
  try {
    fileNames = fs.readdirSync(workflowsDir)
  } catch {
    return null
  }
  const matches = fileNames
    .filter((fileName) => fileName.endsWith('.yml') || fileName.endsWith('.yaml'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .filter((fileName) => isReleaseMeWorkflowFile(readFile(path.join(workflowsDir, fileName)), workflowFile))
  if (matches.length > 1) {
    const filePaths = matches.map((fileName) => getWorkflowFilePath(fileName)).join(', ')
    throw new Error(
      pc.red(pc.bold(`Multiple GitHub Actions run ${workflowFile.command}: ${filePaths}. Keep only one.`)),
    )
  }
  const [fileName] = matches
  if (!fileName) return null
  return { fileName, filePath: getWorkflowFilePath(fileName), isManaged: false }
}

/**
 * The GitHub Action that publishes to npm: `.github/workflows/release-npm.yml` (managed by `release-me init`), or a
 * single custom `.github/workflows/*.{yml,yaml}` workflow that runs `pnpm exec release-me workflow-release-npm`.
 */
function getNpmReleaseWorkflow(monorepoRootDir: string): NpmReleaseWorkflow | null {
  return getResolvedWorkflow(monorepoRootDir, releaseNpmWorkflowFile)
}

/**
 * The GitHub Action that syncs GitHub Releases: `.github/workflows/release-github.yml` (managed by `release-me init`),
 * or a single custom `.github/workflows/*.{yml,yaml}` workflow that runs `pnpm exec release-me generate-github-releases`.
 */
function getGitHubReleaseWorkflow(monorepoRootDir: string): NpmReleaseWorkflow | null {
  return getResolvedWorkflow(monorepoRootDir, releaseGitHubWorkflowFile)
}

/** Whether the repository publishes to npm via a GitHub Action (instead of locally) */
function publishesViaGitHubAction(monorepoRootDir: string): boolean {
  return getNpmReleaseWorkflow(monorepoRootDir) !== null
}

/** The workflow files that the repository sets up and that aren't copies of the installed release-me's (e.g. after upgrading release-me) */
function getWorkflowFilesOutdated(monorepoRootDir: string): WorkflowFile[] {
  return getWorkflowFilesSetUp(monorepoRootDir).filter(
    (workflowFile) => !isWorkflowFileUpToDate(monorepoRootDir, workflowFile),
  )
}
function abortOutdated(workflowFile: WorkflowFile): never {
  throw new Error(pc.red(pc.bold(`Release aborted, because ${workflowFile.outdated}`)))
}

function abortIfWorkflowFilesOutdated(monorepoRootDir: string) {
  const [outdated] = getWorkflowFilesOutdated(monorepoRootDir)
  if (outdated) abortOutdated(outdated)
}

/**
 * Updates and commits the outdated workflow files. The Git repository mustn't have uncommitted changes.
 * @returns Whether it committed an update
 */
async function updateWorkflowFiles(monorepoRootDir: string): Promise<boolean> {
  const outdated = getWorkflowFilesOutdated(monorepoRootDir)
  if (outdated.length === 0) return false
  abortIfLockfileMismatch(monorepoRootDir)
  logTitle('Update GitHub Action')
  for (const { workflowFile } of writeWorkflowFiles(monorepoRootDir, outdated)) {
    console.log(`Updated ${pc.bold(workflowFile.filePath)}`)
  }
  const commitMessage = 'release-me: update GitHub Action'
  const filePaths = outdated.map(({ filePath }) => filePath)
  // Only commit these files (`$ git commit -- <file>` ignores other staged changes)
  await run(['git', 'commit', '--quiet', '-m', commitMessage, '--', ...filePaths], { cwd: monorepoRootDir })
  console.log(`Committed ${pc.dim(`(${commitMessage})`)}`)
  return true
}

/**
 * A stable release is on main and up-to-date with origin/main (see abortIfNotLatestMainCommit(), unless --force): it
 * pushes the commit that updates the workflow files along with the release commit. The Git repository mustn't have
 * uncommitted changes.
 */
async function updateWorkflowFilesForStableRelease(monorepoRootDir: string) {
  await updateWorkflowFiles(monorepoRootDir)
}

/**
 * A commit release can be on any branch and its commit doesn't have to be pushed: it commits the update of the workflow
 * files only on main, and doesn't push it. The Git repository mustn't have uncommitted changes.
 */
async function updateWorkflowFilesForCommitRelease(monorepoRootDir: string) {
  if ((await getCurrentBranch(monorepoRootDir)) !== DEFAULT_BRANCH) {
    abortIfWorkflowFilesOutdated(monorepoRootDir)
    return
  }
  if (!(await updateWorkflowFiles(monorepoRootDir))) return
  // A commit release that publishes locally doesn't need its commit to be on GitHub
  if (!publishesViaGitHubAction(monorepoRootDir)) return
  throw new Error(
    pc.red(
      pc.bold(
        `Release aborted, because release-me committed the update of the outdated workflow files (see above), and the GitHub Action can only release commits that are on GitHub: run ${pc.bold(
          '$ git push',
        )}, then release again.`,
      ),
    ),
  )
}

/**
 * Aborts if node_modules/ has another release-me than pnpm-lock.yaml (e.g. after `$ git pull` without `$ pnpm install`):
 * updating the workflow files would downgrade them, and the GitHub Action (which installs pnpm-lock.yaml's release-me) would fail.
 */
function abortIfLockfileMismatch(monorepoRootDir: string) {
  const lockfile = readFile(path.join(monorepoRootDir, 'pnpm-lock.yaml'))
  if (lockfile === null) return
  const { name, version } = JSON.parse(readFile(path.join(thisPackageRootDir, 'package.json'))!) as {
    name: string
    version: string
  }
  // `@brillout/release-me@0.5.11` (or `/@brillout/release-me/0.5.11` in older lockfiles). None if it's linked (e.g. `link:` while developing release-me).
  const pattern = new RegExp(`${name}[@/](\\d[^\\s'"():_]*)`, 'g')
  const lockfileVersions = new Set(Array.from(lockfile.matchAll(pattern), (match) => match[1]))
  if (lockfileVersions.size === 0 || lockfileVersions.has(version)) return
  throw new Error(
    pc.red(
      pc.bold(
        `Release aborted, because the installed release-me (${version}) isn't the one of pnpm-lock.yaml (${[
          ...lockfileVersions,
        ].join(', ')}): run ${pc.bold('$ pnpm install')}, then release again.`,
      ),
    ),
  )
}

/** The workflow files of release-me that the repository has */
function getWorkflowFilesSetUp(monorepoRootDir: string): WorkflowFile[] {
  return workflowFiles.filter((workflowFile) =>
    isReleaseMeWorkflowFile(readWorkflowFile(monorepoRootDir, workflowFile), workflowFile),
  )
}

type WorkflowFileOptions = Partial<Record<WorkflowFile['option'], boolean>>
/**
 * The workflow files that `$ pnpm exec release-me init` creates or updates:
 * - the ones of the options (`--npm`, `--github`, `--lint`), or else
 * - the ones that the repository already has (so that re-running `init`, e.g. after upgrading release-me, doesn't add one), or else
 * - all of them.
 * Except the ones only for monorepos (see `monorepoOnly`) if the repository has a single package (unless they're already
 * set up): `skipped` lists the ones of the options that it skips.
 */
function getWorkflowFilesToInit(
  monorepoRootDir: string,
  options: WorkflowFileOptions,
  hasMultiplePackages: boolean,
): { workflowFilesToInit: WorkflowFile[]; skipped: WorkflowFile[] } {
  const workflowFilesSetUp = getWorkflowFilesSetUp(monorepoRootDir)
  const isSkipped = (workflowFile: WorkflowFile) =>
    workflowFile.monorepoOnly && !hasMultiplePackages && !workflowFilesSetUp.includes(workflowFile)
  const selected = workflowFiles.filter((workflowFile) => options[workflowFile.option])
  if (selected.length > 0) {
    return { workflowFilesToInit: selected.filter((w) => !isSkipped(w)), skipped: selected.filter(isSkipped) }
  }
  if (workflowFilesSetUp.length > 0) return { workflowFilesToInit: workflowFilesSetUp, skipped: [] }
  const hasCustomNpmWorkflow = getNpmReleaseWorkflow(monorepoRootDir)?.isManaged === false
  const hasCustomGitHubWorkflow = getGitHubReleaseWorkflow(monorepoRootDir)?.isManaged === false
  return {
    workflowFilesToInit: workflowFiles.filter(
      (w) =>
        !isSkipped(w) &&
        !(hasCustomNpmWorkflow && w === releaseNpmWorkflowFile) &&
        !(hasCustomGitHubWorkflow && w === releaseGitHubWorkflowFile),
    ),
    skipped: [],
  }
}

function isWorkflowFileUpToDate(monorepoRootDir: string, workflowFile: WorkflowFile): boolean {
  return readWorkflowFile(monorepoRootDir, workflowFile) === getWorkflowFileExpected(workflowFile)
}

type WriteResult = { workflowFile: WorkflowFile; status: 'created' | 'updated' | 'up-to-date' }
/** Create or update the workflow files `workflowFilesToWrite` */
function writeWorkflowFiles(monorepoRootDir: string, workflowFilesToWrite: WorkflowFile[]): WriteResult[] {
  // Check all files before writing any
  const writes = workflowFilesToWrite.map((workflowFile) => {
    const content = readWorkflowFile(monorepoRootDir, workflowFile)
    const filePath = path.join(monorepoRootDir, workflowFile.filePath)
    if (content !== null && !isReleaseMeWorkflowFile(content, workflowFile)) {
      // Don't overwrite a file that has nothing to do with release-me
      throw new Error(
        pc.red(
          pc.bold(
            `${filePath} already exists and it isn't release-me's: rename or remove it, then re-run ${pc.bold(
              initCommand,
            )}.`,
          ),
        ),
      )
    }
    return { workflowFile, filePath, content }
  })
  return writes.map(({ workflowFile, filePath, content }) => {
    const contentExpected = getWorkflowFileExpected(workflowFile)
    if (content !== contentExpected) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, contentExpected)
    }
    const status = content === contentExpected ? 'up-to-date' : content === null ? 'created' : 'updated'
    return { workflowFile, status }
  })
}

/** The workflow file of the installed release-me */
function getWorkflowFileExpected(workflowFile: WorkflowFile): string {
  const content = readFile(path.join(thisPackageRootDir, workflowFile.filePath))
  assert(content && isReleaseMeWorkflowFile(content, workflowFile))
  return content
}

function readWorkflowFile(monorepoRootDir: string, workflowFile: WorkflowFile): string | null {
  return readFile(path.join(monorepoRootDir, workflowFile.filePath))
}
function readFile(filePath: string): string | null {
  try {
    // Git may check out the file with CRLF line endings (Windows)
    return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n')
  } catch {
    return null
  }
}

function isReleaseMeWorkflowFile(content: string | null, workflowFile: WorkflowFile): content is string {
  return content !== null && content.includes(workflowFile.command)
}
