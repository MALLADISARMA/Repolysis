import type {
  AnalyzeRepositoryRequest,
  AnalyzeRepositoryResponse,
  ApiErrorResponse,
  RepositoryQuestionRequest,
  RepositoryQuestionResponse,
} from '../types/api'

export const API_BASE_URL =
  (import.meta.env.VITE_REPOLAYS_API_URL as string | undefined) ??
  'http://127.0.0.1:8000'

export class ApiError extends Error {
  public readonly status: number | null
  public readonly details?: unknown

  constructor(
    message: string,
    status: number | null,
    details?: unknown,
  ) {
    super(message)
    this.status = status
    this.details = details
  }
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new ApiError('The backend returned an invalid response.', response.status)
  }
}

export async function analyzeRepository(
  request: AnalyzeRepositoryRequest,
  timeoutMs = 10_000,
): Promise<AnalyzeRepositoryResponse> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/repository/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    })

    const body = await readJson(response)
    if (!response.ok) {
      const apiError = body as ApiErrorResponse
      throw new ApiError(
        apiError?.error?.message ?? `Request failed (${response.status})`,
        response.status,
        apiError?.error?.details,
      )
    }

    const result = body as AnalyzeRepositoryResponse
    if (!result?.success || !result.repository || result.phase !== 1) {
      throw new ApiError('The backend returned an unexpected response.', response.status)
    }
    return result
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The backend request timed out.', null)
    }
    throw new ApiError(
      'Could not connect to the Repolays backend. Make sure FastAPI is running on 127.0.0.1:8000.',
      null,
    )
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function checkBackendHealth(timeoutMs = 4_000): Promise<boolean> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      signal: controller.signal,
      cache: 'no-store',
    })
    if (!response.ok) return false
    const body = (await readJson(response)) as { status?: string; service?: string }
    return body.status === 'healthy' && body.service === 'repolays-backend'
  } catch {
    return false
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function askRepositoryQuestion(
  request: RepositoryQuestionRequest,
  timeoutMs = 20_000,
): Promise<RepositoryQuestionResponse> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${API_BASE_URL}/api/v1/repository/question`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    })
    const body = await readJson(response)
    if (!response.ok) {
      const apiError = body as ApiErrorResponse
      throw new ApiError(apiError?.error?.message ?? `Request failed (${response.status})`, response.status)
    }
    const result = body as RepositoryQuestionResponse
    if (
      !result?.success ||
      typeof result.answer !== 'string' ||
      !Array.isArray(result.references) ||
      !result.references.every((reference) =>
        typeof reference?.path === 'string' && typeof reference?.excerpt === 'string',
      ) ||
      (result.mode !== 'ai' && result.mode !== 'grounded')
    ) {
      throw new ApiError('The backend returned an unexpected answer.', response.status)
    }
    return result
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError('The repository question timed out.', null)
    }
    throw new ApiError('Could not connect to the Repolays backend.', null)
  } finally {
    window.clearTimeout(timeout)
  }
}
