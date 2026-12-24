declare module '@citation-js/core' {
  export class Cite {
    constructor(input: unknown)
    data: unknown[]
    format(
      type: 'bibliography',
      options?: {
        format?: 'html' | 'string'
        template?: string
        lang?: string
      },
    ): string
  }
}

declare module '@citation-js/plugin-bibtex'
declare module '@citation-js/plugin-csl'
