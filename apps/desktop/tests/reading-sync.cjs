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
  w.setContentSize(1150, 920)
  w.show = () => {
    w.setPosition(-22000, -22000)
    w.showInactive()
  }
  w.focus = () => {}
})
app.on('web-contents-created', (_, wc) => wc.setBackgroundThrottling(false))
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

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
const assert = require('node:assert/strict')
const md = first === 'md'
const paras = Array.from(
  { length: 135 },
  (_, i) =>
    'Para' +
    String(i).padStart(3, '0') +
    ' ' +
    'sample test example long paragraph line text '.repeat(3 + (i % 6)) +
    ' $x^2$ ' +
    (md ? '**bold**' : '\\textbf{bold}'),
).join('\n\n')
fs.writeFileSync(
  file(first),
  md
    ? '# Title\n\n' + paras
    : '\\documentclass{article}\n\\begin{document}\n\\title{Title}\n' + paras + '\n\\end{document}',
)
async function run() {
  process.argv.push(file(first))
  require(path.join(root, 'apps/desktop/electron/entry.cjs'))
  await until(() => active()?.executeJavaScript(`!!document.querySelector(".katex")`))
  await wait(550)
  const c = active(),
    js = (s) => c.executeJavaScript(s)
  await js(`window.leftPane=()=>document.querySelector('.cm-scroller')
 window.rightPane=()=>document.querySelector('.tex-preview .cm-scroller,.preview-scroll')
 window.measurePane=el=>{
 if(!el)return null
 let box=el.getBoundingClientRect(),y=box.y+el.clientHeight*.3
 let rows=[...el.querySelectorAll('.cm-content > .cm-line, .cm-content > .mdtex-editor-widget,.preview-document > p')].filter(n=>n.textContent.trim().length>4&&n.getBoundingClientRect().height)
 let best=rows.sort((a,b)=>{const d=n=>Math.max(n.getBoundingClientRect().top-y,y-n.getBoundingClientRect().bottom,0);return d(a)-d(b)})[0],b=best?.getBoundingClientRect()
 return [Math.round(el.scrollTop),Math.round(el.scrollHeight),best?.textContent.trim().slice(0,28),b&&Math.round((y-b.y)/b.height*100)]
 }
 window.jump=(el,f)=>{el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:100}));el.scrollTop=f*(el.scrollHeight-el.clientHeight)};true
 `)
  const positions = {}
  const log = async (name) => {
    const v = await js(
      "[measurePane(leftPane()),measurePane(rightPane()),document.hidden,document.querySelectorAll('mdtex-anchor').length]",
    )
    write(name + ' ' + JSON.stringify(v), 'report')
    positions[name] = v
    return v
  }
  const toggle = async () => {
    await js("document.querySelector('#source').click()")
    await wait(900)
  }
  await js('jump(leftPane(),.34)')
  await wait(620)
  await log('single')
  await toggle()
  await log('split')
  await js('jump(rightPane(),.64)')
  await wait(620)
  await log('right')
  await toggle()
  await log('back')
  await toggle()
  await log('again')
  await js('jump(leftPane(),.48)')
  await wait(680)
  await log('left')
  await js(
    "const grip=document.querySelector('.split-handle');for(let i=0;i<6;i++)grip.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))",
  )
  await wait(620)
  await log('resize')
  await js('jump(rightPane(),1)')
  await wait(650)
  await log('bottom')
  assert.ok(
    await js('[leftPane(),rightPane()].every(e=>Math.abs(e.scrollHeight-e.clientHeight-e.scrollTop)<2)'),
  )
  await js('jump(leftPane(),0)')
  await wait(550)
  await log('top')
  const { single, split, right, back, again, left, resize, top } = positions
  function aligned(ref, ...rows) {
    assert.match(ref[2], /^Para/)
    for (const row of rows) {
      assert.equal(row[2], ref[2])
      assert.ok(Math.abs(row[3] - ref[3]) <= 6, JSON.stringify([ref, row]))
    }
  }
  aligned(single[0], split[0], split[1])
  aligned(right[1], right[0], back[0], again[0], again[1])
  aligned(left[0], left[1], resize[0], resize[1])
  assert.equal(top[0][0] + top[1][0], 0)
  const pt = await js(
    '(()=>{const b=rightPane().getBoundingClientRect();return {x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2)}})()',
  )
  c.sendInputEvent({ type: 'mouseWheel', ...pt, deltaY: -640, deltaX: 0, canScroll: true })
  await wait(800)
  const wheel = await log('wheel')
  assert.ok(wheel[0][0] > 0 && wheel[1][0] > 0)
  aligned(wheel[1], wheel[0])
  app.exit(0)
}
run().catch(fail)
