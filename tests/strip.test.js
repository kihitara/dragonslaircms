/**
 * Metadata stripping: built from hand-made files, so each assertion can say
 * exactly which bytes were meant to stay.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripMetadata } from '../src/strip.js';

const enc = (s) => [...s].map((c) => c.charCodeAt(0));
const cat = (...parts) => Uint8Array.from(parts.flat());
const be16 = (v) => [v >> 8, v & 0xff];
const be32 = (v) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const le32 = (v) => be32(v).reverse();
const find = (b, pat) => {
  outer: for (let i = 0; i + pat.length <= b.length; i++) {
    for (let j = 0; j < pat.length; j++) if (b[i + j] !== pat[j]) continue outer;
    return i;
  }
  return -1;
};
const has = (b, s) => find(b, enc(s)) >= 0;

/* ---- JPEG ---- */

function exif(order, orientation) {
  const le = order === 'II';
  const p16 = (v) => (le ? be16(v).reverse() : be16(v));
  const p32 = (v) => (le ? le32(v) : be32(v));
  const entries = [];
  if (orientation !== undefined) entries.push([p16(0x0112), p16(3), p32(1), p16(orientation), [0, 0]]);
  entries.push([p16(0x8825), p16(4), p32(1), p32(0x2a), []]); // a GPS-ish pointer
  return [
    enc('Exif\0\0'),
    enc(order), p16(42), p32(8),
    p16(entries.length), entries.flat(2), p32(0),
    enc('GPS-LAT-51.5'),
  ].flat();
}
const seg = (marker, payload) => [0xff, marker, be16(payload.length + 2), payload].flat();

