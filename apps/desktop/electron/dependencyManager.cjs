'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Readable } = require('node:stream')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { app } = require('electron')
const platform = require('./platform.cjs')
const execute = promisify(execFile)

const FALLBACK_FILES = [
  'electron/formats.json',
  'electron/commands.json',
  'electron/dependency-catalog.json',
  'dist/workspace.html',
  'dist/index.html',
  'dist/native.html',
  'dist/print.html',
  'dist/reader.html',
]
const APP_ROOT = () => path.resolve(__dirname, '..')
const USER_REPAIR_ROOT = () => path.join(app.getPath('userData'), 'dependency-repair')
const isWindows = process.platform === 'win32'
const isMac = process.platform === 'darwin'
const onlineInstalls = new Map()

function safeRelative(value) {
  if (typeof value !== 'string' || !value || path.isAbsolute(value)) return false
  const normalized = value.replaceAll('\\', '/').replace(/^\.\//, '')
  return normalized === value.replaceAll('\\', '/') && !normalized.split('/').includes('..')
}

function relativeAppPath(value) {
  const rel = path.relative(APP_ROOT(), value).replaceAll(path.sep, '/')
  if (!safeRelative(rel)) throw Error('依赖路径越界')
  return rel
}

async function hashFile(file) {
  const hash = crypto.createHash('sha256')
  const input = fs.createReadStream(file)
  for await (const chunk of input) hash.update(chunk)
  return hash.digest('hex')
}

function signaturePayload(manifest) {
  return JSON.stringify({
    version: manifest.version ?? 1,
    platform: manifest.platform ?? process.platform,
    arch: manifest.arch ?? process.arch,
    files: manifest.files ?? {},
    repair: manifest.repair ?? null,
  })
}

function verifyManifestSignature(manifest) {
  if (!manifest?.signature) return { state: 'unsigned', message: '清单未附带签名' }
  const key = manifest.publicKey || process.env.MDTEX_DEPENDENCY_PUBLIC_KEY
  if (!key) return { state: 'invalid', message: '缺少依赖清单公钥' }
  try {
    const signature = Buffer.from(manifest.signature, 'base64')
    const valid = crypto.verify(
      null,
      Buffer.from(signaturePayload(manifest)),
      key,
      signature,
    )
    return valid
      ? { state: 'verified', message: 'Ed25519 签名已验证' }
      : { state: 'invalid', message: '依赖清单签名无效' }
  } catch (error) {
    return { state: 'invalid', message: error instanceof Error ? error.message : String(error) }
  }
}

async function readManifest() {
  const candidates = [
    path.join(APP_ROOT(), 'dependency-manifest.json'),
    path.join(APP_ROOT(), 'electron', 'dependency-manifest.json'),
  ]
  for (const file of candidates) {
    try {
      return JSON.parse(await fsp.readFile(file, 'utf8'))
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        return { __error: `无法读取依赖清单：${error instanceof Error ? error.message : String(error)}` }
      }
    }
  }
  return null
}

function entries(manifest) {
  const files = manifest?.files && typeof manifest.files === 'object' ? manifest.files : null
  if (files) return Object.entries(files).filter(([rel]) => safeRelative(rel))
  return FALLBACK_FILES.map((rel) => [rel, null])
}

