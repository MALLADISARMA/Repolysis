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

export interface RepositoryQuestionContext {
  path: string
  content: string
}

export interface RepositoryQuestionReference {
  path: string
  excerpt: string
  start_line?: number | null
  end_line?: number | null
}

export interface RepositoryQuestionRequest {
  owner: string
  repo: string
  repository_url: string
  question: string
  context: RepositoryQuestionContext[]
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
}

export interface RepositoryQuestionResponse {
  success: true
  answer: string
  references: RepositoryQuestionReference[]
  mode: 'ai' | 'grounded'
}

export function toAnalyzeRequest(repository: RepositoryInfo): AnalyzeRepositoryRequest {
  return {
    owner: repository.owner,
    repo: repository.repo,
    repository_url: repository.repositoryUrl,
  }
}
