export { getGitHubReleaseWorkflow }
export { getNpmReleaseWorkflow }
export { getWorkflowFilesToInit }
export { hasDryRunGitHubReleaseWorkflow }
export { hasWorkflowDispatch }
export { isWorkflowFileUpToDate }
export { publishesViaGitHubAction }
export { releaseGitHubWorkflowFile }
export { releaseNpmWorkflowFile }
export { updateWorkflowFilesForCommitRelease }
export { updateWorkflowFilesForStableRelease }
export { workflowFileAlwaysUsesExtraPackages }
export { workflowFileHasExtraPackages }
export { workflowFileRunsNpmRelease }
export { writeWorkflowFiles }
export type { ResolvedWorkflow }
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

type WorkflowFileRef = Pick<WorkflowFile, 'fileName' | 'filePath'> & {
  /** GitHub Actions job `environment` name, or `'dynamic'` when defined via an expression (`${{ ... }}`) */
  environment?: string | 'dynamic'
}
type ResolvedWorkflow = WorkflowFileRef & { isManaged: boolean }

// Managed default takes precedence over a single custom `.github/workflows/*.{yml,yaml}` running `workflowFile.command`.
function getResolvedWorkflow(monorepoRootDir: string, workflowFile: WorkflowFile): ResolvedWorkflow | null {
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
    .sort()
    .map((fileName) => ({
      fileName,
      matchingJobs: findMatchingJobs(readFile(path.join(workflowsDir, fileName)), workflowFile),
    }))
    .filter(({ matchingJobs }) => matchingJobs.length > 0)
  if (matches.length > 1) {
    const filePaths = matches.map(({ fileName }) => getWorkflowFilePath(fileName)).join(', ')
    throw new Error(
      pc.red(pc.bold(`Multiple GitHub Actions run ${workflowFile.command}: ${filePaths}. Keep only one.`)),
    )
  }
  const [match] = matches
  if (!match) return null
  const environment = getWorkflowEnvironment(match.matchingJobs)
  return {
    fileName: match.fileName,
    filePath: getWorkflowFilePath(match.fileName),
    isManaged: false,
    ...(environment ? { environment } : {}),
  }
}

/** Whether `workflowFile` itself invokes `pnpm exec release-me workflow-release-npm` */
function workflowFileRunsNpmRelease(monorepoRootDir: string, workflowFile: WorkflowFileRef): boolean {
  return isReleaseMeWorkflowFile(readFile(path.join(monorepoRootDir, workflowFile.filePath)), releaseNpmWorkflowFile)
}

function commandUsesExtraPackages(tokens: string[]): boolean {
  return tokens.some((token) => token === '--extra-packages' || token.startsWith('--extra-packages='))
}

/** Whether `workflowFile` invokes `pnpm exec release-me workflow-release-npm` with `--extra-packages` in at least one step */
function workflowFileHasExtraPackages(monorepoRootDir: string, workflowFile: WorkflowFileRef): boolean {
  return getMatchingWorkflowCommands(monorepoRootDir, workflowFile, releaseNpmWorkflowFile).some(
    commandUsesExtraPackages,
  )
}

/** Whether every `pnpm exec release-me workflow-release-npm` invocation in `workflowFile` passes `--extra-packages` */
function workflowFileAlwaysUsesExtraPackages(monorepoRootDir: string, workflowFile: WorkflowFileRef): boolean {
  const cmds = getMatchingWorkflowCommands(monorepoRootDir, workflowFile, releaseNpmWorkflowFile)
  return cmds.length > 0 && cmds.every(commandUsesExtraPackages)
}

function getMatchingWorkflowCommands(
  monorepoRootDir: string,
  workflowFile: WorkflowFileRef,
  expected: WorkflowFile,
): string[][] {
  return findMatchingJobs(readFile(path.join(monorepoRootDir, workflowFile.filePath)), expected).flatMap(
    (job) => job.commands,
  )
}

/** Whether `workflowFile` declares a `workflow_dispatch` trigger under `on:` */
function hasWorkflowDispatch(monorepoRootDir: string, workflowFile: WorkflowFileRef): boolean {
  const content = readFile(path.join(monorepoRootDir, workflowFile.filePath))
  return content !== null && workflowHasDispatch(content)
}

function getNpmReleaseWorkflow(monorepoRootDir: string): ResolvedWorkflow | null {
  return getResolvedWorkflow(monorepoRootDir, releaseNpmWorkflowFile)
}

function getGitHubReleaseWorkflow(monorepoRootDir: string): ResolvedWorkflow | null {
  return getResolvedWorkflow(monorepoRootDir, releaseGitHubWorkflowFile)
}

/** Whether a custom workflow runs `pnpm exec release-me generate-github-releases --dry-run` */
function hasDryRunGitHubReleaseWorkflow(monorepoRootDir: string): boolean {
  const workflowsDir = path.join(monorepoRootDir, '.github/workflows')
  let fileNames: string[]
  try {
    fileNames = fs.readdirSync(workflowsDir)
  } catch {
    return false
  }
  return fileNames
    .filter(
      (fileName) =>
        (fileName.endsWith('.yml') || fileName.endsWith('.yaml')) && fileName !== releaseGitHubWorkflowFile.fileName,
    )
    .some((fileName) =>
      findMatchingJobs(readFile(path.join(workflowsDir, fileName)), releaseGitHubWorkflowFile, {
        includeDryRun: true,
      }).some((job) => job.commands.some((tokens) => tokens.includes('--dry-run'))),
    )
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
  return findMatchingJobs(content, workflowFile).length > 0
}

