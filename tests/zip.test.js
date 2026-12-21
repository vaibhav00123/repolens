'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { parseZip } = require('../src/zip');

/** Build a minimal deflated ZIP in memory (no external tools needed). */
function makeZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name);
    const data = Buffer.from(content);
    const compressed = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + compressed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

test('parses a deflated ZIP and strips the GitHub wrapper folder', () => {
  const zip = makeZip([['repo-main/index.js', 'console.log(1);'], ['repo-main/README.md', '# Hi']]);
  const { files, rejected } = parseZip(zip);
  assert.equal(rejected.length, 0);
  assert.deepEqual(files.map((f) => f.path).sort(), ['README.md', 'index.js']);
  assert.equal(files.find((f) => f.path === 'index.js').content, 'console.log(1);');
});

test('rejects path traversal entries', () => {
  const zip = makeZip([['../evil.js', 'bad'], ['/abs.js', 'bad'], ['ok.js', 'good']]);
  const { files, rejected } = parseZip(zip);
  assert.deepEqual(files.map((f) => f.path), ['ok.js']);
  assert.equal(rejected.length, 2);
});

test('rejects non-ZIP input', () => {
  assert.throws(() => parseZip(Buffer.from('this is not a zip file at all......')));
});
