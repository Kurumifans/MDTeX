import type MarkdownIt from 'markdown-it'
import { markdownPurifier } from './markdownImageDom.ts'
import type { Disclosure } from './markdownFolds'

// Only phrasing content belongs in a summary. In particular, never nest a
// second interactive target or load a remote resource from the label.
export function disclosureHeader(md: MarkdownIt, fold: Disclosure, open: boolean) {
  const title = markdownPurifier.sanitize(md.renderInline(fold.title), {
    ALLOWED_TAGS: ['b','strong','em','i','s','code','sub','sup','span','br','mark','small'],
    ALLOWED_ATTR: [], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  })
  return '<details class="mdtex-disclosure" data-fold-key="' + fold.key + '"' +
    (open ? ' open' : '') + '><summary>' + (title || '详情') + '</summary>'
}

