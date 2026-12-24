import { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js/index-native.js'
import { zipSync } from 'fflate'

// Only local, user-entered passwords. No persistent password or plaintext files.
async function unpack(bytes: Uint8Array, password: string) {
  const zip = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false, checkSignature: true })
  const files: Record<string, Uint8Array> = Object.create(null)
  let size = 0,
    count = 0
  try {
    for await (const item of zip.getEntriesGenerator()) {
      if (++count > 30000 || (size += item.uncompressedSize) > 128 * 1024 * 1024)
        throw Error('解压后的电子书过大。')
      if (item.directory) continue
      const key = item.filename
      if (key === '__proto__' || key.includes('../') || Object.hasOwn(files, key))
        throw Error('电子书内部路径无效。')
      files[key] = await item.getData(new Uint8ArrayWriter(), { password })
    }
  } finally {
    await zip.close()
  }
  if (!files['META-INF/container.xml']) {
    const books = Object.keys(files).filter((key) => /\.epub$/i.test(key))
    if (books.length === 1) return files[books[0]]
    throw Error('未找到 EPUB 内容。')
  }
  return zipSync(files, { level: 0 })
}

export function passwordForm(root: HTMLElement, bytes: Uint8Array, accept: (data: Uint8Array) => void) {
  const form = document.createElement('form')
  form.className = 'book-unlock'
  form.autocomplete = 'off'
  form.innerHTML =
    '<strong>此电子书需要密码</strong><div><input type="password" autocomplete="off" required placeholder="密码" aria-label="电子书密码"><button type="submit">打开</button></div><small role="alert"></small>'
  const field = form.querySelector('input')!,
    button = form.querySelector('button')!,
    hint = form.querySelector('small')!
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (button.disabled) return
    hint.textContent = ''
    field.disabled = button.disabled = true
    const result = unpack(bytes, field.value)
    field.value = ''
    try {
      accept(await result)
    } catch (e) {
      field.disabled = button.disabled = false
      hint.textContent =
        e instanceof Error && /^[\u4e00-\u9fff]/.test(e.message) ? e.message : '密码错误或文件损坏，请重试。'
      if (form.isConnected) field.focus()
    }
  }
  root.replaceChildren(form)
}
