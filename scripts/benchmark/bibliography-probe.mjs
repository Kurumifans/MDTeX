import fs from 'node:fs/promises'
import path from 'node:path'
import { loadTexProject, parseTexProject } from '../../apps/desktop/src/lib/texProject.ts'
const file = path.resolve('arXiv-2507.21534v2/draft.tex')
const project = await loadTexProject({ path: file, content: await fs.readFile(file, 'utf8') }, async (entry, target) => {
  const resolved = path.resolve(path.dirname(entry), target)
  return { path: resolved, content: await fs.readFile(resolved, 'utf8') }
})
const parsed = parseTexProject(project)
console.log(JSON.stringify({ bibliography: parsed.metadata.bibliography,
  bblExpanded: project.files.some(file => file.path.endsWith('.bbl')),
  bibTargets: (parsed.body.match(/id="tex-bib-/g) ?? []).length,
  bibLinks: (parsed.body.match(/href="#tex-bib-/g) ?? []).length }, null, 2))
