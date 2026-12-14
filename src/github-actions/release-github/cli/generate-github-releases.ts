export { generateGithubReleases }

// `$ pnpm exec release-me generate-github-releases` keeps GitHub Releases in sync with CHANGELOG.md, see https://github.com/brillout/release-me#github-action-github-release
// - It creates any missing release, rewrites any whose notes have drifted from the changelog, and deletes any whose version is no longer in the changelog.
// - CHANGELOG.md is the source of truth: GitHub Releases are completely derived from it.
// - Run by the GitHub Action .github/workflows/release-github.yml (see ../../workflowFiles.ts), or locally (e.g. with --dry-run).

import { execFileSync } from 'node:child_process'
import pc from '@brillout/picocolors'
import { getPackages, getPackagesToSync } from '../sync-github-releases/packages.ts'
import { syncPackage, type SyncContext } from '../sync-github-releases/sync-package.ts'
import { createReleasesClientFromEnv, getGitHubToken, getPushedFiles, getRepo } from '../utils/github-env.ts'
import {
  getGitHubReleaseWorkflow,
  hasWorkflowDispatch,
  isWorkflowFileUpToDate,
  releaseGitHubWorkflowFile,
  workflowFileRunsNpmRelease,
  type WorkflowFileRef,
} from '../../workflowFiles.ts'
import { generateGithubReleasesCommand } from '../../commands.ts'
import { fail } from '../../utils/fail.ts'
import { DEFAULT_BRANCH } from '../../utils/git.ts'
import { getRunWorkflowCta, getWorkflowLink } from '../../utils/workflowLink.ts'
import { getMonorepoRootDir } from '../../../releaseMe.ts'
import { highlightCommand, logDetail } from '../../../utils.ts'

async function generateGithubReleases({
  packageArgs,
  dryRun,
}: { packageArgs: string[]; dryRun: boolean }): Promise<void> {
  // The directories passed as arguments are relative to where the command is run
  const cwd = process.cwd()
  const monorepoRootDir = await getMonorepoRootDir()
  // The paths of the CHANGELOG.md files (read from disk, and passed to git) are relative to the repository root
  process.chdir(monorepoRootDir)
  // E.g. after upgrading release-me without re-running `$ pnpm exec release-me init`
  const githubWorkflow = getGitHubReleaseWorkflow(monorepoRootDir)
  if (
    process.env.GITHUB_ACTIONS &&
    (!githubWorkflow ||
      (githubWorkflow.isManaged && !isWorkflowFileUpToDate(monorepoRootDir, releaseGitHubWorkflowFile)))
  ) {
    fail(releaseGitHubWorkflowFile.outdated)
  }
  if (
    process.env.GITHUB_ACTIONS &&
    ((process.env.GITHUB_REF_TYPE && process.env.GITHUB_REF_TYPE !== 'branch') ||
      (process.env.GITHUB_REF_NAME && process.env.GITHUB_REF_NAME !== DEFAULT_BRANCH))
  ) {
    const ref = process.env.GITHUB_REF_NAME
      ? `${process.env.GITHUB_REF_TYPE ?? 'ref'} ${pc.bold(process.env.GITHUB_REF_NAME)}`
      : `ref type ${pc.bold(process.env.GITHUB_REF_TYPE!)}`
    fail(
      `generate-github-releases can only run on branch ${pc.bold(
        DEFAULT_BRANCH,
      )} (current ref: ${ref}): full CHANGELOG.md sync from an older tag or branch would delete newer GitHub Releases. Guard the job with ${pc.bold(
        `if: github.event_name == 'push' && github.ref_type == 'branch' && github.ref_name == '${DEFAULT_BRANCH}'`,
      )}.`,
    )
  }
  if (process.env.GITHUB_ACTIONS) {
    assertLatestDefaultBranchCheckout(monorepoRootDir)
  }

  const { packages, hasMultiplePackages } = await getPackages(monorepoRootDir)
  const packagesToSync = getPackagesToSync(packages, { packageArgs, cwd, pushedFiles: getPushedFiles() })
  if (packagesToSync.length === 0) {
    console.log('No CHANGELOG.md changes detected — nothing to sync.')
    return
  }

  // Locally, without token: only offer "Run workflow" for a standalone GitHub Releases workflow with workflow_dispatch
  const canUseWorkflow =
    githubWorkflow &&
    (githubWorkflow.isManaged
      ? isWorkflowFileUpToDate(monorepoRootDir, releaseGitHubWorkflowFile)
      : !workflowFileRunsNpmRelease(monorepoRootDir, githubWorkflow) &&
        hasWorkflowDispatch(monorepoRootDir, githubWorkflow))
  if (!dryRun && !process.env.GITHUB_ACTIONS && canUseWorkflow && !(await getGitHubToken())) {
    await logRunWorkflow(packageArgs, githubWorkflow)
    return
  }

  const { client, repo } = await createReleasesClientFromEnv(dryRun)
  const context: SyncContext = { client, repo, hasMultiplePackages }

  const skippedReleaseTags: string[] = []
  for (const pkg of packagesToSync) skippedReleaseTags.push(...(await syncPackage(pkg, context)))
  if (skippedReleaseTags.length > 0) warnSkipped(skippedReleaseTags)
}

