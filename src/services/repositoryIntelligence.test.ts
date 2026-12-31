import { afterEach, describe, expect, it, vi } from 'vitest'
import * as github from './github'
import { analyzeRepositoryArchitecture, groundedFallback, retrieveRepositoryContext } from './repositoryIntelligence'
import type { RepositoryFileNode, GitHubRepository } from '../types/github'

describe('repository intelligence', () => {
  afterEach(() => vi.restoreAllMocks())

  it('identifies entry points and nested module directories', () => {
    const tree: RepositoryFileNode[] = [
      {
        name: 'src',
        path: 'src',
        type: 'directory',
        sha: 'src-sha',
        children: [
          {
            name: 'main.ts',
            path: 'src/main.ts',
            type: 'file',
            sha: 'main-sha',
          },
          {
            name: 'App.tsx',
            path: 'src/App.tsx',
            type: 'file',
            sha: 'app-sha',
          },
          {
            name: 'services',
            path: 'src/services',
            type: 'directory',
            sha: 'services-sha',
            children: [
              {
                name: 'api.ts',
                path: 'src/services/api.ts',
                type: 'file',
                sha: 'api-sha',
              },
            ],
          },
        ],
      },
    ]

    expect(analyzeRepositoryArchitecture(tree)).toMatchObject({
      entryPoints: ['src/main.ts', 'src/App.tsx'],
      importantModules: ['src/services/api.ts'],
      directories: ['src', 'src/services'],
      totalFiles: 3,
    })
  })

  it('returns a grounded answer with file references instead of fabricating context', () => {
    const metadata: GitHubRepository = {
      owner: 'example',
      name: 'project',
      description: null,
      stars: 0,
      forks: 0,
      language: 'TypeScript',
      defaultBranch: 'main',
      url: 'https://github.com/example/project',
      updatedAt: '2026-01-01T00:00:00Z',
    }
    const result = groundedFallback(
      'What does src/main.ts do?',
      metadata,
      [{ path: 'src/main.ts', content: 'createRoot(document).render(<App />)' }],
      { entryPoints: ['src/main.ts'], importantModules: ['src/App.tsx'], directories: ['src'], totalFiles: 2 },
    )
    expect(result.mode).toBe('grounded')
    expect(result.references).toEqual([
      {
        path: 'src/main.ts',
        excerpt: 'createRoot(document).render(<App />)',
      },
    ])
  })

  it('loads bounded nested files from a truncated tree before asking a question', async () => {
    const metadata: GitHubRepository = {
      owner: 'example',
      name: 'project',
      description: null,
      stars: 0,
      forks: 0,
      language: 'TypeScript',
      defaultBranch: 'main',
      url: 'https://github.com/example/project',
      updatedAt: '2026-01-01T00:00:00Z',
    }
    const directory: RepositoryFileNode = {
      name: 'src', path: 'src', type: 'directory', sha: 'src-sha', children: undefined,
    }
    vi.spyOn(github, 'getDirectoryChildren').mockResolvedValue([
      { name: 'main.ts', path: 'src/main.ts', type: 'file', sha: 'main-sha', size: 20 },
    ])
    vi.spyOn(github, 'getSourceFile').mockResolvedValue('startApplication()')

    await expect(retrieveRepositoryContext(metadata, [directory], 'How does main start?')).resolves.toEqual([
      { path: 'src/main.ts', content: 'startApplication()' },
    ])
    expect(github.getDirectoryChildren).toHaveBeenCalledTimes(1)
    expect(github.getSourceFile).toHaveBeenCalledWith('example', 'project', 'src/main.ts', 'main', 20)
  })
})
