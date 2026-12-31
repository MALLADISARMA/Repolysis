import type {
  GitHubRepository,
  GitHubTreeEntry,
  RepositoryFileNode,
  RepositoryTree,
} from '../types/github'

const API_BASE_URL = 'https://api.github.com'
const CACHE_TTL_MS = 5 * 60 * 1000
const MAX_SOURCE_SIZE = 1024 * 1024
const MAX_CACHE_ENTRIES = 100
const cache = new Map<string, { expiresAt: number; promise: Promise<unknown> }>()

export class GitHubApiError extends Error {
  public readonly status: number | null

  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'GitHubApiError'
    this.status = status
  }
}

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const found = cache.get(key)
  if (found && found.expiresAt > Date.now()) return found.promise as Promise<T>

  const now = Date.now()
  for (const [cachedKey, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(cachedKey)
  }
  while (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value
    if (oldestKey === undefined) break
    cache.delete(oldestKey)
  }

  const promise = load().catch((error: unknown) => {
    if (cache.get(key)?.promise === promise) cache.delete(key)
    throw error
  })
  cache.set(key, { expiresAt: now + CACHE_TTL_MS, promise })
  return promise
}

async function requestJson<T>(path: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    })
  } catch {
    throw new GitHubApiError('Could not reach GitHub. Check your network connection.')
  }

  if (!response.ok) {
    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      const reset = response.headers.get('x-ratelimit-reset')
      const resetText = reset
        ? ` Try again after ${new Date(Number(reset) * 1000).toLocaleTimeString()}.`
        : ''
      throw new GitHubApiError(`GitHub API rate limit reached.${resetText}`, response.status)
    }
    if (response.status === 404) {
      throw new GitHubApiError('Repository or requested resource was not found or is not public.', 404)
    }
    throw new GitHubApiError(`GitHub API request failed (${response.status}).`, response.status)
  }

  try {
    return (await response.json()) as T
  } catch {
    throw new GitHubApiError('GitHub returned an invalid API response.', response.status)
  }
}

export function getRepository(owner: string, repo: string): Promise<GitHubRepository> {
  const key = `repository:${owner}/${repo}`
  return cached(key, async () => {
    const data = await requestJson<{
      name: string
      owner: { login: string }
      description: string | null
      stargazers_count: number
      forks_count: number
      language: string | null
      default_branch: string | null
      html_url: string
      updated_at: string
    }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`)
    return {
      owner: data.owner.login,
      name: data.name,
      description: data.description,
      stars: data.stargazers_count,
      forks: data.forks_count,
      language: data.language,
      defaultBranch: data.default_branch,
      url: data.html_url,
      updatedAt: data.updated_at,
    }
  })
}

function makeTree(entries: GitHubTreeEntry[], parentPath = '', lazyDirectories = false): RepositoryFileNode[] {
  const nodes = new Map<string, RepositoryFileNode>()

  for (const entry of entries) {
    const segments = entry.path.split('/').filter(Boolean)
    let path = parentPath
    let parent: RepositoryFileNode | undefined

    segments.forEach((segment, index) => {
      path = path ? `${path}/${segment}` : segment
      const isDirectory = index < segments.length - 1 || entry.type === 'tree'
      let node = nodes.get(path)
      if (!node) {
        node = {
          name: segment,
          path,
          type: isDirectory ? 'directory' : 'file',
          sha: index === segments.length - 1 ? entry.sha : '',
          ...(index === segments.length - 1 && entry.size !== undefined ? { size: entry.size } : {}),
          ...(isDirectory
            ? lazyDirectories
              ? { children: undefined }
              : { children: [] }
            : {}),
        }
        nodes.set(path, node)
        if (parent) parent.children?.push(node)
      }
      if (index === segments.length - 1) {
        node.sha = entry.sha
        if (entry.size !== undefined) node.size = entry.size
      }
      parent = node
    })
  }

  return [...nodes.values()]
    .filter((node) =>
      node.path.slice(parentPath ? parentPath.length + 1 : 0).indexOf('/') === -1,
    )
    .sort((left, right) => {
      if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
      return left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' })
    })
}

export async function getRepositoryTree(
  owner: string,
  repo: string,
  defaultBranch: string | null,
): Promise<RepositoryTree> {
  if (!defaultBranch) return { entries: [], complete: true }
  const key = `tree:${owner}/${repo}:${defaultBranch}`
  return cached(key, async () => {
    const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/`
    const recursive = await requestJson<{ tree: GitHubTreeEntry[]; truncated: boolean }>(
      `${base}${encodeURIComponent(defaultBranch)}?recursive=1`,
    )
    if (!recursive.truncated) {
      return { entries: makeTree(recursive.tree), complete: true }
    }

    const shallow = await requestJson<{ tree: GitHubTreeEntry[] }>(
      `${base}${encodeURIComponent(defaultBranch)}`,
    )
    return { entries: makeTree(shallow.tree, '', true), complete: false }
  })
}

export function getDirectoryChildren(
  owner: string,
  repo: string,
  directory: RepositoryFileNode,
): Promise<RepositoryFileNode[]> {
  if (directory.type !== 'directory') {
    return Promise.reject(new GitHubApiError('The selected item is not a directory.'))
  }
  const key = `directory:${owner}/${repo}:${directory.sha}`
  return cached(key, async () => {
    const result = await requestJson<{ tree: GitHubTreeEntry[] }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(directory.sha)}`,
    )
    const normalized = result.tree.map((entry) => {
      const prefix = `${directory.path}/`
      const path = entry.path.startsWith(prefix)
        ? entry.path.slice(prefix.length)
        : entry.path === directory.path
          ? ''
          : entry.path.replace(/^\/+/, '')
      return { ...entry, path }
    })
    return makeTree(normalized, directory.path, true)
  })
}

export function getSourceFile(
  owner: string,
  repo: string,
  path: string,
  ref: string,
  knownSize?: number,
): Promise<string> {
  if (knownSize !== undefined && knownSize > MAX_SOURCE_SIZE) {
    return Promise.reject(
      new GitHubApiError('This file is larger than 1 MB and is not supported in the source viewer.'),
    )
  }

  const key = `file:${owner}/${repo}:${ref}:${path}`
  return cached(key, async () => {
    const encodedPath = path.split('/').map(encodeURIComponent).join('/')
    const file = await requestJson<{
      type: string
      size: number
      encoding: string
      content: string
    }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`,
    )
    if (file.type !== 'file') {
      throw new GitHubApiError('The selected path is not a file.')
    }
    if (file.size > MAX_SOURCE_SIZE) {
      throw new GitHubApiError('This file is larger than 1 MB and is not supported in the source viewer.')
    }
    if (file.encoding !== 'base64' || !file.content) {
      throw new GitHubApiError('GitHub did not provide readable source content for this file.')
    }

    try {
      const binary = atob(file.content.replace(/\s/g, ''))
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (text.includes('\0')) {
        throw new GitHubApiError('This appears to be a binary file and cannot be displayed as source.')
      }
      return text
    } catch (error) {
      if (error instanceof GitHubApiError) throw error
      throw new GitHubApiError('This file is not valid UTF-8 text and cannot be displayed.')
    }
  })
}

export function clearGitHubCache(): void {
  cache.clear()
}
