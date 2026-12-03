/**
 * Metadata off an uploaded picture before it is stored, from Forge's
 * src/strip.js. A phone photo carries where and when it was taken, and the
 * camera's make and serial number. The browser's re-encode removes these when
 * script runs on the media page; this is the server's guarantee for every
 * other path (no script, Replace, a person's photo).
 *
 * Only the container is read. Pixels are never decoded or re-encoded, so the
 * picture is byte for byte what was uploaded; segments and chunks that carry
 * metadata are left out and everything else is copied as it was. Colour
 * profiles, animation and transparency are all kept, because they change what
 * the picture looks like.
 *
 * A JPEG's Exif Orientation is the one thing kept: phones store photos
 * sideways and only this tag turns them upright, so dropping it would show
 * them rotated. It goes back as a minimal Exif segment holding that tag alone.
 *
 * GIF and AVIF are returned as they came. A GIF has no Exif in practice (its
 * comments are rare and harmless), and AVIF keeps its metadata in ISOBMFF
 * boxes that other boxes point into by offset, which we don't rewrite.
 *
 * Nothing here throws. Anything malformed or unexpected comes back unchanged,
 * with nothing removed: the upload was already sniffed and size-checked, and
 * an odd file is better stored than refused over its metadata.
 */

const text = (b, at, s) => {
  if (at + s.length > b.length) return false;
  for (let i = 0; i < s.length; i++) if (b[at + i] !== s.charCodeAt(i)) return false;
  return true;
};
const u32be = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u32le = (b, at) => ((b[at + 3] << 24) | (b[at + 2] << 16) | (b[at + 1] << 8) | b[at]) >>> 0;

function join(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/* ---- JPEG ---- */

const XMP = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT = 'http://ns.adobe.com/xmp/extension/\0';

/* The Orientation of an Exif payload (the bytes after "Exif\0\0"), or 1. */
function exifOrientation(t) {
  if (t.length < 8) return { order: 'II', value: 1 };
  const order = text(t, 0, 'II') ? 'II' : text(t, 0, 'MM') ? 'MM' : null;
  if (!order) return { order: 'II', value: 1 };
  const le = order === 'II';
  const u16 = (at) => (le ? t[at] | (t[at + 1] << 8) : (t[at] << 8) | t[at + 1]);
  const u32 = (at) => (le ? u32le(t, at) : u32be(t, at));
  const ifd = u32(4);
  if (ifd < 8 || ifd + 2 > t.length) return { order, value: 1 };
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > t.length) break;
    if (u16(e) === 0x0112 && u16(e + 2) === 3 && u32(e + 4) === 1) {
      const v = u16(e + 8);
      return { order, value: v >= 1 && v <= 8 ? v : 1 };
    }
  }
  return { order, value: 1 };
}

/* An APP1 Exif segment holding IFD0 with one entry: Orientation. */
function orientationSegment(order, value) {
  const le = order === 'II';
  const s = new Uint8Array(36);
  const put16 = (at, v) => {
    s[at] = le ? v & 0xff : v >> 8;
    s[at + 1] = le ? v >> 8 : v & 0xff;
  };
  // A 32-bit field in the file's own byte order (writing two 16-bit halves
  // in a fixed order is right in one order and wrong in the other).
  const put32 = (at, v) => {
    for (let i = 0; i < 4; i++) s[at + (le ? i : 3 - i)] = (v >>> (8 * i)) & 0xff;
  };
  s.set([0xff, 0xe1], 0);
  s[2] = 0;
  s[3] = 34;
  for (let i = 0; i < 6; i++) s[4 + i] = 'Exif\0\0'.charCodeAt(i);
  s[10] = s[11] = order.charCodeAt(0);
  put16(12, 42);
  put32(14, 8); // IFD0 follows the eight-byte header
  put16(18, 1); // one entry
  put16(20, 0x0112);
  put16(22, 3); // SHORT
  put32(24, 1); // one value
  put16(28, value);
  // the remaining bytes (value padding, next-IFD offset) stay zero
  return s;
}

