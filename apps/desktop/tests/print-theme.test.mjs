import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import ts from 'typescript'

// Exercise the actual print handlers without starting Electron or opening a
// native Save dialog, using the same function extraction as the action tests.
const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8')
const sourceFile = ts.createSourceFile('main.cjs', main, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
function mainFunction(name, dependencies = {}) {
  const declaration = sourceFile.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === name,
  )
  assert.ok(declaration, `Print function ${name} exists`)
  return new Function(...Object.keys(dependencies), `${declaration.getText(sourceFile)}; return ${name}`)(
    ...Object.values(dependencies),
  )
}

const getPrintTheme = mainFunction('getPrintTheme')
const getDocumentFontLinks = mainFunction('getDocumentFontLinks', {
  pathToFileURL,
  require: createRequire(import.meta.url),
})
const buildPrintHtml = mainFunction('buildPrintHtml', {
  getDocumentFontLinks,
  getPrintTheme,
  escapeHtml: mainFunction('escapeHtml'),
  getKatexCssLink: () => '',
  path,
  pathToFileURL,
})

test('print uses locally bundled Latin and Chinese fonts with italic faces', () => {
  const html = buildPrintHtml({ html: '<p>中文 Physics</p>' })
  for (const family of ['jetbrains-mono', 'stix-two-text', 'noto-sans-sc', 'noto-serif-sc']) {
    assert.ok(html.includes(`${family}/index.css`))
  }
  assert.ok(html.includes('stix-two-text/wght-italic.css'))
  assert.ok(html.includes('font-variant-ligatures: none'))
})

test('all four PDF palettes match their actual renderer document and code surfaces', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
  const colorSchemes = { warm: 'light', graphite: 'dark', ivory: 'light', slate: 'dark' }
  for (const [id, colorScheme] of Object.entries(colorSchemes)) {
    const block = css.match(new RegExp(`:root\\[data-theme='${id}'\\][^{]*\\{([^}]+)\\}`))?.[1]
    assert.ok(block, `Renderer palette ${id} exists`)
    const color = (token) => block.match(new RegExp(`--${token}:\\s*(#[a-fA-F0-9]+);`))?.[1]
    const theme = getPrintTheme(id)
    assert.equal(theme.id, id)
    assert.equal(theme.colorScheme, colorScheme)
    assert.equal(theme.background, color('ui-elevated'))
    assert.equal(theme.text, color('ui-text'))
    assert.equal(theme.codeBackground, color('ui-hover'))
    assert.equal(theme.border, color('ui-border'))
    const html = buildPrintHtml({ title: 'Theme sample', html: '<p>Visible text</p>', themeMode: id })
    assert.ok(html.includes(`color-scheme: ${colorScheme};`))
    assert.ok(html.includes(`<body class="theme-${id}">`))
    assert.ok(html.includes(`background: ${theme.background};`))
    assert.ok(html.includes(`color: ${theme.text};`))
  }
})

test('unknown saved theme values use the stable light fallback', () => {
  for (const id of [undefined, 'removed-theme', '__proto__']) {
    assert.equal(getPrintTheme(id).id, 'warm')
    assert.match(buildPrintHtml({ themeMode: id, html: '<p>Fallback</p>' }), /<body class="theme-warm">/)
  }
})

test('the new neutral dark theme reaches the native PDF window and printed HTML', async () => {
  const files = new Map()
  let windowOptions
  let pdfOptions
  let windowClosed = false
  const pdf = Buffer.from('test PDF')
  const print = mainFunction('printPreviewToPdf', {
    getPrintTheme,
    buildPrintHtml,
    path,
    printStyles: async () => '<link rel="stylesheet" href="file:///fonts.css">',
    sanitizeFileBaseName: mainFunction('sanitizeFileBaseName'),
    app: { getPath: () => 'print-test' },
    dialog: { showSaveDialog: async () => ({ canceled: false, filePath: 'out.pdf' }) },
    fs: {
      mkdtemp: async (prefix) => prefix + 'unique',
      writeFile: async (file, content) => files.set(file, content),
      rm: async (folder) => files.delete(path.join(folder, 'print.html')),
    },
    BrowserWindow: class {
      constructor(options) {
        windowOptions = options
        this.webContents = {
          on() {},
          setWindowOpenHandler() {},
          printToPDF: async (options) => {
            pdfOptions = options
            return pdf
          },
        }
      }
      async loadFile(file) {
        const html = files.get(file)
        assert.match(html, /<body class="theme-slate">/)
        assert.match(html, /color-scheme: dark;/)
        assert.ok(html.includes(`background: ${getPrintTheme('slate').background};`))
      }
      isDestroyed() {
        return false
      }
      destroy() {
        windowClosed = true
      }
    },
    waitForPrintAssets: async () => {},
  })
  const result = await print({ title: 'Neutral dark', html: '<h1>Current draft</h1>', themeMode: 'slate' })
  assert.equal(result.ok, true)
  assert.equal(windowOptions.backgroundColor, getPrintTheme('slate').background)
  assert.equal(pdfOptions.printBackground, true)
  assert.equal(pdfOptions.preferCSSPageSize, true)
  assert.equal(windowClosed, true)
  assert.deepEqual([...files.keys()], ['out.pdf'])
  assert.equal(files.get('out.pdf'), pdf)
})

