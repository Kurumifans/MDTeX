// One small preferences file shared by the window and its editors. No paths from the renderer.
const { app, ipcMain, webContents } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const dir = path.join(app.getPath('appData'), 'MDTeX')
const file = path.join(dir, 'appearance-v1.json')
ipcMain.on('appearance:read', (event) => {
  try {
    event.returnValue = fs.statSync(file).size <= 262144 ? fs.readFileSync(file, 'utf8') : null
  } catch {
    event.returnValue = null
  }
})
ipcMain.on('appearance:save', (event, text) => {
  const tmp = file + '.' + process.pid + '.tmp'
  try {
    if (typeof text !== 'string' || Buffer.byteLength(text) > 262144 || JSON.parse(text)?.schema !== 1)
      throw Error('invalid settings')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(tmp, text, 'utf8')
    fs.renameSync(tmp, file)
    event.returnValue = true
    for(const wc of webContents.getAllWebContents()){
      if(wc!==event.sender&&!wc.isDestroyed())wc.send('desk:appearance')
    }
  } catch {
    event.returnValue = false
  }
})
