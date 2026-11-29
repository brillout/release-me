export { getGitHubRepo }
export { parseGitHubRepo }
export { noGitHubRepoMessage }

import execa from 'execa'
import pc from '@brillout/picocolors'
import { logDetail } from '../../utils.ts'

/** When getGitHubRepo() returns `null` */
const noGitHubRepoMessage = `Couldn't determine the GitHub repository of ${pc.cyan('origin')} ${logDetail(
  '$ git remote get-url origin',
)}`

/**
 * The GitHub repository of `origin`, e.g. `vikejs/vike`.
 *
 * Its current name: `origin` may still have an old name (GitHub redirects a renamed or transferred repository), while
 * npm's trusted publishing requires the current name (it's the one of the GitHub Action's OIDC token).
 */
async function getGitHubRepo(cwd?: string): Promise<string | null> {
  let remoteUrl: string
  try {
    remoteUrl = (await execa('git', ['remote', 'get-url', 'origin'], { cwd })).stdout.trim()
  } catch {
    return null
  }
  const repo = parseGitHubRepo(remoteUrl)
  if (!repo) return null
  return getCurrentName(repo)
}
function parseGitHubRepo(url: string): string | null {
  // git@github.com:vikejs/vike.git
  // https://github.com/vikejs/vike
  // git+https://github.com/vikejs/vike.git
  // ssh://git@github.com/vikejs/vike.git
  const match = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)
  return match?.[1] ?? null
}

const GITHUB_API_TIMEOUT = 10_000
const currentNames = new Map<string, Promise<string>>()
/** The current name of the GitHub repository `repo`, or `repo` itself if GitHub doesn't tell (e.g. offline, a private repository, or rate-limited) */
function getCurrentName(repo: string): Promise<string> {
  let currentName = currentNames.get(repo)
  if (!currentName) {
    currentName = fetchCurrentName(repo).then((name) => name ?? repo)
    currentNames.set(repo, currentName)
  }
  return currentName
}
async function fetchCurrentName(repo: string): Promise<string | null> {
  const token = process.env.GITHUB_TOKEN
  try {
    // GitHub redirects the old name of a repository to the repository (fetch() follows the redirect)
    const response = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'release-me',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      signal: AbortSignal.timeout(GITHUB_API_TIMEOUT),
    })
    if (!response.ok) return null
    const { full_name } = (await response.json()) as { full_name?: unknown }
    return typeof full_name === 'string' && parseGitHubRepo(`github.com/${full_name}`) === full_name ? full_name : null
  } catch {
    return null
  }
}
