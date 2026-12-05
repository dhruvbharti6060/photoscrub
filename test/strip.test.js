import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { strip, detectFormat, readExifOrientation, minimalExifOrientation, stripJpeg } from "../src/strip.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const load = (f) => new Uint8Array(readFileSync(join(DIR, f)));
const has = (bytes, s) => Buffer.from(bytes).includes(Buffer.from(s));
const SECRETS = ["SecretCam", "Model X-1000", "Jane Secret", "PhoneOS", "shot at home", "40.6892", "xmpmeta"];

test("detectFormat", () => {
  assert.equal(detectFormat(load("gps.jpg")), "jpeg");
  assert.equal(detectFormat(load("meta.png")), "png");
  assert.equal(detectFormat(load("meta.webp")), "webp");
  assert.equal(detectFormat(Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypheic")])), "heic");
  assert.equal(detectFormat(Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypavif")])), "avif");
  assert.equal(detectFormat(Uint8Array.from(Buffer.from("GIF89a..."))), "gif");
  assert.equal(detectFormat(Uint8Array.from([1, 2, 3])), null);
  assert.throws(() => strip(Uint8Array.from(Buffer.from("GIF89a..."))), /not supported for gif/);
});

for (const f of ["gps.jpg", "rotated.jpg", "progressive.jpg", "meta.png", "meta.webp", "lossless.webp"]) {
  test(`${f}: every identifying string is gone`, () => {
    const input = load(f);
    assert.ok(SECRETS.some((s) => has(input, s)), "fixture should contain metadata");
    const { bytes, removed } = strip(input);
    for (const s of SECRETS) assert.ok(!has(bytes, s), `"${s}" still present`);
    assert.ok(removed.length > 0);
    assert.ok(bytes.length < input.length);
    assert.equal(detectFormat(bytes), detectFormat(input));
  });
}

test("JPEG: reports what was removed and keeps the color profile by default", () => {
  const r = strip(load("gps.jpg"));
  assert.deepEqual(r.removed.sort(), ["Comment", "EXIF", "XMP"]);
  assert.ok(r.kept.includes("ICC color profile"));
  assert.ok(r.kept.includes("JFIF"));
  assert.ok(has(r.bytes, "ICC_PROFILE"));
  const noIcc = strip(load("gps.jpg"), { keepColorProfile: false });
  assert.ok(!has(noIcc.bytes, "ICC_PROFILE"));
});

test("JPEG: image data is byte-for-byte untouched", () => {
  const input = load("gps.jpg");
  const { bytes } = strip(input);
  const sos = (b) => Buffer.from(b).indexOf(Buffer.from([0xff, 0xda]));
  assert.deepEqual(Buffer.from(bytes.subarray(sos(bytes))), Buffer.from(input.subarray(sos(input))));
});

test("JPEG: rotation survives as a minimal EXIF block", () => {
  const r = strip(load("rotated.jpg"));
  assert.equal(r.orientation, 6);
  assert.ok(r.kept.includes("Orientation (6)"));
  const app1 = Buffer.from(r.bytes).indexOf(Buffer.from("Exif\0\0"));
  assert.ok(app1 > 0);
  assert.equal(readExifOrientation(r.bytes.subarray(app1 + 6)), 6);
  const dropped = strip(load("rotated.jpg"), { keepOrientation: false });
  assert.ok(!has(dropped.bytes, "Exif\0\0"));
});

test("JPEG: clean file passes through unchanged", () => {
  const input = load("clean.jpg");
  const r = strip(input);
  assert.deepEqual(r.removed, []);
  assert.deepEqual(Buffer.from(r.bytes), Buffer.from(input));
});

test("JPEG: corrupt input is rejected, not mangled", () => {
  const input = load("gps.jpg");
  assert.throws(() => stripJpeg(input.subarray(0, 30)), /corrupt JPEG/);
  const bad = input.slice();
  bad[2] = 0x00;
  assert.throws(() => stripJpeg(bad), /corrupt JPEG/);
});

test("minimalExifOrientation encodes a valid TIFF block", () => {
  for (let o = 1; o <= 8; o++) {
    const seg = minimalExifOrientation(o);
    assert.equal(seg[0], 0xff);
    assert.equal(seg[1], 0xe1);
    assert.equal((seg[2] << 8) | seg[3], seg.length - 2);
    assert.equal(readExifOrientation(seg.subarray(10)), o);
  }
});

test("PNG: drops text/EXIF chunks, keeps image chunks", () => {
  const r = strip(load("meta.png"));
  assert.deepEqual(r.removed.sort(), ["Compressed text", "EXIF", "International text / XMP", "Text"]);
  assert.ok(has(r.bytes, "IHDR") && has(r.bytes, "IDAT") && has(r.bytes, "IEND"));
  assert.ok(has(r.bytes, "iCCP"));
});

test("WebP: drops EXIF/XMP, fixes VP8X flags and RIFF size", () => {
  const r = strip(load("meta.webp"));
  assert.deepEqual(r.removed.sort(), ["EXIF", "XMP"]);
  const b = r.bytes;
  const riff = b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24);
  assert.equal(riff, b.length - 8);
  const vp8x = Buffer.from(b).indexOf(Buffer.from("VP8X"));
  assert.ok(vp8x > 0);
  assert.equal(b[vp8x + 8] & 0x0c, 0, "EXIF and XMP flags cleared");
  assert.equal(b[vp8x + 8] & 0x20, 0x20, "ICC flag kept");
});

test("write stripped fixtures for the decode check", () => {
  const out = join(DIR, "..", "out");
  mkdirSync(out, { recursive: true });
  for (const f of readdirSync(DIR)) {
    if (!/\.(jpg|png|webp)$/.test(f)) continue;
    writeFileSync(join(out, f), strip(load(f)).bytes);
  }
});

test("extractTiff finds EXIF inside WebP and HEIC-like containers", async () => {
  const { extractTiff } = await import("../src/strip.js");
  const webp = extractTiff(load("meta.webp"));
  assert.ok(webp && (webp[0] === 0x49 || webp[0] === 0x4d));
  assert.ok(Buffer.from(webp).includes(Buffer.from("SecretCam")));
  assert.equal(extractTiff(strip(load("meta.webp")).bytes), null);
  const fakeHeic = Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypheic"), 0, 0, 0, 0, 0, 0, 0, 6, ...Buffer.from("Exif\0\0"), 0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0]);
  const t = extractTiff(fakeHeic);
  assert.deepEqual([...t.subarray(0, 4)], [0x49, 0x49, 0x2a, 0]);
  assert.equal(extractTiff(load("clean.jpg")), null);
});
