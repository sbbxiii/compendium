/* SP Wiki — Zero-Dependency ZIP Writer & Reader (STORE + DEFLATE read support) */
(function (root) {
  'use strict';

  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function encodeUtf8(str) {
    return new TextEncoder().encode(String(str));
  }

  function decodeUtf8(bytes) {
    return new TextDecoder('utf-8').decode(bytes);
  }

  function writeU16(view, offset, val) {
    view.setUint16(offset, val & 0xffff, true);
  }

  function writeU32(view, offset, val) {
    view.setUint32(offset, val >>> 0, true);
  }

  /**
   * Creates a standard ZIP archive using STORE (method 0).
   * @param {Array<{ name: string, data: string | Uint8Array }>} entries
   * @returns {Uint8Array}
   */
  function createZip(entries) {
    var localParts = [];
    var centralParts = [];
    var offset = 0;

    entries.forEach(function (entry) {
      var nameBytes = encodeUtf8(entry.name);
      var dataBytes = typeof entry.data === 'string' ? encodeUtf8(entry.data) : new Uint8Array(entry.data);
      var crc = crc32(dataBytes);
      var size = dataBytes.length;

      // Local file header (30 bytes + filename)
      var lh = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(lh.buffer);
      writeU32(lv, 0, 0x04034b50); // signature
      writeU16(lv, 4, 20);         // version needed
      writeU16(lv, 6, 0x0800);     // UTF-8 flag
      writeU16(lv, 8, 0);          // compression: STORE
      writeU16(lv, 10, 0);         // mod time
      writeU16(lv, 12, 0x21);      // mod date (1980-01-01)
      writeU32(lv, 14, crc);
      writeU32(lv, 18, size);
      writeU32(lv, 22, size);
      writeU16(lv, 26, nameBytes.length);
      writeU16(lv, 28, 0);         // extra length
      lh.set(nameBytes, 30);

      localParts.push(lh, dataBytes);

      // Central directory header (46 bytes + filename)
      var ch = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(ch.buffer);
      writeU32(cv, 0, 0x02014b50); // signature
      writeU16(cv, 4, 20);         // version made by
      writeU16(cv, 6, 20);         // version needed
      writeU16(cv, 8, 0x0800);     // UTF-8 flag
      writeU16(cv, 10, 0);         // compression: STORE
      writeU16(cv, 12, 0);
      writeU16(cv, 14, 0x21);
      writeU32(cv, 16, crc);
      writeU32(cv, 20, size);
      writeU32(cv, 24, size);
      writeU16(cv, 28, nameBytes.length);
      writeU16(cv, 30, 0);         // extra length
      writeU16(cv, 32, 0);         // comment length
      writeU16(cv, 34, 0);         // disk number
      writeU16(cv, 36, 0);         // internal attrs
      writeU32(cv, 38, 0);         // external attrs
      writeU32(cv, 42, offset);    // relative offset of local header
      ch.set(nameBytes, 46);

      centralParts.push(ch);
      offset += lh.length + dataBytes.length;
    });

    var centralSize = centralParts.reduce(function (acc, p) { return acc + p.length; }, 0);

    // End of central directory record (22 bytes)
    var eocd = new Uint8Array(22);
    var ev = new DataView(eocd.buffer);
    writeU32(ev, 0, 0x06054b50);
    writeU16(ev, 4, 0);
    writeU16(ev, 6, 0);
    writeU16(ev, 8, entries.length);
    writeU16(ev, 10, entries.length);
    writeU32(ev, 12, centralSize);
    writeU32(ev, 16, offset);
    writeU16(ev, 20, 0);

    var totalSize = offset + centralSize + eocd.length;
    var out = new Uint8Array(totalSize);
    var pos = 0;
    localParts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    centralParts.forEach(function (p) { out.set(p, pos); pos += p.length; });
    out.set(eocd, pos);
    return out;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot decompress deflated ZIP entries. Please import an uncompressed ZIP or .md files.');
    }
    var ds = new DecompressionStream('deflate-raw');
    var writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    var resp = new Response(ds.readable);
    var buf = await resp.arrayBuffer();
    return new Uint8Array(buf);
  }

  /**
   * Reads a ZIP archive into an array of { name, bytes, text }.
   * @param {ArrayBuffer | Uint8Array} input
   */
  async function readZip(input) {
    var bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // Locate EOCD by scanning backwards from end
    var eocdOffset = -1;
    var minOffset = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= minOffset; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error('Invalid ZIP file: central directory not found.');

    var totalEntries = view.getUint16(eocdOffset + 10, true);
    var cdOffset = view.getUint32(eocdOffset + 16, true);
    var pos = cdOffset;
    var results = [];

    for (var idx = 0; idx < totalEntries; idx++) {
      if (pos + 46 > bytes.length) throw new Error('Invalid ZIP file: truncated central directory.');
      if (view.getUint32(pos, true) !== 0x02014b50) break;
      var method = view.getUint16(pos + 10, true);
      var compSize = view.getUint32(pos + 20, true);
      var nameLen = view.getUint16(pos + 28, true);
      var extraLen = view.getUint16(pos + 30, true);
      var commentLen = view.getUint16(pos + 32, true);
      var localOffset = view.getUint32(pos + 42, true);
      if (pos + 46 + nameLen > bytes.length) throw new Error('Invalid ZIP file: truncated entry name.');
      var name = decodeUtf8(bytes.subarray(pos + 46, pos + 46 + nameLen));
      pos += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/') || name.startsWith('__MACOSX/') || name.split('/').pop().startsWith('._')) continue;

      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
      var lhNameLen = view.getUint16(localOffset + 26, true);
      var lhExtraLen = view.getUint16(localOffset + 28, true);
      var dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
      if (dataStart + compSize > bytes.length) throw new Error('Invalid ZIP file: truncated entry data for ' + name);
      var compBytes = bytes.subarray(dataStart, dataStart + compSize);

      var dataBytes;
      if (method === 0) {
        dataBytes = compBytes.slice();
      } else if (method === 8) {
        dataBytes = await inflateRaw(compBytes);
      } else {
        throw new Error('Unsupported ZIP compression method (' + method + ') for ' + name);
      }

      results.push({
        name: name,
        bytes: dataBytes,
        text: decodeUtf8(dataBytes),
      });
    }

    return results;
  }

  var api = {
    crc32: crc32,
    createZip: createZip,
    readZip: readZip,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.SPWikiZip = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
