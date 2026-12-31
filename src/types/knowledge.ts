import type { RepositoryQuestionReference } from './api'

export interface RepositoryIdentity {
  owner: string
  repo: string
  repository_url: string
}

export interface IndexJob {
  job_id: string
  repository: string
  status: 'queued' | 'running' | 'complete' | 'error'
  progress: number
  message: string
  commit_sha: string | null
  files_indexed: number
  chunks_indexed: number
}

export interface CodeSearchResult {
  path: string
  start_line: number
  end_line: number
  language: string
  content: string
  score: number
  commit_sha: string
}

export interface SearchResponse {
  success: true
  repository: string
  commit_sha: string
  results: CodeSearchResult[]
  message: string | null
}

export interface ChatResponse {
  success: true
  answer: string
  references: RepositoryQuestionReference[]
  mode: 'ai' | 'grounded'
  commit_sha: string
  context_chunks: number
  sufficient_evidence: boolean
}

export interface DocumentationResponse {
  success: true
  title: string
  markdown: string
  references: RepositoryQuestionReference[]
  commit_sha: string
  mode: 'ai' | 'grounded'
}

export interface ArchitectureResponse {
  success: true
  repository: string
  commit_sha: string
  edges: Array<{
    source: string
    target: string
    kind: string
    evidence: string
    line: number
    inferred: boolean
  }>
  message: string | null
}
