'use strict';
/**
 * Bounded ZIP reader (Node zlib). Controls: compressed size, total
 * decompressed size (ZIP-bomb), per-entry size, entry count, path depth,
 * traversal, absolute paths, symlinks, duplicates, unsupported methods.
 * Skipped entries are reported with reasons; nothing is written to disk.
 */
const zlib = require('node:zlib');
const config = require('./config');
const MAX_ZIP_BYTES = config.maxZipBytes;

function parseZip(buffer, opts = {}) {
  const limits = { ...config, ...opts };
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error('File is too small to be a ZIP archive.');
  if (buffer.length > limits.maxZipBytes) throw new Error(`ZIP is larger than the ${limits.maxZipBytes / 1048576}MB limit.`);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i >= buffer.length - 22 - 65536; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('Not a valid ZIP file (end of central directory not found).');
  const count = buffer.readUInt16LE(eocd + 10);
  if (count > limits.maxZipEntries) throw new Error(`ZIP has ${count} entries; the limit is ${limits.maxZipEntries}.`);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files = []; const rejected = []; const seen = new Set();
  let totalDecompressed = 0;
  const started = Date.now();
  for (let n = 0; n < count; n++) {
    if (Date.now() - started > 30000) throw new Error('ZIP extraction timed out after 30s.');
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const externalAttrs = buffer.readUInt32LE(offset + 38);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen).replace(/\\/g, '/');
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const reject = (reason) => rejected.push({ path: name, reason });
    if (name.startsWith('/') || /^[a-zA-Z]:/.test(name) || name.split('/').includes('..')) { reject('path traversal / absolute path'); continue; }
    if (name.split('/').length > limits.maxPathDepth) { reject(`path deeper than ${limits.maxPathDepth} levels`); continue; }
    if (((externalAttrs >>> 16) & 0o170000) === 0o120000) { reject('symlink entries are not extracted'); continue; }
    if (seen.has(name)) { reject('duplicate path in archive'); continue; }
    seen.add(name);
    if (uncompressedSize > limits.maxZipEntryBytes) { reject(`entry larger than ${limits.maxZipEntryBytes / 1048576}MB per-file limit`); continue; }
    if (totalDecompressed + uncompressedSize > limits.maxZipDecompressedBytes) {
      reject(`total decompressed size would exceed ${limits.maxZipDecompressedBytes / 1048576}MB (ZIP-bomb protection)`); continue;
    }
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) { reject('corrupt local header'); continue; }
    const lNameLen = buffer.readUInt16LE(localOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let content;
    try {
      if (method === 0) content = compressed;
      else if (method === 8) content = zlib.inflateRawSync(compressed, { maxOutputLength: limits.maxZipEntryBytes });
      else { reject(`unsupported compression method ${method}`); continue; }
    } catch { reject('could not decompress'); continue; }
    totalDecompressed += content.length;
    if (totalDecompressed > limits.maxZipDecompressedBytes) { reject('total decompressed limit exceeded'); continue; }
    files.push({ path: name, content: content.toString('utf8') });
  }
  if (files.length && files.every((f) => f.path.includes('/'))) {
    const top = files[0].path.split('/')[0] + '/';
    if (files.every((f) => f.path.startsWith(top))) files.forEach((f) => { f.path = f.path.slice(top.length); });
  }
  return { files, rejected, totalDecompressed };
}
module.exports = { parseZip, MAX_ZIP_BYTES };
