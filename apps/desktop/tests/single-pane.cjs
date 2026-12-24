const { app, dialog } = require('electron'),
  fs = require('node:fs'),
  path = require('node:path')
// Run with Electron after building the desktop app, once per CASE=md or CASE=tex.
// All writes, including the Electron profile, are restricted to a fresh temp folder.
const first = process.env.CASE || 'md'
if (!['tex', 'md'].includes(first)) throw Error('Unknown format')
const root = process.env.APP || path.resolve(__dirname, '../../..')
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mdtex-writing-'))
if (process.env.RESULT_PATH) fs.writeFileSync(process.env.RESULT_PATH, dir)
for (const k of ['appData', 'sessionData', 'userData']) app.setPath(k, dir)
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const file = (k) => path.join(dir, 'now.' + k)
fs.writeFileSync(
  file('md'),
  '\uFEFF' +
    '# Testing Nearby\n\n**Author** and $x^2$ in text.\n\n## Section\n\n```js\nconst x = 1\n```\n\nSee **bold** @eq:abc.',
)
fs.writeFileSync(
  file('tex'),
  '\\documentclass{article}\n\\begin{document}\n\\title{Testing Nearby}\n\\author{Author}\n\\section{Section}\nText $x^2$ here.\n\\end{document}',
)
const write = (s, name = 'time.csv') => fs.appendFileSync(path.join(dir, name), s + '\n')
const fail = (e) => {
  write(e?.stack || String(e), 'error.txt')
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
dialog.showMessageBox = async (_, opts) => fail(opts.detail || opts.message)
dialog.showErrorBox = (_, msg) => fail(msg)
let win
app.on('browser-window-created', (_, w) => {
  win = w
  w.setContentSize(1100, 760)
  w.show = () => {
    w.setPosition(-22000, -22000)
    w.showInactive()
  }
  w.focus = () => {}
})
app.on('web-contents-created', (_, wc) => wc.setBackgroundThrottling(false))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

const script = (s) => win.webContents.executeJavaScript(s)
const active = () => win?.contentView.children.find((c) => c.getVisible())?.webContents
async function until(fn) {
  for (let i = 0; i < 650; i++) {
    if (await fn()) return
    await wait(8)
  }
  throw Error(
    'timeout ' + fn + ' ' + (await active()?.executeJavaScript('window.proof?.()&&JSON.stringify(proof())')),
  )
}
const click = (i) => script("document.querySelectorAll('.doc .select')[" + i + '].click()')
async function run() {
  process.argv.push(file(first))
  require(path.join(root, 'apps/desktop/electron/entry.cjs'))
  await until(() => active()?.executeJavaScript(`!!document.querySelector(".katex")`))
  await wait(550)
  const c = active(),
    js = (s) => c.executeJavaScript(s)

  const assert = require('node:assert/strict')
  c.debugger.attach()
  await c.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const md = first === 'md',
    title = md ? 'h1' : '.paper-title'
  const log = (s) => write(s, 'ui.log')
  const visible = () => js("!!document.querySelector('.cm-content " + title + "')")
  const raw = () => js("[...document.querySelectorAll('.cm-content>.cm-line')].map(n=>n.innerText).join(' ')")
  const button = async (id) => {
    await js("document.querySelector('#" + id + "').click()")
    await wait(320)
  }
  const key = async (keyCode, modifiers = []) => {
    for (const type of ['keyDown', 'keyUp']) c.sendInputEvent({ type, keyCode, modifiers })
    await wait(250)
  }
  const position = async (sel) =>
    js(
      `(()=>{let el=document.querySelector('.cm-content '+${JSON.stringify(sel)}),t=document.createTreeWalker(el,4).nextNode(),r=document.createRange();r.setStart(t,3);r.setEnd(t,4);let b=r.getBoundingClientRect();return {x:Math.round(b.x+1),y:Math.round(b.y+b.height/2)}})()`,
    )
  const mouse = async (pt, to) => {
    for (const type of ['mouseDown', ...(to ? ['mouseMove'] : []), 'mouseUp']) {
      c.sendInputEvent({
        type,
        ...(type === 'mouseDown' ? pt : to || pt),
        button: 'left',
        clickCount: 1,
        modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [],
      })
      await wait(55)
    }
    await wait(200)
  }
  assert(await visible())
  if (md) {
    await key('ArrowRight')
    assert(!(await visible()), 'keyboard can enter first block')
    await key('Escape')
  }
  await js("document.querySelector('.cm-content').focus()")
  await wait(200)
  assert(await visible())
  log('focus ok')
  let pt = await position(title)
  await mouse(pt, { ...pt, x: pt.x + 80 })
  assert(await visible())
  const drag = await js(
    `(()=>{const data=new DataTransfer();document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('copy',{bubbles:true,clipboardData:data,cancelable:true}));return [CSS.highlights.get('mdtex-drag')?.values().next().value.toString(),data.getData('text/plain')]})()`,
  )
  log('drag ' + JSON.stringify(drag))
  assert(drag[0]?.includes('ting'))
  assert.equal(drag[0], drag[1])
  await mouse(pt)
  log('clicked ' + (await raw()).slice(0, 150))
  assert(!(await visible()))
  assert((await raw()).includes('Testing Nearby'))
  assert(await js("!!document.querySelector('.cm-content " + (md ? 'strong' : '.paper-author') + "')"))
  await c.insertText('单栏')
  await wait(400)
  log('edit ' + (await raw()).slice(0, 100))
  assert((await raw()).includes('Tes单栏ting'))
  await key('Escape')
  assert(await visible())
  log('Esc ok')
  await key('Z', ['control'])
  await wait(400)
  assert(!(await js("document.querySelector('.cm-content').textContent.includes('单栏')")))
  await key('Escape')
  assert(await visible())
  log('undo ok')
  await button('lock')
  assert(await visible())
  await mouse(await position(title))
  assert(await visible())
  assert(!(await js("!!document.querySelector('.cm-content[contenteditable=true]')")))
  log('lock ok')
  await button('lock')
  await button('source')
  await until(() => js(`!!document.querySelector('${md ? '.preview-document' : '.tex-preview'} ${title}')`))
  const match = await js(
    `document.querySelector('${md ? '.preview-document' : '.tex-preview'} '+ '${title}').textContent`,
  )
  await button('source')
  assert(await visible())
  assert.equal(await js("document.querySelector('.cm-content " + title + "').textContent"), match)
  log('split parity ok')
  await mouse(await position(title))
  await js("document.querySelector('.cm-content').blur()")
  await wait(200)
  assert(await visible())
  log('blur ok')
  await mouse(await position(title))
  await c.insertText('EDIT')
  await wait(360)
  await key('Escape')
  const before = fs.readFileSync(file(first), 'utf8')
  await script("window.desktop.run('save')")
  await until(() => fs.readFileSync(file(first), 'utf8').includes('EDIT'))
  assert.equal(fs.readFileSync(file(first), 'utf8').replace('TesEDITting', 'Testing'), before)
  log('exact save ok')
  const point = async (sel) =>
    js(
      `(()=>{let e=document.querySelector('.cm-content '+${JSON.stringify(sel)});if(!e)return null;const r=e.getBoundingClientRect();return {x:Math.round(r.x+8),y:Math.round(r.y+r.height/2)}})()`,
    )
  const tap = async (sel) => {
    const pt = await point(sel)
    assert(pt, sel)
    await mouse(pt)
  }
  const check = async () => js('document.querySelector(".cm-content").innerText.slice(0,430)')
  if (md) {
    assert.equal(
      await js("document.querySelector('.cm-content pre code')?.textContent.trim()"),
      'const x = 1',
    )
    assert.equal(await js("document.querySelectorAll('.cm-content strong').length"), 2)
    assert(await point('.mdtex-reference-widget'))
  }
  await tap('.katex')
  log('math ' + (await raw()))
  assert((await raw()).includes('x^2'))
  await key('Escape')
  assert(await point('.katex'))
  await tap(title)
  await tap(md ? 'strong' : '.paper-author')
  assert(await visible())
  log('switch ' + (await raw()))
  await mouse({ x: 15, y: 550 })
  log('gutter ' + (await raw()))
  assert(await point(md ? 'strong' : '.paper-author'))
  await tap(title)
  await script("window.desktop.run('drop'," + JSON.stringify([file(md ? 'tex' : 'md')]) + ')')
  await wait(850)
  assert.equal(await script("document.querySelectorAll('.doc .select').length"), 2)
  await c.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false })
  await click(0)
  await wait(550)
  log('return ' + (await check()))
  assert(await visible())
  log('PASS ' + first)
  app.exit(0)
}
run().catch(fail)