type ParsedJob = {
  runCommands: string[]
  environment?: string | 'dynamic'
}

type MatchedJob = {
  commands: string[][]
  environment?: string | 'dynamic'
}

function findMatchingJobs(
  content: string | null,
  workflowFile: WorkflowFile,
  { includeDryRun = false }: { includeDryRun?: boolean } = {},
): MatchedJob[] {
  if (content === null) return []
  const matched: MatchedJob[] = []
  for (const job of parseWorkflowJobs(content)) {
    const commands = job.runCommands
      .flatMap((cmd) => getMatchingCommandTokens(cmd, workflowFile.command))
      .filter((tokens) => includeDryRun || workflowFile.option !== 'github' || !tokens.includes('--dry-run'))
    if (commands.length > 0) matched.push({ commands, environment: job.environment })
  }
  return matched
}

function getWorkflowEnvironment(matchingJobs: MatchedJob[]): string | 'dynamic' | undefined {
  const environments = new Set(matchingJobs.map((job) => job.environment))
  if (environments.size > 1) return 'dynamic'
  return [...environments][0]
}

function parseWorkflowJobs(content: string): ParsedJob[] {
  const lines = content.split('\n')
  const jobs: ParsedJob[] = []
  const topLevelJob: ParsedJob = { runCommands: [] }
  let inJobsSection = false
  let sawJobsSection = false
  let jobIndent: number | null = null
  let jobPropIndent: number | null = null
  let currentJob: ParsedJob | null = null
  let inStepsIndent: number | null = null
  let inEnvironmentMappingIndent: number | null = null
  let environmentMapIndent: number | null = null
  let skipNestedIndent: number | null = null

  let i = 0
  while (i < lines.length) {
    const stripped = stripYamlComment(lines[i]!)
    if (stripped.trim() === '') {
      i++
      continue
    }
    const indent = getIndent(stripped)
    const trimmed = stripped.trim()

    if (skipNestedIndent !== null && indent <= skipNestedIndent) skipNestedIndent = null
    if (inEnvironmentMappingIndent !== null && indent <= inEnvironmentMappingIndent) {
      inEnvironmentMappingIndent = null
      environmentMapIndent = null
    }
    if (inStepsIndent !== null && (indent < inStepsIndent || (indent === inStepsIndent && !/^-\s/.test(trimmed)))) {
      inStepsIndent = null
    }

    if (indent === 0 && !/^-\s/.test(trimmed)) {
      const topKeyMatch = /^([A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:(.*)$/.exec(trimmed)
      if (topKeyMatch) {
        const topKey = unquoteYamlScalar(topKeyMatch[1]!)
        if (topKey === 'jobs') {
          inJobsSection = true
          sawJobsSection = true
          jobIndent = null
          jobPropIndent = null
          currentJob = null
          i++
          continue
        }
        // Preserve top-level `run:` recognition for minimal fixtures without a `jobs:` block
        if (topKey === 'run' && !sawJobsSection) {
          topLevelJob.runCommands.push(unquoteYamlScalar(topKeyMatch[2]!))
          i++
          continue
        }
        inJobsSection = false
        jobIndent = null
        jobPropIndent = null
        currentJob = null
        const block = readBlockScalar(lines, i, 0, topKeyMatch[2]!.trim())
        i = block ? block.nextIndex : i + 1
        continue
      }
    }

    if (!inJobsSection || indent === 0) {
      i++
      continue
    }

    if (jobIndent === null) jobIndent = indent
    if (indent === jobIndent) {
      currentJob = { runCommands: [] }
      jobs.push(currentJob)
      jobPropIndent = null
      inStepsIndent = null
      inEnvironmentMappingIndent = null
      environmentMapIndent = null
      skipNestedIndent = null
      i++
      continue
    }

    if (!currentJob) {
      i++
      continue
    }

    if (inEnvironmentMappingIndent !== null && indent > inEnvironmentMappingIndent) {
      if (environmentMapIndent !== null && indent !== environmentMapIndent) {
        i++
        continue
      }
      const envRest = stripLeadingYamlAnchor(trimmed)
      if (environmentMapIndent === null && envRest.startsWith('{')) {
        const { value, nextIndex } = readFlowCollection(lines, i, envRest, '}')
        currentJob.environment = parseEnvironmentFlowMapping(value)
        inEnvironmentMappingIndent = null
        environmentMapIndent = null
        i = nextIndex
        continue
      }
      const envKeyMatch = /^([A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:(?:\s+(.*))?$/.exec(trimmed)
      if (envKeyMatch) {
        environmentMapIndent = indent
        const envKey = unquoteYamlScalar(envKeyMatch[1]!)
        const rest = (envKeyMatch[2] ?? '').trim()
        const restWithoutAnchor = stripLeadingYamlAnchor(rest)
        const block = readBlockScalar(lines, i, indent, restWithoutAnchor)
        if (envKey === 'name') {
          if (block) {
            currentJob.environment = parseEnvironmentValue(block.value)
            i = block.nextIndex
            continue
          }
          if (!restWithoutAnchor) {
            const nextScalar = readNextIndentedScalar(lines, i, indent)
            if (nextScalar) {
              currentJob.environment = parseEnvironmentValue(nextScalar.value)
              i = nextScalar.nextIndex
              continue
            }
            i++
            continue
          }
          currentJob.environment = parseEnvironmentValue(rest)
          i++
          continue
        }
        i = block ? block.nextIndex : i + 1
        continue
      }
      if (environmentMapIndent === null) {
        if (trimmed.startsWith('&') && !envRest) {
          i++
          continue
        }
        const block = readBlockScalar(lines, i, indent, envRest)
        if (block) {
          currentJob.environment = parseEnvironmentValue(block.value)
          inEnvironmentMappingIndent = null
          i = block.nextIndex
          continue
        }
        currentJob.environment = parseEnvironmentValue(trimmed)
        inEnvironmentMappingIndent = null
      }
      i++
      continue
    }

    if (inStepsIndent === null) {
      if (jobPropIndent === null) jobPropIndent = indent
      if (indent !== jobPropIndent) {
        const nestedMatch = /^(?:-\s+)?(?:[A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:(.*)$/.exec(trimmed)
        const block = nestedMatch ? readBlockScalar(lines, i, indent, nestedMatch[1]!.trim()) : null
        i = block ? block.nextIndex : i + 1
        continue
      }
      const jobPropMatch = /^([A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:(.*)$/.exec(trimmed)
      if (jobPropMatch) {
        const prop = unquoteYamlScalar(jobPropMatch[1]!)
        const rest = jobPropMatch[2]!.trim()
        if (prop === 'steps') {
          const stepsRest = stripLeadingYamlAnchor(rest)
          if (stepsRest.startsWith('[')) {
            const { value, nextIndex } = readFlowCollection(lines, i, stepsRest, ']')
            for (const runCmd of extractRunsFromFlowSequence(value)) currentJob.runCommands.push(runCmd)
            i = nextIndex
            continue
          }
          inStepsIndent = indent
          i++
          continue
        }
        if (prop === 'environment') {
          const envRest = stripLeadingYamlAnchor(rest)
          if (!envRest) {
            inEnvironmentMappingIndent = indent
            environmentMapIndent = null
            i++
            continue
          }
          if (envRest.startsWith('{')) {
            const { value, nextIndex } = readFlowCollection(lines, i, envRest, '}')
            currentJob.environment = parseEnvironmentFlowMapping(value)
            i = nextIndex
            continue
          }
          const block = readBlockScalar(lines, i, indent, envRest)
          if (block) {
            currentJob.environment = parseEnvironmentValue(block.value)
            i = block.nextIndex
            continue
          }
          currentJob.environment = parseEnvironmentValue(envRest)
          i++
          continue
        }
        const block = readBlockScalar(lines, i, indent, rest)
        i = block ? block.nextIndex : i + 1
        continue
      }
      i++
      continue
    }

    if (skipNestedIndent !== null && indent > skipNestedIndent) {
      const nestedMatch = /^(?:-\s+)?(?:[A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:(.*)$/.exec(trimmed)
      const block = nestedMatch ? readBlockScalar(lines, i, indent, nestedMatch[1]!.trim()) : null
      i = block ? block.nextIndex : i + 1
      continue
    }

    const seqPrefix = /^-\s+/.exec(trimmed)
    const keyIndent = seqPrefix ? indent + seqPrefix[0].length : indent
    const afterDash = seqPrefix ? trimmed.slice(seqPrefix[0].length) : trimmed
    const stepRest = seqPrefix ? stripLeadingYamlAnchor(afterDash) : afterDash

    if (stepRest.startsWith('{')) {
      const { value, nextIndex } = readFlowCollection(lines, i, stepRest, '}')
      const rawRun = extractRawFieldFromFlowMapping(value, 'run')
      if (rawRun !== null) currentJob.runCommands.push(unquoteYamlScalar(stripLeadingYamlAnchor(rawRun)))
      i = nextIndex
      continue
    }

    const keyMatch = /^([A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:(.*)$/.exec(afterDash)
    if (!keyMatch) {
      i++
      continue
    }
    const key = unquoteYamlScalar(keyMatch[1]!)
    const rest = keyMatch[2]!.trim()

    if (key === 'with' || key === 'env') {
      skipNestedIndent = keyIndent
      i++
      continue
    }

    let valLine = i
    let restValue = key === 'run' ? stripLeadingYamlAnchor(rest) : rest
    if (key === 'run' && !restValue) {
      let j = i + 1
      while (j < lines.length) {
        const nextTrimmed = stripYamlComment(lines[j]!).trim()
        if (!nextTrimmed) {
          j++
          continue
        }
        if (getIndent(lines[j]!) > keyIndent) {
          valLine = j
          restValue = stripLeadingYamlAnchor(nextTrimmed)
        }
        break
      }
    }
    const block = readBlockScalar(lines, valLine, keyIndent, restValue)
    if (block) {
      if (key === 'run') currentJob.runCommands.push(block.value)
      i = block.nextIndex
      continue
    }

    if (key === 'run') {
      const { value, nextIndex } = readSingleOrMultilineScalar(lines, valLine, keyIndent, restValue)
      currentJob.runCommands.push(value)
      i = nextIndex
      continue
    }

    i++
  }

  if (!sawJobsSection && topLevelJob.runCommands.length > 0) jobs.push(topLevelJob)
  return jobs
}

function scanYamlFlow(
  text: string,
  start: number,
  shouldStop: (ch: string, index: number, depth: { brace: number; bracket: number }) => boolean,
): number {
  const depth = { brace: 0, bracket: 0 }
  let inSingle = false
  let inDouble = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!
    if (inSingle) {
      if (ch === "'") {
        if (text[i + 1] === "'") i++
        else inSingle = false
      }
      continue
    }
    if (inDouble) {
      if (ch === '\\') i++
      else if (ch === '"') inDouble = false
      continue
    }
    if (ch === "'") {
      inSingle = true
      continue
    }
    if (ch === '"') {
      inDouble = true
      continue
    }
    if (shouldStop(ch, i, depth)) return i
    if (ch === '{') depth.brace++
    else if (ch === '}') depth.brace--
    else if (ch === '[') depth.bracket++
    else if (ch === ']') depth.bracket--
  }
  return -1
}

function findFlowClose(text: string, start: number, close: '}' | ']'): number {
  return scanYamlFlow(text, start, (ch, _, depth) =>
    close === '}' ? ch === '}' && depth.brace === 1 : ch === ']' && depth.bracket === 1,
  )
}

function readFlowCollection(
  lines: string[],
  startIndex: number,
  initial: string,
  close: '}' | ']',
): { value: string; nextIndex: number } {
  let collected = initial
  let j = startIndex
  while (j < lines.length) {
    const closeIdx = findFlowClose(collected, 0, close)
    if (closeIdx !== -1) return { value: collected.slice(0, closeIdx + 1), nextIndex: j + 1 }
    j++
    if (j < lines.length) collected += ' ' + stripYamlComment(lines[j]!).trim()
  }
  return { value: collected, nextIndex: j }
}

function extractRunsFromFlowSequence(sequence: string): string[] {
  const inner = sequence.trim()
  if (!inner.startsWith('[') || !inner.endsWith(']')) return []
  const body = inner.slice(1, -1)
  const runs: string[] = []
  let i = 0
  while (i < body.length) {
    while (i < body.length && /[\s,]/.test(body[i]!)) i++
    if (i >= body.length) break
    if (body[i] === '&') {
      while (i < body.length && !/[\s,[\]{}]/.test(body[i]!)) i++
      while (i < body.length && /\s/.test(body[i]!)) i++
    }
    if (body[i] === '{') {
      const closeIdx = findFlowClose(body, i, '}')
      const end = closeIdx === -1 ? body.length : closeIdx + 1
      const rawRun = extractRawFieldFromFlowMapping(body.slice(i, end), 'run')
      if (rawRun !== null) runs.push(unquoteYamlScalar(stripLeadingYamlAnchor(rawRun)))
      i = end
      continue
    }
    const nextComma = scanYamlFlow(body, i, (ch, _, depth) => ch === ',' && depth.brace === 0 && depth.bracket === 0)
    if (nextComma === -1) break
    i = nextComma + 1
  }
  return runs
}

function extractRawFieldFromFlowMapping(mapping: string, targetKey: string): string | null {
  const inner = mapping.trim()
  if (!inner.startsWith('{') || !inner.endsWith('}')) return null
  const body = inner.slice(1, -1)
  let i = 0
  while (i < body.length) {
    while (i < body.length && /[\s,]/.test(body[i]!)) i++
    if (i >= body.length) break
    const colonIdx = scanYamlFlow(body, i, (ch, _, depth) => ch === ':' && depth.brace === 0 && depth.bracket === 0)
    if (colonIdx === -1) break
    const key = unquoteYamlScalar(body.slice(i, colonIdx))
    let valStart = colonIdx + 1
    while (valStart < body.length && /\s/.test(body[valStart]!)) valStart++
    const commaIdx = scanYamlFlow(
      body,
      valStart,
      (ch, _, depth) => ch === ',' && depth.brace === 0 && depth.bracket === 0,
    )
    const valEnd = commaIdx === -1 ? body.length : commaIdx
    if (key === targetKey) return body.slice(valStart, valEnd).trim()
    i = commaIdx === -1 ? body.length : commaIdx + 1
  }
  return null
}

function readNextIndentedScalar(
  lines: string[],
  keyLineIndex: number,
  keyIndent: number,
): { value: string; nextIndex: number } | null {
  for (let j = keyLineIndex + 1; j < lines.length; j++) {
    const stripped = stripYamlComment(lines[j]!)
    if (stripped.trim() === '') continue
    if (getIndent(stripped) <= keyIndent) return null
    const trimmed = stripped.trim()
    const withoutAnchor = stripLeadingYamlAnchor(trimmed)
    const block = readBlockScalar(lines, j, getIndent(stripped), withoutAnchor)
    if (block) return block
    return { value: trimmed, nextIndex: j + 1 }
  }
  return null
}

function readSingleOrMultilineScalar(
  lines: string[],
  startIndex: number,
  keyIndent: number,
  rest: string,
): { value: string; nextIndex: number } {
  if (
    (rest.length >= 2 && rest.startsWith("'") && rest.endsWith("'")) ||
    (rest.length >= 2 && rest.startsWith('"') && rest.endsWith('"'))
  ) {
    return { value: unquoteYamlScalar(rest), nextIndex: startIndex + 1 }
  }
  const parts = rest ? [rest] : []
  let j = startIndex + 1
  while (j < lines.length) {
    const nextStripped = stripYamlComment(lines[j]!)
    if (nextStripped.trim() === '') break
    if (getIndent(nextStripped) <= keyIndent) break
    parts.push(nextStripped.trim())
    j++
  }
  return { value: unquoteYamlScalar(parts.join(' ')), nextIndex: j }
}

function readBlockScalar(
  lines: string[],
  headerIndex: number,
  keyIndent: number,
  header: string,
): { value: string; nextIndex: number } | null {
  const match = /^([|>])(?:([+-])([1-9])?|([1-9])([+-])?)?$/.exec(header)
  if (!match) return null
  const style = match[1]!
  const explicitIndentStr = match[3] ?? match[4]
  let blockIndent: number | null = explicitIndentStr ? keyIndent + Number(explicitIndentStr) : null
  const rawLines: string[] = []
  let i = headerIndex + 1
  while (i < lines.length) {
    const line = lines[i]!
    if (line.trim() === '') {
      rawLines.push('')
      i++
      continue
    }
    const indent = getIndent(line)
    if (blockIndent === null) {
      if (indent <= keyIndent) break
      blockIndent = indent
    } else if (indent < blockIndent) {
      break
    }
    rawLines.push(line)
    i++
  }
  while (rawLines.length > 0 && rawLines[rawLines.length - 1] === '') rawLines.pop()
  if (blockIndent === null) return { value: '', nextIndex: i }
  const stripped = rawLines.map((line) => (line === '' ? '' : line.slice(blockIndent!)))
  if (style === '|') return { value: stripped.join('\n'), nextIndex: i }
  // YAML folded block scalar (`>`): join consecutive normal lines with a space; preserve blank and more-indented breaks
  let value = ''
  let pendingEmpty = 0
  let prevWasMoreIndented = false
  for (const line of stripped) {
    if (line === '') {
      pendingEmpty++
      continue
    }
    const isMoreIndented = /^[ \t]/.test(line)
    if (value === '') {
      value = line
    } else if (pendingEmpty > 0) {
      value += '\n'.repeat(pendingEmpty) + line
    } else if (isMoreIndented || prevWasMoreIndented) {
      value += '\n' + line
    } else {
      value += ' ' + line
    }
    pendingEmpty = 0
    prevWasMoreIndented = isMoreIndented
  }
  return { value, nextIndex: i }
}

function stripLeadingYamlAnchor(raw: string): string {
  const match = /^&[^\s,[\]{}]+(?:\s+(.*))?$/.exec(raw.trim())
  return match ? (match[1] ?? '').trim() : raw.trim()
}

function parseEnvironmentFlowMapping(mapping: string): string | 'dynamic' | undefined {
  const trimmed = mapping.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return 'dynamic'
  const rawName = extractRawFieldFromFlowMapping(trimmed, 'name')
  return rawName === null ? undefined : parseEnvironmentValue(rawName)
}

function parseEnvironmentValue(raw: string): string | 'dynamic' | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('*')) return 'dynamic'
  const value = stripLeadingYamlAnchor(trimmed)
  if (!value) return undefined
  if (value.startsWith('*') || value.startsWith('{') || value.startsWith('[')) return 'dynamic'
  const unquoted = unquoteYamlScalar(value)
  if (!unquoted) return undefined
  if (unquoted.includes('${{')) return 'dynamic'
  return unquoted
}

function getMatchingCommandTokens(script: string, command: string): string[][] {
  const expected = command.split(' ')
  const matches: string[][] = []
  const shellPrefixes = new Set([
    'if',
    'then',
    'elif',
    'else',
    'while',
    'until',
    'do',
    'exec',
    'command',
    'nohup',
    '!',
    '{',
  ])
  const queue = [script]
  for (let q = 0; q < queue.length; q++) {
    const cleaned = preprocessShellScript(queue[q]!)
    for (const sub of extractCommandSubstitutions(cleaned)) queue.push(sub)
    for (const segment of splitShellCommands(cleaned)) {
      const cmdTokens = stripLeadingShellPrefixes(tokenizeShellSegment(segment), shellPrefixes)
      if (cmdTokens.length >= expected.length && expected.every((tok, idx) => cmdTokens[idx] === tok)) {
        matches.push(cmdTokens)
      }
    }
  }
  return matches
}

function stripLeadingShellPrefixes(tokens: string[], shellPrefixes: Set<string>): string[] {
  let start = 0
  while (start < tokens.length) {
    const tok = tokens[start]!
    if (shellPrefixes.has(tok) || /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(tok)) {
      start++
      continue
    }
    if (tok === 'time') {
      start++
      while (start < tokens.length && (tokens[start] === '-p' || tokens[start] === '--')) {
        const opt = tokens[start++]!
        if (opt === '--') break
      }
      continue
    }
    if (tok === 'timeout') {
      start++
      while (start < tokens.length) {
        const opt = tokens[start]!
        if (opt === '--') {
          start++
          break
        }
        if (opt === '-k' || opt === '--kill-after' || opt === '-s' || opt === '--signal') {
          start += 2
          continue
        }
        if (opt.startsWith('-')) {
          start++
          continue
        }
        break
      }
      if (start < tokens.length) start++
      continue
    }
    if (tok === 'nice') {
      start++
      while (start < tokens.length) {
        const opt = tokens[start]!
        if (opt === '--') {
          start++
          break
        }
        if (opt === '-n' || opt === '--adjustment') {
          start += 2
          continue
        }
        if (opt.startsWith('-')) {
          start++
          continue
        }
        break
      }
      continue
    }
    if (tok === 'env') {
      start++
      while (start < tokens.length) {
        const opt = tokens[start]!
        if (opt === '--') {
          start++
          break
        }
        if (opt === '-u' || opt === '--unset' || opt === '-C' || opt === '--chdir') {
          start += 2
          continue
        }
        if (opt.startsWith('-')) {
          start++
          continue
        }
        break
      }
      continue
    }
    break
  }
  return tokens.slice(start)
}

function preprocessShellScript(script: string): string {
  let out = ''
  let inSingle = false
  let inDouble = false
  const pendingHeredocs: { delimiter: string; stripTabs: boolean }[] = []

  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!
    if (inSingle) {
      if (ch === "'") inSingle = false
      out += ch
      continue
    }
    if (inDouble) {
      if (ch === '\\' && i + 1 < script.length) {
        if (script[i + 1] === '\n') {
          i++
          continue
        }
        out += ch + script[i + 1]!
        i++
        continue
      }
      if (ch === '"') {
        inDouble = false
        out += ch
        continue
      }
      const sub = matchCommandSubSpan(script, i)
      if (sub) {
        const end = sub.end === -1 ? script.length - 1 : sub.end
        out += script.slice(i, end + 1)
        i = end
        continue
      }
      out += ch
      continue
    }
    if (ch === '$' && script[i + 1] === "'") {
      const end = findShellQuoteEnd(script, i + 1)
      const close = end === -1 ? script.length - 1 : end
      out += script.slice(i, close + 1)
      i = close
      continue
    }
    if (ch === "'") {
      inSingle = true
      out += ch
      continue
    }
    if (ch === '"') {
      inDouble = true
      out += ch
      continue
    }
    if (ch === '\\' && i + 1 < script.length) {
      if (script[i + 1] === '\n') {
        i++
        continue
      }
      out += ch + script[i + 1]!
      i++
      continue
    }
    if (ch === '#' && (out.length === 0 || /[\s;|&()<>]/.test(out[out.length - 1]!))) {
      while (i < script.length && script[i] !== '\n') i++
      i--
      continue
    }
    const sub = matchCommandSubSpan(script, i)
    if (sub) {
      const end = sub.end === -1 ? script.length - 1 : sub.end
      out += script.slice(i, end + 1)
      i = end
      continue
    }
    if (ch === '<' && script[i + 1] === '<') {
      if (script[i + 2] === '<') {
        out += '<<<'
        i += 2
        continue
      }
      const hd = readHeredocDelimiter(script, i + 2)
      if (hd) {
        pendingHeredocs.push(hd.heredoc)
        out += script.slice(i, hd.endIndex)
        i = hd.endIndex - 1
        continue
      }
    }
    if (ch === '\n') {
      out += '\n'
      if (pendingHeredocs.length > 0) i = skipHeredocBodies(script, i + 1, pendingHeredocs) - 1
      continue
    }
    out += ch
  }
  return out
}

function readHeredocDelimiter(
  script: string,
  start: number,
): { heredoc: { delimiter: string; stripTabs: boolean }; endIndex: number } | null {
  let i = start
  let stripTabs = false
  if (script[i] === '-') {
    stripTabs = true
    i++
  }
  while (i < script.length && (script[i] === ' ' || script[i] === '\t')) i++
  let delimiter = ''
  if (script[i] === "'" || script[i] === '"') {
    const quote = script[i++]!
    while (i < script.length && script[i] !== quote) delimiter += script[i++]!
    if (i < script.length && script[i] === quote) i++
  } else {
    while (i < script.length && !/[\s;|&<>()]/.test(script[i]!)) {
      if (script[i] === '\\' && i + 1 < script.length) i++
      delimiter += script[i++]!
    }
  }
  return delimiter ? { heredoc: { delimiter, stripTabs }, endIndex: i } : null
}

function skipHeredocBodies(
  script: string,
  startIndex: number,
  pendingHeredocs: { delimiter: string; stripTabs: boolean }[],
): number {
  let i = startIndex
  while (i < script.length && pendingHeredocs.length > 0) {
    const nl = script.indexOf('\n', i)
    const lineEnd = nl === -1 ? script.length : nl
    const rawLine = script.slice(i, lineEnd)
    const active = pendingHeredocs[0]!
    const candidate = active.stripTabs ? rawLine.replace(/^\t+/, '') : rawLine
    if (candidate === active.delimiter) pendingHeredocs.shift()
    i = nl === -1 ? script.length : nl + 1
  }
  return i
}

function matchCommandSubSpan(text: string, start: number): { contentStart: number; end: number } | null {
  if (text[start] === '$' && text[start + 1] === '(' && text[start + 2] !== '(') {
    return { contentStart: start + 2, end: findBalancedParenEnd(text, start + 1) }
  }
  if (text[start] === '`') {
    const end = findShellQuoteEnd(text, start)
    if (end !== -1) return { contentStart: start + 1, end }
  }
  return null
}

function findShellQuoteEnd(text: string, start: number): number {
  const quote = text[start]
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === quote) return i
  }
  return -1
}

function findBalancedParenEnd(text: string, openParenIndex: number): number {
  let depth = 1
  let inSingle = false
  let inDouble = false
  for (let i = openParenIndex + 1; i < text.length; i++) {
    const ch = text[i]!
    if (inSingle) {
      if (ch === "'") inSingle = false
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '"') {
      inDouble = !inDouble
      continue
    }
    if (!inDouble && ch === '$' && text[i + 1] === "'") {
      const end = findShellQuoteEnd(text, i + 1)
      if (end === -1) return -1
      i = end
      continue
    }
    if (!inDouble && ch === "'") {
      inSingle = true
      continue
    }
    if (!inDouble && ch === '#' && (i === openParenIndex + 1 || /[\s;|&()<>]/.test(text[i - 1]!))) {
      while (i < text.length && text[i] !== '\n') i++
      continue
    }
    const sub = matchCommandSubSpan(text, i)
    if (sub) {
      if (sub.end === -1) return -1
      i = sub.end
      continue
    }
    if (!inDouble) {
      if (ch === '(') depth++
      else if (ch === ')') {
        depth--
        if (depth === 0) return i
      }
    }
  }
  return -1
}

function extractCommandSubstitutions(script: string): string[] {
  const subs: string[] = []
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!
    if (inSingle) {
      if (ch === "'") inSingle = false
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '"') {
      inDouble = !inDouble
      continue
    }
    if (!inDouble && ch === '$' && script[i + 1] === "'") {
      const end = findShellQuoteEnd(script, i + 1)
      i = end === -1 ? script.length - 1 : end
      continue
    }
    if (!inDouble && ch === "'") {
      inSingle = true
      continue
    }
    const sub = matchCommandSubSpan(script, i)
    if (sub) {
      if (sub.end !== -1) {
        subs.push(script.slice(sub.contentStart, sub.end))
        i = sub.end
      } else {
        subs.push(script.slice(sub.contentStart))
        break
      }
    }
  }
  return subs
}

function splitShellCommands(script: string): string[] {
  const segments: string[] = []
  let current = ''
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < script.length; i++) {
    const ch = script[i]!
    if (inSingle) {
      if (ch === "'") inSingle = false
      current += ch
    } else if (inDouble) {
      if (ch === '\\' && i + 1 < script.length) {
        current += ch + script[i + 1]!
        i++
      } else if (ch === '"') {
        inDouble = false
        current += ch
      } else {
        const sub = matchCommandSubSpan(script, i)
        if (sub) {
          const end = sub.end === -1 ? script.length - 1 : sub.end
          current += script.slice(i, end + 1)
          i = end
        } else {
          current += ch
        }
      }
    } else if (ch === '$' && script[i + 1] === "'") {
      const end = findShellQuoteEnd(script, i + 1)
      const close = end === -1 ? script.length - 1 : end
      current += script.slice(i, close + 1)
      i = close
    } else if (ch === "'") {
      inSingle = true
      current += ch
    } else if (ch === '"') {
      inDouble = true
      current += ch
    } else if (ch === '\\' && i + 1 < script.length) {
      current += ch + script[i + 1]!
      i++
    } else {
      const sub = matchCommandSubSpan(script, i)
      if (sub) {
        const end = sub.end === -1 ? script.length - 1 : sub.end
        current += script.slice(i, end + 1)
        i = end
      } else if (ch === '$' && script[i + 1] === '(' && script[i + 2] === '(') {
        const end = findBalancedParenEnd(script, i + 1)
        const close = end === -1 ? script.length - 1 : end
        current += script.slice(i, close + 1)
        i = close
      } else if (
        ch === '(' &&
        (script[i + 1] === '(' || /(?:^|[\s;|&()<>])[A-Za-z_][A-Za-z0-9_]*\+?=$/.test(current))
      ) {
        const end = findBalancedParenEnd(script, i)
        const close = end === -1 ? script.length - 1 : end
        current += script.slice(i, close + 1)
        i = close
      } else if (
        ch === '\n' ||
        ch === ';' ||
        ch === '|' ||
        ch === '(' ||
        ch === ')' ||
        (ch === '&' && script[i + 1] === '&')
      ) {
        if (current.trim()) segments.push(current)
        current = ''
        if ((ch === '&' && script[i + 1] === '&') || (ch === '|' && (script[i + 1] === '|' || script[i + 1] === '&'))) {
          i++
        }
      } else {
        current += ch
      }
    }
  }
  if (current.trim()) segments.push(current)
  return segments
}

function tokenizeShellSegment(segment: string): string[] {
  const tokens: string[] = []
  let current = ''
  let hasToken = false
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i]!
    if (inSingle) {
      if (ch === "'") inSingle = false
      else current += ch
    } else if (inDouble) {
      if (ch === '\\' && i + 1 < segment.length) {
        current += segment[++i]!
      } else if (ch === '"') {
        inDouble = false
      } else {
        const sub = matchCommandSubSpan(segment, i)
        if (sub) {
          const end = sub.end === -1 ? segment.length - 1 : sub.end
          current += segment.slice(i, end + 1)
          i = end
        } else {
          current += ch
        }
      }
    } else if (ch === '$' && segment[i + 1] === "'") {
      const end = findShellQuoteEnd(segment, i + 1)
      const close = end === -1 ? segment.length : end
      for (let j = i + 2; j < close; j++) {
        if (segment[j] === '\\' && j + 1 < close) current += segment[++j]!
        else current += segment[j]!
      }
      hasToken = true
      i = end === -1 ? segment.length - 1 : end
    } else if (ch === "'") {
      inSingle = true
      hasToken = true
    } else if (ch === '"') {
      inDouble = true
      hasToken = true
    } else if (ch === '\\' && i + 1 < segment.length) {
      current += segment[++i]!
      hasToken = true
    } else if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current)
        current = ''
        hasToken = false
      }
    } else if (ch === '&' && segment[i + 1] === '>') {
      if (hasToken) tokens.push(current)
      current = ''
      hasToken = false
      i = skipShellRedirection(segment, i + 1)
    } else if (ch === '>' || ch === '<') {
      if (hasToken && !/^\d+$/.test(current)) tokens.push(current)
      current = ''
      hasToken = false
      i = skipShellRedirection(segment, i)
    } else {
      const sub = matchCommandSubSpan(segment, i)
      if (sub) {
        const end = sub.end === -1 ? segment.length - 1 : sub.end
        current += segment.slice(i, end + 1)
        i = end
      } else if (ch === '(' && /^[A-Za-z_][A-Za-z0-9_]*\+?=$/.test(current)) {
        const end = findBalancedParenEnd(segment, i)
        const close = end === -1 ? segment.length - 1 : end
        current += segment.slice(i, close + 1)
        i = close
      } else {
        current += ch
      }
      hasToken = true
    }
  }
  if (hasToken) tokens.push(current)
  return tokens
}

