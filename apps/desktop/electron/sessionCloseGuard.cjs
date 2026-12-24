function installSessionCloseGuard(window, dialog) {
  window.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      title: 'MDTeX — 草稿恢复失败 / Draft recovery unavailable',
      buttons: ['继续编辑 / Keep editing', '仍然退出 / Leave anyway'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      message: '未保存的修改无法可靠恢复。仍要离开吗？ / Unsaved edits cannot be reliably recovered. Leave anyway?',
      detail: '恢复存储已满或写入失败。请返回后保存文档；仍然退出会丢失尚未保存到文件的修改。 / Recovery storage is full or could not be written. Return and save your documents, or leave and discard edits that have not been saved to files.',
    })
    // In Electron this overrides the renderer's prevention and permits unload.
    // Cancel, closing the dialog, and the default choice all keep the app open.
    if (choice === 1) event.preventDefault()
  })
}

module.exports = { installSessionCloseGuard }
