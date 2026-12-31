import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import 'highlight.js/styles/github-dark.css'
import {
  getDirectoryChildren,
  getRepository,
  getRepositoryTree,
  getSourceFile,
  GitHubApiError,
} from '../services/github'
import type { GitHubRepository, RepositoryFileNode } from '../types/github'
import type { RepositoryInfo } from '../types/messages'
import RepositoryIntelligence from './RepositoryIntelligence'
import RepositoryKnowledge from './RepositoryKnowledge'
import {
  highlightSource,
  languageFromPath,
  languageLabel,
  MAX_HIGHLIGHT_SIZE,
} from '../utils/syntax'

const IMPORTANT_FILES = new Set([
  'readme.md',
  'package.json',
  'requirements.txt',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'go.mod',
  'cargo.toml',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'tsconfig.json',
])

interface RepositoryExplorerProps {
  repository: RepositoryInfo
}

type LoadState = 'loading' | 'ready' | 'error'

function findImportantFiles(nodes: RepositoryFileNode[]): RepositoryFileNode[] {
  const found: RepositoryFileNode[] = []
  for (const node of nodes) {
    if (node.type === 'directory') found.push(...findImportantFiles(node.children ?? []))
    else if (IMPORTANT_FILES.has(node.name.toLowerCase())) found.push(node)
  }
  return found.sort((left, right) => left.path.localeCompare(right.path))
}

function updateNode(
  nodes: RepositoryFileNode[],
  path: string,
  children: RepositoryFileNode[],
): RepositoryFileNode[] {
  return nodes.map((node) =>
    node.path === path
      ? { ...node, children }
      : node.type === 'directory' && node.children
        ? { ...node, children: updateNode(node.children, path, children) }
        : node,
  )
}

function formatCount(count: number): string {
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(count)
}

