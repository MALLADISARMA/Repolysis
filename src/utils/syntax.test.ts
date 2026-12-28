import { describe, expect, it } from 'vitest'
import { highlightSource, languageFromPath, languageLabel } from './syntax'

describe('source syntax helpers', () => {
  it('detects supported languages by file extension and common filename', () => {
    expect(languageFromPath('src/App.tsx')).toBe('typescript')
    expect(languageFromPath('Dockerfile')).toBe('dockerfile')
    expect(languageLabel(languageFromPath('Cargo.toml'), 'Cargo.toml')).toBe('TOML')
    expect(languageFromPath('requirements.txt')).toBeNull()
  })

  it('highlights source while escaping source text and skips large files', () => {
    const highlighted = highlightSource('const answer: number = 42', 'src/main.ts')
    expect(highlighted).toContain('hljs-keyword')

    const htmlLikeCode = highlightSource('<script>alert(1)</script>', 'src/payload.js')
    expect(htmlLikeCode).not.toContain('<script>')
    expect(htmlLikeCode).toContain('&lt;script&gt;')
    expect(highlightSource('x'.repeat(256 * 1024 + 1), 'src/large.ts')).toBeNull()
  })
})
