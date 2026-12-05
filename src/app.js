import { strip, detectFormat, extractTiff, LOSSLESS_FORMATS } from "./strip.js";
import { parse as exifParse } from "../vendor/exifr.mjs";
import { zipSync } from "../vendor/fflate.mjs";

const $ = (id) => document.getElementById(id);
const els = {
  drop: $("drop"), file: $("file"), list: $("list"), bar: $("bar"), summary: $("summary"),
  zip: $("zip"), clear: $("clear"), shareAll: $("shareAll"), tpl: $("item-tpl"),
  keepIcc: $("keepIcc"), format: $("format"), maxSide: $("maxSide"), quality: $("quality"), qOut: $("qOut"),
};

/** @type {{ id: number, name: string, outBlob?: Blob, outName?: string, hadLocation: boolean, clean: boolean, bytesIn: number, bytesOut: number, li: HTMLElement, url?: string }[]} */
const items = [];
let nextId = 1;

const MIME = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", heic: "image/heic", avif: "image/avif", tiff: "image/tiff" };
const EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// ------------------------------------------------------------------ input

els.file.addEventListener("change", () => {
  addFiles(els.file.files);
  els.file.value = "";
});
els.drop.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    els.file.click();
  }
});
for (const t of ["dragenter", "dragover"]) {
  window.addEventListener(t, (e) => {
    e.preventDefault();
    els.drop.classList.add("over");
  });
}
for (const t of ["dragleave", "drop"]) {
  window.addEventListener(t, (e) => {
    e.preventDefault();
    if (t === "drop" || e.target === els.drop) els.drop.classList.remove("over");
  });
}
window.addEventListener("drop", (e) => addFiles(e.dataTransfer?.files ?? []));
window.addEventListener("paste", (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if (files.length) addFiles(files);
});
els.quality.addEventListener("input", () => (els.qOut.textContent = els.quality.value));

els.clear.addEventListener("click", () => {
  for (const it of items) if (it.url) URL.revokeObjectURL(it.url);
  items.length = 0;
  els.list.replaceChildren();
  updateBar();
});

els.zip.addEventListener("click", () => {
  const ready = items.filter((i) => i.outBlob);
  if (ready.length === 1) return download(ready[0].outBlob, ready[0].outName);
  Promise.all(ready.map(async (i) => [i.outName, new Uint8Array(await i.outBlob.arrayBuffer())])).then((pairs) => {
    const used = new Set();
    const files = {};
    for (let [name, data] of pairs) {
      let n = name;
      for (let k = 2; used.has(n.toLowerCase()); k++) n = name.replace(/(\.[^.]*)?$/, `-${k}$1`);
      used.add(n.toLowerCase());
      files[n] = [data, { level: 0 }]; // photos are already compressed
    }
    download(new Blob([zipSync(files)], { type: "application/zip" }), "photoscrub-clean.zip");
  });
});

els.shareAll.addEventListener("click", async () => {
  const files = items.filter((i) => i.outBlob).map((i) => new File([i.outBlob], i.outName, { type: i.outBlob.type }));
  try {
    await navigator.share({ files });
  } catch {
    /* cancelled */
  }
});

function addFiles(list) {
  const files = [...list].filter((f) => f.type.startsWith("image/") || /\.(heic|heif|avif|jpe?g|png|webp|gif|tiff?)$/i.test(f.name));
  for (const f of files) {
    const it = { id: nextId++, name: f.name || "pasted-image.png", hadLocation: false, clean: false, bytesIn: f.size, bytesOut: 0, li: renderItem(f) };
    items.push(it);
    process(it, f);
  }
  updateBar();
}

// ------------------------------------------------------------------ processing

function options() {
  return {
    keepColorProfile: els.keepIcc.checked,
    format: els.format.value,
    maxSide: Number(els.maxSide.value),
    quality: Number(els.quality.value) / 100,
  };
}

