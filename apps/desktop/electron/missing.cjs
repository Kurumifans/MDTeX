const fs = require('node:fs/promises')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')

// Query only after a failed restore, never on the normal startup path.
// A missing parent, cloud placeholder or disconnected volume is ambiguous.
async function fixedDrives() {
  if (process.platform !== 'win32') return null
  const bin = path.join(
    process.env.LOCALAPPDATA ?? '',
    'Microsoft/WindowsApps/Microsoft.PowerShell_8wekyb3d8bbwe/pwsh.exe',
  )
  const { stdout } = await promisify(execFile)(
    bin,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq "Fixed" -and $_.IsReady } | ForEach-Object Name',
    ],
    { windowsHide: true, timeout: 4500 },
  )
  return new Set(stdout.trim().toLowerCase().split(/\s+/))
}
function local(file) {
  if (!file || /^(?:\\\\|\/\/)/.test(file)) return false
  const roots = [process.env.OneDrive, process.env.OneDriveConsumer, process.env.OneDriveCommercial].filter(
    Boolean,
  )
  return (
    !roots.some((p) => file.toLowerCase().startsWith(p.toLowerCase() + path.sep)) &&
    !/(^|[\\/])(OneDrive[^\\/]*|Dropbox|iCloudDrive|Google Drive)([\\/]|$)/i.test(file)
  )
}
async function missing(file, drives, io = fs) {
  if (!local(file)) return false
  if (process.platform === 'win32' && !drives?.has(path.parse(file).root.toLowerCase())) return false
  try {
    const parent = path.dirname(file)
    if (!(await io.stat(parent)).isDirectory()) return false
    if ((await io.realpath(parent)).toLowerCase() !== parent.toLowerCase()) return false
    await io.lstat(file)
    return false
  } catch (e) {
    if (e.code !== 'ENOENT') return false
    try {
      return (await io.stat(path.dirname(file))).isDirectory()
    } catch {
      return false
    }
  }
}
module.exports = { missing, local, fixedDrives }
