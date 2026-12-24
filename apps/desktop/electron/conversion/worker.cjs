// One short-lived process per conversion. Never evaluate input macros, filters or shell commands.
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { spawnSync } = require('node:child_process')
const { prepare, each } = require('./paper.cjs')
const {tools,command} = require('../platform.cjs')
const selected = JSON.parse(process.env.MDTEX_CONVERT_TOOLS||'{}')
const program = name => selected[name] || command(name)
const tool = require('node:module').createRequire(path.join(tools, 'convert/package.json'))
const { unzipSync } = tool('fflate')
const MiB = 1024 * 1024
const allowed = /\.(?:png|gif|jpe?g|bmp|webp|svg|avif|pdf)$/i
// Word headings often have a named bookmark immediately before the paragraph.
// Pandoc derives its own slug when importing them. Keep the linked bookmark.
function preserveHeadings(doc, bytes) {
  const { DOMParser } = tool('@xmldom/xmldom')
  const tree = new DOMParser().parseFromString(Buffer.from(bytes).toString(), 'application/xml')
  const headers = new Map(),
    used = new Set(),
    links = new Set()
  each(doc, (n) => {
    if (n.t === 'Header') {
      let title = ''
      each(n.c[2], (x) => {
        if (x.t === 'Str') title += x.c
      })
      headers.set(title.replace(/\s/g, ''), n)
    }
    if (n.t === 'Link') links.add(n.c[2][0].slice(1))
  })
  for (const start of Array.from(tree.getElementsByTagNameNS('*', 'bookmarkStart'))) {
    const id = start.getAttribute('w:name')
    if (!links.has(id) || used.has(id)) continue
    let p = start.parentNode.localName === 'p' ? start.parentNode : start.nextSibling
    while (p && p.nodeType !== 1) p = p.nextSibling
    if (p?.localName !== 'p') continue
    const h = headers.get(p.textContent.replace(/\s/g, ''))
    if (!h) continue
    h.c[1][0] = id
    used.add(id)
  }
}
function unwrapContainers(list) {
  return list.flatMap((node) => {
    if (node.t === 'Div') return unwrapContainers(node.c[1])
    if (node.t === 'BlockQuote') node.c = unwrapContainers(node.c)
    return [node]
  })
}
function prepareMarkdown(doc) {
  const targets = new Set()
  each(doc, (n) => {
    if (n.t === 'Link' && n.c[2][0].startsWith('#')) targets.add(n.c[2][0].slice(1))
  })
  const anchor = (id) => ({ t: 'RawInline', c: ['html', '<span id="' + id + '"></span>'] })
  each(doc, (n) => {
    if (n.t === 'Image') n.c[0] = ['', [], []]
    const attrs =
      n.t === 'Header' ? n.c[1] : ['Span', 'Div', 'Para', 'Table', 'Figure'].includes(n.t) ? n.c[0] : null
    if (!Array.isArray(attrs)) return
    const id = attrs[0]
    if (n.t === 'Div' || n.t === 'Span') attrs.splice(0, 3, '', [], [])
    if (!targets.has(id) || !/^[\p{L}\p{N}_.:-]+$/u.test(id)) return
    attrs[0] = ''
    if (n.t === 'Header') n.c[2].unshift(anchor(id))
    else if (n.t === 'Span') n.c[1].unshift(anchor(id))
    else if (n.t === 'Div') n.c[1].unshift({ t: 'Plain', c: [anchor(id)] })
    else if (n.c[1]?.[1]?.[0]?.c) n.c[1][1][0].c.unshift(anchor(id))
  })
}
async function convert(jobFile) {
  const root = path.dirname(jobFile)
  const job = JSON.parse(await fs.readFile(jobFile, 'utf8'))
  const { from, format, title, assets } = job
  const out = path.join(root, 'out'),
    output = path.join(out, 'converted.' + format)
  const origin = job.file && path.dirname(job.file)
  const warnings = new Set(),
    stats = {}
  const warn = (s) => {
    if (warnings.size < 20) warnings.add(s.slice(0, 200))
  }
  const result = () => ({ ok: true, warnings: [...warnings], stats })
  const input = path.join(root, 'input')
  function exec(bin, args, data) {
    const r = spawnSync(bin, args, {
      cwd: root,
      input: data,
      windowsHide: true,
      timeout: 120000,
      maxBuffer: 128 * MiB,
      encoding: 'utf8',
      env: {
        ...process.env,
        CALIBRE_CONFIG_DIRECTORY: path.join(root, 'calibre'),
        CALIBRE_TEMP_DIR: root,
        TEMP: root,
        TMP: root,
      },
    })
    if (r.error || r.status !== 0)
      throw Error(
        r.error?.code === 'ENOENT'
          ? '缺少转换工具：' + path.basename(bin)
          : r.error?.code === 'ETIMEDOUT'
            ? '转换超时'
            : (r.stderr || r.stdout || r.error?.message || '转换失败').trim().slice(-320),
      )
    if (/Could not convert TeX math/i.test(r.stderr)) warn('部分公式不能转为原生数学对象，已保留公式文本。')
    if (/citation .*not found/i.test(r.stderr)) warn('部分引文未匹配到参考文献。')
    if (/Could not fetch resource|Could not find image/i.test(r.stderr)) warn('部分图片无法嵌入。')
    return r.stdout
  }
  function pandoc(args, data) {
    return exec(program('pandoc'), args, data)
  }
  function calibre(file, dest) {
    exec(
      program('ebook-convert'),
      [file, dest, '--output-profile', 'tablet', '--no-default-epub-cover'].filter(
        (x) => x !== '--no-default-epub-cover' || dest.endsWith('.epub'),
      ),
    )
  }
  async function local(name, bytes = false) {
    if (!origin || !name || /^(?:[a-z]+:|[/\\])|[\0:]/i.test(name) || name.split(/[\\/]/).includes('..'))
      return null
    const candidate = path.resolve(origin, name)
    const real = await fs.realpath(candidate).catch(() => null)
    if (!real || path.relative(await fs.realpath(origin), real).startsWith('..')) return null
    const info = await fs.stat(real)
    if (!info.isFile() || info.size > (bytes ? 64 : 16) * MiB) return null
    return fs.readFile(real, bytes ? undefined : 'utf8')
  }
  const context = { job, pandoc, warn, stats, local: async (n) => (await local(n)) || '' }
  const zip = (buf, accept) => {
    let total = 0
    return unzipSync(buf, {
      filter: (f) => {
        if (!accept(f.name)) return false
        if (f.originalSize > 96 * MiB || (total += f.originalSize) > 350 * MiB)
          throw Error('解压后文档过大。')
        return true
      },
    })
  }
  let kind = from,
    file = input
  if (['mobi', 'azw3', 'azw', 'prc'].includes(from)) {
    // Some AZW and MOBI files are already single-format KF8 books. Avoid
    // rewriting their spine, navigation, cover and typography through EPUB.
    if (format === 'azw3') {
      const handle = await fs.open(input, 'r')
      try {
        const header = Buffer.alloc(82)
        if (
          (await handle.read(header, 0, header.length, 0)).bytesRead === 82 &&
          header.toString('ascii', 60, 68) === 'BOOKMOBI'
        ) {
          const rec = Buffer.alloc(40)
          if (
            (await handle.read(rec, 0, 40, header.readUInt32BE(78))).bytesRead === 40 &&
            rec.toString('ascii', 16, 20) === 'MOBI' &&
            rec.readUInt32BE(36) === 8 &&
            rec.readUInt16BE(12) === 0
          ) {
            await fs.copyFile(input, output)
            stats.lossless = true
            return result()
          }
        }
      } finally {
        await handle.close()
      }
    }
    const copy = path.join(root, 'book.' + (from === 'azw3' ? 'azw3' : 'mobi'))
    await fs.copyFile(input, copy)
    const epub = path.join(root, 'book.epub')
    calibre(copy, epub)
    if (format === 'epub') {
      await fs.copyFile(epub, output)
      return result()
    }
    file = epub
    kind = 'epub'
  }
  if (kind.startsWith('fb') && kind !== 'fb2') {
    const pkg = zip(await fs.readFile(input), (n) => /\.fb2$/i.test(n) && !n.startsWith('__MACOSX/'))
    if (Object.keys(pkg).length !== 1) throw Error('请选择只包含一本 FB2 的压缩包。')
    file = path.join(root, 'book.fb2')
    await fs.writeFile(file, Object.values(pkg)[0])
    kind = 'fb2'
  }
  if (kind === 'epub' && format === 'azw3') {
    const epub = path.join(root, 'original.epub')
    await fs.copyFile(file, epub)
    calibre(epub, output)
    return result()
  }
  const target = format === 'azw3' ? 'epub' : format
  const dest = format === 'azw3' ? path.join(root, 'original.epub') : output
  let doc,
    media = {}
  if (kind === 'tex') doc = await prepare(context, await fs.readFile(input, 'utf8'))
  else if (kind === 'txt') {
    const data = await fs.readFile(input, 'utf8')
    const blocks = []
    for (const line of data.split(/\r\n?|\n/)) {
      if (!line.trim()) continue
      const c = [{ t: 'Str', c: line }]
      const heading =
        /^\s*(?:第[一二三四五六七八九十百千万〇零两\d]+[卷章节篇部回]|序章|前言|尾声|后记|chapter\s+(?:\d+|[ivxlcdm]+\b))/i.test(
          line,
        ) && line.length < 96
      blocks.push(heading ? { t: 'Header', c: [1, ['ch' + blocks.length, [], []], c] } : { t: 'Para', c })
    }
    doc = JSON.parse(pandoc(['-f', 'markdown', '-t', 'json'], '\n'))
    doc.blocks = blocks
  } else if (kind === 'md') {
    doc = JSON.parse(
      pandoc(
        ['--sandbox', '-f', 'markdown+tex_math_single_backslash-raw_html-raw_tex-smart', '-t', 'json'],
        (await fs.readFile(input, 'utf8')).replace(/<span id="([\p{L}\p{N}_.:-]+)"><\/span>/gu, '[]{#$1}'),
      ),
    )
  } else {
    let binary = await fs.readFile(file)
    if (kind === 'fb2') {
      const enc =
        binary
          .subarray(0, 200)
          .toString()
          .match(/encoding=['"]([^"']+)/i)?.[1] || 'utf8'
      binary = Buffer.from(
        new TextDecoder(enc).decode(binary).replace(/encoding=['"][^"']+['"]/i, 'encoding="UTF-8"'),
      )
    } else media = zip(binary, (n) => allowed.test(n) || n === 'word/document.xml')
    doc = JSON.parse(pandoc(['--sandbox', '-f', kind, '-t', 'json'], binary))
    if (kind === 'docx' && media['word/document.xml']) preserveHeadings(doc, media['word/document.xml'])
  }
  // Only forward bibliography data copied from the document directory.
  if (kind === 'md' && (doc.meta.bibliography || doc.meta.references)) {
    const field = doc.meta.bibliography
    const paths = []
    for (const f of field?.t === 'MetaList' ? field.c : field ? [field] : []) {
      let name = ''
      each(f, (n) => {
        if (n.t === 'Str') name += n.c
        if (n.t === 'Space') name += ' '
      })
      const ext = path.extname(name).toLowerCase()
      const data = ['.bib', '.json'].includes(ext) ? await local(name) : null
      if (!data) {
        warn('未找到可用的参考文献文件：' + path.basename(name))
        continue
      }
      const dest = 'refs' + paths.length + ext
      await fs.writeFile(path.join(root, dest), data)
      paths.push('--bibliography=' + dest)
    }
    const meta = doc.meta
    // Resolve citations without allowing local CSL, filters or external resource paths.
    if (paths.length || meta.references) {
      doc.meta = meta.references ? { references: meta.references } : {}
      try {
        const resolved = JSON.parse(
          pandoc(
            ['--sandbox', '-f', 'json', '-t', 'json', '--citeproc', '-M', 'link-citations=true', ...paths],
            JSON.stringify(doc),
          ),
        )
        doc.blocks = resolved.blocks
      } catch {
        warn('引文未能解析，已保留原文。')
      }
      doc.meta = meta
    }
  }
  // No document-controlled template, includes, remote fetches or inherited writer options.
  doc.meta = Object.fromEntries(
    Object.entries(doc.meta).filter(([k]) =>
      ['author', 'title', 'date', 'subtitle', 'abstract', 'lang'].includes(k),
    ),
  )
  if (!doc.blocks.length && !doc.meta.title) throw Error('没有可转换的正文。')
  if (target === 'epub' && !doc.meta.title) doc.meta.title = { t: 'MetaString', c: title }
  const pictures = [],
    math = []
  each(doc, (v) => {
    if (v.t === 'Image') pictures.push(v)
    if (v.t === 'Math') {
      math.push(v)
      v.c[1] = v.c[1].replace(/\{\\rm\s+([^{}]+)\}/g, '{\\mathrm{$1}}')
      if (target === 'txt') {
        const delimiter = '$'.repeat(v.c[0].t === 'DisplayMath' ? 2 : 1)
        v.t = 'Str'
        v.c = delimiter + v.c[1] + delimiter
      }
    }
    if (v.t === 'Table') stats.tables = (stats.tables || 0) + 1
    if (v.t === 'Link' && !/^(#|https?:|mailto:)/i.test(v.c[2][0])) v.c[2][0] = ''
    if (v.t === 'RawInline' || v.t === 'RawBlock') {
      v.t = v.t === 'RawInline' ? 'Str' : 'Para'
      const s = v.c[0] === 'html' ? v.c[1].replace(/<[^>]*>/g, '') : v.c[1]
      v.c = v.t === 'Str' ? s : [{ t: 'Str', c: s }]
    }
  })
  stats.math = math.length
  stats.images = pictures.length
  const converted = new Map()
  async function image(name) {
    if (converted.has(name)) return converted.get(name)
    let src = name
    try {
      src = decodeURIComponent(name)
    } catch {}
    let data, ext
    const inline = src.match(/^data:image\/(png|jpeg|gif|webp);base64,(.+)$/is)
    if (inline) {
      data = Buffer.from(inline[2], 'base64')
      ext = inline[1]
    } else if (kind === 'docx' || kind === 'epub') {
      const clean = src.replace(/^\.\//, '')
      const key = [clean, 'word/' + clean, ...Object.keys(media).filter((k) => k.endsWith('/' + clean))].find(
        (k) => Object.hasOwn(media, k),
      )
      if (key) {
        data = media[key]
        ext = path.extname(key).slice(1).toLowerCase()
      }
    } else if (['md', 'tex'].includes(kind)) {
      for (const prefix of ['', ...(context.graphics || [])]) {
        for (const suffix of path.extname(src) ? [''] : ['.pdf', '.png', '.jpg', '.jpeg']) {
          const rel = prefix + src + suffix
          if (!allowed.test(rel)) continue
          data = await local(rel, true)
          if (data) {
            ext = path.extname(rel).slice(1).toLowerCase()
            break
          }
        }
        if (data) break
      }
    }
    if (!data || !ext) return null
    if (ext === 'pdf') {
      data = await raster(data)
      ext = 'png'
    }
    if (['gif', 'webp', 'bmp', 'avif'].includes(ext) && target === 'docx') {
      const { loadImage, createCanvas } = tool('@napi-rs/canvas')
      const im = await loadImage(Buffer.from(data))
      const cv = createCanvas(im.width, im.height)
      cv.getContext('2d').drawImage(im, 0, 0)
      data = cv.toBuffer('image/png')
      ext = 'png'
    }
    if (
      ext === 'svg' &&
      /(?:href|url\s*\()\s*=?\s*['"]?(?!#|data:)[a-z]+:|<script/i.test(Buffer.from(data).toString())
    )
      return null
    const dir = target === 'md' ? path.join(out, assets) : path.join(root, assets)
    await fs.mkdir(dir, { recursive: true })
    const n = 'image-' + (converted.size + 1) + '.' + ext
    await fs.writeFile(path.join(dir, n), data)
    const rel = assets + '/' + n
    converted.set(name, rel)
    return rel
  }
  for (const pic of pictures) {
    const src = pic.c[2][0]
    const rel = target === 'txt' ? null : await image(src).catch(() => null)
    if (rel) {
      pic.c[2][0] = rel
      continue
    }
    if (target !== 'txt') warn('图片未嵌入：' + (src.startsWith('data:') ? '内嵌图片' : path.basename(src)))
    pic.t = 'Span'
    pic.c = [['', [], []], pic.c[1].length ? pic.c[1] : [{ t: 'Str', c: '[图片]' }]]
  }
  stats.embedded = converted.size
  if (['md', 'txt'].includes(target)) {
    const pre = []
    for (const k of ['title', 'subtitle', 'author', 'date', 'abstract']) {
      const field = doc.meta[k]
      for (const f of field?.t === 'MetaList' ? field.c : field ? [field] : []) {
        if (f.t === 'MetaBlocks') {
          if (k === 'abstract') pre.push({ t: 'Header', c: [2, ['', [], []], [{ t: 'Str', c: 'Abstract' }]] })
          pre.push(...f.c)
          continue
        }
        const text = f.t === 'MetaInlines' ? f.c : [{ t: 'Str', c: String(f.c) }]
        pre.push(k === 'title' ? { t: 'Header', c: [1, ['', [], []], text] } : { t: 'Para', c: text })
      }
    }
    doc.blocks.unshift(...pre)
    doc.meta = {}
  }
  if (target === 'md') {
    prepareMarkdown(doc)
    doc.blocks = unwrapContainers(doc.blocks)
  }
  const to = {
    md: 'markdown-simple_tables-multiline_tables-grid_tables+pipe_tables-raw_tex-link_attributes-header_attributes-fenced_divs-bracketed_spans-raw_attribute-smart',
    txt: 'plain',
    epub: 'epub3',
    docx: 'docx',
  }[target]
  const args = ['-f', 'json', '-t', to, '--wrap=none', '-o', dest]
  if (target === 'epub') args.push('--mathml', '--split-level=1')
  pandoc(args, JSON.stringify(doc))
  if (format === 'azw3') calibre(dest, output)
  return result()
}
async function raster(data) {
  const canvas = tool('@napi-rs/canvas')
  for (const k of ['DOMMatrix', 'ImageData', 'Path2D']) globalThis[k] ??= canvas[k]
  const pdf = await import(pathToFileURL(tool.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href)
  const task = pdf.getDocument({ data: Uint8Array.from(data), isEvalSupported: false, useSystemFonts: true })
  try {
    const doc = await task.promise,
      p = await doc.getPage(1),
      base = p.getViewport({ scale: 1 })
    const v = p.getViewport({ scale: Math.min(4, 2600 / Math.max(base.width, base.height)) })
    const c = canvas.createCanvas(Math.ceil(v.width), Math.ceil(v.height))
    await p.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: v }).promise
    return c.toBuffer('image/png')
  } finally {
    await task.destroy()
  }
}
if (require.main === module) {
  // Remove transient snapshots even if the application exits mid-conversion.
  // Only the private job directory created by our parent can be cleaned here.
  const jobRoot = path.dirname(process.argv[2])
  const abandoned = async () => {
    if (
      path.dirname(jobRoot) === require('node:os').tmpdir() &&
      /^mdtex-convert-[a-zA-Z0-9]{6}$/.test(path.basename(jobRoot))
    ) {
      await fs.rm(jobRoot, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    }
  }
  if (process.send) process.once('disconnect', abandoned)
  const finish = (m) =>
    process.send
      ? process.connected
        ? process.send(m, (err) => (err ? abandoned() : process.exit(m.ok ? 0 : 1)))
        : abandoned()
      : console.log(JSON.stringify(m))
  convert(process.argv[2]).then(finish, (e) => finish({ ok: false, error: e.message }))
}
module.exports = { convert }
