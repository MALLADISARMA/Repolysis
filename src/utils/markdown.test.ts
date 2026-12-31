import { describe, expect, it } from 'vitest'
import { parseInlineMarkdown, parseMarkdown } from './markdown'

describe('answer markdown formatting', () => {
  it('parses headings, prose, lists, and fenced code into separate blocks', () => {
    expect(parseMarkdown(
      '# Overview\nThe app uses **React**.\n\n- Reads files\n- Answers questions\n\n```ts\nask()\n```',
    )).toEqual([
      { type: 'heading', level: 1, text: 'Overview' },
      { type: 'paragraph', text: 'The app uses **React**.' },
      { type: 'list', ordered: false, items: ['Reads files', 'Answers questions'] },
      { type: 'code', language: 'ts', text: 'ask()' },
    ])
  })

  it('renders only web URLs as links and preserves inline code and emphasis', () => {
    expect(parseInlineMarkdown('Use `main.ts`, **important**, *carefully*, [docs](https://example.com)')).toEqual([
      { type: 'text', text: 'Use ' },
      { type: 'code', text: 'main.ts' },
      { type: 'text', text: ', ' },
      { type: 'strong', text: 'important' },
      { type: 'text', text: ', ' },
      { type: 'emphasis', text: 'carefully' },
      { type: 'text', text: ', ' },
      { type: 'link', text: 'docs', href: 'https://example.com' },
    ])
  })
})
