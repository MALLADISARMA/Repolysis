import { useEffect, useState } from 'react'
import { analyzeRepository, checkBackendHealth, ApiError } from './services/api'
import RepositoryExplorer from './components/RepositoryExplorer'
import { toAnalyzeRequest, type AnalyzeRepositoryResponse } from './types/api'
import type { RepositoryInfo } from './types/messages'

type ConnectionStatus = 'checking' | 'connected' | 'offline'
type AnalysisStatus = 'idle' | 'loading' | 'success' | 'error'

function App() {
  const [repository, setRepository] = useState<RepositoryInfo | null>(null)
  const [connection, setConnection] = useState<ConnectionStatus>('checking')
  const [analysisStatus, setAnalysisStatus] = useState<AnalysisStatus>('idle')
  const [analysis, setAnalysis] = useState<AnalyzeRepositoryResponse | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const refreshRepository = () => {
      chrome.runtime.sendMessage({ type: 'GET_ACTIVE_REPOSITORY' }, (response) => {
        if (chrome.runtime.lastError) return
        const candidate =
          typeof response === 'object' && response !== null
            ? (response as { repository?: unknown }).repository
            : null
        setRepository(
          typeof candidate === 'object' &&
            candidate !== null &&
            'owner' in candidate &&
            'repo' in candidate &&
            'repositoryUrl' in candidate &&
            typeof candidate.owner === 'string' &&
            typeof candidate.repo === 'string' &&
            typeof candidate.repositoryUrl === 'string'
            ? (candidate as RepositoryInfo)
            : null,
        )
      })
    }

    const onMessage = (message: unknown) => {
      if (typeof message !== 'object' || message === null) return
      const typed = message as { type?: string; repository?: RepositoryInfo | null }
      if (typed.type === 'REPOSITORY_CHANGED') {
        setRepository(typed.repository ?? null)
        setAnalysisStatus('idle')
        setAnalysis(null)
        setError('')
      }
    }

    refreshRepository()
    chrome.runtime.onMessage.addListener(onMessage)
    return () => chrome.runtime.onMessage.removeListener(onMessage)
  }, [])

  useEffect(() => {
    let active = true
    const refresh = async () => {
      setConnection((current) => (current === 'offline' ? 'checking' : current))
      const healthy = await checkBackendHealth()
      if (active) setConnection(healthy ? 'connected' : 'offline')
    }
    void refresh()
    const timer = window.setInterval(refresh, 15_000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  const runAnalysis = async () => {
    if (!repository) return
    setAnalysisStatus('loading')
    setError('')
    setAnalysis(null)
    try {
      const result = await analyzeRepository(toAnalyzeRequest(repository))
      setAnalysis(result)
      setAnalysisStatus('success')
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Repository analysis failed.')
      setAnalysisStatus('error')
    }
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <span />
            <span />
          </div>
          <div>
            <h1>Repolays</h1>
            <p>Understand. Explore. Ask.</p>
          </div>
        </div>
        <div className={`connection connection-${connection}`} title="Backend connection status">
          <span />
          {connection === 'checking' ? 'Checking' : connection === 'connected' ? 'Connected' : 'Offline'}
        </div>
      </header>

      <div className="content">
        <section className="welcome">
          <p className="eyebrow">Repository assistant</p>
          <h2>Explore code with context.</h2>
          <p>Repolays helps you understand GitHub repositories without leaving your browser.</p>
        </section>

        {repository ? (
          <>
            <section className="panel phase-one-panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">Active repository</p>
                  <h3>{repository.repo}</h3>
                </div>
                <span className="github-badge">GitHub</span>
              </div>

              <dl className="repository-details">
                <div>
                  <dt>Owner</dt>
                  <dd>{repository.owner}</dd>
                </div>
                <div>
                  <dt>Repository</dt>
                  <dd>{repository.repo}</dd>
                </div>
              </dl>

              <a className="repository-link" href={repository.repositoryUrl} target="_blank" rel="noreferrer">
                <span>{repository.repositoryUrl}</span>
                <span aria-hidden="true">↗</span>
              </a>

              <button
                className="primary-button"
                type="button"
                onClick={runAnalysis}
                disabled={analysisStatus === 'loading'}
              >
                {analysisStatus === 'loading' ? (
                  <>
                    <span className="spinner" /> Analysing...
                  </>
                ) : (
                  <>
                    Analyse Repository <span aria-hidden="true">→</span>
                  </>
                )}
              </button>
            </section>
            <RepositoryExplorer repository={repository} />
          </>
        ) : (
          <section className="empty-state">
            <div className="empty-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path d="M4 7.5h16M7.5 4v16M16.5 4v16M4 16.5h16" stroke="currentColor" strokeWidth="1.5" />
                <circle cx="12" cy="12" r="2.5" fill="#090d14" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </div>
            <h3>No repository detected</h3>
            <p>Open a GitHub repository to start exploring with Repolays.</p>
          </section>
        )}

        {analysisStatus === 'success' && analysis && (
          <section className="result-card success-card">
            <div className="result-icon" aria-hidden="true">✓</div>
            <div>
              <p className="eyebrow">Analysis received</p>
              <h3>Repository received</h3>
              <p>{analysis.message}</p>
              <div className="phase-row">
                <span>Phase</span>
                <strong>{analysis.phase}</strong>
              </div>
            </div>
          </section>
        )}

        {analysisStatus === 'error' && (
          <section className="result-card error-card" role="alert">
            <div className="result-icon" aria-hidden="true">!</div>
            <div className="error-content">
              <p className="eyebrow">Request failed</p>
              <h3>Could not analyse repository</h3>
              <p>{error}</p>
              <button type="button" className="retry-button" onClick={runAnalysis}>Try again</button>
            </div>
          </section>
        )}
      </div>
    </main>
  )
}

export default App
