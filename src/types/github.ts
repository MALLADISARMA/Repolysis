export interface GitHubRepository {
  owner: string
  name: string
  description: string | null
  stars: number
  forks: number
  language: string | null
  defaultBranch: string | null
  url: string
  updatedAt: string
}

export interface GitHubTreeEntry {
  path: string
  mode: string
  type: 'blob' | 'tree' | 'commit'
  sha: string
  size?: number
}

export interface RepositoryFileNode {
  name: string
  path: string
  type: 'file' | 'directory'
  sha: string
  size?: number
  children?: RepositoryFileNode[]
}

export interface RepositoryTree {
  entries: RepositoryFileNode[]
  complete: boolean
}
