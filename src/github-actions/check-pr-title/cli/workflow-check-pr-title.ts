export { workflowCheckPrTitle }

// `$ pnpm exec release-me workflow-check-pr-title`, run by the GitHub Action (see ../../workflowFiles.ts), fails if the
// title of the pull request doesn't add the right CHANGELOG.md entries (see ../prTitle.ts).

import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fail } from '../../utils/fail.ts'
import { checkPrTitle } from '../prTitle.ts'
import { getFilesInsideDir, getMonorepoRootDir, getReleaseMePackages } from '../../../releaseMe.ts'

async function workflowCheckPrTitle() {
  const title = getPrTitle()
  const monorepoRootDir = await getMonorepoRootDir()
  const packages = getReleaseMePackages(await getFilesInsideDir(monorepoRootDir))
  const { ok, message } = checkPrTitle(title, packages, getChangedFiles(monorepoRootDir))
  if (!ok) fail(message)
  console.log(message)
}

/** The title of the pull request: GitHub Actions writes the triggering event's payload to the file at GITHUB_EVENT_PATH */
function getPrTitle(): string {
  const eventPath = process.env.GITHUB_EVENT_PATH
  const event = eventPath
    ? (JSON.parse(readFileSync(eventPath, 'utf8')) as { pull_request?: { title?: string } })
    : null
  const title = event?.pull_request?.title
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request' || typeof title !== 'string') {
    fail('This command is run by the GitHub Action check-pr-title.yml, upon pull request events.')
  }
  return title
}

/**
 * The files that the pull request modifies, relative to the repository root. HEAD is the merge commit of the pull request
 * (see check-pr-title.yml), so its diff with its first parent (the base branch) is the diff of the squash merge.
 */
function getChangedFiles(monorepoRootDir: string): string[] {
  const git = (args: string[]) => execFileSync('git', args, { cwd: monorepoRootDir, encoding: 'utf8' })
  const parents = git(['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(' ').slice(1)
  if (parents.length !== 2) {
    fail(
      "HEAD isn't the merge commit of the pull request: check-pr-title.yml should check out the default ref of the pull request, with fetch-depth: 2.",
    )
  }
  // --no-renames: a file moved out of a package's directory also modifies the package, as `$ git log -- <dir>` sees it (see getCommitsModifying())
  // -z: the paths as they are (unquoted)
  return git(['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD']).split('\0').filter(Boolean)
}
