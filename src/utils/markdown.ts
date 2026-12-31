export type MarkdownInline =
  | { type: 'text'; text: string }
  | { type: 'code' | 'strong' | 'emphasis'; text: string }
  | { type: 'link'; text: string; href: string }

export type MarkdownBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'quote'; text: string }
  | { type: 'heading'; level: number; text: string }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'code'; language: string; text: string }
  | { type: 'rule' }

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g

export function parseInlineMarkdown(text: string): MarkdownInline[] {
  const parts: MarkdownInline[] = []
  let position = 0

  for (const match of text.matchAll(INLINE_PATTERN)) {
    const token = match[0]
    const index = match.index ?? 0
    if (index > position) parts.push({ type: 'text', text: text.slice(position, index) })

    if (token.startsWith('**')) {
      parts.push({ type: 'strong', text: token.slice(2, -2) })
    } else if (token.startsWith('`')) {
      parts.push({ type: 'code', text: token.slice(1, -1) })
    } else if (token.startsWith('*')) {
      parts.push({ type: 'emphasis', text: token.slice(1, -1) })
    } else {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/)
      if (link) parts.push({ type: 'link', text: link[1], href: link[2] })
      else parts.push({ type: 'text', text: token })
    }
    position = index + token.length
  }

  if (position < text.length) parts.push({ type: 'text', text: text.slice(position) })
  return parts
}

export function parseMarkdown(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let paragraph: string[] = []
  let index = 0

  const flushParagraph = () => {
    const text = paragraph.join(' ').trim()
    if (text) blocks.push({ type: 'paragraph', text })
    paragraph = []
  }

  while (index < lines.length) {
    const line = lines[index]
    const fence = line.match(/^\s*```([\w+-]*)\s*$/)
    if (fence) {
      flushParagraph()
      const codeLines: string[] = []
      index += 1
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
        codeLines.push(lines[index])
        index += 1
      }
      if (index < lines.length) index += 1
      blocks.push({ type: 'code', language: fence[1], text: codeLines.join('\n') })
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      flushParagraph()
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] })
      index += 1
      continue
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph()
      blocks.push({ type: 'rule' })
      index += 1
      continue
    }

    const listItem = line.match(/^\s*(?:(\d+)[.)]|[-*+])\s+(.+)$/)
    if (listItem) {
      flushParagraph()
      const ordered = Boolean(listItem[1])
      const items: string[] = []
      while (index < lines.length) {
        const nextItem = lines[index].match(/^\s*(?:(\d+)[.)]|[-*+])\s+(.+)$/)
        if (!nextItem || Boolean(nextItem[1]) !== ordered) break
        items.push(nextItem[2])
        index += 1
      }
      blocks.push({ type: 'list', ordered, items })
      continue
    }

    const quote = line.match(/^\s*>\s?(.*)$/)
    if (quote) {
      flushParagraph()
      const quoteLines: string[] = []
      while (index < lines.length) {
        const nextQuote = lines[index].match(/^\s*>\s?(.*)$/)
        if (!nextQuote) break
        quoteLines.push(nextQuote[1])
        index += 1
      }
      blocks.push({ type: 'quote', text: quoteLines.join(' ') })
      continue
    }

    if (!line.trim()) flushParagraph()
    else paragraph.push(line.trim())
    index += 1
  }

  flushParagraph()
  return blocks
}