function skipShellRedirection(segment: string, start: number): number {
  let i = start
  const op = segment[i]!
  if (op === '<' && segment[i + 1] === '<' && segment[i + 2] === '<') i += 3
  else if (
    (op === '>' && (segment[i + 1] === '>' || segment[i + 1] === '&' || segment[i + 1] === '|')) ||
    (op === '<' && (segment[i + 1] === '<' || segment[i + 1] === '&' || segment[i + 1] === '>'))
  ) {
    i += 2
  } else {
    i += 1
  }
  while (i < segment.length && (segment[i] === ' ' || segment[i] === '\t')) i++
  let inSingle = false
  let inDouble = false
  for (; i < segment.length; i++) {
    const ch = segment[i]!
    if (inSingle) {
      if (ch === "'") inSingle = false
    } else if (inDouble) {
      if (ch === '\\' && i + 1 < segment.length) i++
      else if (ch === '"') inDouble = false
    } else if (ch === '$' && segment[i + 1] === "'") {
      const end = findShellQuoteEnd(segment, i + 1)
      i = end === -1 ? segment.length - 1 : end
    } else if (ch === "'") {
      inSingle = true
    } else if (ch === '"') {
      inDouble = true
    } else if (ch === '\\' && i + 1 < segment.length) {
      i++
    } else if (/[\s<>]/.test(ch) || (ch === '&' && segment[i + 1] === '>')) {
      return i - 1
    }
  }
  return segment.length - 1
}

