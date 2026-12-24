const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const root = path.resolve(__dirname, '../..')
app.setPath('userData', path.join(root, 'output/benchmark/worker-probe-profile'))
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false } })
  try {
    const assets = path.join(root, 'apps/desktop/dist/assets')
    const workerFile = fs.readdirSync(assets).find(name => name.startsWith('documentParser.worker-') && name.endsWith('.js'))
    if (!workerFile) throw Error('Built worker missing')
    await window.loadFile(path.join(root, 'apps/desktop/dist/index.html'))
    const workerUrl = pathToFileURL(path.join(assets, workerFile)).href
    const result = await window.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const worker = new Worker(${JSON.stringify(workerUrl)}, { type: 'module' });
      const timeout = setTimeout(() => { worker.terminate(); reject(Error('Worker timeout')); }, 10000);
      worker.onerror = event => { clearTimeout(timeout); worker.terminate(); reject(Error(event.message)); };
      worker.onmessage = event => { clearTimeout(timeout); worker.terminate(); resolve(event.data); };
      worker.postMessage({ id: 42, input: { source: 'Worker success.', format: 'markdown', project: null } });
    })`)
    if (result.id !== 42 || result.document?.body !== 'Worker success.') throw Error('Unexpected worker reply')
    fs.writeFileSync(path.join(root, 'output/benchmark/production-worker-probe.json'), JSON.stringify({ passed: true, electron: process.versions.electron, workerFile, result }, null, 2))
    console.log('Built parser worker passed under isolated Electron file:// loading.')
    window.destroy(); app.quit()
  } catch (error) { console.error(error); window.destroy(); app.exit(1) }
})
