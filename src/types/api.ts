import type { RepositoryInfo } from './messages'

export interface AnalyzeRepositoryRequest {
  owner: string
  repo: string
  repository_url: string
}

export interface AnalyzeRepositoryResponse {
  success: true
  message: string
  repository: {
    owner: string
    repo: string
    repository_url: string
  }
  phase: 1
}

export interface ApiErrorResponse {
  error: {
    code: string
    message: string
    details?: unknown
  }
}

export function toAnalyzeRequest(repository: RepositoryInfo): AnalyzeRepositoryRequest {
  return {
    owner: repository.owner,
    repo: repository.repo,
    repository_url: repository.repositoryUrl,
  }
}
