export { init }

// `$ pnpm exec release-me init [--npm] [--github] [--lint]` creates (or updates) .github/workflows/release-npm.yml,
// .github/workflows/release-github.yml, and/or .github/workflows/release-lint.yml (see getWorkflowFilesToInit()), then
// sets up the rest on behalf of the user (see ./steps.ts): the package.json fields the GitHub Actions require, npm's
// trusted publishers, the push, the commit release that persists the new trusted publishers, and the first sync of
// GitHub Releases.

import * as fs from 'fs'
import pc from '@brillout/picocolors'
import { generateGithubReleases } from './release-github/cli/generate-github-releases.ts'
import { getGitHubToken } from './release-github/utils/github-env.ts'
import { getCompanionPlatformPackageOwners } from './release-npm/companionPackages.ts'
import {
  getCommitReleaseStep,
  getConnectStep,
  getPackagesLabel,
  logConnected,
  type ConnectStep,
} from './release-npm/connectionSteps.ts'
import { getPublishingStatus, type PublishingStatus } from './release-npm/npmRegistry.ts'
import { getNpmUnavailableReason } from './release-npm/npmTrust.ts'
import { getTrustedPublisherManual } from './release-npm/trustedPublisher.ts'
import { generateGithubReleasesCommand, initCommand, npmConnectionCommand } from './commands.ts'
import {
  assertPnpm,
  getInstallSteps,
  getLockfilePath,
  getPackageJsonSteps,
  resolvePrivatePackages,
  type PackageJsonStep,
} from './packageJsonSteps.ts'
import { logManualSteps, runSteps, type Step, type StepOutcome } from './steps.ts'
import { getGitHubRepo, noGitHubRepoMessage } from './utils/githubRepo.ts'
import { getCurrentBranch, getDefaultBranch, gitFetch, gitPush, isAheadOfOrigin, isBehindOrigin } from './utils/git.ts'
import {
  getNpmReleaseWorkflow,
  getWorkflowFilesToInit,
  releaseGitHubWorkflowFile,
  releaseNpmWorkflowFile,
  workflowFileHasExtraPackages,
  writeWorkflowFiles,
  type NpmReleaseWorkflow,
  type WorkflowFile,
  type WorkflowFileOptions,
  type WorkflowFileRef,
  type WriteResult,
} from './workflowFiles.ts'
import { assertInstalledAtRoot, getFilesInsideDir, getMonorepoRootDir, getReleaseMePackages } from '../releaseMe.ts'
import { isTerminal } from '../utils/ask.ts'
import { formatHint, highlightCommand, logCommand, logDetail, logTitle, run } from '../utils.ts'

