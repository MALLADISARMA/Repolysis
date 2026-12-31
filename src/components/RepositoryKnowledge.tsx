import { useEffect, useMemo, useState } from 'react'
import FormattedAnswer from './FormattedAnswer'
import {
  chatWithRepository,
  explainCode,
  generateDocumentation,
  getArchitecture,
  getIndexJob,
  getIndexStatus,
  searchCode,
  startIndex,
} from '../services/knowledge'
import type { GitHubRepository } from '../types/github'
import type { ChatResponse, DocumentationResponse, IndexJob, SearchResponse } from '../types/knowledge'
import type { RepositoryQuestionReference } from '../types/api'

type Tab = 'chat' | 'search' | 'explain' | 'architecture' | 'docs'
interface SavedTurn {
  role: 'user' | 'assistant'
  content: string
  references?: RepositoryQuestionReference[]
  mode?: 'ai' | 'grounded'
}

const MAX_SAVED_TURNS = 40
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'search', label: 'Search' },
  { id: 'explain', label: 'Explain' },
  { id: 'architecture', label: 'Dependencies' },
  { id: 'docs', label: 'Docs' },
]

function identity(metadata: GitHubRepository) {
  return { owner: metadata.owner, repo: metadata.name, repository_url: metadata.url }
}

function readConversation(key: string): SavedTurn[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(value)) return []
    return value.filter((turn): turn is SavedTurn =>
      typeof turn?.role === 'string' && ['user', 'assistant'].includes(turn.role) &&
      typeof turn.content === 'string' && turn.content.length <= 4_000 &&
      (!turn.references || (Array.isArray(turn.references) && turn.references.every((ref: unknown) =>
        typeof ref === 'object' && ref !== null && 'path' in ref && 'excerpt' in ref &&
        typeof ref.path === 'string' && typeof ref.excerpt === 'string'))),
    ).slice(-MAX_SAVED_TURNS)
  } catch {
    return []
  }
}

function References({ references, onOpen }: {
  references: RepositoryQuestionReference[]
  onOpen: (path: string, line?: number) => void
}) {
  if (references.length === 0) return null
  return (
    <div className="knowledge-references">
      {references.map((reference, index) => (
        <button
          type="button"
          className="knowledge-reference"
          key={`${reference.path}:${reference.start_line ?? index}`}
          onClick={() => onOpen(reference.path, reference.start_line ?? undefined)}
          title={`Open ${reference.path}${reference.start_line ? ` at line ${reference.start_line}` : ''}`}
        >
          <code>{reference.path}{reference.start_line ? `:${reference.start_line}${reference.end_line && reference.end_line !== reference.start_line ? `–${reference.end_line}` : ''}` : ''}</code>
          <span>{reference.excerpt}</span>
        </button>
      ))}
    </div>
  )
}

