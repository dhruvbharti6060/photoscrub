/**
 * Lossless metadata removal for JPEG, PNG and WebP.
 *
 * The image data itself is never decoded or re-encoded: only the metadata
 * containers (EXIF, XMP, IPTC, comments, text chunks) are cut out of the file,
 * so quality and file size stay as they were.
 *
 * Works in browsers and Node (pure functions on Uint8Array).
 */

/** @typedef {{ bytes: Uint8Array, removed: string[], kept: string[], orientation: number }} StripResult */

export function detectFormat(b) {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  if (b.length >= 12 && ascii(b, 4, 4) === "ftyp") {
    const brand = ascii(b, 8, 4);
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return "heic";
    if (/^(avif|avis)$/.test(brand)) return "avif";
  }
  if (b.length >= 6 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) return "gif";
  if (b.length >= 4 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) || (b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a))) return "tiff";
  return null;
}

/** Can this format be cleaned without re-encoding? */
export const LOSSLESS_FORMATS = new Set(["jpeg", "png", "webp"]);

/**
 * Remove metadata. Throws on formats that need re-encoding (use canvas for those).
 * @param {Uint8Array} bytes
 * @param {{ keepColorProfile?: boolean, keepOrientation?: boolean }} [opts]
 * @returns {StripResult}
 */
export function strip(bytes, opts = {}) {
  const fmt = detectFormat(bytes);
  if (fmt === "jpeg") return stripJpeg(bytes, opts);
  if (fmt === "png") return stripPng(bytes, opts);
  if (fmt === "webp") return stripWebp(bytes, opts);
  throw new Error(`lossless strip not supported for ${fmt ?? "unknown format"}`);
}

// --------------------------------------------------------------------------- JPEG

const JPEG_NAMES = {
  0xe0: "APP0", 0xe1: "APP1", 0xe2: "APP2", 0xe3: "APP3", 0xe4: "APP4", 0xe5: "APP5", 0xe6: "APP6", 0xe7: "APP7",
  0xe8: "APP8", 0xe9: "APP9", 0xea: "APP10", 0xeb: "APP11", 0xec: "APP12", 0xed: "APP13", 0xee: "APP14", 0xef: "APP15", 0xfe: "COM",
};

/** @returns {StripResult} */
export function stripJpeg(b, { keepColorProfile = true, keepOrientation = true } = {}) {
  if (!(b[0] === 0xff && b[1] === 0xd8)) throw new Error("not a JPEG");
  const out = [b.subarray(0, 2)];
  const removed = [];
  const kept = [];
  let orientation = 1;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) throw new Error(`corrupt JPEG: expected marker at byte ${i}`);
    // skip fill bytes
    let j = i;
    while (b[j + 1] === 0xff) j++;
    const marker = b[j + 1];
    const segStart = i;
    const markerEnd = j + 2;
    if (marker === 0xd9) {
      out.push(b.subarray(segStart, markerEnd));
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.push(b.subarray(segStart, markerEnd));
      i = markerEnd;
      continue;
    }
    if (markerEnd + 2 > b.length) throw new Error("corrupt JPEG: truncated segment header");
    const len = (b[markerEnd] << 8) | b[markerEnd + 1];
    const segEnd = markerEnd + len;
    if (len < 2 || segEnd > b.length) throw new Error("corrupt JPEG: bad segment length");

    if (marker === 0xda) {
      // Start of scan: everything after this is compressed image data (and possibly more segments
      // for progressive JPEGs, which never carry metadata). Keep the rest verbatim.
      out.push(b.subarray(segStart));
      break;
    }

    const payload = b.subarray(markerEnd + 2, segEnd);
    const name = JPEG_NAMES[marker];
    let drop = false;
    let label = name;
    if (marker === 0xe1) {
      if (startsWithAscii(payload, "Exif\0")) {
        label = "EXIF";
        orientation = readExifOrientation(payload.subarray(6)) ?? 1;
      } else if (startsWithAscii(payload, "http://ns.adobe.com/xap/1.0/")) label = "XMP";
      else if (startsWithAscii(payload, "http://ns.adobe.com/xmp/extension/")) label = "XMP (extended)";
      drop = true;
    } else if (marker === 0xe2) {
      if (startsWithAscii(payload, "ICC_PROFILE\0")) {
        label = "ICC color profile";
        drop = !keepColorProfile;
      } else {
        label = startsWithAscii(payload, "MPF\0") ? "MPF (multi-picture)" : "APP2";
        drop = true;
      }
    } else if (marker === 0xed) {
      label = "IPTC / Photoshop";
      drop = true;
    } else if (marker === 0xfe) {
      label = "Comment";
      drop = true;
    } else if (marker === 0xe0) {
      label = startsWithAscii(payload, "JFIF\0") ? "JFIF" : startsWithAscii(payload, "JFXX\0") ? "JFIF thumbnail" : "APP0";
      drop = label !== "JFIF";
    } else if (marker === 0xee) {
      label = "Adobe (color transform)"; // required to decode some CMYK/RGB JPEGs correctly
      drop = false;
    } else if (marker >= 0xe3 && marker <= 0xef) {
      drop = true; // APP3-APP15: maker data (Ducky, Meta, Samsung, ...)
    }

    if (drop) removed.push(label);
    else {
      if (name) kept.push(label);
      out.push(b.subarray(segStart, segEnd));
    }
    i = segEnd;
  }

  if (keepOrientation && orientation >= 2 && orientation <= 8) {
    // Re-insert a tiny EXIF block holding only the rotation, right after SOI/JFIF,
    // so the photo isn't displayed sideways. It contains nothing identifying.
    const app1 = minimalExifOrientation(orientation);
    const insertAt = out.length > 1 && isJfif(out[1]) ? 2 : 1;
    out.splice(insertAt, 0, app1);
    kept.push(`Orientation (${orientation})`);
  }
  return { bytes: concat(out), removed: uniqueCounts(removed), kept, orientation };
}