async function checkApplication() {
  const manifest = await readManifest()
  if (manifest?.__error) {
    return {
      kind: 'application',
      status: '需要修复',
      ok: false,
      missing: [],
      invalid: ['dependency-manifest.json'],
      platformMismatch: false,
      archMismatch: false,
      signature: { state: 'invalid', message: manifest.__error },
      repairable: false,
      repairSource: null,
      message: manifest.__error,
    }
  }
  const signature = verifyManifestSignature(manifest)
  const missing = []
  const invalid = []
  const platformMismatch = manifest && manifest.platform && manifest.platform !== 'any' && manifest.platform !== process.platform
  const archMismatch = manifest && manifest.arch && manifest.arch !== 'any' && manifest.arch !== process.arch
  if (platformMismatch) invalid.push(`平台不匹配：${manifest.platform}`)
  if (archMismatch) invalid.push(`架构不匹配：${manifest.arch}`)
  for (const [rel, expected] of entries(manifest)) {
    const file = path.join(APP_ROOT(), rel)
    try {
      const stat = await fsp.stat(file)
      if (!stat.isFile()) {
        missing.push(rel)
        continue
      }
      if (expected && (await hashFile(file)).toLowerCase() !== String(expected).toLowerCase())
        invalid.push(rel)
    } catch {
      missing.push(rel)
    }
  }
  const signedInvalid = signature.state === 'invalid'
  const ok = !missing.length && !invalid.length && !signedInvalid
  const repair = manifest?.repair && typeof manifest.repair === 'object' ? manifest.repair : {}
  return {
    kind: 'application',
    status: ok ? '可用' : '需要修复',
    ok,
    missing,
    invalid,
    signature: signature.state,
    signatureMessage: signature.message,
    repairable: !platformMismatch && !archMismatch && (fs.existsSync(path.join(APP_ROOT(), 'repair')) || Boolean(repair.baseUrl)),
    repairSource: fs.existsSync(path.join(APP_ROOT(), 'repair')) ? '内置修复文件' : repair.baseUrl || null,
    version: manifest?.version ?? null,
    platform: manifest?.platform ?? process.platform,
    arch: manifest?.arch ?? process.arch,
  }
}

async function networkStatus() {
  const manifest = await readManifest()
  const baseUrl = manifest?.repair?.baseUrl
  const packages = manifest?.repair?.packages?.[`${process.platform}-${process.arch}`] || {}
  if (!baseUrl && !Object.keys(packages).length) return { state: 'unconfigured', message: '未配置在线修复源或在线依赖包' }
  if (!baseUrl && Object.keys(packages).length) return { state: 'configured', message: `已配置 ${Object.keys(packages).length} 个在线依赖包`, packages: Object.keys(packages) }
  try {
    const url = new URL(baseUrl)
    if (url.protocol !== 'https:') throw Error('在线修复源必须使用 HTTPS')
    const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) })
    return response.ok
      ? { state: 'online', message: '在线修复源可用', url: url.href }
      : { state: 'offline', message: `修复源返回 HTTP ${response.status}`, url: url.href }
  } catch (error) {
    return { state: 'offline', message: '无法连接在线修复源，可能处于离线状态', error: String(error) }
  }
}

async function checkTools() {
  const names = ['pandoc', 'pandoc-crossref', 'tectonic', 'ebook-convert', 'codex', 'pi', 'claude']
  return Promise.all(names.map(async (name) => platform.probe(name)))
}

async function checkAll() {
  const manifest = await readManifest()
  const catalog = packageCatalog(manifest)
  const [application, tools, network] = await Promise.all([
    checkApplication(),
    checkTools(),
    networkStatus(),
  ])
  return { application, tools: tools.map(tool => ({ ...tool, online: catalog[tool.name] ? { version: catalog[tool.name].version, label: catalog[tool.name].label } : undefined })), network, checkedAt: new Date().toISOString() }
}

async function resolveSource(sourcePath) {
  if (!sourcePath) {
    const builtIn = path.join(APP_ROOT(), 'repair')
    if (fs.existsSync(builtIn)) return builtIn
    throw Error('没有内置修复文件，请选择已解压的 MDTeX 应用目录')
  }
  const resolved = path.resolve(sourcePath)
  const stat = await fsp.stat(resolved).catch(() => null)
  if (!stat?.isDirectory()) throw Error('请选择已解压的应用目录或修复目录')
  if (fs.existsSync(path.join(resolved, 'app', 'electron'))) return path.join(resolved, 'app')
  if (fs.existsSync(path.join(resolved, 'apps', 'desktop', 'electron'))) return path.join(resolved, 'apps', 'desktop')
  if (fs.existsSync(path.join(resolved, 'Contents', 'Resources', 'app'))) return path.join(resolved, 'Contents', 'Resources', 'app')
  return resolved
}