async function process(it, file) {
  const ui = parts(it.li);
  ui.status.textContent = "Reading…";
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const fmt = detectFormat(bytes);
    const before = await readMeta(bytes);
    it.hadLocation = before.location !== null;
    showReveals(ui.reveals, before);

    const opt = options();
    let outBytes;
    let outType;
    let note;
    if (opt.format === "same" && !opt.maxSide && fmt && LOSSLESS_FORMATS.has(fmt)) {
      const r = strip(bytes, opt);
      outBytes = r.bytes;
      outType = MIME[fmt];
      const removed = r.removed.length ? `removed ${r.removed.join(", ")}` : "nothing to remove";
      const kept = r.kept.filter((k) => k.startsWith("Orientation")).length ? " · kept rotation" : "";
      note = `${removed}${kept} · original quality`;
    } else {
      ui.status.textContent = fmt === "heic" ? "Converting HEIC…" : "Re-encoding…";
      outType = opt.format !== "same" ? opt.format : fmt === "png" || fmt === "gif" ? "image/png" : fmt === "webp" ? "image/webp" : "image/jpeg";
      const blob = await reencode(file, bytes, fmt, outType, opt);
      outBytes = new Uint8Array(await blob.arrayBuffer());
      outType = blob.type || outType;
      note = `re-encoded as ${EXT[outType]?.toUpperCase() ?? outType}${opt.maxSide ? `, max ${opt.maxSide}px` : ""}${fmt === "gif" ? " (first frame)" : ""}`;
    }

    // Verify: read the result back and make sure nothing identifying survived.
    const after = await readMeta(outBytes);
    // Only personal data counts; technical fields like width, bit depth or colour type are harmless.
    const leftovers = after.labels.filter((l) => !["Orientation", "Metadata", "Location"].includes(l));
    if (after.location) leftovers.unshift("location");
    it.clean = leftovers.length === 0;
    it.outBlob = new Blob([outBytes], { type: outType });
    it.outName = outputName(it.name, outType);
    it.bytesOut = it.outBlob.size;
    if (it.url) URL.revokeObjectURL(it.url);
    it.url = URL.createObjectURL(it.outBlob);

    ui.img.src = it.url;
    ui.sizes.textContent = `${fmtBytes(it.bytesIn)} → ${fmtBytes(it.bytesOut)}`;
    ui.status.className = `status ${it.clean ? "ok" : "err"}`;
    ui.status.textContent = it.clean ? `✓ Verified clean · ${note}` : `⚠ Still contains: ${leftovers.join(", ")}`;
    ui.dl.href = it.url;
    ui.dl.download = it.outName;
    ui.dl.removeAttribute("aria-disabled");
    const f = new File([it.outBlob], it.outName, { type: outType });
    if (navigator.canShare?.({ files: [f] })) {
      ui.share.hidden = false;
      ui.share.onclick = () => navigator.share({ files: [f] }).catch(() => {});
    }
  } catch (err) {
    console.error(err);
    ui.status.className = "status err";
    ui.status.textContent = `Couldn't process this file: ${err.message || err}`;
  }
  updateBar();
}

async function reencode(file, bytes, fmt, outType, opt) {
  let bitmap = await decode(new Blob([bytes], { type: file.type || MIME[fmt] || "" }));
  if (!bitmap && fmt === "heic") {
    const heic2any = await loadHeic2any();
    const jpg = await withTimeout(
      heic2any({ blob: new Blob([bytes], { type: "image/heic" }), toType: "image/jpeg", quality: 0.95 }),
      90_000,
      "HEIC conversion timed out",
    );
    bitmap = await decode(Array.isArray(jpg) ? jpg[0] : jpg);
  }
  if (!bitmap) throw new Error(`your browser can't decode ${fmt?.toUpperCase() ?? "this format"}`);

  let { width: w, height: h } = bitmap;
  if (opt.maxSide && Math.max(w, h) > opt.maxSide) {
    const s = opt.maxSide / Math.max(w, h);
    w = Math.round(w * s);
    h = Math.round(h * s);
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (outType === "image/jpeg") {
    ctx.fillStyle = "#fff"; // JPEG has no transparency
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const blob = await new Promise((res) => canvas.toBlob(res, outType, opt.quality));
  if (!blob) throw new Error("the browser could not encode the image");
  return blob;
}

function withTimeout(promise, ms, message) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error(message)), ms))]);
}

