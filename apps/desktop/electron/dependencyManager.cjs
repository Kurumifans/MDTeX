'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { app } = require('electron')
const platform = require('./platform.cjs')

const FALLBACK_FILES = [
  'electron/formats.json',
  'electron/commands.json',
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
  if (!baseUrl) return { state: 'unconfigured', message: '未配置在线修复源' }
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
  const [application, tools, network] = await Promise.all([
    checkApplication(),
    checkTools(),
    networkStatus(),
  ])
  return { application, tools, network, checkedAt: new Date().toISOString() }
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
  const candidates = platform.bundled(name)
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

async function repair(req) {
  const sourcePath = req?.sourcePath || null
  if (req?.kind === 'application') return repairApplication(sourcePath)
  if (req?.kind === 'tool') return repairTool(req.name, sourcePath)
  throw Error('未知修复目标')
}

module.exports = { checkApplication, checkAll, networkStatus, repair, verifyManifestSignature }