const APP0 = seg(0xe0, [...enc('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const ICC = seg(0xe2, enc('ICC_PROFILE\0\x01\x01dummy'));
const DQT = seg(0xdb, [0, 8, 8, 8, 8, 8, 8, 8, 8]);
const SOS_ON = [0xff, 0xda, 0, 4, 1, 0, 0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];

function jpeg(order, orientation) {
  return cat(
    [0xff, 0xd8], APP0,
    seg(0xe1, exif(order, orientation)),
    seg(0xe1, enc('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>')),
    seg(0xe1, enc('http://ns.adobe.com/xmp/extension/\0more')),
    seg(0xed, enc('Photoshop 3.0\0iptc')),
    seg(0xfe, enc('shot on a secret phone')),
    ICC, [0xff, 0xff], DQT, // a fill byte before DQT
    SOS_ON,
  );
}

/* Reads the orientation back out of the first Exif segment. */
function readExif(b) {
  let at = 2;
  while (b[at] === 0xff && b[at + 1] !== 0xda) {
    const len = (b[at + 2] << 8) | b[at + 3];
    if (b[at + 1] === 0xe1 && has(b.subarray(at + 4, at + 10), 'Exif')) {
      const t = b.subarray(at + 10, at + 2 + len);
      const le = t[0] === 0x49;
      const u16 = (i) => (le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1]);
      const u32 = (i) => (le ? (t[i] | (t[i + 1] << 8) | (t[i + 2] << 16) | (t[i + 3] << 24)) : ((t[i] << 24) | (t[i + 1] << 16) | (t[i + 2] << 8) | t[i + 3])) >>> 0;
      // As a viewer reads it: the IFD where the header says, each entry's
      // value count as a 32-bit number in the file's own order.
      const ifd = u32(4);
      const count = u16(ifd);
      const tags = [];
      for (let i = 0; i < count; i++) {
        const e = ifd + 2 + i * 12;
        tags.push({ tag: u16(e), type: u16(e + 2), n: u32(e + 4), value: u16(e + 8) });
      }
      return { order: String.fromCharCode(t[0], t[1]), ifd, count, tags, len };
    }
    at += 2 + len;
  }
  return null;
}

for (const order of ['II', 'MM']) {
  test(`jpeg: metadata goes, orientation survives as a minimal Exif (${order})`, () => {
    const input = jpeg(order, 6);
    const { bytes, removed } = stripMetadata(input, 'image/jpeg');
    assert.equal(removed, 5);
    for (const s of ['GPS-LAT', 'xmpmeta', 'xmp/extension', 'Photoshop', 'secret phone']) assert.equal(has(bytes, s), false, s);
    const e = readExif(bytes);
    assert.equal(e.order, order);
    assert.equal(e.count, 1);
    assert.equal(e.ifd, 8);
    assert.deepEqual(e.tags, [{ tag: 0x0112, type: 3, n: 1, value: 6 }]);
    assert.equal(e.len, 34);
    // SOI, JFIF first, then the new Exif, then what was kept, then the scan untouched
    assert.deepEqual([...bytes.subarray(0, 2 + APP0.length)], [0xff, 0xd8, ...APP0]);
    const rest = bytes.subarray(2 + APP0.length + 36);
    assert.deepEqual([...rest], [...cat(ICC, DQT, SOS_ON)]);
  });
}

test('jpeg: Orientation 1 gets no new Exif', () => {
  const { bytes, removed } = stripMetadata(jpeg('II', 1), 'image/jpeg');
  assert.equal(removed, 5);
  assert.equal(readExif(bytes), null);
  assert.deepEqual([...bytes], [...cat([0xff, 0xd8], APP0, ICC, DQT, SOS_ON)]);
});

test('jpeg: an Exif with no Orientation gets no new Exif either', () => {
  const { bytes } = stripMetadata(jpeg('MM', undefined), 'image/jpeg');
  assert.equal(readExif(bytes), null);
});

test('jpeg: without JFIF the orientation goes straight after SOI', () => {
  const input = cat([0xff, 0xd8], seg(0xe1, exif('II', 3)), DQT, SOS_ON);
  const { bytes } = stripMetadata(input, 'image/jpeg');
  assert.equal(readExif(bytes).tags[0].value, 3);
  assert.deepEqual([...bytes.subarray(38)], [...cat(DQT, SOS_ON)]);
});

test('jpeg: nothing to remove returns the very same bytes', () => {
  const input = cat([0xff, 0xd8], APP0, ICC, seg(0xee, enc('Adobe\0')), DQT, SOS_ON);
  const r = stripMetadata(input, 'image/jpeg');
  assert.equal(r.removed, 0);
  assert.equal(r.bytes, input);
});

test('jpeg: standalone markers before the scan do not upset the walk', () => {
  const input = cat([0xff, 0xd8], [0xff, 0x01], seg(0xfe, enc('hi')), [0xff, 0xd0], DQT, SOS_ON);
  const { bytes, removed } = stripMetadata(input, 'image/jpeg');
  assert.equal(removed, 1);
  assert.deepEqual([...bytes], [...cat([0xff, 0xd8], [0xff, 0x01], [0xff, 0xd0], DQT, SOS_ON)]);
});

test('jpeg: scan data that looks like a comment is not touched', () => {
  const scan = [0xff, 0xda, 0, 4, 1, 0, 0xff, 0x00, 0xff, 0xfe, 0, 3, 65, 0xff, 0xd9];
  const input = cat([0xff, 0xd8], seg(0xfe, enc('x')), scan);
  const { bytes } = stripMetadata(input, 'image/jpeg');
  assert.deepEqual([...bytes], [...cat([0xff, 0xd8], scan)]);
});

test('jpeg: truncated or garbage input comes back unchanged', () => {
  const whole = jpeg('II', 6);
  const cases = [whole.subarray(0, 30), whole.subarray(0, whole.length - 20), cat([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1, 2]), cat([1, 2, 3, 4, 5]), new Uint8Array(0)];
  for (const c of cases) {
    const r = stripMetadata(c, 'image/jpeg');
    assert.equal(r.removed, 0);
    assert.equal(r.bytes, c);
  }
});

/* ---- PNG ---- */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(b) {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const chunk = (name, data) => [be32(data.length), enc(name), data, be32(crc32([...enc(name), ...data]))].flat();

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = chunk('IHDR', [...be32(1), ...be32(1), 8, 2, 0, 0, 0]);
const IDAT = chunk('IDAT', [8, 0x1d, 1, 1, 0, 0xfe, 0xff, 0, 0, 0, 0, 0, 0xff, 0x00]);
const IEND = chunk('IEND', []);
const GAMA = chunk('gAMA', be32(45455));

function pngChunks(b) {
  const out = [];
  let at = 8;
  while (at < b.length) {
    const len = u32(b, at);
    const name = String.fromCharCode(...b.subarray(at + 4, at + 8));
    out.push({ name, bytes: b.subarray(at, at + 12 + len), crc: u32(b, at + 8 + len), data: b.subarray(at + 4, at + 8 + len) });
    at += 12 + len;
  }
  return out;
}
function u32(b, at) {
  return ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
}

test('png: text, exif and time chunks go; the rest is byte for byte, CRCs valid', () => {
  const input = cat(
    PNG_SIG, IHDR,
    chunk('tEXt', enc('Author\0Miriam')),
    chunk('eXIf', exif('MM', 6)),
    chunk('zTXt', enc('k\0\0zz')),
    chunk('iTXt', enc('k\0\0\0\0\0v')),
    chunk('tIME', [7, 234, 10, 28, 1, 2, 3]),
    GAMA, IDAT, IEND,
  );
  const { bytes, removed } = stripMetadata(input, 'image/png');
  assert.equal(removed, 5);
  assert.deepEqual([...bytes], [...cat(PNG_SIG, IHDR, GAMA, IDAT, IEND)]);
  for (const c of pngChunks(bytes)) assert.equal(c.crc, crc32(c.data), c.name);
  assert.equal(has(bytes, 'Miriam'), false);
});

test('png: nothing to remove returns the very same bytes', () => {
  const input = cat(PNG_SIG, IHDR, IDAT, IEND);
  const r = stripMetadata(input, 'image/png');
  assert.equal(r.removed, 0);
  assert.equal(r.bytes, input);
});

test('png: truncated or garbage input comes back unchanged', () => {
  const whole = cat(PNG_SIG, IHDR, chunk('tEXt', enc('a\0b')), IDAT, IEND);
  for (const c of [whole.subarray(0, whole.length - 5), whole.subarray(0, 20), cat(PNG_SIG, [0, 0, 0xff, 0xff, 1, 2, 3, 4]), cat([1, 2, 3])]) {
    const r = stripMetadata(c, 'image/png');
    assert.equal(r.removed, 0);
    assert.equal(r.bytes, c);
  }
});

/* ---- WebP ---- */

const wchunk = (name, data) => [enc(name), le32(data.length), data, data.length & 1 ? [0] : []].flat();
const riff = (...chunks) => {
  const body = [enc('WEBP'), ...chunks].flat();
  return cat(enc('RIFF'), le32(body.length), body);
};
const VP8X = (flags) => wchunk('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
const VP8 = wchunk('VP8 ', [1, 2, 3, 4, 5, 6, 7]); // odd size, so padded

test('webp: EXIF and XMP chunks go, flags cleared, RIFF size rewritten', () => {
  const input = riff(VP8X(0x20 | 0x10 | 0x08 | 0x04), VP8, wchunk('EXIF', exif('II', 6)), wchunk('XMP ', enc('<xmp>secret</xmp>')));
  const { bytes, removed } = stripMetadata(input, 'image/webp');
  assert.equal(removed, 2);
  assert.deepEqual([...bytes], [...riff(VP8X(0x20 | 0x10), VP8)]);
  assert.equal(u32le(bytes, 4), bytes.length - 8);
  assert.equal(bytes[20], 0x30);
  assert.equal(has(bytes, 'secret'), false);
});

test('webp: a simple file with nothing to remove returns the very same bytes', () => {
  const input = riff(VP8);
  const r = stripMetadata(input, 'image/webp');
  assert.equal(r.removed, 0);
  assert.equal(r.bytes, input);
});

test('webp: truncated or garbage input comes back unchanged', () => {
  const whole = riff(VP8X(0x08), VP8, wchunk('EXIF', [1, 2, 3, 4]));
  for (const c of [whole.subarray(0, whole.length - 3), whole.subarray(0, 14), cat(enc('RIFF'), le32(4), enc('WEBP'), enc('VP8 '), le32(999)), cat([9, 9])]) {
    const r = stripMetadata(c, 'image/webp');
    assert.equal(r.removed, 0);
    assert.equal(r.bytes, c);
  }
});
function u32le(b, at) {
  return ((b[at + 3] << 24) | (b[at + 2] << 16) | (b[at + 1] << 8) | b[at]) >>> 0;
}

/* ---- the rest ---- */

test('gif and avif are returned untouched; unknown types too', () => {
  const gif = cat(enc('GIF89a'), [1, 0, 1, 0, 0, 0, 0], [0x21, 0xfe, 3, 65, 66, 67, 0], [0x3b]);
  const avif = cat(be32(24), enc('ftypavif'), [0, 0, 0, 0], enc('mif1avif'), be32(12), enc('meta'), [0, 0, 0, 0]);
  for (const [b, t] of [[gif, 'image/gif'], [avif, 'image/avif'], [gif, 'text/plain']]) {
    const r = stripMetadata(b, t);
    assert.equal(r.removed, 0);
    assert.equal(r.bytes, b);
  }
});

test('a wrong type for the bytes is returned unchanged, not thrown on', () => {
  const png = cat(PNG_SIG, IHDR, chunk('tEXt', enc('a\0b')), IDAT, IEND);
  for (const t of ['image/jpeg', 'image/webp']) {
    const r = stripMetadata(png, t);
    assert.equal(r.removed, 0);
    assert.equal(r.bytes, png);
  }
});