export default function RepositoryKnowledge({
  metadata,
  selectedPath,
  selectedSource,
  selectedText,
  onOpenFile,
}: {
  metadata: GitHubRepository
  selectedPath: string | null
  selectedSource: string
  selectedText: string
  onOpenFile: (path: string, line?: number) => void
}) {
  const repo = useMemo(() => identity(metadata), [metadata])
  const repoKey = `${metadata.owner.toLowerCase()}/${metadata.name.toLowerCase()}`
  const conversationKey = `repolays:conversation:v1:${repoKey}`
  const [tab, setTab] = useState<Tab>('chat')
  const [indexJob, setIndexJob] = useState<IndexJob | null>(null)
  const [indexed, setIndexed] = useState(false)
  const [indexDetails, setIndexDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [conversation, setConversation] = useState<SavedTurn[]>([])
  const [question, setQuestion] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchResponse | null>(null)
  const [answer, setAnswer] = useState<ChatResponse | null>(null)
  const [documentation, setDocumentation] = useState<DocumentationResponse | null>(null)
  const [docKind, setDocKind] = useState<'overview' | 'module' | 'api' | 'architecture' | 'setup' | 'workflow'>('overview')
  const [edges, setEdges] = useState<Awaited<ReturnType<typeof getArchitecture>> | null>(null)

  useEffect(() => {
    setConversation(readConversation(conversationKey))
    setAnswer(null)
    setSearchResults(null)
    setDocumentation(null)
    setEdges(null)
    setError('')
    void getIndexStatus(metadata.owner, metadata.name)
      .then((status) => {
        setIndexed(status.indexed)
        if (status.index) {
          setIndexDetails(`${status.index.files_indexed} files · ${status.index.chunks_indexed} chunks · ${status.index.embedding_model}`)
        }
      })
      .catch(() => setIndexed(false))
  }, [conversationKey, metadata.name, metadata.owner])

  useEffect(() => {
    if (!indexJob || indexJob.status === 'complete' || indexJob.status === 'error') return
    let active = true
    const timer = window.setInterval(() => {
      void getIndexJob(indexJob.job_id)
        .then((job) => {
          if (!active) return
          setIndexJob(job)
          if (job.status === 'complete') {
            setIndexed(true)
            setIndexDetails(`${job.files_indexed} files · ${job.chunks_indexed} chunks`)
          }
          if (job.status === 'error') setError(job.message)
        })
        .catch((caught: unknown) => {
          if (active) setError(caught instanceof Error ? caught.message : 'Could not read indexing progress.')
        })
    }, 900)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [indexJob])

  const persistConversation = (next: SavedTurn[]) => {
    const bounded = next.slice(-MAX_SAVED_TURNS)
    setConversation(bounded)
    try {
      localStorage.setItem(conversationKey, JSON.stringify(bounded))
    } catch {
      setError('Conversation could not be saved in this browser. The current messages remain available until the panel closes.')
    }
  }

  const indexRepository = async () => {
    setError('')
    try {
      const job = await startIndex(repo)
      setIndexJob(job)
      if (job.status === 'complete') setIndexed(true)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not start repository indexing.')
    }
  }

  const ask = async (prompt = question) => {
    const trimmed = prompt.trim()
    if (!trimmed || busy || !indexed) return
    setBusy(true)
    setError('')
    setAnswer(null)
    try {
      const history = conversation.slice(-8).map(({ role, content }) => ({ role, content }))
      const result = await chatWithRepository(repo, trimmed, history)
      const next: SavedTurn[] = [
        ...conversation,
        { role: 'user', content: trimmed },
        { role: 'assistant', content: result.answer, references: result.references, mode: result.mode },
      ]
      persistConversation(next)
      setQuestion('')
      setAnswer(result)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not answer from the indexed repository.')
    } finally {
      setBusy(false)
    }
  }

  const doSearch = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = searchQuery.trim()
    if (!trimmed || busy || !indexed) return
    setBusy(true)
    setError('')
    setSearchResults(null)
    try {
      setSearchResults(await searchCode(repo, trimmed))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Code search failed.')
    } finally {
      setBusy(false)
    }
  }

  const explainSelected = async () => {
    if (!selectedPath || !selectedSource || busy || !indexed) return
    setBusy(true)
    setError('')
    try {
      const result = await explainCode(
        repo,
        selectedPath,
        1,
        undefined,
        (selectedText || selectedSource).slice(0, 12_000),
      )
      setAnswer(result)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Code explanation failed.')
    } finally {
      setBusy(false)
    }
  }

  const createDocs = async () => {
    if (busy || !indexed) return
    setBusy(true)
    setError('')
    setDocumentation(null)
    try {
      setDocumentation(await generateDocumentation(repo, docKind, docKind === 'module' ? selectedPath ?? undefined : undefined))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Documentation generation failed.')
    } finally {
      setBusy(false)
    }
  }

  const showArchitecture = async () => {
    if (busy || !indexed) return
    setBusy(true)
    setError('')
    try {
      setEdges(await getArchitecture(metadata.owner, metadata.name))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not load dependency relationships.')
    } finally {
      setBusy(false)
    }
  }

  const exportDocumentation = () => {
    if (!documentation) return
    const blob = new Blob([documentation.markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${metadata.owner}-${metadata.name}-${docKind}.md`.replace(/[^a-zA-Z0-9._-]/g, '-')
    anchor.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000)
  }

  return (
    <section className="explorer-card knowledge-card">
      <div className="explorer-card-heading compact-heading">
        <div>
          <p className="eyebrow">Phase 4 · repository intelligence</p>
          <h3>Understand this codebase</h3>
        </div>
        <span className={`mode-badge${indexed ? ' index-ready' : ''}`}>{indexed ? 'Indexed' : 'Not indexed'}</span>
      </div>

      <div className="index-controls">
        <button type="button" className="primary-button" onClick={() => void indexRepository()} disabled={indexJob?.status === 'queued' || indexJob?.status === 'running'}>
          {indexJob?.status === 'queued' || indexJob?.status === 'running' ? 'Indexing repository…' : indexed ? 'Re-index latest commit' : 'Index public repository'}
        </button>
        {indexDetails && <span>{indexDetails}</span>}
      </div>
      {indexJob && (indexJob.status === 'queued' || indexJob.status === 'running') && (
        <div className="index-progress" role="status" aria-live="polite">
          <div><span>{indexJob.message}</span><strong>{indexJob.progress}%</strong></div>
          <progress max={100} value={indexJob.progress} />
        </div>
      )}
      {!indexed && !error && <p className="subtle-copy">Index this public repository to enable semantic search, repository chat, code explanations, and documentation generation.</p>}

      <div className="knowledge-tabs" role="tablist" aria-label="Repository intelligence tools">
        {TABS.map((item) => (
          <button type="button" role="tab" aria-selected={tab === item.id} key={item.id} onClick={() => { setTab(item.id); setError('') }}>
            {item.label}
          </button>
        ))}
      </div>

      {error && <p className="source-error" role="alert">{error}</p>}

      {tab === 'chat' && (
        <div className="knowledge-panel">
          <div className="knowledge-panel-heading">
            <div><strong>Repository chat</strong><span>Answers retrieve code from the current indexed commit.</span></div>
            {conversation.length > 0 && <button type="button" className="text-button" disabled={busy} onClick={() => persistConversation([])}>Clear</button>}
          </div>
          <div className="chat-history" aria-live="polite">
            {conversation.length === 0 && <p className="subtle-copy">Ask about architecture, a feature, data flow, or a specific implementation.</p>}
            {conversation.map((turn, index) => (
              <article className={`chat-turn chat-turn-${turn.role}`} key={`${turn.role}-${index}`}>
                <span>{turn.role === 'user' ? 'You' : turn.mode === 'ai' ? 'AI · repository grounded' : 'Repository evidence'}</span>
                {turn.role === 'assistant' ? <FormattedAnswer text={turn.content} /> : <p>{turn.content}</p>}
                {turn.references && <References references={turn.references} onOpen={onOpenFile} />}
              </article>
            ))}
            {busy && <p className="loading-line"><span className="spinner" /> Retrieving repository context…</p>}
            {answer && !answer.sufficient_evidence && <p className="evidence-note">The index did not contain enough evidence for that question.</p>}
          </div>
          <form className="question-form" onSubmit={(event) => { event.preventDefault(); void ask() }}>
            <label htmlFor="repository-chat-question">Ask a follow-up question</label>
            <textarea id="repository-chat-question" value={question} onChange={(event) => setQuestion(event.target.value)} rows={3}
              placeholder="How does this connect to the request handler?" disabled={!indexed || busy} />
            <button type="submit" className="primary-button" disabled={!indexed || busy || !question.trim()}>
              {busy ? 'Searching indexed code…' : 'Ask repository'} <span aria-hidden="true">→</span>
            </button>
            <span className="privacy-note">Conversation history is stored in this browser for this repository.</span>
          </form>
        </div>
      )}

      {tab === 'search' && (
        <div className="knowledge-panel">
          <form className="question-form" onSubmit={(event) => void doSearch(event)}>
            <label htmlFor="semantic-search">Semantic code search</label>
            <textarea id="semantic-search" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} rows={2}
              placeholder="Find where JWT tokens are validated" disabled={!indexed || busy} />
            <button type="submit" className="primary-button" disabled={!indexed || busy || !searchQuery.trim()}>
              {busy ? 'Searching…' : 'Search indexed code'}
            </button>
          </form>
          {searchResults && <div className="search-results" aria-live="polite">
            {searchResults.results.length === 0 && <p className="subtle-copy">No relevant indexed code was found. Try a broader description.</p>}
            {searchResults.results.map((result, index) => (
              <button type="button" className="search-result" key={`${result.path}:${result.start_line}:${index}`} onClick={() => onOpenFile(result.path, result.start_line)}>
                <span><code>{result.path}:{result.start_line}–{result.end_line}</code><small>{Math.round(result.score * 100)}% match · {result.language}</small></span>
                <pre>{result.content.slice(0, 900)}</pre>
              </button>
            ))}
          </div>}
        </div>
      )}

      {tab === 'explain' && (
        <div className="knowledge-panel">
          {selectedPath ? <>
            <p className="selected-code-path">Selected file <code>{selectedPath}</code></p>
            <p className="subtle-copy">Explanation uses indexed source chunks and cites related lines.</p>
            <button type="button" className="primary-button" onClick={() => void explainSelected()} disabled={!indexed || busy || !selectedSource}>
              {busy ? 'Explaining code…' : selectedText ? 'Explain selected code' : 'Explain selected file'}
            </button>
            {!selectedSource && <p className="subtle-copy">Select a readable source file in the explorer first.</p>}
            {answer && <div className="explanation-result"><FormattedAnswer text={answer.answer} /><References references={answer.references} onOpen={onOpenFile} /></div>}
          </> : <p className="subtle-copy">Select a source file in the explorer, then open this tab to request an explanation.</p>}
        </div>
      )}

      {tab === 'architecture' && (
        <div className="knowledge-panel">
          <p className="subtle-copy">Relationships are inferred only from import statements that resolve to files in this index. Each edge includes its source line.</p>
          <button type="button" className="secondary-button" onClick={() => void showArchitecture()} disabled={!indexed || busy}>
            {busy ? 'Analyzing imports…' : 'Load evidenced dependencies'}
          </button>
          {edges && <div className="dependency-list">
            {edges.edges.length === 0 && <p className="subtle-copy">{edges.message}</p>}
            {edges.edges.map((edge, index) => <button type="button" key={`${edge.source}:${edge.line}:${index}`} onClick={() => onOpenFile(edge.source, edge.line)}>
              <code>{edge.source}:{edge.line}</code><span aria-hidden="true">→</span><code>{edge.target}</code>
              <small>{edge.evidence}</small>
            </button>)}
          </div>}
        </div>
      )}

      {tab === 'docs' && (
        <div className="knowledge-panel">
          <div className="doc-controls">
            <label htmlFor="documentation-kind">Generate from indexed repository evidence</label>
            <select id="documentation-kind" value={docKind} onChange={(event) => setDocKind(event.target.value as typeof docKind)} disabled={!indexed || busy}>
              <option value="overview">Repository overview</option><option value="module">Selected module</option>
              <option value="api">API documentation</option><option value="architecture">Architecture</option>
              <option value="setup">Setup guide</option><option value="workflow">Important workflow</option>
            </select>
            <button type="button" className="primary-button" onClick={() => void createDocs()} disabled={!indexed || busy || (docKind === 'module' && !selectedPath)}>
              {busy ? 'Generating documentation…' : 'Generate Markdown'}
            </button>
            {docKind === 'module' && !selectedPath && <p className="subtle-copy">Select a file to generate module documentation.</p>}
          </div>
          {documentation && <article className="documentation-result">
            <div className="answer-heading"><strong>{documentation.title}</strong><button type="button" className="text-button" onClick={exportDocumentation}>Export .md</button></div>
            <FormattedAnswer text={documentation.markdown} />
            <References references={documentation.references} onOpen={onOpenFile} />
          </article>}
        </div>
      )}
    </section>
  )
}
