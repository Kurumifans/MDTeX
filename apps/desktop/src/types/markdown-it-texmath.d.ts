declare module 'markdown-it-texmath' {
  import type MarkdownIt from 'markdown-it'
  import type katex from 'katex'

  type TexMathOptions = {
    engine: typeof katex
    delimiters?: string
    katexOptions?: Record<string, unknown>
    outerSpace?: boolean
  }

  const texmath: (md: MarkdownIt, options?: TexMathOptions) => void

  export default texmath
}
