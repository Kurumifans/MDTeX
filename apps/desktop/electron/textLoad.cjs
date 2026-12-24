// CPU-heavy lossless decoding runs off the Electron main thread.
const { parentPort, workerData } = require('node:worker_threads')
const { readFileSync } = require('node:fs')
const { decodeText } = require('./textCodec.cjs')
const bytes = readFileSync(workerData)
const { text, info } = decodeText(bytes)
const data = bytes.buffer.byteLength === bytes.length ? bytes.buffer : Uint8Array.from(bytes).buffer
parentPort.postMessage({ text, info, bytes: data }, [data])
