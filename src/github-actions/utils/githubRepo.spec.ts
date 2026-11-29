import { afterEach, describe, expect, it, vi } from 'vitest'
import execa from 'execa'
import { getGitHubRepo } from './githubRepo.ts'

vi.mock('execa', () => ({ default: vi.fn() }))

// getGitHubRepo() caches the current name of each repository: each test uses its own repository
function mockOrigin(remoteUrl: string) {
  vi.mocked(execa).mockResolvedValue({ stdout: `${remoteUrl}\n` } as any)
}

describe('getGitHubRepo()', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns the current name of a renamed or transferred repository', async () => {
    mockOrigin('git@github.com:brillout/telefunc.git')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ full_name: 'telefunc/telefunc' }))
    expect(await getGitHubRepo()).toBe('telefunc/telefunc')
    expect(fetchSpy.mock.calls[0]![0]).toBe('https://api.github.com/repos/brillout/telefunc')
  })

  it('asks GitHub once per repository', async () => {
    mockOrigin('https://github.com/vikejs/vike')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ full_name: 'vikejs/vike' }))
    expect(await getGitHubRepo()).toBe('vikejs/vike')
    expect(await getGitHubRepo()).toBe('vikejs/vike')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("falls back to the name of origin if GitHub doesn't tell", async () => {
    mockOrigin('https://github.com/acme/private-repo.git')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }))
    expect(await getGitHubRepo()).toBe('acme/private-repo')

    mockOrigin('https://github.com/acme/offline')
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))
    expect(await getGitHubRepo()).toBe('acme/offline')

    mockOrigin('https://github.com/acme/unexpected-reply')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ full_name: 'not a repo' }))
    expect(await getGitHubRepo()).toBe('acme/unexpected-reply')
  })

  it("returns null if origin isn't a GitHub repository", async () => {
    mockOrigin('https://gitlab.com/acme/repo.git')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await getGitHubRepo()).toBe(null)
    expect(fetchSpy).not.toHaveBeenCalled()

    vi.mocked(execa).mockRejectedValue(new Error('No such remote'))
    expect(await getGitHubRepo()).toBe(null)
  })
})