async function copyWithHash(source, target, expected) {
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.repair-${process.pid}-${Date.now()}`
  try {
    await fsp.copyFile(source, temporary)
    if (expected && (await hashFile(temporary)).toLowerCase() !== String(expected).toLowerCase())
      throw Error(`修复文件校验失败：${path.basename(target)}`)
    await fsp.rename(temporary, target)
  } finally {
    await fsp.rm(temporary, { force: true }).catch(() => {})
  }
}

async function downloadRepairFile(baseUrl, rel, expected) {
  const base = new URL(baseUrl)
  if (base.protocol !== 'https:') throw Error('在线修复源必须使用 HTTPS')
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  const response = await fetch(new URL(rel, base), { signal: AbortSignal.timeout(30000) }).catch((error) => {
    throw Error('无法连接在线修复源，可能处于离线状态')
  })
  if (!response.ok) throw Error(`在线修复源缺少 ${rel}（HTTP ${response.status}）`)
  const data = Buffer.from(await response.arrayBuffer())
  if (expected && crypto.createHash('sha256').update(data).digest('hex').toLowerCase() !== String(expected).toLowerCase())
    throw Error(`在线修复文件校验失败：${rel}`)
  return data
}

async function resignMacBundle() {
  if (!isMac || !app.isPackaged) return
  const { execFile } = require('node:child_process')
  const { promisify } = require('node:util')
  const run = promisify(execFile)
  const bundle = path.resolve(APP_ROOT(), '..', '..', '..')
  await run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle], { timeout: 120000 })
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 120000 })
}

async function repairApplication(sourcePath) {
  const before = await checkApplication()
  if (before.ok) return { ...before, changed: false, message: '应用完整性已通过，无需修复' }
  const manifest = await readManifest()
  const builtIn = path.join(APP_ROOT(), 'repair')
  const source = (sourcePath || fs.existsSync(builtIn)) ? await resolveSource(sourcePath) : null
  const expected = Object.fromEntries(entries(manifest))
  const remoteBase = !source && manifest?.repair?.baseUrl ? manifest.repair.baseUrl : null
  const targets = [...new Set([...before.missing, ...before.invalid])]
  const root = USER_REPAIR_ROOT()
  const backup = path.join(root, 'backups', new Date().toISOString().replaceAll(':', '-'))
  const changed = []
  const touched = []
  try {
    for (const rel of targets) {
      const output = path.join(APP_ROOT(), rel)
      if (!safeRelative(rel)) throw Error(`依赖路径越界：${rel}`)
      if (fs.existsSync(output)) {
        await fsp.mkdir(path.dirname(path.join(backup, rel)), { recursive: true })
        await fsp.copyFile(output, path.join(backup, rel))
        touched.push(rel)
      }
      if (remoteBase) {
        const temp = path.join(root, 'downloads', `${Date.now()}-${path.basename(rel)}`)
        await fsp.mkdir(path.dirname(temp), { recursive: true })
        await fsp.writeFile(temp, await downloadRepairFile(remoteBase, rel, expected[rel]))
        try { await copyWithHash(temp, output, expected[rel]) }
        finally { await fsp.rm(temp, { force: true }).catch(() => {}) }
      } else {
        const input = path.join(source, rel)
        if (!fs.existsSync(input)) throw Error(`修复源缺少 ${rel}`)
        await copyWithHash(input, output, expected[rel])
      }
      changed.push(rel)
    }
    await resignMacBundle()
    const after = await checkApplication()
    if (!after.ok) throw Error('修复后完整性检查仍未通过')
    return { ...after, changed: true, changedFiles: changed, backup }
  } catch (error) {
    for (const rel of touched.reverse()) {
      const old = path.join(backup, rel)
      const output = path.join(APP_ROOT(), rel)
      if (fs.existsSync(old)) await copyWithHash(old, output).catch(() => {})
    }
    throw error
  }
}

async function repairTool(name, sourcePath) {
  if (!platform.programs[name]) throw Error('未知工具')
  const source = await resolveSource(sourcePath)
  const candidates = platform.appBundled(name)
  if (!candidates.length) throw Error('该工具没有随应用提供的修复副本，请选择系统安装路径')
  const target = candidates[0]
  const rel = path.relative(platform.workspaceRoot, target).replaceAll(path.sep, '/')
  if (!safeRelative(rel)) throw Error('工具修复路径越界')
  const input = path.join(source, rel)
  if (!fs.existsSync(input)) throw Error(`修复源缺少 ${rel}`)
  const backup = path.join(USER_REPAIR_ROOT(), 'backups', new Date().toISOString().replaceAll(':', '-'), rel)
  await fsp.mkdir(path.dirname(backup), { recursive: true })
  if (fs.existsSync(target)) await fsp.copyFile(target, backup)
  try {
    await copyWithHash(input, target)
    await resignMacBundle()
    const result = await platform.probe(name)
    if (result.status !== '可用') throw Error(`修复后 ${name} 仍未通过检测`)
    return { ...result, changed: true, backup }
  } catch (error) {
    if (fs.existsSync(backup)) await copyWithHash(backup, target).catch(() => {})
    throw error
  }
}

function packageCatalog(manifest) {
  return manifest?.repair?.packages?.[`${process.platform}-${process.arch}`] || {}
}

function safePackageTarget(value) {
  return typeof value === 'string' && value && !path.isAbsolute(value) && !value.replaceAll('\\', '/').split('/').includes('..')
}

async function downloadPackage(url, target, expected, id, name, onProgress) {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:') throw Error('在线依赖包必须使用 HTTPS')
  const controller = onlineInstalls.get(id)?.controller
  const response = await fetch(url, { signal: controller?.signal }).catch(error => {
    if (error?.name === 'AbortError') throw Error('在线安装已取消')
    throw Error('无法连接在线依赖源，可能处于离线状态')
  })
  if (!response.ok) throw Error(`在线依赖源返回 HTTP ${response.status}`)
  const total = Number(response.headers.get('content-length')) || 0
  const hash = crypto.createHash('sha256')
  const temporary = `${target}.download-${process.pid}-${Date.now()}`
  await fsp.mkdir(path.dirname(target), { recursive: true })
  let received = 0
  let output
  try {
    output = fs.createWriteStream(temporary)
    const body = response.body ? Readable.fromWeb(response.body) : Readable.from([Buffer.from(await response.arrayBuffer())])
    for await (const chunk of body) {
      if (controller?.signal.aborted) throw Error('在线安装已取消')
      const buffer = Buffer.from(chunk)
      hash.update(buffer)
      output.write(buffer)
      received += buffer.length
      onProgress?.({ id, name, phase: 'download', received, total, percent: total ? Math.min(100, Math.round(received / total * 100)) : null })
    }
    await new Promise((resolve, reject) => { output.end(error => error ? reject(error) : resolve()) })
    const actual = hash.digest('hex').toLowerCase()
    if (expected && actual !== String(expected).toLowerCase()) throw Error(`在线依赖包校验失败：${name}`)
    await fsp.rename(temporary, target)
  } finally {
    output?.destroy()
    await fsp.rm(temporary, { force: true }).catch(() => {})
  }
}

async function copyTree(source, target) {
  const stat = await fsp.stat(source)
  if (stat.isDirectory()) {
    await fsp.mkdir(target, { recursive: true })
    for (const entry of await fsp.readdir(source)) await copyTree(path.join(source, entry), path.join(target, entry))
  } else {
    await fsp.mkdir(path.dirname(target), { recursive: true })
    await fsp.copyFile(source, target)
  }
}

function installDirectory(name, descriptor, root) {
  const relative = descriptor.install?.directory || descriptor.extract?.destination || name
  if (!safePackageTarget(relative)) throw Error('在线依赖包安装目录不安全')
  return path.join(root, relative)
}

function installExecutable(name, descriptor, root, directory) {
  if (descriptor.kind === 'npm') return platform.npmEntry(name, directory)
  const exe = platform.executable(name)
  if (descriptor.format === 'installer') return path.join(directory, exe)
  const extract = descriptor.extract || {}
  if (Array.isArray(extract.files) && extract.files[0]?.to && safePackageTarget(extract.files[0].to))
    return path.join(root, extract.files[0].to)
  if (extract.destination && safePackageTarget(extract.destination)) return path.join(root, extract.destination, exe)
  return path.join(directory, exe)
}

async function extractPackage(archive, descriptor, staging, targetRoot, id, name, onProgress) {
  if (descriptor.format === 'installer') return
  const extractor = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  onProgress?.({ id, name, phase: 'extract', received: 0, total: 0, percent: null })
  await execute(extractor, ['-xf', archive, '-C', staging], { windowsHide: true, timeout: 120000 })
  const extract = descriptor.extract || {}
  const destination = extract.destination && safePackageTarget(extract.destination) ? path.join(targetRoot, extract.destination) : null
  if (extract.stripPrefix) {
    const prefix = extract.stripPrefix.replaceAll('\\', '/').replace(/\/$/, '')
    const root = path.join(staging, prefix)
    if (!fs.existsSync(root)) throw Error(`在线依赖包缺少目录：${prefix}`)
    if (!destination) throw Error('在线依赖包缺少安装目录')
    await copyTree(root, destination)
  }
  for (const item of extract.files || []) {
    if (!safePackageTarget(item.from) || !safePackageTarget(item.to)) throw Error('在线依赖包路径不安全')
    const source = path.join(staging, item.from)
    const target = path.join(targetRoot, item.to)
    if (!fs.existsSync(source)) throw Error(`在线依赖包缺少文件：${item.from}`)
    await copyTree(source, target)
  }
}

async function installOnlineTool(name, onProgress, options = {}) {
  const manifest = await readManifest()
  const signature = verifyManifestSignature(manifest)
  if (signature.state === 'invalid') throw Error(`依赖清单签名无效：${signature.message}`)
  const descriptor = packageCatalog(manifest)[name]
  if (!descriptor || (descriptor.kind !== 'npm' && (!descriptor.url || !descriptor.sha256))) throw Error('该依赖暂未配置在线安装包')
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error('当前平台暂不提供此在线安装包')
  const id = `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const controller = new AbortController()
  const root = USER_REPAIR_ROOT()
  const targetRoot = path.resolve(options.installRoot || platform.managedRoot() || '')
  if (!targetRoot || targetRoot === path.parse(targetRoot).root) throw Error('请选择有效的依赖安装目录')
  const installDir = installDirectory(name, descriptor, targetRoot)
  const download = path.join(root, 'downloads', `${id}.${descriptor.format === '7z' ? '7z' : descriptor.format === 'zip' ? 'zip' : 'exe'}`)
  const staging = path.join(root, 'staging', id)
  const managedDirectory = installDir
  const backup = path.join(root, 'backups', new Date().toISOString().replaceAll(':', '-'), name)
  const previousPath = platform.settings()[name] || ''
  const entry = { id, name, controller, process: null }
  onlineInstalls.set(id, entry)
  try {
    await fsp.mkdir(staging, { recursive: true })
    onProgress?.({ id, name, phase: 'starting', received: 0, total: 0, percent: 0 })
    if (descriptor.kind === 'npm') {
      const registry = new URL(descriptor.registry || 'https://registry.npmjs.org/')
      if (registry.protocol !== 'https:') throw Error('npm 注册表必须使用 HTTPS')
      await fsp.mkdir(path.dirname(backup), { recursive: true })
      if (fs.existsSync(managedDirectory)) await fsp.rename(managedDirectory, backup).catch(async () => { await fsp.cp(managedDirectory, backup, { recursive: true }); await fsp.rm(managedDirectory, { recursive: true, force: true }) })
      await fsp.mkdir(managedDirectory, { recursive: true })
      const npm = process.platform === 'win32'
        ? (platform.pathsFor(os.homedir(), process.env).map(dir => path.join(dir, 'npm.cmd')).find(fs.existsSync) || 'npm.cmd')
        : 'npm'
      const node = process.platform === 'win32'
        ? platform.pathsFor(os.homedir(), process.env).map(dir => path.join(dir, 'node.exe')).find(fs.existsSync)
        : 'node'
      const npmCli = npm && path.join(path.dirname(npm), 'node_modules', 'npm', 'bin', 'npm-cli.js')
      const npmCommand = node && npmCli && fs.existsSync(npmCli) ? node : npm
      const npmArgs = npmCommand === node ? [npmCli] : []
      const packageSpec = `${descriptor.package}@${descriptor.version || 'latest'}`
      onProgress?.({ id, name, phase: 'install', received: 0, total: 0, percent: null, message: `正在安装 ${packageSpec}…` })
      if (!npmCommand) throw Error('未找到 Node.js/npm，请先安装 Node.js')
      const child = execFile(npmCommand, [...npmArgs, 'install', '--prefix', managedDirectory, '--no-audit', '--no-fund', '--registry', registry.href, packageSpec], { windowsHide: true, shell: false, timeout: 300000, env: { ...process.env, npm_config_update_notifier: 'false' } })
      entry.process = child
      const stderr = []
      child.stderr?.on('data', chunk => { stderr.push(Buffer.from(chunk)) })
      await new Promise((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', code => {
          if (code === 0) return resolve()
          const raw = Buffer.concat(stderr)
          const utf8 = raw.toString('utf8')
          let decoded = utf8
          if (utf8.includes('�')) {
            try { decoded = require('iconv-lite').decode(raw, 'gb18030') } catch {}
          }
          const detail = decoded.trim().replace(/\s+/g, ' ').slice(-800)
          reject(Error(`npm 安装退出码 ${code}${detail ? `：${detail}` : ''}`))
        })
      })
    } else {
      await downloadPackage(descriptor.url, download, descriptor.sha256, id, name, onProgress)
      await fsp.mkdir(path.dirname(backup), { recursive: true })
      if (fs.existsSync(managedDirectory)) await fsp.rename(managedDirectory, backup).catch(async () => { await fsp.cp(managedDirectory, backup, { recursive: true }); await fsp.rm(managedDirectory, { recursive: true, force: true }) })
      if (descriptor.format === 'installer') {
        await fsp.mkdir(managedDirectory, { recursive: true })
        const argument = String(descriptor.install?.argument || '{directory}').replace('{directory}', path.dirname(managedDirectory))
        onProgress?.({ id, name, phase: 'install', received: 0, total: 0, percent: null, message: '安装程序运行中…' })
        const child = execFile(download, [argument], { windowsHide: true })
        entry.process = child
        await new Promise((resolve, reject) => {
          child.once('error', reject)
          child.once('exit', code => code === 0 ? resolve() : reject(Error(`安装程序退出码 ${code}`)))
        })
      } else {
        await extractPackage(download, descriptor, staging, targetRoot, id, name, onProgress)
      }
    }
    const executable = installExecutable(name, descriptor, targetRoot, managedDirectory)
    if (!executable || !fs.existsSync(executable)) throw Error(`安装后未找到 ${name} 的可执行入口`)
    platform.choose(name, executable)
    const result = await platform.probe(name)
    if (result.status !== '可用') throw Error(`安装后 ${name} 仍未通过检测`)
    onProgress?.({ id, name, phase: 'complete', received: 1, total: 1, percent: 100, done: true })
    return { ...result, installed: true, installId: id, backup: fs.existsSync(backup) ? backup : null }
  } catch (error) {
    if (entry.process && !entry.process.killed) entry.process.kill()
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {})
    await fsp.rm(download, { force: true }).catch(() => {})
    if (fs.existsSync(backup)) {
      await fsp.rm(managedDirectory, { recursive: true, force: true }).catch(() => {})
      await fsp.rename(backup, managedDirectory).catch(async () => { await fsp.cp(backup, managedDirectory, { recursive: true }); await fsp.rm(backup, { recursive: true, force: true }) })
    }
    platform.choose(name, previousPath || null)
    onProgress?.({ id, name, phase: error?.message === '在线安装已取消' ? 'cancelled' : 'failed', received: 0, total: 0, percent: null, done: true, message: error?.message || String(error) })
    throw error
  } finally {
    onlineInstalls.delete(id)
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {})
    await fsp.rm(download, { force: true }).catch(() => {})
  }
}