async function decode(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
}

let heicPromise;
function loadHeic2any() {
  heicPromise ??= new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = new URL("../vendor/heic2any.min.js", import.meta.url).href;
    s.onload = () => res(window.heic2any);
    s.onerror = () => rej(new Error("could not load the HEIC converter"));
    document.head.append(s);
  });
  return heicPromise;
}

// ------------------------------------------------------------------ metadata

/**
 * Read metadata and boil it down to what matters to a person.
 * @returns {Promise<{ location: {lat:number, lon:number} | null, labels: string[], chips: {text:string, cls?:string, href?:string}[], total: number }>}
 */
async function readMeta(bytes) {
  const opts = { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: false, ifd1: false, interop: false, makerNote: false, userComment: true, mergeOutput: true };
  let m = null;
  try {
    m = await exifParse(bytes, opts);
  } catch {
    m = null;
  }
  if (m) delete m.errors;
  // exifr can't read WebP and some HEIC files: pull the EXIF block out ourselves and parse that.
  if (!m || !Object.keys(m).length || (detectFormat(bytes) !== "jpeg" && m.latitude === undefined && m.Make === undefined)) {
    const tiff = extractTiff(bytes);
    if (tiff) {
      try {
        const t = await exifParse(tiff, opts);
        if (t) {
          delete t.errors;
          m = { ...(m ?? {}), ...t };
        }
      } catch {
        /* unreadable EXIF */
      }
    }
  }
  const out = { location: null, labels: [], chips: [], total: 0 };
  if (!m) return out;
  const TECHNICAL = /^(ImageWidth|ImageHeight|BitDepth|ColorType|Compression|Filter|Interlace|ExifImageWidth|ExifImageHeight|XResolution|YResolution|ResolutionUnit|Orientation|ColorSpace|YCbCrPositioning|ComponentsConfiguration|ExifVersion|FlashpixVersion|PixelXDimension|PixelYDimension|BitsPerSample|SamplesPerPixel|PhotometricInterpretation|PlanarConfiguration|ExifIFDPointer|GPSInfoPointer)$/;
  out.total = Object.keys(m).filter((k) => !TECHNICAL.test(k)).length;
  if (m.Orientation !== undefined && out.total === 0) out.labels.push("Orientation");
  const pick = (...keys) => keys.map((k) => m[k]).find((v) => v !== undefined && v !== null && String(v).trim() !== "");
  if (Number.isFinite(m.latitude) && Number.isFinite(m.longitude) && !(m.latitude === 0 && m.longitude === 0)) {
    out.location = { lat: m.latitude, lon: m.longitude };
    out.labels.push("Location");
    out.chips.push({
      text: `📍 ${m.latitude.toFixed(5)}, ${m.longitude.toFixed(5)}`,
      cls: "loc",
      href: `https://www.openstreetmap.org/?mlat=${m.latitude.toFixed(6)}&mlon=${m.longitude.toFixed(6)}#map=17/${m.latitude.toFixed(6)}/${m.longitude.toFixed(6)}`,
    });
  }
  const device = [pick("Make"), pick("Model")].filter(Boolean).join(" ");
  if (device) { out.labels.push("Device"); out.chips.push({ text: `📱 ${device}` }); }
  const lens = pick("LensModel", "LensMake");
  if (lens) { out.labels.push("Lens"); out.chips.push({ text: `🔭 ${lens}` }); }
  const when = pick("DateTimeOriginal", "CreateDate", "ModifyDate", "DateCreated");
  if (when) { out.labels.push("Date"); out.chips.push({ text: `🕒 ${when instanceof Date ? when.toLocaleString() : when}` }); }
  const who = pick("Artist", "OwnerName", "CameraOwnerName", "creator", "Creator", "By-line", "Copyright", "rights");
  if (who) { out.labels.push("Owner"); out.chips.push({ text: `👤 ${Array.isArray(who) ? who.join(", ") : typeof who === "object" ? JSON.stringify(who) : who}` }); }
  const serial = pick("BodySerialNumber", "SerialNumber", "LensSerialNumber", "InternalSerialNumber");
  if (serial) { out.labels.push("Serial number"); out.chips.push({ text: `🔢 Serial ${serial}` }); }
  const sw = pick("Software", "CreatorTool", "HostComputer");
  if (sw) { out.labels.push("Software"); out.chips.push({ text: `💻 ${sw}` }); }
  const text = pick("ImageDescription", "UserComment", "Caption-Abstract", "description", "title", "Keywords");
  if (text) { out.labels.push("Text"); out.chips.push({ text: `💬 ${truncate(typeof text === "object" ? JSON.stringify(text) : String(text), 40)}` }); }
  const shown = out.chips.length;
  const rest = out.total - shown;
  if (rest > 3) out.chips.push({ text: `+${rest} more fields` });
  if (out.total && !out.labels.length) out.labels.push("Metadata");
  return out;
}

