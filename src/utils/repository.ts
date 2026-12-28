import type { RepositoryInfo } from '../types/messages'

const RESERVED_SEGMENTS = new Set([
  '404',
  'about',
  'account',
  'apps',
  'collections',
  'contact',
  'enterprise',
  'events',
  'explore',
  'features',
  'login',
  'logout',
  'marketplace',
  'new',
  'notifications',
  'organizations',
  'orgs',
  'pricing',
  'search',
  'security',
  'session',
  'settings',
  'signup',
  'sponsors',
  'topics',
  'trending',
])

const OWNER_REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/
const REPO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function detectRepository(url: string): RepositoryInfo | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }

  if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
    return null
  }

  const segments = parsed.pathname.split('/').filter(Boolean)
  if (segments.length < 2) {
    return null
  }

  const [owner, repo] = segments
  let normalizedOwner: string
  let normalizedRepo: string
  try {
    normalizedOwner = decodeURIComponent(owner).toLowerCase()
    normalizedRepo = decodeURIComponent(repo)
  } catch {
    return null
  }

  if (
    RESERVED_SEGMENTS.has(normalizedOwner) ||
    !OWNER_REPO_PATTERN.test(normalizedOwner) ||
    !REPO_PATTERN.test(normalizedRepo)
  ) {
    return null
  }

  return {
    owner: normalizedOwner,
    repo: normalizedRepo,
    repositoryUrl: `https://github.com/${normalizedOwner}/${normalizedRepo}`,
  }
}
