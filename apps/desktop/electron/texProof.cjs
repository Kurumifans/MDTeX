// Only explicit builds for an opened, saved document. No shell or project scripts.
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const run = promisify(execFile)
const { readPaper } = require('./nativeFiles.cjs')
const { randomUUID } = require('node:crypto')
const cache = new Map()
const busy = new Set()
async function binary(name) { return require('./platform.cjs').command(name) }
const drop = (dir) =>
  fs.rm(dir, { force: true, recursive: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
function release(token) {
  const job = cache.get(token)
  if (job) {
    cache.delete(token)
    void drop(job.out)
  }
}
function engine(text) {
  const hint = text.slice(0, 1200).match(/^%\s*!\s*TEX\s+(?:TS-)?program\s*=\s*(pdf|xe|lua)latex\b/im)
  return hint
    ? hint[1].toLowerCase() + 'latex'
    : /\\(?:documentclass|usepackage)(?:\[[^\]]*\])?\{[^}]*\b(?:ctex\w*|fontspec|xeCJK|unicode-math)\b/.test(
          text,
        ) || /[\u3400-\u9fff]/.test(text)
      ? 'xelatex'
      : 'pdflatex'
}
function options(cwd) {
  return {
    cwd,
    windowsHide: true,
    timeout: 60000,
    maxBuffer: 5 * 1024 * 1024,
    env: { ...process.env, openout_any: 'p', shell_escape: 'f', TEXMFOUTPUT: '' },
  }
}
// Only the last pass is authoritative. Never read an old project log.
function proofFindings(stdout, entry, files) {
  const rows = [], seen = new Set(), stack = []
  const names = new Map(Object.keys(files).map(k=>[k.toLowerCase(),k]))
  const current = () => stack.findLast(x=>x) || entry
  const lines = stdout.split(/\r?\n/)
  for (let i=0; i<lines.length && rows.length<500; i++) {
    const line = lines[i]
    const box = /^(Over|Under)full \\([hv])box\b/.exec(line)
    const warning = /^(?:LaTeX(?: Font)?|Class \S+|Package \S+) Warning:\s*(.*)/.exec(line)
    if (!box && !warning) {
      // TeX writes an opening parenthesis for each file it enters.
      for (const m of line.matchAll(/\((?:"([^"]+)"|([^()\s]+))?|\)/g)) {
        if(m[0]===')')stack.pop()
        else {
          const f=(m[1]||m[2]||'').replaceAll('\\','/').replace(/^\.\//,'')
          stack.push(names.get(f.toLowerCase()) || (/\.(?:bbl|sty|cls|aux|tex)$/i.test(f)?f:''))
        }
      }
      continue
    }
    let key = warning ? warning[1] : line
    if (warning) {
      for (let j=0;j<3 && !key.endsWith('.') && lines[i+1] && (lines[i].length>=78 || /^\(\S+\)\s+/.test(lines[i+1]));j++)
        key+=lines[++i].replace(/^\(\S+\)\s+/,' ')
      if (/^There were (?:undefined (?:references|citations)|multiply-defined labels)/i.test(key) &&
          rows.some(r=>/undefined|multiply defined/i.test(r.key))) continue
    }
    const n=Number(/(?:on input line|at lines?|detected at line)\s+(\d+)/.exec(key)?.[1]) || undefined
    const file=current()
    const id=JSON.stringify([file,n,key])
    if (seen.has(id))continue
    seen.add(id)
    rows.push({file,kind:'compile',level:box?'layout':/^Shell escape feature is not enabled\./i.test(key)?'internal':'warning',key:key.slice(0,460),line:n})
  }
  return rows
}
async function compile(file, token, isLive) {
  if (busy.has(token)) throw Error('正在编译。')
  busy.add(token)
  let out
  try {
    const paper = await readPaper(file)
    const name = engine(paper.files[paper.entryId])
    const exe = await binary(name)
    const cwd = path.dirname(file)
    out = await fs.mkdtemp(path.join(os.tmpdir(), 'mdtex-proof-'))
    const base = path.parse(file).name
    const pdf = path.join(out, base + '.pdf')
    for (const k of Object.keys(paper.files)) {
      const sub = path.dirname(k)
      if (sub !== '.' && !path.isAbsolute(sub) && !sub.split(path.sep).includes('..'))
        await fs.mkdir(path.join(out, sub), { recursive: true })
    }
    const args = [
      '-no-shell-escape',
      '-synctex=1',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-halt-on-error',
      '-output-directory=' + out,
      './' + path.basename(file),
    ]
    let stdout = ''
    for (let pass = 0; pass < 3; pass++) {
      if (!isLive()) throw Error('文档已关闭。')
      try {
        ;({ stdout } = await run(exe, args, options(cwd)))
      } catch (e) {
        const line = e.stdout?.split(/\r?\n/).find((s) => /:\d+:|^! /.test(s))
        throw Error(
          e.killed ? 'LaTeX 编译超时。' : line?.slice(0, 220) || 'LaTeX 编译失败，请检查文稿和宏包。',
        )
      }
      if (!/Rerun to get|Label\(s\) may have changed|rerunfilecheck Warning|Please rerun LaTeX/i.test(stdout))
        break
    }
    if ((await fs.stat(pdf)).size > 192 * 1024 * 1024) throw Error('编译后的 PDF 超过预览大小限制。')
    const bytes = await fs.readFile(pdf)
    if (!isLive()) throw Error('文档已关闭。')
    const version = randomUUID()
    release(token)
    cache.set(token, { out, pdf, cwd, version, files: new Set(Object.keys(paper.files)) })
    out = null
    return {
      bytes,
      version,
      engine: name,
      findings: proofFindings(stdout, paper.entryId, paper.files),
      unresolved: /undefined (references|citations)|Citation .* undefined/i.test(stdout),
    }
  } finally {
    busy.delete(token)
    if (out) await drop(out)
  }
}
async function sync(token, query) {
  const job = cache.get(token)
  if (!job || job.version !== query.version) throw Error('请重新编译以更新定位信息。')
  const { cwd, pdf, files } = job
  let args
  if (query.kind === 'view' && files.has(query.file) && Number.isSafeInteger(query.line) && query.line >= 1)
    args = ['view', '-i', query.line + ':0:' + query.file, '-o', pdf]
  else if (
    query.kind === 'edit' &&
    Number.isSafeInteger(query.page) &&
    query.page > 0 &&
    Number.isFinite(query.x) &&
    Number.isFinite(query.y)
  )
    args = ['edit', '-o', [query.page, query.x, query.y, pdf].join(':')]
  else throw Error('无效的定位请求。')
  const exe = await binary('synctex')
  const { stdout: raw } = await run(exe, args, { ...options(cwd), timeout: 6000, encoding: 'buffer' }).catch(
    () => ({ stdout: Buffer.alloc(0) }),
  )
  const utf = raw.toString('utf8')
  const stdout = utf.includes('\uFFFD') ? new TextDecoder('gb18030').decode(raw) : utf
  const value = (key) => stdout.match(new RegExp('^' + key + ':(.+)$', 'm'))?.[1].trim()
  if (query.kind === 'view') {
    const page = Number(value('Page')),
      x = Number(value('x')),
      y = Number(value('y'))
    if (Number.isInteger(page) && page > 0 && Number.isFinite(x) && Number.isFinite(y)) return { page, x, y }
  } else if (value('Input')) {
    const input = path
      .relative(cwd, path.resolve(cwd, value('Input')))
      .split(path.sep)
      .join('/')
    const line = Number(value('Line'))
    if (files.has(input) && Number.isInteger(line) && line > 0) return { file: input, line }
  }
  throw Error('此处没有对应的 SyncTeX 位置。')
}
module.exports = { compile, sync, release, engine, proofFindings }
