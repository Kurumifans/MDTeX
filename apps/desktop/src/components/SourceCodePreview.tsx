import { memo, useMemo } from 'react'
import { highlightSource } from '../lib/sourceSyntax'

export const SourceCodePreview = memo(function SourceCodePreview({ source }: { source: string }) {
  const content = useMemo(() => {
    const spans = highlightSource(source)
    const parts = spans.flatMap(({ from, to, className }, index) => [
      source.slice(index ? spans[index - 1].to : 0, from),
      <span key={from} className={className}>{source.slice(from, to)}</span>,
    ])
    return [...parts, source.slice(spans.at(-1)?.to ?? 0)]
  }, [source])
  return <pre className="adapter-debug-code">{content}</pre>
})