function isJfif(seg) {
  return seg[0] === 0xff && seg[1] === 0xe0 && startsWithAscii(seg.subarray(4), "JFIF\0");
}

/** Read the Orientation tag (0x0112) from IFD0 of a TIFF/EXIF block. */
export function readExifOrientation(t) {
  if (t.length < 8) return null;
  const le = t[0] === 0x49 && t[1] === 0x49;
  const be = t[0] === 0x4d && t[1] === 0x4d;
  if (!le && !be) return null;
  const u16 = (o) => (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]);
  const u32 = (o) => (le ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16) | (t[o + 3] << 24)) >>> 0 : ((t[o] << 24) | (t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3]) >>> 0);
  const ifd = u32(4);
  if (ifd + 2 > t.length) return null;
  const n = u16(ifd);
  for (let k = 0; k < n; k++) {
    const e = ifd + 2 + k * 12;
    if (e + 12 > t.length) return null;
    if (u16(e) === 0x0112) return u16(e + 8);
  }
  return null;
}

/** APP1 segment with an EXIF block containing only IFD0/Orientation. */
export function minimalExifOrientation(o) {
  const tiff = [
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // little endian, IFD0 at 8
    0x01, 0x00, // 1 entry
    0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, o & 0xff, 0x00, 0x00, 0x00, // Orientation SHORT 1 = o
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ];
  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff]; // "Exif\0\0"
  const len = payload.length + 2;
  return Uint8Array.from([0xff, 0xe1, len >> 8, len & 0xff, ...payload]);
}

// --------------------------------------------------------------------------- PNG

const PNG_DROP = new Map([
  ["tEXt", "Text"],
  ["zTXt", "Compressed text"],
  ["iTXt", "International text / XMP"],
  ["eXIf", "EXIF"],
  ["tIME", "Modification time"],
  ["dSIG", "Digital signature"],
]);

/** @returns {StripResult} */
export function stripPng(b, { keepColorProfile = true } = {}) {
  if (detectFormat(b) !== "png") throw new Error("not a PNG");
  const out = [b.subarray(0, 8)];
  const removed = [];
  const kept = [];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + len;
    if (end > b.length) throw new Error("corrupt PNG: chunk runs past end of file");
    let drop = PNG_DROP.has(type);
    if (type === "iCCP" && !keepColorProfile) drop = true;
    if (drop) removed.push(PNG_DROP.get(type) ?? "ICC color profile");
    else {
      if (type === "iCCP") kept.push("ICC color profile");
      out.push(b.subarray(i, end));
    }
    i = end;
    if (type === "IEND") break;
  }
  return { bytes: concat(out), removed: uniqueCounts(removed), kept, orientation: 1 };
}

// --------------------------------------------------------------------------- WebP

