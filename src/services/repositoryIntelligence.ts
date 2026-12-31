import { getDirectoryChildren, getSourceFile, GitHubApiError } from './github'
import type { GitHubRepository, RepositoryFileNode } from '../types/github'
import type {
  RepositoryQuestionContext,
  RepositoryQuestionReference,
  RepositoryQuestionResponse,
} from '../types/api'

export interface RepositoryArchitecture {
  entryPoints: string[]
  importantModules: string[]
  directories: string[]
  totalFiles: number
}

function flatten(nodes: RepositoryFileNode[]): RepositoryFileNode[] {
  return nodes.flatMap((node) =>
    node.type === 'file' ? [node] : [node, ...flatten(node.children ?? [])],
  )
}

export function analyzeRepositoryArchitecture(
  nodes: RepositoryFileNode[],
): RepositoryArchitecture {
  const files = flatten(nodes).filter((node) => node.type === 'file')
  const lower = (path: string) => path.toLowerCase()
  const entryPoints = files
    .filter((file) => {
      const path = lower(file.path)
      return (
        /(^|\/)(index|main|app|program|server|cli)\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|cs)$/.test(path) ||
        /(^|\/)(main|app)\.[a-z0-9]+$/.test(path)
      )
    })
    .map((file) => file.path)
    .slice(0, 12)

  const importantModules = files
    .filter((file) => {
      const path = lower(file.path)
      return (
        /(^|\/)(src|lib|app|core|components|services|api|backend|packages)\//.test(path) &&
        /\.(tsx?|jsx?|py|go|rs|java|kt|cs|vue|svelte)$/.test(path) &&
        !/(^|\/)(index|main|app)\.[a-z0-9]+$/.test(path)
      )
    })
    .map((file) => file.path)
    .sort((left, right) => left.localeCompare(right))
    .slice(0, 20)

  const directories = [...new Set(files.map((file) => file.path.split('/').slice(0, -1).join('/')).filter(Boolean))]
    .sort()
    .slice(0, 20)

  return { entryPoints, importantModules, directories, totalFiles: files.length }
}

export async function retrieveRepositoryContext(
  metadata: GitHubRepository,
  nodes: RepositoryFileNode[],
  question: string,
): Promise<RepositoryQuestionContext[]> {
  const terms = question
    .toLowerCase()
    .replace(/[^a-z0-9_./-]+/g, ' ')
    .split(/\s+/)
    .filter((term) => term.length >= 3)

  // The recursive Git Trees endpoint intentionally falls back to a shallow tree
  // for large repositories. Walk a small number of likely source directories so
  // Q&A can still use real nested files without scanning or cloning the repo.
  const discovered = [...nodes]
  const queued = flatten(nodes).filter((node) => node.type === 'directory')
  const visited = new Set<string>()
  let directoryRequests = 0
  const scoreDirectory = (path: string) => {
    const lowerPath = path.toLowerCase()
    const queryScore = terms.reduce((total, term) => total + (lowerPath.includes(term) ? 12 : 0), 0)
    const conventionalScore = /(^|\/)(src|app|lib|packages|services|api|backend|core|components)(\/|$)/.test(lowerPath) ? 8 : 0
    return queryScore + conventionalScore
  }

  while (queued.length > 0 && directoryRequests < 12) {
    queued.sort((left, right) => scoreDirectory(right.path) - scoreDirectory(left.path))
    const directory = queued.shift()
    if (!directory || visited.has(directory.path)) continue
    visited.add(directory.path)
    if (directory.children !== undefined) {
      queued.push(...directory.children.filter((node) => node.type === 'directory'))
      continue
    }
    try {
      const children = await getDirectoryChildren(metadata.owner, metadata.name, directory)
      directoryRequests += 1
      const expandedDirectory = { ...directory, children }
      discovered.push(expandedDirectory)
      queued.push(...children.filter((node) => node.type === 'directory'))
    } catch (caught) {
      directoryRequests += 1
      if (caught instanceof GitHubApiError && caught.status === 403) throw caught
    }
  }

  const files = flatten(discovered).filter((node) => node.type === 'file')

  const ranked = files
    .map((file) => {
      const path = file.path.toLowerCase()
      let score = terms.reduce((total, term) => total + (path.includes(term) ? 8 : 0), 0)
      if (/readme|package\.json|requirements\.txt|manifest\.json|pyproject\.toml/.test(path)) score += 12
      if (/^src\/(app|main|index)|^app\/(page|layout)/.test(path)) score += 10
      if (file.size && file.size > 200_000) score -= 8
      return { file, score }
    })
    .sort((left, right) => right.score - left.score)
    .slice(0, 8)

  const contexts: RepositoryQuestionContext[] = []
  for (const candidate of ranked) {
    if (contexts.length >= 6) break
    if (candidate.file.size && candidate.file.size > 1024 * 1024) continue
    try {
      const content = await getSourceFile(
        metadata.owner,
        metadata.name,
        candidate.file.path,
        metadata.defaultBranch ?? '',
        candidate.file.size,
      )
      const excerpt = content.length > 12_000 ? content.slice(0, 12_000) : content
      contexts.push({ path: candidate.file.path, content: excerpt })
    } catch (caught) {
      if (caught instanceof GitHubApiError && caught.status === 403) throw caught
    }
  }
  return contexts
}

export function groundedFallback(
  question: string,
  metadata: GitHubRepository,
  contexts: RepositoryQuestionContext[],
  architecture: RepositoryArchitecture,
): RepositoryQuestionResponse {
  if (contexts.length === 0) {
    return {
      success: true,
      answer:
        'I could not retrieve enough readable source context to answer reliably. Try the question again after opening a smaller repository or relevant source files.',
      references: [],
      mode: 'grounded',
    }
  }

  const lowerQuestion = question.toLowerCase()
  let answer: string
  if (lowerQuestion.includes('architecture') || lowerQuestion.includes('structure') || lowerQuestion.includes('entry')) {
    answer =
      `Repository ${metadata.owner}/${metadata.name} exposes ${architecture.totalFiles} files. ` +
      (architecture.entryPoints.length
        ? `Likely entry points found in the tree: ${architecture.entryPoints.slice(0, 8).join(', ')}. `
        : 'No conventional entry-point filenames were identified. ') +
      (architecture.directories.length
        ? `Main directory areas include ${architecture.directories.slice(0, 10).join(', ')}.`
        : 'No nested directory areas were found.')
  } else {
    answer = `Based on readable repository context for ${metadata.owner}/${metadata.name}:`
  }

  const references: RepositoryQuestionReference[] = contexts.slice(0, 5).map((item) => ({
    path: item.path,
    excerpt: item.content
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 8)
      .join('\n')
      .slice(0, 600),
  }))
  if (!lowerQuestion.includes('architecture') && !lowerQuestion.includes('structure') && !lowerQuestion.includes('entry')) {
    answer += ` ${references.map((reference) => `See \`${reference.path}\`.`).join(' ')}`
  }
  return { success: true, answer, references, mode: 'grounded' }
}