test('packaged print styles resolve from the built HTML, even with spaces in the install path', async () => {
  const entry =
    '<link rel="stylesheet" crossorigin href="./assets/katex-a.css"><link rel="stylesheet" href="./assets/noto-b.css">'
  const printStyles = mainFunction('printStyles', {
    isDev: false,
    __dirname: path.resolve('install path', 'electron'),
    path,
    pathToFileURL,
    fs: {
      readFile: async (file) => {
        assert.equal(path.basename(file), 'print.html')
        return entry
      },
    },
  })
  const styles = await printStyles()
  assert.match(styles, /install%20path\/dist\/assets\/katex-a.css/)
  assert.match(styles, /noto-b.css/)
})

test('preview returns bytes, printer cancellation is silent, neither asks for a filename', async () => {
  const calls = []
  const pdf = Buffer.from('%PDF')
  const print = mainFunction('printPreviewToPdf', {
    getPrintTheme,
    buildPrintHtml,
    path,
    printStyles: async () => '',
    app: { getPath: () => 'test' },
    dialog: { showSaveDialog: () => calls.push('save') },
    fs: {
      mkdtemp: async () => 'temporary',
      writeFile: async (file) => calls.push(path.basename(file)),
      rm: async (dir) => calls.push(dir),
    },
    BrowserWindow: class {
      webContents = {
        on() {},
        setWindowOpenHandler() {},
        printToPDF: async () => pdf,
        print: (options, done) => {
          calls.push(options.silent)
          done(false, 'Print job canceled')
        },
      }
      async loadFile() {}
      isDestroyed() {
        return false
      }
      destroy() {
        calls.push('destroy')
      }
    },
    waitForPrintAssets: async () => {},
  })
  const payload = { html: '<p>Draft</p>', themeMode: 'paper' }
  assert.equal((await print({ ...payload, mode: 'preview' })).pdf, pdf)
  assert.equal((await print({ ...payload, mode: 'printer' })).reason, 'user-cancelled')
  assert.deepEqual(calls, ['print.html', 'destroy', 'temporary', 'print.html', false, 'destroy', 'temporary'])
})

test('cancel export before creating any window or file, including an unsaved draft', async () => {
  const print = mainFunction('printPreviewToPdf', {
    path,
    sanitizeFileBaseName: mainFunction('sanitizeFileBaseName'),
    app: { getPath: () => 'test' },
    dialog: {
      showSaveDialog: async (options) => {
        assert.equal(path.basename(options.defaultPath), '草稿.pdf')
        return { canceled: true }
      },
    },
  })
  assert.equal(
    (await print({ mode: 'export', title: '草稿.md', html: '<p>草稿</p>' })).reason,
    'user-cancelled',
  )
})

test('exporting a preview saves the same bytes without another print window and protects TeX output', async () => {
  const bytes = new Uint8Array(Buffer.from('%PDF-1.7\nSnapshot'))
  let saved
  const run = mainFunction('printPreviewToPdf', {
    path, Buffer,
    dialog: {
      showSaveDialog: async options => {
        assert.equal(path.basename(options.defaultPath), 'paper.preview.pdf')
        return { filePath: options.defaultPath }
      },
    },
    fs: { writeFile: async (_, pdf) => { saved = pdf } },
  })
  const payload = {mode: 'save', tex:true, documentPath: 'paper.tex', pdf: bytes}
  assert.equal((await run(payload)).ok, true)
  assert.deepEqual(saved, bytes)
  saved = null
  assert.equal((await run({...payload, pdf: new Uint8Array([0])})).ok, false)
  assert.equal(saved, null)
})
