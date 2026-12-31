import { useMemo, useState } from 'react'
import { askRepositoryQuestion, ApiError } from '../services/api'
import { GitHubApiError } from '../services/github'
import FormattedAnswer from './FormattedAnswer'
import {
  analyzeRepositoryArchitecture,
  groundedFallback,
  retrieveRepositoryContext,
} from '../services/repositoryIntelligence'
import type { GitHubRepository, RepositoryFileNode } from '../types/github'
import type { RepositoryQuestionResponse } from '../types/api'

interface RepositoryIntelligenceProps {
  metadata: GitHubRepository
  tree: RepositoryFileNode[]
  treeComplete: boolean
}

export default function RepositoryIntelligence({
  metadata,
  tree,
  treeComplete,
}: RepositoryIntelligenceProps) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<RepositoryQuestionResponse | null>(null)
  const [answeredQuestion, setAnsweredQuestion] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const [error, setError] = useState('')
  const architecture = useMemo(() => analyzeRepositoryArchitecture(tree), [tree])

  const ask = async (prompt = question) => {
    const trimmed = prompt.trim()
    if (!trimmed || status === 'loading') return
    setQuestion(trimmed)
    setStatus('loading')
    setError('')
    setAnswer(null)
    setAnsweredQuestion('')
    try {
      const context = await retrieveRepositoryContext(metadata, tree, trimmed)
      let result: RepositoryQuestionResponse
      try {
        result = await askRepositoryQuestion({
          owner: metadata.owner,
          repo: metadata.name,
          repository_url: metadata.url,
          question: trimmed,
          context,
        })
      } catch (caught) {
        if (caught instanceof ApiError) {
          result = groundedFallback(trimmed, metadata, context, architecture)
        } else {
          throw caught
        }
      }
      setAnswer(result)
      setAnsweredQuestion(trimmed)
      setStatus('idle')
    } catch (caught) {
      setError(caught instanceof GitHubApiError ? caught.message : 'Could not retrieve repository context.')
      setStatus('error')
    }
  }

  return (
    <section className="explorer-card intelligence-card">
      <div className="explorer-card-heading compact-heading">
        <div>
          <p className="eyebrow">Repository intelligence</p>
          <h3>Ask about this codebase</h3>
        </div>
        <span className="mode-badge">{treeComplete ? 'Full tree' : 'Large repository'}</span>
      </div>

      <div className="architecture-summary">
        <div>
          <span>Entry points</span>
          <strong>{architecture.entryPoints.length}</strong>
        </div>
        <div>
          <span>Important modules</span>
          <strong>{architecture.importantModules.length}</strong>
        </div>
        <div>
          <span>Directories</span>
          <strong>{architecture.directories.length}</strong>
        </div>
      </div>

      <div className="suggested-questions" aria-label="Suggested questions">
        {[
          'What is this repository architecture?',
          'What are the main entry points?',
          'How does the application flow work?',
        ].map((suggestion) => (
          <button type="button" key={suggestion} onClick={() => void ask(suggestion)}>
            {suggestion}
          </button>
        ))}
      </div>

      <form
        className="question-form"
        onSubmit={(event) => {
          event.preventDefault()
          void ask()
        }}
      >
        <label htmlFor="repository-question">Question</label>
        <textarea
          id="repository-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask about architecture, modules, data flow, or setup"
          rows={3}
          disabled={status === 'loading'}
        />
        <button type="submit" className="primary-button" disabled={status === 'loading' || !question.trim()}>
          {status === 'loading' ? <><span className="spinner" /> Reading repository…</> : <>Ask repository <span aria-hidden="true">→</span></>}
        </button>
      </form>

      {status === 'error' && <p className="source-error" role="alert">{error}</p>}
      {answer && (
        <article className="answer-card" aria-live="polite">
          <div className="answer-heading">
            <div className="answer-title-group">
              <span className={`answer-status-mark${answer.mode === 'ai' ? ' answer-status-ai' : ''}`} aria-hidden="true">
                {answer.mode === 'ai' ? '✦' : '⌁'}
              </span>
              <div>
                <strong>{answer.mode === 'ai' ? 'AI response' : 'Grounded answer'}</strong>
                <span className="answer-subtitle">
                  {answer.mode === 'ai' ? 'Based on selected repository files' : 'Based on retrieved repository context'}
                </span>
              </div>
            </div>
            <span className="reference-count">
              {answer.references.length} {answer.references.length === 1 ? 'source' : 'sources'}
            </span>
          </div>
          <div className="question-echo">
            <span>You asked</span>
            <p>{answeredQuestion}</p>
          </div>
          <FormattedAnswer text={answer.answer} />
          {answer.references.length > 0 && (
            <div className="answer-sources">
              <h4>Repository sources</h4>
              <div className="reference-list">
                {answer.references.map((reference, index) => (
                  <details key={reference.path}>
                    <summary>
                      <span className="reference-index">{index + 1}</span>
                      <code>{reference.path}</code>
                    </summary>
                    <pre><code>{reference.excerpt}</code></pre>
                  </details>
                ))}
              </div>
            </div>
          )}
        </article>
      )}
    </section>
  )
}
