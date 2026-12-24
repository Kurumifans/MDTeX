// Uses Chromium mouse events at DOM range coordinates inside the isolated test window.
module.exports = async function pointer(wc, read, log, sleep) {
  wc.debugger.attach()
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  const js = (code) => wc.executeJavaScript(code)
  const click = async (code) => {
    const point = await js(code)
    if (!point || point.y < 0) throw Error('no visible test point')
    log(JSON.stringify(point))
    log(
      await js(
        '(()=>{let r=document.caretRangeFromPoint(' +
          point.x +
          ',' +
          point.y +
          ');return JSON.stringify([document.elementFromPoint(' +
          point.x +
          ',' +
          point.y +
          ').className,r.startContainer.textContent.slice(0,50),r.startOffset])})()',
      ),
    )
    for (const type of ['mousePressed', 'mouseReleased'])
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type,
        ...point,
        clickCount: 1,
        button: 'left',
      })
    await sleep(160)
  }
  const middle = `(()=>{
 const walk=document.createTreeWalker(document.querySelector('.cm-content'),NodeFilter.SHOW_TEXT)
 for(let node;node=walk.nextNode();){
   const i=node.data.indexOf('middle')
   if(i<0)continue
   const r=new Range()
   r.setStart(node,i+3);r.setEnd(node,i+4)
   const box=r.getBoundingClientRect()
   return {x:Math.round(box.left+1),y:Math.round(box.top+box.height/2)}
 }
 })()`
  const undo = async () => {
    await js(
      "document.querySelector('.cm-content').dispatchEvent(new KeyboardEvent('keydown',{key:'z',code:'KeyZ',ctrlKey:true,bubbles:true}))",
    )
    await sleep(300)
  }
  await sleep(180)
  await click(middle)
  log(
    await js(
      'JSON.stringify([document.activeElement.className,getSelection().anchorNode?.textContent?.slice(0,50),getSelection().anchorOffset])',
    ),
  )
  await wc.insertText('Z')
  await sleep(350)
  log(await js("document.querySelector('.cm-content').innerText.slice(0,140).replaceAll('\\n',' ')"))
  if (
    !(await js("document.querySelector('.cm-content').innerText.includes('midZdle')")) ||
    (await read()).math !== 5
  )
    throw Error('middle text or surrounding math')
  await undo()
  await click(
    `(()=>{const r=document.querySelector('.inline .katex').getBoundingClientRect();return {x:Math.round(r.left+3),y:Math.round(r.top+4)}})()`,
  )
  if (
    (await read()).math !== 4 ||
    !(await js("document.querySelector('.cm-content').innerText.includes('$a^2$')"))
  )
    throw Error('local math expansion')
  await click(middle)
  if ((await read()).math !== 5) throw Error('math did not fold')
  await wc.insertText('\n\\begin{equation}u=v\\end{equation}\n')
  await sleep(400)
  await js("document.querySelector('#source').focus()")
  await sleep(150)
  const next = await read()
  if (next.refs.join(',') !== '(5),1,(3),(4),(5)') throw Error('renumber ' + JSON.stringify(next))
  await js("document.querySelector('.cm-content').focus()")
  await undo()
  if ((await read()).refs.join(',') !== '(4),1,(2),(3),(4)') throw Error('undo renumber')
  await click(middle)
  const key = async (key, code) => {
    for (const type of ['keyDown', 'keyUp'])
      await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
        type,
        key,
        code: key,
        windowsVirtualKeyCode: code,
      })
    await sleep(75)
  }
  await key('ArrowLeft', 37)
  await key('ArrowRight', 39)
  await wc.insertText('K')
  await sleep(320)
  if (!(await js("document.querySelector('.cm-content').innerText.includes('midKdle')")))
    throw Error('arrow caret roundtrip')
  await undo()
  log('PASS left and right keyboard caret roundtrip')
  wc.debugger.detach()
  // Probe only. Terminate the actual worker and notify the application of the failure.
  await js(`(()=>{
 const RealWorker=window.Worker
 window.testStarts=0
 window.Worker=class extends RealWorker{
 constructor(...args){super(...args);window.testStarts++;window.testWorker=this}
 }
 window.exerciseRestart=()=>{
 const w=window.testWorker
 w.terminate()
 w.dispatchEvent(new ErrorEvent('error',{message:'isolated fault injection'}))
 window.Worker=RealWorker
 }
 })()`)
  log('PASS mouse word location, local formula fold, numbered insertion, undo')
}