async function init(options: WorkflowFileOptions) {
  const monorepoRootDir = await getMonorepoRootDir()
  assertInstalledAtRoot(monorepoRootDir, { isInit: true })
  assertPnpm(monorepoRootDir)
  const filesMonorepo = await getFilesInsideDir(monorepoRootDir)
  const { packages, steps: privatePackageSteps } = await resolvePrivatePackages(
    monorepoRootDir,
    getReleaseMePackages(filesMonorepo, { allowPrivate: true }),
  )
  const packageNames = packages.map(({ packageName }) => packageName)
  const repo = await getGitHubRepo(monorepoRootDir)

  const { workflowFilesToInit, skipped } = getWorkflowFilesToInit(monorepoRootDir, options, packages.length > 1)
  const results = writeWorkflowFiles(monorepoRootDir, workflowFilesToInit)
  const releaseNpmResult = results.find(({ workflowFile }) => workflowFile === releaseNpmWorkflowFile)
  const hasExplicitOptions = !!(options.npm || options.github || options.lint)
  const npmWorkflow: NpmReleaseWorkflow | null = releaseNpmResult
    ? { fileName: releaseNpmWorkflowFile.fileName, filePath: releaseNpmWorkflowFile.filePath, isManaged: true }
    : !hasExplicitOptions
      ? getNpmReleaseWorkflow(monorepoRootDir)
      : null
  const companionOwners =
    npmWorkflow && !npmWorkflow.isManaged && workflowFileHasExtraPackages(monorepoRootDir, npmWorkflow)
      ? getCompanionPlatformPackageOwners(packages)
      : new Map<string, string>()
  const allNpmPackageNames = [
    ...packageNames,
    ...[...companionOwners.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  ]
  logWorkflowFiles(results, skipped, npmWorkflow)
  const releaseGitHubResult = results.find(({ workflowFile }) => workflowFile === releaseGitHubWorkflowFile)
  const changes = results.filter(({ status }) => status !== 'up-to-date')

  // The steps, in order
  const packageJsonSteps = [
    ...privatePackageSteps,
    ...(await getInstallSteps(monorepoRootDir, filesMonorepo)),
    ...(await getPackageJsonSteps(monorepoRootDir, packages, repo, !!npmWorkflow)),
  ]
  const commitStep = getCommitStep(monorepoRootDir, changes, packageJsonSteps)
  const npm = npmWorkflow ? await getNpmSteps(allNpmPackageNames, repo, npmWorkflow) : null
  const connectSteps = npm?.connectSteps ?? []
  const willCommit = changes.length > 0 || packageJsonSteps.some((step) => !step.notPossibleReason)
  const pushStep = await getPushStep(monorepoRootDir, repo, willCommit)
  const commitReleaseStep =
    npm && repo && npmWorkflow
      ? await getCommitReleaseStep(monorepoRootDir, {
          repo,
          allPackageNames: packageNames,
          companionOwners,
          connectSteps,
          packageJsonSteps,
          pushStep,
          workflowFile: npmWorkflow,
        })
      : null
  // The first sync of GitHub Releases (afterwards, the GitHub Action syncs them upon each CHANGELOG.md change)
  const syncStep = releaseGitHubResult?.status === 'created' ? await getGitHubReleaseSyncStep() : null
  const steps = [...packageJsonSteps, commitStep, ...connectSteps, pushStep, commitReleaseStep, syncStep].filter(
    (step): step is Step => !!step,
  )

  if (steps.some((step) => !step.alwaysRun)) logTitle('Set up')
  const outcomes = await runSteps(steps)
  logConnected(connectSteps, outcomes, allNpmPackageNames)
  logInitManualSteps(steps, outcomes, npm, commitStep)
}

function logWorkflowFiles(results: WriteResult[], skipped: WorkflowFile[], npmWorkflow: NpmReleaseWorkflow | null) {
  logTitle('GitHub Action', true)
  if (npmWorkflow && !npmWorkflow.isManaged) {
    console.log(`Using custom ${pc.bold(npmWorkflow.filePath)}`)
  }
  for (const workflowFile of skipped) {
    console.log(
      `Skipped ${pc.bold(workflowFile.filePath)}: it's only for monorepos — the repository has a single package`,
    )
  }
  for (const result of results) {
    const filePath = pc.bold(result.workflowFile.filePath)
    if (result.status === 'up-to-date') console.log(`${filePath} is up-to-date`)
    else console.log(`${result.status === 'created' ? 'Created' : 'Updated'} ${filePath}`)
  }
}

/** Commits the workflow files and the package.json changes. It always runs (also if the user skips the other steps). */
function getCommitStep(monorepoRootDir: string, changes: WriteResult[], packageJsonSteps: PackageJsonStep[]): Step {
  return {
    label: 'Commit',
    alwaysRun: true,
    // The package.json files that the package.json steps changed (and pnpm-lock.yaml)
    run: (isDone) => {
      const doneSteps = packageJsonSteps.filter(isDone)
      const lockfilePath = getLockfilePath(monorepoRootDir)
      return commitChanges(monorepoRootDir, changes, [
        ...doneSteps.map((step) => step.packageJsonPath),
        ...(doneSteps.some((step) => step.updatesLockfile) && fs.existsSync(lockfilePath) ? [lockfilePath] : []),
      ])
    },
    manual: null,
  }
}

/** The manual steps: the ones of the steps that weren't done, the ones of npm's trusted publishers, then the hints */
function logInitManualSteps(steps: Step[], outcomes: Map<Step, StepOutcome>, npm: NpmSteps | null, commitStep: Step) {
  const manualNpm = npm?.getManual(outcomes) ?? []
  const hints = [
    ...(npm?.getHints(outcomes) ?? []),
    // Without terminal, release-me can't ask which steps to run
    !isTerminal() &&
      steps.some((step) => !step.alwaysRun && !step.notPossibleReason) &&
      formatHint(`To let release-me do it for you, run ${pc.bold(initCommand)} in a terminal`),
  ].filter((hint): hint is string => !!hint)
  // The manual steps of npm's trusted publishers: after the package.json steps
  logManualSteps(steps, outcomes, { manual: manualNpm, before: steps[steps.indexOf(commitStep) + 1], hints })
}

async function commitChanges(monorepoRootDir: string, changes: WriteResult[], otherFilePaths: string[]) {
  const filePaths = [...changes.map((change) => change.workflowFile.filePath), ...new Set(otherFilePaths)]
  if (filePaths.length === 0) return true
  const commitMessage = changes.some(({ status }) => status === 'created')
    ? 'release-me: set up GitHub Action'
    : changes.length > 0
      ? 'release-me: update GitHub Action'
      : // Only package.json changes (the workflow files are up-to-date)
        'release-me: set up'
  await run(['git', 'add', '--', ...filePaths], { cwd: monorepoRootDir })
  // Only commit these files (`$ git commit -- <file>` ignores other staged changes)
  await run(['git', 'commit', '--quiet', '-m', commitMessage, '--', ...filePaths], { cwd: monorepoRootDir })
  console.log(`Committed ${pc.dim(`(${commitMessage})`)}`)
  return true
}

/** Pushes the commit to the default branch: the GitHub Actions run the workflow files of the default branch */
async function getPushStep(monorepoRootDir: string, repo: string | null, willCommit: boolean): Promise<Step | null> {
  const defaultBranch = await getDefaultBranch(monorepoRootDir)
  const branch = await getCurrentBranch(monorepoRootDir)
  // Up-to-date origin/<default branch>: whether there is something to push, and whether the push would be rejected
  if (repo && defaultBranch && branch === defaultBranch) await gitFetch(monorepoRootDir, defaultBranch)
  const isBehind = !!branch && (await isBehindOrigin(monorepoRootDir, branch))
  // Nothing to commit: only if the default branch has commits to push (e.g. the ones of a previous run)
  if (!willCommit && !(branch && branch === defaultBranch && (await isAheadOfOrigin(monorepoRootDir, branch)))) {
    return null
  }
  const getNotPossibleReason = () => {
    if (!repo) return `${pc.cyan('origin')} isn't a GitHub repository ${logDetail('$ git remote get-url origin')}`
    if (!branch) return `${pc.cyan('HEAD')} isn't a branch`
    if (!defaultBranch) return `release-me couldn't determine the default branch of ${pc.cyan('origin')}`
    if (branch !== defaultBranch) {
      return `the current branch is ${pc.cyan(branch)}, not the default branch ${pc.cyan(
        defaultBranch,
      )} (GitHub runs the GitHub Actions of the default branch)`
    }
    if (isBehind) {
      return `${pc.cyan(`origin/${branch}`)} has commits that ${pc.cyan(branch)} doesn't have: run ${highlightCommand(
        '$ git pull --rebase',
      )} first`
    }
    return null
  }
  return {
    label: `Push the commit ${pc.dim(`($ git push origin ${defaultBranch ?? branch})`)}`,
    notPossibleReason: getNotPossibleReason(),
    run: async () => {
      // E.g. nothing was committed (the user unchecked all package.json steps)
      if (!(await isAheadOfOrigin(monorepoRootDir, branch!))) return true
      return gitPush(monorepoRootDir, branch!)
    },
    manual: `Push the commit to the default branch ${
      isBehind
        ? `${highlightCommand('$ git pull --rebase')} ${highlightCommand('$ git push')}`
        : highlightCommand('$ git push')
    }`,
  }
}

async function getGitHubReleaseSyncStep(): Promise<Step> {
  return {
    label: `Create the GitHub Releases of CHANGELOG.md ${pc.dim(
      `(one per version, ${generateGithubReleasesCommand})`,
    )}`,
    notPossibleReason: (await getGitHubToken())
      ? null
      : `the environment variable ${pc.bold('GITHUB_TOKEN')} isn't set and the GitHub CLI ${pc.cyan(
          'gh',
        )} isn't logged in: run ${highlightCommand('$ gh auth login')}`,
    run: async () => {
      logCommand(generateGithubReleasesCommand)
      try {
        await generateGithubReleases({ packageArgs: [], dryRun: false })
        return true
      } catch (err) {
        console.log(err instanceof Error ? err.message : err)
        return false
      }
    },
    manual: `Create the GitHub Releases of CHANGELOG.md (one per version): run ${highlightCommand(
      generateGithubReleasesCommand,
    )}`,
  }
}

type NpmSteps = Awaited<ReturnType<typeof getNpmSteps>>
/** The steps that set up the trusted publishers of npm (the ones already set up are left untouched) */
async function getNpmSteps(packageNames: string[], repo: string | null, workflowFile: WorkflowFileRef) {
  logTitle('npm trusted publisher')
  // release-me can't connect them: all trusted publishers are set up on npmjs.com
  const isManualOnly = !repo
  const connectSteps: ConnectStep[] = []
  // The packages to publish first
  let notOnNpm: string[] = []

  if (!repo) {
    console.log(noGitHubRepoMessage)
  } else {
    const statuses = await Promise.all(
      packageNames.map(async (packageName) => ({
        packageName,
        ...(await getPublishingStatus(packageName, repo, workflowFile)),
      })),
    )
    const withStatus = (status: PublishingStatus['status']) =>
      statuses.filter((s) => s.status === status).map(({ packageName }) => packageName)
    const inUse = withStatus('in-use')
    const toConnect = withStatus('not-in-use')
    notOnNpm = withStatus('not-on-npm')
    if (inUse.length > 0) {
      console.log(`${pc.green('✅')} npm <=> GitHub connection up-to-date${getPackagesLabel(inUse, packageNames)}`)
      console.log(formatHint(`For more info, run ${pc.bold(npmConnectionCommand)}`))
    }
    if (toConnect.length > 0) {
      console.log(
        `${pc.red('❌')} npm <=> GitHub connection not in use yet${getPackagesLabel(toConnect, packageNames)}`,
      )
    }
    for (const { packageName, status } of statuses) {
      if (status === 'not-on-npm') console.log(`${pc.yellow('⚠️')}  ${pc.cyan(packageName)} isn't on npm yet`)
      if (status === 'unknown') console.log(`${pc.yellow('⚠️')}  ${pc.cyan(packageName)}: npm's registry didn't reply`)
    }
    const npmUnavailableReason = toConnect.length > 0 ? await getNpmUnavailableReason() : null
    // Why release-me can't connect it (yet)
    const notPossibleReasons = {
      'not-in-use': npmUnavailableReason,
      'not-on-npm': `it isn't on npm yet: publish its first version manually (${highlightCommand('$ pnpm publish')})`,
      unknown: "npm's registry didn't reply",
    }
    for (const { packageName, status } of statuses) {
      if (status !== 'in-use') {
        connectSteps.push(getConnectStep(packageName, repo, notPossibleReasons[status], undefined, workflowFile))
      }
    }
  }

  return {
    connectSteps,
    /** The manual steps of the trusted publishers that weren't set up */
    getManual(outcomes: Map<Step, StepOutcome>): string[][] {
      const notConnected = isManualOnly
        ? packageNames
        : connectSteps
            .filter((step) => outcomes.get(step) !== 'done')
            .map(({ packageName }) => packageName)
            .filter((p) => !notOnNpm.includes(p))
      const manual: string[][] = notOnNpm.map((packageName) => [
        `Publish the first version of ${pc.cyan(packageName)} manually (${highlightCommand(
          '$ pnpm publish',
        )}), then run ${pc.bold(initCommand)} again`,
      ])
      if (notConnected.length > 0) manual.push(getTrustedPublisherManual(notConnected, repo, workflowFile))
      return manual
    },
    getHints(outcomes: Map<Step, StepOutcome>): string[] {
      const hints: string[] = []
      // E.g. npm allows only one trusted publisher per package, and the package already has one
      if (connectSteps.some((step) => outcomes.get(step) === 'failed')) {
        hints.push(formatHint(`To replace the existing connection, run ${pc.bold(npmConnectionCommand)}`))
      }
      return hints
    },
  }
}
