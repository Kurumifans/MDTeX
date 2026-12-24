// Citation.js registers BibTeX and CSL on the same core. Keep it out of
// the initial Markdown graph until a document actually supplies resources.
let core: typeof import('@citation-js/core') | undefined
let pending: Promise<void> | undefined
export function prepareCitations() {
  return (pending ??= import('./citationPlugins')
    .then((module) => {
      core = module.core
    })
    .catch((error) => {
      pending = undefined
      throw error
    }))
}
export function citationRuntime() {
  if (!core) throw Error('引用引擎尚未加载')
  return core
}