async function temporaryManagedRootPermission(root, grant) {
  if (process.platform !== 'win32') throw Error('临时权限请求仅支持 Windows')
  const target = path.resolve(root || '')
  if (!target || target === path.parse(target).root) throw Error('无法确定依赖目录')
  const identity = String((await execute('whoami', [], { windowsHide: true })).stdout || '').trim()
  if (!identity) throw Error('无法确定当前 Windows 用户')
  const safeTarget = target.replaceAll("'", "''")
  const safeIdentity = identity.replaceAll("'", "''")
  const action = grant ? '/grant' : '/remove'
  const permission = grant ? `${safeIdentity}:(OI)(CI)M` : safeIdentity
  const script = `$root='${safeTarget}';$args=@($root,'${action}','${permission}','/T','/C');$p=Start-Process -FilePath 'icacls.exe' -ArgumentList $args -Verb RunAs -Wait -PassThru;exit $p.ExitCode`
  const result = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true, timeout: 120000 })
  if (result.stderr && !grant) return true
  return true
}

async function grantTemporaryManagedRoot(root) {
  return temporaryManagedRootPermission(root, true)
}

async function revokeTemporaryManagedRoot(root) {
  try { return await temporaryManagedRootPermission(root, false) } catch { return false }
}

function cancelOnlineInstall(id) {
  const entry = onlineInstalls.get(id)
  if (!entry) return false
  entry.controller.abort()
  if (entry.process && !entry.process.killed) entry.process.kill()
  return true
}

