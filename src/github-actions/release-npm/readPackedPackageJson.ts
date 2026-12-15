export { readPackedPackageJson }
export type { PackedManifest }

import * as fs from 'node:fs'
import * as zlib from 'node:zlib'

type PackedManifest = {
  name?: string
  version?: string
  optionalDependencies?: Record<string, string>
  publishConfig?: { tag?: string }
}

const MAX_PACKED_MANIFEST_BYTES = 1024 * 1024

// Stream-gunzip tar headers without buffering binary payloads; stops as soon as `package/package.json` is read.
function readPackedPackageJson(tarballPath: string): Promise<PackedManifest> {
  return new Promise((resolve, reject) => {
    const fileStream = fs.createReadStream(tarballPath)
    const gunzip = zlib.createGunzip()
    let settled = false
    const finish = (err: Error | null, manifest?: PackedManifest) => {
      if (settled) return
      settled = true
      fileStream.unpipe(gunzip)
      fileStream.destroy()
      gunzip.destroy()
      if (err) reject(err)
      else resolve(manifest!)
    }

    const headerBuf = new Uint8Array(512)
    let headerLen = 0
    let mode: 'header' | 'skip' | 'capture' = 'header'
    let remaining = 0
    const captured: Uint8Array[] = []

    const onError = (err: Error) => finish(err)
    fileStream.on('error', onError)
    gunzip.on('error', onError)

    gunzip.on('data', (chunk: Buffer) => {
      let offset = 0
      while (offset < chunk.length && !settled) {
        if (mode === 'skip') {
          const n = Math.min(remaining, chunk.length - offset)
          offset += n
          remaining -= n
          if (remaining === 0) mode = 'header'
          continue
        }
        if (mode === 'capture') {
          const n = Math.min(remaining, chunk.length - offset)
          captured.push(new Uint8Array(chunk.subarray(offset, offset + n)))
          offset += n
          remaining -= n
          if (remaining === 0) {
            try {
              finish(null, JSON.parse(Buffer.concat(captured).toString('utf8')) as PackedManifest)
            } catch (err) {
              finish(
                new Error(
                  `Invalid package/package.json in ${tarballPath}: ${err instanceof Error ? err.message : String(err)}`,
                ),
              )
            }
          }
          continue
        }
        const n = Math.min(512 - headerLen, chunk.length - offset)
        headerBuf.set(chunk.subarray(offset, offset + n), headerLen)
        headerLen += n
        offset += n
        if (headerLen < 512) continue
        headerLen = 0

        if (headerBuf.every((b) => b === 0)) {
          finish(new Error(`Packed tarball ${tarballPath} does not contain package/package.json.`))
          return
        }
        const name = readTarString(headerBuf, 0, 100)
        const prefix = readTarString(headerBuf, 345, 155)
        const fullName = (prefix ? `${prefix}/${name}` : name).replace(/^\.\//, '')
        const size = parseTarSize(headerBuf)
        if (size === null || size < 0) {
          finish(new Error(`Invalid tar entry size in ${tarballPath}.`))
          return
        }
        const typeFlag = headerBuf[156]!
        const isRegularFile = typeFlag === 0 || typeFlag === 0x30
        if (isRegularFile && fullName === 'package/package.json') {
          if (size > MAX_PACKED_MANIFEST_BYTES) {
            finish(
              new Error(`Packed package/package.json in ${tarballPath} exceeds ${MAX_PACKED_MANIFEST_BYTES} bytes.`),
            )
            return
          }
          if (size === 0) {
            finish(new Error(`Packed package/package.json in ${tarballPath} is empty.`))
            return
          }
          remaining = size
          mode = 'capture'
        } else {
          const paddedSize = Math.ceil(size / 512) * 512
          if (paddedSize > 0) {
            remaining = paddedSize
            mode = 'skip'
          }
        }
      }
    })

    gunzip.on('end', () => {
      finish(new Error(`Packed tarball ${tarballPath} does not contain package/package.json.`))
    })

    fileStream.pipe(gunzip)
  })
}

const utf8Decoder = new TextDecoder()

function readTarString(buf: Uint8Array, start: number, length: number): string {
  const end = buf.indexOf(0, start)
  const limit = end === -1 || end > start + length ? start + length : end
  return utf8Decoder.decode(buf.subarray(start, limit))
}

function parseTarSize(header: Uint8Array): number | null {
  if ((header[124]! & 0x80) !== 0) {
    let size = 0
    for (let i = 125; i < 136; i++) size = size * 256 + header[i]!
    return size
  }
  const raw = readTarString(header, 124, 12).trim()
  if (!raw) return 0
  if (!/^[0-7]+$/.test(raw)) return null
  return Number.parseInt(raw, 8)
}
