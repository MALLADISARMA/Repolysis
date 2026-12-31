import { API_BASE_URL, ApiError } from './api'
import type { RepositoryQuestionReference } from '../types/api'
import type {
  ArchitectureResponse,
  ChatResponse,
  DocumentationResponse,
  IndexJob,
  RepositoryIdentity,
  SearchResponse,
} from '../types/knowledge'

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  const controller = new AbortController()
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, { ...init, signal: controller.signal })
    const text = await response.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      throw new ApiError('The backend returned an invalid response.', response.status)
    }
    if (!response.ok) {
      const detail = typeof body === 'object' && body !== null && 'detail' in body
        ? (body as { detail?: unknown }).detail
        : null
      const message = typeof detail === 'string' ? detail : `Request failed (${response.status}).`
      throw new ApiError(message, response.status)
    }
    return body as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The repository request timed out.', null)
    }
    throw new ApiError('Could not connect to the Repolays backend.', null)
  } finally {
    globalThis.clearTimeout(timeout)
  }
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export async function startIndex(identity: RepositoryIdentity): Promise<IndexJob> {
  const result = await request<IndexJob>('/api/v1/repository/index', json(identity))
  if (!validIndexJob(result)) {
    throw new ApiError('The backend returned an invalid indexing job.', null)
  }
  return result
}

export async function getIndexJob(jobId: string): Promise<IndexJob> {
  const result = await request<IndexJob>(`/api/v1/repository/index/${encodeURIComponent(jobId)}`, {}, 10_000)
  if (!validIndexJob(result)) throw new ApiError('The backend returned an invalid indexing job.', null)
  return result
}

function validIndexJob(value: unknown): value is IndexJob {
  if (typeof value !== 'object' || value === null) return false
  const job = value as Partial<IndexJob>
  return typeof job.job_id === 'string' && typeof job.repository === 'string' &&
    typeof job.message === 'string' && Number.isInteger(job.progress) &&
    Number(job.progress) >= 0 && Number(job.progress) <= 100 &&
    Number.isInteger(job.files_indexed) && Number(job.files_indexed) >= 0 &&
    Number.isInteger(job.chunks_indexed) && Number(job.chunks_indexed) >= 0 &&
    (job.commit_sha === null || typeof job.commit_sha === 'string') &&
    (job.status === 'queued' || job.status === 'running' || job.status === 'complete' || job.status === 'error')
}

export async function getIndexStatus(owner: string, repo: string): Promise<{
  indexed: boolean
  repository: string
  index: null | { commit_sha: string; files_indexed: number; chunks_indexed: number; indexed_at: number; embedding_model: string }
}> {
  return request(`/api/v1/repository/index/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {}, 10_000)
}

export async function searchCode(identity: RepositoryIdentity, query: string): Promise<SearchResponse> {
  const result = await request<SearchResponse>('/api/v1/repository/search', json({ ...identity, query, limit: 10 }))
  if (!result?.success || !Array.isArray(result.results) || !result.results.every((item) =>
    typeof item.path === 'string' && Number.isInteger(item.start_line) && Number.isInteger(item.end_line) &&
    typeof item.content === 'string' && typeof item.score === 'number')) {
    throw new ApiError('The backend returned invalid search results.', null)
  }
  return result
}

export async function chatWithRepository(
  identity: RepositoryIdentity,
  question: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
): Promise<ChatResponse> {
  const result = await request<ChatResponse>('/api/v1/repository/chat', json({ ...identity, question, history }), 45_000)
  if (!result?.success || typeof result.answer !== 'string' || !Array.isArray(result.references) ||
      (result.mode !== 'ai' && result.mode !== 'grounded') || typeof result.sufficient_evidence !== 'boolean') {
    throw new ApiError('The backend returned an invalid repository answer.', null)
  }
  return result
}

export async function explainCode(
  identity: RepositoryIdentity,
  path: string,
  startLine?: number,
  endLine?: number,
  selection?: string,
): Promise<ChatResponse> {
  const result = await request<ChatResponse>('/api/v1/repository/explain', json({
    ...identity, path, start_line: startLine, end_line: endLine, selection,
  }), 45_000)
  if (!validChatResponse(result)) throw new ApiError('The backend returned an invalid code explanation.', null)
  return result
}

function validChatResponse(value: unknown): value is ChatResponse {
  if (typeof value !== 'object' || value === null) return false
  const result = value as Partial<ChatResponse>
  return result.success === true && typeof result.answer === 'string' &&
    Array.isArray(result.references) && validReferences(result.references) &&
    (result.mode === 'ai' || result.mode === 'grounded') &&
    typeof result.commit_sha === 'string' && Number.isInteger(result.context_chunks) &&
    typeof result.sufficient_evidence === 'boolean'
}

export async function generateDocumentation(
  identity: RepositoryIdentity,
  kind: 'overview' | 'module' | 'api' | 'architecture' | 'setup' | 'workflow',
  path?: string,
): Promise<DocumentationResponse> {
  const result = await request<DocumentationResponse>('/api/v1/repository/documentation', json({ ...identity, kind, path }), 45_000)
  if (!result?.success || typeof result.markdown !== 'string' || !Array.isArray(result.references)) {
    throw new ApiError('The backend returned invalid documentation.', null)
  }
  return result
}

export async function getArchitecture(owner: string, repo: string): Promise<ArchitectureResponse> {
  const result = await request<ArchitectureResponse>(
    `/api/v1/repository/architecture/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    {}, 15_000,
  )
  if (!result?.success || !Array.isArray(result.edges)) throw new ApiError('The backend returned invalid architecture data.', null)
  return result
}

export function validReferences(value: unknown): value is RepositoryQuestionReference[] {
  return Array.isArray(value) && value.every((item) => typeof item?.path === 'string' && typeof item?.excerpt === 'string')
}