/** @returns {StripResult} */
export function stripWebp(b, { keepColorProfile = true } = {}) {
  if (detectFormat(b) !== "webp") throw new Error("not a WebP");
  const chunks = [];
  const removed = [];
  const kept = [];
  let i = 12;
  const riffEnd = Math.min(b.length, 8 + u32le(b, 4));
  while (i + 8 <= riffEnd) {
    const id = ascii(b, i, 4);
    const size = u32le(b, i + 4);
    const end = i + 8 + size + (size & 1);
    if (i + 8 + size > b.length) throw new Error("corrupt WebP: chunk runs past end of file");
    let drop = false;
    if (id === "EXIF") { drop = true; removed.push("EXIF"); }
    else if (id === "XMP ") { drop = true; removed.push("XMP"); }
    else if (id === "ICCP" && !keepColorProfile) { drop = true; removed.push("ICC color profile"); }
    else if (id === "ICCP") kept.push("ICC color profile");
    if (!drop) chunks.push(b.slice(i, Math.min(end, b.length)));
    i = end;
  }
  // VP8X header flags must match the chunks that remain
  for (const c of chunks) {
    if (ascii(c, 0, 4) === "VP8X" && c.length > 8) {
      let flags = c[8];
      flags &= ~0x08; // EXIF
      flags &= ~0x04; // XMP
      if (!chunks.some((x) => ascii(x, 0, 4) === "ICCP")) flags &= ~0x20;
      c[8] = flags;
    }
  }
  const body = concat(chunks);
  const header = new Uint8Array(12);
  header.set(b.subarray(0, 4), 0);
  const riffSize = 4 + body.length;
  header[4] = riffSize & 0xff;
  header[5] = (riffSize >> 8) & 0xff;
  header[6] = (riffSize >> 16) & 0xff;
  header[7] = (riffSize >>> 24) & 0xff;
  header.set(b.subarray(8, 12), 8);
  return { bytes: concat([header, body]), removed: uniqueCounts(removed), kept, orientation: 1 };
}

// --------------------------------------------------------------------------- utils

function ascii(b, off, len) {
  let s = "";
  for (let k = 0; k < len && off + k < b.length; k++) s += String.fromCharCode(b[off + k]);
  return s;
}

function startsWithAscii(b, s) {
  if (b.length < s.length) return false;
  for (let k = 0; k < s.length; k++) if (b[k] !== s.charCodeAt(k)) return false;
  return true;
}

function u32le(b, o) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function concat(parts) {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** ["EXIF","XMP","EXIF"] -> ["EXIF ×2","XMP"] */
function uniqueCounts(list) {
  const m = new Map();
  for (const x of list) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k));
}

// --------------------------------------------------------------------------- EXIF extraction

/**
 * Find the raw TIFF/EXIF block inside any container (WebP EXIF chunk, HEIC/AVIF Exif item, ...),
 * so a TIFF parser can read it even when the container itself isn't supported.
 * Returns null when there is none.
 * @param {Uint8Array} b
 */
export function extractTiff(b) {
  const fmt = detectFormat(b);
  if (fmt === "webp") {
    let i = 12;
    while (i + 8 <= b.length) {
      const id = ascii(b, i, 4);
      const size = u32le(b, i + 4);
      if (id === "EXIF") {
        const data = b.subarray(i + 8, i + 8 + size);
        return startsWithAscii(data, "Exif\0\0") ? data.subarray(6) : data;
      }
      i += 8 + size + (size & 1);
    }
    return null;
  }
  // Generic: look for "Exif\0\0" followed by a TIFF header, else a bare TIFF header.
  for (let i = 0; i + 10 < b.length; i++) {
    if (b[i] === 0x45 && b[i + 1] === 0x78 && b[i + 2] === 0x69 && b[i + 3] === 0x66 && b[i + 4] === 0 && b[i + 5] === 0 && isTiffHeader(b, i + 6)) {
      return b.subarray(i + 6);
    }
  }
  if (fmt === "heic" || fmt === "avif") {
    for (let i = 0; i + 8 < b.length; i++) if (isTiffHeader(b, i)) return b.subarray(i);
  }
  return null;
}

function isTiffHeader(b, i) {
  return (b[i] === 0x49 && b[i + 1] === 0x49 && b[i + 2] === 0x2a && b[i + 3] === 0) || (b[i] === 0x4d && b[i + 1] === 0x4d && b[i + 2] === 0 && b[i + 3] === 0x2a);
}