function showReveals(el, meta) {
  el.replaceChildren();
  if (!meta.chips.length) {
    el.append(chip({ text: meta.total ? "No personal data found" : "No hidden data found", cls: "none" }));
    return;
  }
  for (const c of meta.chips) el.append(chip(c));
}

function chip({ text, cls, href }) {
  const s = document.createElement("span");
  s.className = `chip ${cls ?? ""}`;
  if (href) {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = text;
    a.title = "This is where the photo was taken. Opens a map.";
    s.append(a);
  } else s.textContent = text;
  return s;
}

// ------------------------------------------------------------------ UI helpers

function renderItem(file) {
  const li = els.tpl.content.firstElementChild.cloneNode(true);
  const ui = parts(li);
  ui.name.textContent = file.name || "pasted image";
  ui.sizes.textContent = fmtBytes(file.size);
  ui.dl.setAttribute("aria-disabled", "true");
  if (!/heic|heif|tiff/i.test(file.type + file.name)) {
    const preview = URL.createObjectURL(file);
    ui.img.addEventListener("load", () => URL.revokeObjectURL(preview), { once: true });
    ui.img.src = preview;
  }
  els.list.prepend(li);
  return li;
}

function parts(li) {
  return {
    img: li.querySelector("img"), name: li.querySelector(".name"), sizes: li.querySelector(".sizes"),
    reveals: li.querySelector(".reveals"), status: li.querySelector(".status"),
    dl: li.querySelector(".dl"), share: li.querySelector(".share"),
  };
}

function updateBar() {
  els.bar.hidden = items.length === 0;
  const done = items.filter((i) => i.outBlob);
  const loc = items.filter((i) => i.hadLocation).length;
  const pending = items.length - items.filter((i) => i.outBlob || i.li.querySelector(".status.err")).length;
  const saved = done.reduce((s, i) => s + (i.bytesIn - i.bytesOut), 0);
  const allClean = done.length && done.every((i) => i.clean);
  els.summary.replaceChildren();
  const add = (t, cls) => {
    const s = document.createElement("span");
    if (cls) s.className = cls;
    s.textContent = t;
    els.summary.append(s);
  };
  add(`${items.length} photo${items.length === 1 ? "" : "s"}`);
  if (loc) add(` · ${loc} revealed a location`, "warn");
  if (pending) add(` · working…`);
  else if (allClean) add(` · all clean ✓`, "good");
  if (saved > 1024) add(` · ${fmtBytes(saved)} smaller`);
  els.zip.textContent = done.length > 1 ? `Download all (${done.length})` : "Download";
  els.zip.toggleAttribute("disabled", !done.length);
  const files = done.map((i) => new File([i.outBlob], i.outName, { type: i.outBlob.type }));
  els.shareAll.hidden = !(files.length > 1 && navigator.canShare?.({ files }));
}

function outputName(name, type) {
  const ext = EXT[type] ?? "jpg";
  const base = name.replace(/\.[^.]+$/, "");
  const orig = (name.match(/\.([^.]+)$/)?.[1] ?? "").toLowerCase();
  const same = (orig === "jpeg" || orig === "jpg") ? ext === "jpg" : orig === ext;
  return same ? name : `${base}.${ext}`;
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

function truncate(s, n) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

// ------------------------------------------------------------------ offline

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
