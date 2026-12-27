export interface RepositoryInfo {
  owner: string
  repo: string
  repositoryUrl: string
}

export type ExtensionMessage =
  | { type: 'GET_ACTIVE_REPOSITORY' }
  | { type: 'REPOSITORY_CHANGED'; repository: RepositoryInfo | null }

export interface RepositoryUpdatedMessage {
  type: 'REPOSITORY_UPDATED'
  repository: RepositoryInfo | null
  url: string
}
