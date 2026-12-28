import { describe, expect, it } from 'vitest'
import { detectRepository } from './repository'

describe('detectRepository', () => {
  it('detects a valid repository', () => {
    expect(detectRepository('https://github.com/facebook/react')).toEqual({
      owner: 'facebook',
      repo: 'react',
      repositoryUrl: 'https://github.com/facebook/react',
    })
  })

  it('handles nested repository paths', () => {
    expect(detectRepository('https://github.com/facebook/react/tree/main/src')).toEqual({
      owner: 'facebook',
      repo: 'react',
      repositoryUrl: 'https://github.com/facebook/react',
    })
  })

  it('handles issues and pull requests', () => {
    expect(detectRepository('https://github.com/facebook/react/issues/123')?.repo).toBe('react')
    expect(detectRepository('https://github.com/facebook/react/pull/456')?.repo).toBe('react')
  })

  it('rejects GitHub homepage', () => {
    expect(detectRepository('https://github.com')).toBeNull()
    expect(detectRepository('https://github.com/')).toBeNull()
  })

  it('rejects a GitHub profile', () => {
    expect(detectRepository('https://github.com/octocat')).toBeNull()
  })

  it('rejects organizations and reserved pages', () => {
    expect(detectRepository('https://github.com/orgs/facebook')).toBeNull()
    expect(detectRepository('https://github.com/explore')).toBeNull()
  })

  it('rejects malformed and non-GitHub URLs', () => {
    expect(detectRepository('not-a-url')).toBeNull()
    expect(detectRepository('http://github.com/facebook/react')).toBeNull()
    expect(detectRepository('https://gitlab.com/facebook/react')).toBeNull()
    expect(detectRepository('https://github.com/facebook/react%ZZ')).toBeNull()
  })

  it('ignores query parameters when extracting the repository', () => {
    expect(detectRepository('https://github.com/facebook/react?tab=readme-ov-file')).toEqual({
      owner: 'facebook',
      repo: 'react',
      repositoryUrl: 'https://github.com/facebook/react',
    })
  })
})