function assertLatestDefaultBranchCheckout(monorepoRootDir: string): void {
  const headSha = tryGitRevParse(monorepoRootDir, 'HEAD')
  const isRerun = Number(process.env.GITHUB_RUN_ATTEMPT) > 1
  const hasOrigin = hasGitRemote(monorepoRootDir, 'origin')
  if (!hasOrigin) {
    const originMainSha = tryGitRevParse(monorepoRootDir, `refs/remotes/origin/${DEFAULT_BRANCH}`)
    if (headSha && originMainSha && headSha !== originMainSha) {
      fail(
        `HEAD (${headSha.slice(0, 7)}) is not the latest commit of origin/${DEFAULT_BRANCH} (${originMainSha.slice(
          0,
          7,
        )}): full CHANGELOG.md sync from an older snapshot would delete newer GitHub Releases. Check out ${pc.bold(
          `ref: ${DEFAULT_BRANCH}`,
        )} or re-run on the latest commit.`,
      )
    }
    if (isRerun && (!headSha || !originMainSha)) {
      fail(
        `Refusing to run full CHANGELOG.md sync on a workflow rerun (GITHUB_RUN_ATTEMPT=${
          process.env.GITHUB_RUN_ATTEMPT
        }) without verifying HEAD matches origin/${DEFAULT_BRANCH}: check out ${pc.bold(
          `ref: ${DEFAULT_BRANCH}`,
        )} or run on the latest ${DEFAULT_BRANCH} commit.`,
      )
    }
    return
  }

  const remoteMainSha = tryGitLsRemoteHead(monorepoRootDir, DEFAULT_BRANCH)
  if (!headSha || !remoteMainSha) {
    fail(
      `Could not verify that HEAD matches origin/${DEFAULT_BRANCH}: refusing to run full CHANGELOG.md sync from an unverifiable snapshot that could delete newer GitHub Releases.`,
    )
  }
  if (headSha === remoteMainSha) return
  // If only non-CHANGELOG files changed since HEAD, this checkout's CHANGELOG.md is still authoritative.
  if (isChangelogIdenticalToRemoteHead(monorepoRootDir, headSha, DEFAULT_BRANCH)) return
  fail(
    `HEAD (${headSha.slice(0, 7)}) is behind origin/${DEFAULT_BRANCH} (${remoteMainSha.slice(
      0,
      7,
    )}) and CHANGELOG.md has changed since HEAD: full CHANGELOG.md sync from an older snapshot would delete newer GitHub Releases. Check out ${pc.bold(
      `ref: ${DEFAULT_BRANCH}`,
    )} or re-run on the latest commit.`,
  )
}

