const fs = require('node:fs/promises')
const path = require('node:path')

// Only stable tab IDs cross the menu bridge. Resolve again when a command runs:
// a draft might have been saved or the target removed since the menu opened.
function tabContext(tabs, key) {
  const item = tabs.get(key)
  if (!item) return
  return {
    key,
    saved: !!item.file,
    active: key === tabs.active,
    hasRight: tabs.items.at(-1) !== item,
  }
}

function closeTargets(tabs, key, action) {
  const index = tabs.items.findIndex((t) => t.key === key)
  if (index < 0) return []
  if (action === 'others') return tabs.items.filter((t) => t.key !== key)
  if (action === 'closeRight') return tabs.items.slice(index + 1)
  return []
}

async function locateTab(item, shell, notify) {
  if (!item) return
  const file = item.file
  if (!file) return notify('请先保存文稿')
  try {
    // A missing file may still have a perfectly usable containing folder.
    // Never pass a document path to openPath, which would launch the document.
    try {
      await fs.lstat(file)
    } catch (err) {
      if (err.code !== 'ENOENT' && err.code !== 'ENOTDIR') throw err
      const dir = path.dirname(file)
      if (!(await fs.stat(dir)).isDirectory() || (await shell.openPath(dir))) {
        notify('无法打开所在文件夹')
      }
      return
    }
    shell.showItemInFolder(file)
  } catch {
    notify('无法打开所在文件夹')
  }
}

module.exports = { tabContext, closeTargets, locateTab }