function workflowHasDispatch(content: string): boolean {
  const lines = content.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const stripped = stripYamlComment(lines[i]!)
    if (stripped.trim() === '' || getIndent(stripped) !== 0) continue
    const match = /^(?:on|'on'|"on")\s*:(.*)$/.exec(stripped)
    if (!match) continue
    const inline = match[1]!.trim()
    if (inline) {
      if (inline.startsWith('[')) {
        let collected = inline
        let j = i
        while (!collected.includes(']') && j + 1 < lines.length) {
          j++
          collected += ' ' + stripYamlComment(lines[j]!).trim()
        }
        const closeIdx = collected.indexOf(']')
        const inside = closeIdx >= 0 ? collected.slice(1, closeIdx) : collected.slice(1)
        return inside.split(',').some((item) => unquoteYamlScalar(item) === 'workflow_dispatch')
      }
      return unquoteYamlScalar(inline) === 'workflow_dispatch'
    }
    let childIndent: number | null = null
    for (let j = i + 1; j < lines.length; j++) {
      const childStripped = stripYamlComment(lines[j]!)
      if (childStripped.trim() === '') continue
      const indent = getIndent(childStripped)
      if (indent === 0) break
      if (childIndent === null) childIndent = indent
      if (indent !== childIndent) continue
      const childTrimmed = childStripped.trim()
      const listMatch = /^-\s+(.+)$/.exec(childTrimmed)
      if (listMatch && unquoteYamlScalar(listMatch[1]!) === 'workflow_dispatch') return true
      const keyMatch = /^([A-Za-z0-9_-]+|'[^']*'|"[^"]*")\s*:/.exec(childTrimmed)
      if (keyMatch && unquoteYamlScalar(keyMatch[1]!) === 'workflow_dispatch') return true
    }
    return false
  }
  return false
}

function getIndent(line: string): number {
  return line.length - line.trimStart().length
}

function stripYamlComment(line: string): string {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (inSingle) {
      if (ch === "'") {
        if (line[i + 1] === "'") i++
        else inSingle = false
      }
    } else if (inDouble) {
      if (ch === '\\') i++
      else if (ch === '"') inDouble = false
    } else if (ch === "'") {
      inSingle = true
    } else if (ch === '"') {
      inDouble = true
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]!))) {
      return line.slice(0, i)
    }
  }
  return line
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'")
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}