function stripJpeg(bytes) {
  const n = bytes.length;
  if (n < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const out = [bytes.subarray(0, 2)];
  let insertAt = 1;
  let removed = 0;
  let orientation = null;
  let at = 2;
  let sawScan = false;
  while (at < n) {
    if (bytes[at] !== 0xff) return null;
    // Any number of 0xFF fill bytes may come before a marker.
    let m = at + 1;
    while (m < n && bytes[m] === 0xff) m++;
    if (m >= n) return null;
    const marker = bytes[m];
    const start = m - 1;
    if (marker === 0x00) return null;
    // Standalone markers have no length: TEM, RSTn, SOI, EOI.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) {
        out.push(bytes.subarray(start));
        at = n;
        sawScan = true;
        break;
      }
      out.push(bytes.subarray(start, m + 1));
      at = m + 1;
      continue;
    }
    if (m + 3 > n) return null;
    const len = (bytes[m + 1] << 8) | bytes[m + 2];
    if (len < 2 || m + 1 + len > n) return null;
    const end = m + 1 + len;
    if (marker === 0xda) {
      out.push(bytes.subarray(start));
      sawScan = true;
      at = n;
      break;
    }
    const body = m + 3;
    let drop = false;
    if (marker === 0xe1) {
      if (text(bytes, body, 'Exif\0\0')) {
        drop = true;
        if (!orientation) orientation = exifOrientation(bytes.subarray(body + 6, end));
      } else if (text(bytes, body, XMP) || text(bytes, body, XMP_EXT)) drop = true;
    } else if (marker === 0xed || marker === 0xfe) drop = true;
    if (drop) removed++;
    else {
      out.push(bytes.subarray(start, end));
      // A JFIF APP0 has to stay first, so the orientation goes after it.
      if (marker === 0xe0 && out.length === 2) insertAt = 2;
    }
    at = end;
  }
  if (!sawScan) return null;
  if (!removed) return { bytes, removed: 0 };
  if (orientation && orientation.value !== 1) {
    out.splice(insertAt, 0, orientationSegment(orientation.order, orientation.value));
  }
  return { bytes: join(out), removed };
}

/* ---- PNG ---- */

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function stripPng(bytes) {
  const n = bytes.length;
  if (n < 8 || !text(bytes, 1, 'PNG')) return null;
  const out = [bytes.subarray(0, 8)];
  let removed = 0;
  let at = 8;
  while (true) {
    if (at + 12 > n) return null;
    const len = u32be(bytes, at);
    const end = at + 12 + len;
    if (end > n) return null;
    const name = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (PNG_DROP.has(name)) removed++;
    else out.push(bytes.subarray(at, end));
    at = end;
    if (name === 'IEND') break;
  }
  if (!removed) return { bytes, removed: 0 };
  out.push(bytes.subarray(at));
  return { bytes: join(out), removed };
}

/* ---- WebP ---- */

function stripWebp(bytes) {
  const n = bytes.length;
  if (n < 12 || !text(bytes, 0, 'RIFF') || !text(bytes, 8, 'WEBP')) return null;
  const riffEnd = u32le(bytes, 4) + 8;
  if (riffEnd > n || riffEnd < 12) return null;
  const out = [];
  let removed = 0;
  let at = 12;
  while (at < riffEnd) {
    if (at + 8 > riffEnd) return null;
    const size = u32le(bytes, at + 4);
    const end = at + 8 + size + (size & 1);
    // A last chunk may omit its padding byte; anything else running past is damage.
    if (at + 8 + size > riffEnd) return null;
    const stop = Math.min(end, riffEnd);
    const name = String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
    if (name === 'EXIF' || name === 'XMP ') removed++;
    else if (name === 'VP8X') {
      if (size < 10) return null;
      const chunk = bytes.slice(at, stop);
      chunk[8] &= ~0x0c;
      out.push(chunk);
    } else out.push(bytes.subarray(at, stop));
    at = stop;
  }
  if (!removed) return { bytes, removed: 0 };
  let body = 4;
  for (const p of out) body += p.length;
  const head = bytes.slice(0, 12);
  head[4] = body & 0xff;
  head[5] = (body >>> 8) & 0xff;
  head[6] = (body >>> 16) & 0xff;
  head[7] = (body >>> 24) & 0xff;
  return { bytes: join([head, ...out, bytes.subarray(riffEnd)]), removed };
}

export function stripMetadata(bytes, type) {
  try {
    let r = null;
    if (type === 'image/jpeg') r = stripJpeg(bytes);
    else if (type === 'image/png') r = stripPng(bytes);
    else if (type === 'image/webp') r = stripWebp(bytes);
    return r || { bytes, removed: 0 };
  } catch {
    return { bytes, removed: 0 };
  }
}
