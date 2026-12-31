import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearGitHubCache,
  getDirectoryChildren,
  getRepository,
  getRepositoryTree,
  getSourceFile,
  GitHubApiError,
} from './github'
import type { RepositoryFileNode } from '../types/github'

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), { status, headers })
}

describe('GitHub REST service', () => {
  beforeEach(() => clearGitHubCache())
  afterEach(() => {
    vi.unstubAllGlobals()
    clearGitHubCache()
  })

  it('maps repository metadata and deduplicates concurrent requests', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      name: 'react',
      owner: { login: 'facebook' },
      description: 'A UI library',
      stargazers_count: 10,
      forks_count: 20,
      language: 'JavaScript',
      default_branch: 'main',
      html_url: 'https://github.com/facebook/react',
      updated_at: '2026-01-02T03:04:05Z',
    }))
    vi.stubGlobal('fetch', fetchMock)

    const [first, second] = await Promise.all([
      getRepository('facebook', 'react'),
      getRepository('facebook', 'react'),
    ])

    expect(first).toEqual({
      owner: 'facebook',
      name: 'react',
      description: 'A UI library',
      stars: 10,
      forks: 20,
      language: 'JavaScript',
      defaultBranch: 'main',
      url: 'https://github.com/facebook/react',
      updatedAt: '2026-01-02T03:04:05Z',
    })
    expect(second).toEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('builds a navigable tree for deeply nested paths', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({
      truncated: false,
      tree: [
        { path: 'src', type: 'tree', sha: 'src-sha' },
        { path: 'src/deep', type: 'tree', sha: 'deep-sha' },
        { path: 'src/deep/nested', type: 'tree', sha: 'nested-sha' },
        { path: 'src/deep/nested/file.py', type: 'blob', sha: 'file-sha', size: 12 },
      ],
    })))

    const result = await getRepositoryTree('pallets', 'flask', 'main')
    const source = result.entries[0]
    const deep = source.children?.[0]
    const nested = deep?.children?.[0]

    expect(result.complete).toBe(true)
    expect(nested?.children?.[0]).toMatchObject({
      name: 'file.py',
      path: 'src/deep/nested/file.py',
      type: 'file',
      sha: 'file-sha',
      size: 12,
    })
  })

  it('fetches lazy directory contents when the recursive tree is truncated', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ truncated: true, tree: [] }))
      .mockResolvedValueOnce(jsonResponse({
        tree: [{ path: 'src', type: 'tree', sha: 'src-sha' }],
      }))
      .mockResolvedValueOnce(jsonResponse({
        tree: [{ path: 'deep', type: 'tree', sha: 'deep-sha' }],
      }))
    vi.stubGlobal('fetch', fetchMock)

    const root = await getRepositoryTree('example', 'large', 'main')
    const source = root.entries[0] as RepositoryFileNode
    const children = await getDirectoryChildren('example', 'large', source)

    expect(root.complete).toBe(false)
    expect(source.children).toBeUndefined()
    expect(children[0]).toMatchObject({ name: 'deep', path: 'src/deep', type: 'directory' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('decodes UTF-8 source and rejects unsupported large files before fetching', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      type: 'file',
      size: 15,
      encoding: 'base64',
      content: 'Y29uc3QgY2Fmw6kgPSAxCg==',
    }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(getSourceFile('owner', 'repo', 'src/a.ts', 'main')).resolves.toBe('const café = 1\n')
    await expect(getSourceFile('owner', 'repo', 'huge.bin', 'main', 1024 * 1024 + 1))
      .rejects.toThrow('larger than 1 MB')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reports the GitHub unauthenticated API rate limit', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      jsonResponse({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0' }),
    ))

    await expect(getRepository('owner', 'repo')).rejects.toMatchObject({
      name: 'GitHubApiError',
      status: 403,
    } satisfies Partial<GitHubApiError>)
    await expect(getRepository('owner', 'repo')).rejects.toThrow('rate limit reached')
  })

  it('handles missing public repositories and network failures explicitly', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'Not Found' }, 404))
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(getRepository('missing', 'repo')).rejects.toThrow('not found or is not public')
    await expect(getRepository('offline', 'repo')).rejects.toThrow('Check your network connection')
  })

  it('returns an empty tree for a repository without a default branch', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await expect(getRepositoryTree('owner', 'empty', null)).resolves.toEqual({
      entries: [],
      complete: true,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