function managedInstallDirectory(name, root = platform.managedRoot()) {
  if (!root) return null
  if (name === 'pi' || name === 'claude') return path.join(root, 'agents', name)
  if (name === 'pandoc') return path.join(root, 'pandoc')
  if (name === 'ebook-convert') return path.join(root, 'convert', 'Calibre2')
  return path.join(root, name)
}

async function uninstallTool(name) {
  const current = platform.resolve(name)
  if (!current.found) return { ...current, changed: false, message: '该工具尚未安装' }
  if (current.source === '随应用提供') throw Error('这是随应用提供的内置组件，不能单独卸载')
  if (current.source === '系统' || current.source === 'npm' || current.source === '应用专用') throw Error('这是系统或应用专用路径中的工具，请从原安装位置卸载')
  if (current.source === '指定路径') {
    platform.choose(name)
    return { ...(await platform.probe(name)), changed: true, message: '已移除自定义路径关联，未删除原文件' }
  }
  const root = platform.managedRoots().find(candidate => {
    const directory = managedInstallDirectory(name, candidate)
    const relative = path.relative(directory, current.path)
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
  })
  const directory = managedInstallDirectory(name, root)
  if (!directory || !fs.existsSync(directory)) throw Error('找不到 MDTeX 管理的安装目录')
  const backup = path.join(USER_REPAIR_ROOT(), 'backups', 'uninstall', new Date().toISOString().replaceAll(':', '-'), name)
  await fsp.mkdir(path.dirname(backup), { recursive: true })
  await fsp.rename(directory, backup).catch(async () => {
    await fsp.cp(directory, backup, { recursive: true })
    await fsp.rm(directory, { recursive: true, force: true })
  })
  platform.choose(name)
  return { ...(await platform.probe(name)), changed: true, backup, message: '已卸载 MDTeX 管理的依赖' }
}

async function repair(req) {
  const sourcePath = req?.sourcePath || null
  if (req?.kind === 'application') return repairApplication(sourcePath)
  if (req?.kind === 'tool') return repairTool(req.name, sourcePath)
  throw Error('未知修复目标')
}

module.exports = { checkApplication, checkAll, networkStatus, repair, installOnlineTool, cancelOnlineInstall, uninstallTool, grantTemporaryManagedRoot, revokeTemporaryManagedRoot, verifyManifestSignature }
