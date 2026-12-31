import { Fragment, useMemo, type ReactNode } from 'react'
import { parseInlineMarkdown, parseMarkdown, type MarkdownBlock } from '../utils/markdown'

function InlineContent({ text }: { text: string }) {
  return (
    <>
      {parseInlineMarkdown(text).map((part, index) => (
        <Fragment key={index}>
          {part.type === 'code' && <code className="answer-inline-code">{part.text}</code>}
          {part.type === 'strong' && <strong>{part.text}</strong>}
          {part.type === 'emphasis' && <em>{part.text}</em>}
          {part.type === 'link' && (
            <a href={part.href} target="_blank" rel="noreferrer">
              {part.text}
            </a>
          )}
          {part.type === 'text' && part.text}
        </Fragment>
      ))}
    </>
  )
}

function renderBlock(block: MarkdownBlock, index: number): ReactNode {
  if (block.type === 'heading') {
    if (block.level <= 2) return <h4 key={index}><InlineContent text={block.text} /></h4>
    return <h5 key={index}><InlineContent text={block.text} /></h5>
  }
  if (block.type === 'paragraph') return <p key={index}><InlineContent text={block.text} /></p>
  if (block.type === 'quote') return <blockquote key={index}><InlineContent text={block.text} /></blockquote>
  if (block.type === 'rule') return <hr key={index} />
  if (block.type === 'list') {
    const items = block.items.map((item, itemIndex) => (
      <li key={itemIndex}><InlineContent text={item} /></li>
    ))
    return block.ordered ? <ol key={index}>{items}</ol> : <ul key={index}>{items}</ul>
  }
  return (
    <pre className="answer-code-block" key={index}>
      <code className={block.language ? `language-${block.language}` : undefined}>{block.text}</code>
    </pre>
  )
}

export default function FormattedAnswer({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdown(text), [text])
  return <div className="formatted-answer">{blocks.map(renderBlock)}</div>
}
