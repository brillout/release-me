export { generateGithubReleases }

// `$ pnpm exec release-me generate-github-releases` keeps GitHub Releases in sync with CHANGELOG.md, see https://github.com/brillout/release-me#github-action-github-release
// - It creates any missing release, rewrites any whose notes have drifted from the changelog, and deletes any whose version is no longer in the changelog.
// - CHANGELOG.md is the source of truth: GitHub Releases are completely derived from it.
// - Run by the GitHub Action sync workflow (e.g. .github/workflows/release-github.yml, see ../../workflowFiles.ts), or locally (e.g. with --dry-run).

import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import pc from '@brillout/picocolors'
import { getPackages, getPackagesToSync, type SyncPackage } from '../sync-github-releases/packages.ts'
import { syncPackage, type SyncContext } from '../sync-github-releases/sync-package.ts'
import { createReleasesClientFromEnv, getGitHubToken, getPushedFiles, getRepo } from '../utils/github-env.ts'
import {
  getGitHubReleaseWorkflow,
  hasDryRunGitHubReleaseWorkflow,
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
    (githubWorkflow
      ? githubWorkflow.isManaged && !isWorkflowFileUpToDate(monorepoRootDir, releaseGitHubWorkflowFile)
      : !(dryRun && hasDryRunGitHubReleaseWorkflow(monorepoRootDir)))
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
  const { packages, hasMultiplePackages } = await getPackages(monorepoRootDir)
  const pushedFiles = getPushedFiles()
  const packagesToSync = getPackagesToSync(packages, { packageArgs, cwd, pushedFiles })
  if (packagesToSync.length === 0) {
    console.log('No CHANGELOG.md changes detected — nothing to sync.')
    return
  }
  if (process.env.GITHUB_ACTIONS) {
    const isFullSync = pushedFiles === null && packageArgs.length === 0
    assertCurrentChangelogs(monorepoRootDir, packagesToSync, isFullSync)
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

function assertCurrentChangelogs(monorepoRootDir: string, packagesToSync: SyncPackage[], isFullSync: boolean): void {
  const headSha = tryGitRevParse(monorepoRootDir, 'HEAD')
  if (!headSha) {
    fail(
      `Could not resolve HEAD: refusing to sync GitHub Releases from an unverifiable checkout that could delete newer releases.`,
    )
  }
  const remote = getVerificationRemote(monorepoRootDir)
  const remoteMainSha = tryGitLsRemoteHead(monorepoRootDir, remote, DEFAULT_BRANCH)
  if (!remoteMainSha) {
    fail(
      `Could not verify that HEAD matches ${remote}/${DEFAULT_BRANCH}: refusing to sync GitHub Releases from an unverifiable snapshot that could delete newer releases. Check checkout credentials and re-run on the latest ${DEFAULT_BRANCH} commit.`,
    )
  }
  let authoritativeRef = 'HEAD'
  if (headSha !== remoteMainSha) {
    if (!tryGitFetch(monorepoRootDir, remote, DEFAULT_BRANCH)) {
      fail(
        `HEAD (${headSha.slice(0, 7)}) is behind ${remote}/${DEFAULT_BRANCH} (${remoteMainSha.slice(
          0,
          7,
        )}), and fetching ${remote}/${DEFAULT_BRANCH} to compare CHANGELOG.md failed: refusing to sync GitHub Releases from an unverifiable snapshot. Check checkout credentials or re-run on the latest commit.`,
      )
    }
    authoritativeRef = 'FETCH_HEAD'
    const remoteDiffPaths = isFullSync
      ? ['CHANGELOG.md', ':(glob)**/CHANGELOG.md']
      : getRemoteChangelogCandidatePaths(monorepoRootDir, packagesToSync)
    const remoteStatus = areRemoteChangelogsUnchanged(monorepoRootDir, remoteDiffPaths)
    if (remoteStatus === 'error') {
      fail(
        `HEAD (${headSha.slice(0, 7)}) is behind ${remote}/${DEFAULT_BRANCH} (${remoteMainSha.slice(
          0,
          7,
        )}), and comparing CHANGELOG.md against ${remote}/${DEFAULT_BRANCH} failed: refusing to sync GitHub Releases from an unverifiable snapshot. Check checkout credentials or re-run on the latest commit.`,
      )
    }
    if (remoteStatus === 'changed') {
      fail(
        `HEAD (${headSha.slice(0, 7)}) is behind ${remote}/${DEFAULT_BRANCH} (${remoteMainSha.slice(
          0,
          7,
        )}) and CHANGELOG.md has changed since HEAD: syncing from an older snapshot would delete newer GitHub Releases. Check out ${pc.bold(
          `ref: ${DEFAULT_BRANCH}`,
        )} or re-run on the latest commit.`,
      )
    }
  }
  const selectedPaths = [...new Set(packagesToSync.map((pkg) => pkg.changelogPath))]
  const workingStatus = doWorkingChangelogsMatchRef(monorepoRootDir, authoritativeRef, selectedPaths)
  if (workingStatus === 'error') {
    fail(
      `Could not verify that the working CHANGELOG.md matches ${remote}/${DEFAULT_BRANCH} (${remoteMainSha.slice(
        0,
        7,
      )}): refusing to sync GitHub Releases from an unverified working file that could delete newer releases.`,
    )
  }
  if (workingStatus === 'changed') {
    fail(
      `Selected CHANGELOG.md differs from ${remote}/${DEFAULT_BRANCH} (${remoteMainSha.slice(
        0,
        7,
      )}) in the working tree: syncing from a modified working file could delete newer GitHub Releases. Restore CHANGELOG.md from ${pc.bold(
        `ref: ${DEFAULT_BRANCH}`,
      )} or re-run on a clean checkout.`,
    )
  }
}

function getVerificationRemote(cwd: string): string {
  const remotes = tryGitRemotes(cwd)
  if (remotes?.includes('origin')) return 'origin'
  if (remotes?.length === 1) return remotes[0]!
  if (!remotes || remotes.length === 0) {
    fail(
      `No Git remote is configured: refusing to sync GitHub Releases without verifying HEAD against ${DEFAULT_BRANCH}. Configure an ${pc.bold(
        'origin',
      )} remote (e.g. via ${pc.bold('actions/checkout')}) and re-run on the latest ${DEFAULT_BRANCH} commit.`,
    )
  }
  fail(
    `Multiple Git remotes are configured (${remotes.join(', ')}) and none is named ${pc.bold(
      'origin',
    )}: refusing to sync GitHub Releases without knowing which remote is authoritative for ${DEFAULT_BRANCH}. Name the repository remote ${pc.bold(
      'origin',
    )} or keep a single remote.`,
  )
}

function tryGitRemotes(cwd: string): string[] | null {
  try {
    return execFileSync('git', ['remote'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .map((name) => name.trim())
      .filter(Boolean)
  } catch {
    return null
  }
}

function getRemoteChangelogCandidatePaths(monorepoRootDir: string, packagesToSync: SyncPackage[]): string[] {
  const rootDir = path.resolve(monorepoRootDir)
  const paths = new Set<string>()
  for (const pkg of packagesToSync) {
    paths.add(pkg.changelogPath)
    const relPkgDir = path.relative(rootDir, pkg.packageRootDir).split(path.sep).join('/')
    if (relPkgDir !== '') paths.add(`${relPkgDir}/CHANGELOG.md`)
  }
  return [...paths]
}

function doWorkingChangelogsMatchRef(
  cwd: string,
  ref: string,
  changelogPaths: string[],
): 'unchanged' | 'changed' | 'error' {
  try {
    for (const changelogPath of changelogPaths) {
      const tracked = execFileSync('git', ['ls-tree', '--name-only', ref, '--', changelogPath], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      if (tracked === '') return 'changed'
      const committed = execFileSync('git', ['cat-file', 'blob', `${ref}:${changelogPath}`], {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).replace(/\r\n/g, '\n')
      const onDisk = fs.readFileSync(path.join(cwd, changelogPath), 'utf8').replace(/\r\n/g, '\n')
      if (onDisk !== committed) return 'changed'
    }
    return 'unchanged'
  } catch {
    return 'error'
  }
}

function tryGitFetch(cwd: string, remote: string, branch: string): boolean {
  try {
    execFileSync('git', ['fetch', '--quiet', '--no-tags', remote, `refs/heads/${branch}`], {
      cwd,
      stdio: ['ignore', 'ignore', 'ignore'],
      timeout: 15_000,
    })
    return true
  } catch {
    return false
  }
}

function areRemoteChangelogsUnchanged(cwd: string, changelogPaths: string[]): 'unchanged' | 'changed' | 'error' {
  try {
    const diff = execFileSync('git', ['diff', '--name-only', 'HEAD', 'FETCH_HEAD', '--', ...changelogPaths], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return diff === '' ? 'unchanged' : 'changed'
  } catch {
    return 'error'
  }
}

function tryGitLsRemoteHead(cwd: string, remote: string, branch: string): string | null {
  try {
    const stdout = execFileSync('git', ['ls-remote', '--heads', remote, `refs/heads/${branch}`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    }).trim()
    const match = /^([0-9a-f]{40,64})\s+/i.exec(stdout)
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