function FileTree({
  nodes,
  expanded,
  loadingDirectories,
  selectedPath,
  onToggle,
  onSelect,
  depth = 0,
}: {
  nodes: RepositoryFileNode[]
  expanded: Set<string>
  loadingDirectories: Set<string>
  selectedPath: string | null
  onToggle: (node: RepositoryFileNode) => void
  onSelect: (node: RepositoryFileNode) => void
  depth?: number
}) {
  const sortedNodes = [...nodes].sort((left, right) => {
    if (left.type !== right.type) return left.type === 'directory' ? -1 : 1
    return left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' })
  })

  return (
    <ul className="file-tree">
      {sortedNodes.map((node) => {
        const isDirectory = node.type === 'directory'
        const isExpanded = expanded.has(node.path)
        const isLoading = loadingDirectories.has(node.path)
        return (
          <li key={node.path}>
            <button
              type="button"
              className={`tree-entry${selectedPath === node.path ? ' tree-entry-selected' : ''}`}
              style={{ '--tree-depth': depth } as CSSProperties}
              onClick={() => (isDirectory ? onToggle(node) : onSelect(node))}
              aria-expanded={isDirectory ? isExpanded : undefined}
              title={node.path}
            >
              <span className="tree-entry-icon" aria-hidden="true">
                {isDirectory ? (isExpanded ? '▾' : '▸') : '·'}
              </span>
              <span className="tree-entry-name">{node.name}</span>
              {isLoading && <span className="tree-entry-loading" aria-label="Loading directory" />}
            </button>
            {isDirectory && isExpanded && node.children && node.children.length > 0 && (
              <FileTree
                nodes={node.children}
                expanded={expanded}
                loadingDirectories={loadingDirectories}
                selectedPath={selectedPath}
                onToggle={onToggle}
                onSelect={onSelect}
                depth={depth + 1}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

export default function RepositoryExplorer({ repository }: RepositoryExplorerProps) {
  const [metadata, setMetadata] = useState<GitHubRepository | null>(null)
  const [tree, setTree] = useState<RepositoryFileNode[]>([])
  const [treeComplete, setTreeComplete] = useState(true)
  const [repositoryLoad, setRepositoryLoad] = useState<{ key: string; state: LoadState }>({
    key: '',
    state: 'loading',
  })
  const [error, setError] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [loadingDirectories, setLoadingDirectories] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<RepositoryFileNode | null>(null)
  const [source, setSource] = useState('')
  const [sourceSelection, setSourceSelection] = useState('')
  const [pendingSourceLine, setPendingSourceLine] = useState<number | null>(null)
  const [sourceState, setSourceState] = useState<LoadState | 'idle'>('idle')
  const [sourceError, setSourceError] = useState('')
  const [reloadAttempt, setReloadAttempt] = useState(0)
  const sourceRequest = useRef(0)
  const sourceCard = useRef<HTMLElement | null>(null)
  const repositoryKey = `${repository.owner}/${repository.repo}`
  const loadState = repositoryLoad.key === repositoryKey ? repositoryLoad.state : 'loading'
  const sourceLanguage = selected ? languageFromPath(selected.path) : null
  const highlightedSource = useMemo(() => {
    if (!source || !selected) return null
    return highlightSource(source, selected.path)
  }, [source, selected])

  useEffect(() => {
    if (sourceState !== 'ready' || pendingSourceLine === null) return
    const timer = window.setTimeout(() => {
      const code = sourceCard.current?.querySelector<HTMLElement>('.source-code')
      const lineHeight = code ? Number.parseFloat(getComputedStyle(code).lineHeight) : 0
      if (code && Number.isFinite(lineHeight)) code.scrollTop = Math.max(0, (pendingSourceLine - 1) * lineHeight)
      setPendingSourceLine(null)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [pendingSourceLine, sourceState])

  useEffect(() => {
    let active = true
    void getRepository(repository.owner, repository.repo)
      .then(async (details) => ({
        details,
        tree: await getRepositoryTree(details.owner, details.name, details.defaultBranch),
      }))
      .then(({ details, tree: result }) => {
        if (!active) return
        setMetadata(details)
        setTree(result.entries)
        setTreeComplete(result.complete)
        setSelected(null)
        setSource('')
        setSourceSelection('')
        setSourceState('idle')
        setSourceError('')
        setError('')
        setExpanded(new Set())
        setRepositoryLoad({ key: repositoryKey, state: 'ready' })
      })
      .catch((caught: unknown) => {
        if (!active) return
        setError(caught instanceof GitHubApiError ? caught.message : 'Could not load repository details.')
        setRepositoryLoad({ key: repositoryKey, state: 'error' })
      })

    return () => {
      active = false
      sourceRequest.current += 1
    }
  }, [repository.owner, repository.repo, repositoryKey, reloadAttempt])

  const importantFiles = useMemo(() => findImportantFiles(tree), [tree])

  const selectFile = useCallback(async (file: RepositoryFileNode) => {
    if (!metadata || file.type !== 'file') return
    const requestId = ++sourceRequest.current
    setSelected(file)
    setSource('')
    setSourceSelection('')
    setSourceError('')
    setSourceState('loading')
    try {
      const content = await getSourceFile(
        metadata.owner,
        metadata.name,
        file.path,
        metadata.defaultBranch ?? '',
        file.size,
      )
      if (requestId !== sourceRequest.current) return
      setSource(content)
      setSourceState('ready')
    } catch (caught) {
      if (requestId !== sourceRequest.current) return
      setSourceError(caught instanceof GitHubApiError ? caught.message : 'Could not load this file.')
      setSourceState('error')
    }
  }, [metadata])

  const toggleDirectory = useCallback(async (directory: RepositoryFileNode) => {
    if (expanded.has(directory.path)) {
      setExpanded((current) => {
        const next = new Set(current)
        next.delete(directory.path)
        return next
      })
      return
    }
    setExpanded((current) => new Set(current).add(directory.path))
    if (directory.children !== undefined || !metadata) return

    setLoadingDirectories((current) => new Set(current).add(directory.path))
    try {
      const children = await getDirectoryChildren(metadata.owner, metadata.name, directory)
      setTree((current) => updateNode(current, directory.path, children))
    } catch (caught) {
      setError(caught instanceof GitHubApiError ? caught.message : 'Could not load this directory.')
      setExpanded((current) => {
        const next = new Set(current)
        next.delete(directory.path)
        return next
      })
    } finally {
      setLoadingDirectories((current) => {
        const next = new Set(current)
        next.delete(directory.path)
        return next
      })
    }
  }, [expanded, metadata])

  const openReferencedFile = useCallback((path: string, line?: number) => {
    const existing = findImportantFiles(tree).find((file) => file.path === path)
      ?? { name: path.split('/').at(-1) ?? path, path, type: 'file' as const, sha: '' }
    void selectFile(existing)
    setPendingSourceLine(line ?? null)
    window.setTimeout(() => {
      sourceCard.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 0)
  }, [selectFile, tree])

  if (loadState === 'loading') {
    return (
      <section className="explorer-card" aria-live="polite">
        <div className="loading-line"><span className="spinner" /> Loading GitHub repository…</div>
      </section>
    )
  }

  if (loadState === 'error') {
    return (
      <section className="explorer-card" role="alert">
        <div className="explorer-error">
          <strong>Could not load repository</strong>
          <p>{error}</p>
          <button
            type="button"
            className="retry-button"
            onClick={() => {
              setRepositoryLoad({ key: '', state: 'loading' })
              setReloadAttempt((current) => current + 1)
            }}
          >
            Try again
          </button>
        </div>
      </section>
    )
  }

  return (
    <>
      {metadata && (
        <section className="explorer-card overview-card">
          <div className="explorer-card-heading">
            <div>
              <p className="eyebrow">Repository overview</p>
              <h3>{metadata.owner}/{metadata.name}</h3>
            </div>
            <a className="github-badge" href={metadata.url} target="_blank" rel="noreferrer">GitHub ↗</a>
          </div>
          <p className="repository-description">{metadata.description || 'No description provided.'}</p>
          <div className="repo-stat-grid">
            <div><span>Stars</span><strong>★ {formatCount(metadata.stars)}</strong></div>
            <div><span>Forks</span><strong>⑂ {formatCount(metadata.forks)}</strong></div>
            <div><span>Language</span><strong>{metadata.language || 'Not specified'}</strong></div>
            <div><span>Default branch</span><strong>{metadata.defaultBranch || 'Empty repository'}</strong></div>
          </div>
          <p className="updated-date">
            {metadata.defaultBranch ? `Updated ${new Date(metadata.updatedAt).toLocaleDateString()}` : 'This repository has no commits yet.'}
          </p>
        </section>
      )}

      {metadata && (
        <RepositoryIntelligence
          metadata={metadata}
          tree={tree}
          treeComplete={treeComplete}
        />
      )}

      {metadata && (
        <RepositoryKnowledge
          metadata={metadata}
          selectedPath={selected?.path ?? null}
          selectedSource={sourceState === 'ready' ? source : ''}
          selectedText={sourceSelection}
          onOpenFile={openReferencedFile}
        />
      )}

      <section className="explorer-card">
        <div className="explorer-card-heading compact-heading">
          <div>
            <p className="eyebrow">Project files</p>
            <h3>Important files</h3>
          </div>
          <span className="file-count">{importantFiles.length}</span>
        </div>
        {importantFiles.length > 0 ? (
          <div className="important-file-list">
            {importantFiles.map((file) => (
              <button
                type="button"
                key={file.path}
                className={`important-file${selected?.path === file.path ? ' important-file-selected' : ''}`}
                title={file.path}
                onClick={() => void selectFile(file)}
              >
                <span aria-hidden="true">▤</span>
                <span>{file.path}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="subtle-copy">
            {treeComplete ? 'No recognized project files were found.' : 'No root-level project files found yet.'}
          </p>
        )}
      </section>

      <section className="explorer-card">
        <div className="explorer-card-heading compact-heading">
          <div>
            <p className="eyebrow">Browse source</p>
            <h3>Repository files</h3>
          </div>
          {!treeComplete && <span className="partial-badge">Large repository · folders load on demand</span>}
        </div>
        {error && <p className="inline-error" role="alert">{error}</p>}
        {tree.length === 0 ? (
          <p className="subtle-copy">This repository is empty.</p>
        ) : (
          <FileTree
            nodes={tree}
            expanded={expanded}
            loadingDirectories={loadingDirectories}
            selectedPath={selected?.path ?? null}
            onToggle={(node) => void toggleDirectory(node)}
            onSelect={(node) => void selectFile(node)}
          />
        )}
      </section>

      <section className="explorer-card source-card" ref={sourceCard}>
        <div className="explorer-card-heading compact-heading">
          <div>
            <p className="eyebrow">Source viewer</p>
            <h3 className="source-title">{selected?.path ?? 'Select a file'}</h3>
          </div>
          {selected && (
            <span className="language-badge">
              {languageLabel(sourceLanguage, selected.path)}
              {source.length > MAX_HIGHLIGHT_SIZE && sourceState === 'ready' ? ' · PLAIN' : ''}
            </span>
          )}
        </div>
        {sourceState === 'loading' && <div className="loading-line"><span className="spinner" /> Loading file…</div>}
        {sourceState === 'error' && <p className="source-error" role="alert">{sourceError}</p>}
        {sourceState === 'ready' && (
          <pre className="source-code" onMouseUp={() => {
            const selection = window.getSelection()?.toString().trim() ?? ''
            setSourceSelection(selection.slice(0, 12_000))
          }}>
            {highlightedSource === null ? (
              <code>{source}</code>
            ) : (
              <code className="hljs" dangerouslySetInnerHTML={{ __html: highlightedSource }} />
            )}
          </pre>
        )}
        {sourceState === 'idle' && <p className="subtle-copy">Choose a file in the explorer to view its source.</p>}
      </section>
    </>
  )
}