function hasGitRemote(cwd: string, remote: string): boolean {
  try {
    execFileSync('git', ['remote', 'get-url', remote], { cwd, stdio: ['ignore', 'ignore', 'ignore'] })
    return true
  } catch {
    return false
  }
}

function isChangelogIdenticalToRemoteHead(cwd: string, headSha: string, branch: string): boolean {
  try {
    execFileSync('git', ['fetch', '--quiet', '--no-tags', 'origin', `refs/heads/${branch}`], {
      cwd,
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 15_000,
    })
    const diff = execFileSync(
      'git',
      ['diff', '--name-only', headSha, 'FETCH_HEAD', '--', 'CHANGELOG.md', ':(glob)**/CHANGELOG.md'],
      { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim()
    return diff === ''
  } catch {
    return false
  }
}

function tryGitLsRemoteHead(cwd: string, branch: string): string | null {
  try {
    const stdout = execFileSync('git', ['ls-remote', '--heads', 'origin', `refs/heads/${branch}`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    }).trim()
    const match = /^([0-9a-f]{40})\s+/i.exec(stdout)
    return match ? match[1]! : null
  } catch {
    return null
  }
}

function tryGitRevParse(cwd: string, ref: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--verify', '--quiet', ref], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  }
}

// After all other releases are synced: the releases whose missing git tag the token isn't allowed to create (see
// isTagCreationForbidden()). A warning, not a failure: everything else is synced, and the GitHub Action can't do better.
function warnSkipped(skippedReleaseTags: string[]): void {
  const releases = skippedReleaseTags.map((releaseTag) => pc.bold(releaseTag)).join(', ')
  const cause = `GitHub only lets a token with the ${pc.bold('workflows')} permission tag a commit whose ${pc.bold(
    '.github/workflows/',
  )} differs from the current one`
  if (process.env.GITHUB_ACTIONS) {
    const msg = `Skipped the GitHub Releases ${releases}: their git tags are missing, and the GitHub Action isn't allowed to create them (${cause}, which the GitHub Action can't get). Create them from your machine instead (once): run ${pc.cyan(
      generateGithubReleasesCommand,
    )} ${logDetail('if GitHub refuses your token too, run $ gh auth refresh -s workflow first')}.`
    // Shown as a warning annotation of the run (annotations don't render colors)
    console.log(`::warning::${pc.rm(msg)}`)
    return
  }
  console.warn(
    pc.yellow(
      `Skipped the GitHub Releases ${releases}: their git tags are missing, and your token isn't allowed to create them (${cause}). Run ${pc.cyan(
        '$ gh auth refresh -s workflow',
      )} (or give ${pc.bold('GITHUB_TOKEN')} the ${pc.bold('Workflows')} permission), then re-run ${pc.cyan(
        generateGithubReleasesCommand,
      )}.`,
    ),
  )
}

async function logRunWorkflow(packageArgs: string[], workflowFile: WorkflowFileRef = releaseGitHubWorkflowFile) {
  const { fileName, filePath } = workflowFile
  const runWorkflow = getRunWorkflowCta(getWorkflowLink(workflowFile, await getRepo()))
  console.log(
    `The environment variable ${pc.bold('GITHUB_TOKEN')} isn't set and the GitHub CLI ${pc.cyan(
      'gh',
    )} isn't logged in (run ${highlightCommand(
      '$ gh auth login',
    )}), so release-me can't sync GitHub Releases from your machine.`,
  )
  console.log(
    `To let the GitHub Action ${pc.bold(fileName)} sync them${
      packageArgs.length > 0 ? ' (it syncs all packages)' : ''
    }, push ${pc.bold(filePath)} (if it isn't on GitHub yet), then ${runWorkflow}.`,
  )
}
