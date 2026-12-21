'use strict';
/**
 * Minimal ZIP reader built on Node's zlib — no external dependency.
 * Supports stored (0) and deflate (8) entries, which covers GitHub
 * "Download ZIP" archives and normal zip tools.
 * Security: path traversal entries (../, absolute paths) are rejected,
 * total size and file count are capped before decompression expands.
 */
const zlib = require('node:zlib');

const MAX_ZIP_BYTES = 15 * 1024 * 1024;
const MAX_ENTRIES = 2000;

function parseZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error('File is too small to be a ZIP archive.');
  if (buffer.length > MAX_ZIP_BYTES) throw new Error('ZIP is larger than the 15MB limit.');
  // Find End Of Central Directory record (scan from the end).
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i >= buffer.length - 22 - 65536; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('Not a valid ZIP file (end of central directory not found).');
  const count = buffer.readUInt16LE(eocd + 10);
  if (count > MAX_ENTRIES) throw new Error(`ZIP has ${count} entries; the limit is ${MAX_ENTRIES}.`);
  let offset = buffer.readUInt32LE(eocd + 16);
  const files = [];
  const rejected = [];
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Corrupt ZIP central directory.');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLen).replace(/\\/g, '/');
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue; // directory entry
    // Path traversal / absolute path protection.
    if (name.startsWith('/') || name.split('/').includes('..')) { rejected.push(name); continue; }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Corrupt ZIP local header for ${name}.`);
    const lNameLen = buffer.readUInt16LE(localOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let content;
    try {
      if (method === 0) content = compressed;
      else if (method === 8) content = zlib.inflateRawSync(compressed, { maxOutputLength: 5 * 1024 * 1024 });
      else { rejected.push(`${name} (unsupported compression method ${method})`); continue; }
    } catch {
      rejected.push(`${name} (could not decompress)`);
      continue;
    }
    files.push({ path: name, content: content.toString('utf8') });
  }
  // GitHub ZIPs wrap everything in one top folder (repo-main/...). Strip it.
  if (files.length && files.every((f) => f.path.includes('/'))) {
    const top = files[0].path.split('/')[0] + '/';
    if (files.every((f) => f.path.startsWith(top))) files.forEach((f) => { f.path = f.path.slice(top.length); });
  }
  return { files, rejected };
}

module.exports = { parseZip, MAX_ZIP_BYTES };
