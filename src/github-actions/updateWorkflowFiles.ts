export { updateWorkflowFilesForRelease }
export { logWorkflowFiles }
export { commitChanges }

import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import pc from '@brillout/picocolors'
import { assertUsage, logTitle, run, run__return } from '../utils.ts'
import { initCommand } from './commands.ts'
import { getLockfilePath } from './packageJsonSteps.ts'
import { getCurrentBranch, getDefaultBranch, getFileOnOrigin, gitPush } from './utils/git.ts'
import {
  getWorkflowFileExpected,
  getWorkflowFileOld,
  isWorkflowFileUpToDate,
  releaseNpmWorkflowFile,
  writeWorkflowFiles,
  type WorkflowFile,
  type WriteResult,
} from './workflowFiles.ts'

/** Update the workflows already set up. For a GitHub commit release, push and return the branch to dispatch from. */
async function updateWorkflowFilesForRelease(monorepoRootDir: string, workflows: WorkflowFile[], push: boolean) {
  const outdated = workflows.filter((workflow) => !isWorkflowFileUpToDate(monorepoRootDir, workflow))
  if (outdated.length === 0) return push ? getBranchWithUpdatedWorkflow(monorepoRootDir) : undefined
  for (const workflow of outdated) {
    const old = getWorkflowFileOld(monorepoRootDir, workflow)
    if (old) {
      throw new Error(
        `Run ${pc.bold(initCommand)} to migrate ${old.filePath} and its npm trusted publisher to ${workflow.fileName}.`,
      )
    }
  }
  await assertReleaseMeMatchesLockfile(monorepoRootDir)
  const branch = push ? await getCurrentBranch(monorepoRootDir) : null
  assertUsage(!push || branch, 'Check out a branch so release-me can push the updated workflow before dispatching it.')

  try {
    const changes = writeWorkflowFiles(monorepoRootDir, outdated)
    logWorkflowFiles(changes)
    await commitChanges(monorepoRootDir, changes, [])
  } catch (error) {
    // The tree was clean before the release. Undo partial writes or staging (e.g. a commit hook rejected the update).
    await run(['git', 'restore', '--staged', '--worktree', '--', ...outdated.map((workflow) => workflow.filePath)], {
      cwd: monorepoRootDir,
    })
    throw error
  }
  if (branch) {
    if (!(await gitPush(monorepoRootDir, branch))) {
      throw new Error(`Push the workflow commit to origin/${branch}, then re-run the release.`)
    }
    return branch
  }
}

/** A retry after the push must still dispatch the updated workflow if the default branch has an older definition. */
async function getBranchWithUpdatedWorkflow(cwd: string) {
  const branch = await getCurrentBranch(cwd)
  if (!branch) return
  const defaultBranch = await getDefaultBranch(cwd)
  if (branch === defaultBranch) return
  const { filePath } = releaseNpmWorkflowFile
  const onBranch = await getFileOnOrigin(cwd, branch, filePath)
  if (onBranch !== getWorkflowFileExpected(releaseNpmWorkflowFile)) return
  if (!defaultBranch || (await getFileOnOrigin(cwd, defaultBranch, filePath)) !== onBranch) return branch
}

/** After e.g. a git pull, stale node_modules could silently downgrade the workflow committed by a newer release-me. */
async function assertReleaseMeMatchesLockfile(monorepoRootDir: string) {
  if (!fs.existsSync(getLockfilePath(monorepoRootDir))) return
  const thisPackageDir = fileURLToPath(new URL('../../', import.meta.url))
  const { name, version } = JSON.parse(fs.readFileSync(path.join(thisPackageDir, 'package.json'), 'utf8')) as {
    name: string
    version: string
  }
  type Dependency = { version: string; path: string }
  type Project = { dependencies?: Record<string, Dependency>; devDependencies?: Record<string, Dependency> }
  let locked: Dependency | undefined
  try {
    const output = await run__return(
      ['pnpm', 'list', '--lockfile-only', '--json', '--depth', '0', name],
      monorepoRootDir,
    )
    const [project] = JSON.parse(output) as Project[]
    locked = project?.dependencies?.[name] ?? project?.devDependencies?.[name]
  } catch {
    // Older pnpm versions don't support listing from the lockfile.
  }
  assertUsage(
    locked,
    `Couldn't verify ${name} against pnpm-lock.yaml. Run ${pc.bold('$ pnpm install')} and ${pc.bold(
      initCommand,
    )} to update the workflow.`,
  )
  const matches = locked.version.startsWith('link:')
    ? path.resolve(locked.path) === path.resolve(thisPackageDir)
    : locked.version === version
  assertUsage(
    matches,
    `The installed ${name} (${version}) differs from pnpm-lock.yaml (${locked.version}). Run ${pc.bold(
      '$ pnpm install',
    )} and re-run the release.`,
  )
}

function logWorkflowFiles(results: WriteResult[]) {
  logTitle('GitHub Action', true)
  for (const result of results) {
    const filePath = pc.bold(result.workflowFile.filePath)
    if (result.status === 'up-to-date') console.log(`${filePath} is up-to-date`)
    else if (result.status === 'renamed') console.log(`Renamed ${pc.bold(result.old.filePath)} to ${filePath}`)
    else console.log(`${result.status === 'created' ? 'Created' : 'Updated'} ${filePath}`)
  }
}

async function commitChanges(monorepoRootDir: string, changes: WriteResult[], otherFilePaths: string[]) {
  // A renamed workflow file: also its removed old file
  const filePaths = [
    ...changes.flatMap((change) =>
      change.status === 'renamed'
        ? [change.old.filePath, change.workflowFile.filePath]
        : [change.workflowFile.filePath],
    ),
    ...new Set(otherFilePaths),
  ]
  if (filePaths.length === 0) return true
  const commitMessage = changes.some(({ status }) => status === 'created')
    ? 'ci: set up release-me GitHub Action'
    : changes.length > 0
      ? 'ci: update release-me GitHub Action'
      : // Only package.json changes (the workflow files are up-to-date)
        'chore: set up release-me'
  await run(['git', 'add', '--', ...filePaths], { cwd: monorepoRootDir })
  // Only commit these files (`$ git commit -- <file>` ignores other staged changes)
  await run(['git', 'commit', '--quiet', '-m', commitMessage, '--', ...filePaths], { cwd: monorepoRootDir })
  console.log(`Committed ${pc.dim(`(${commitMessage})`)}`)
  return true
}
