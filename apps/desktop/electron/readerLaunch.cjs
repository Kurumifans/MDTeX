const path = require('node:path')
const {bookExtensions,readerExtensions,readerExtension}=require('./formats.cjs')
function isReaderFile(file) {
  return typeof file === 'string' && path.isAbsolute(file) && readerExtensions.includes(readerExtension(file))
}
module.exports = { bookExtensions, readerExtension, isReaderFile, readerExtensions }
