<div align="center">

<img src="icons/icon.svg" width="72" alt="">

# photoscrub

**Your photos know where you live.**
See what your photos reveal (exact GPS location, phone model, time, owner name) and remove it before you share.

### [▶ Open photoscrub](https://dhruvbharti6060.github.io/photoscrub/)

No uploads · No quality loss · Works offline · Free and open source

[![CI](https://github.com/dhruvbharti6060/photoscrub/actions/workflows/ci.yml/badge.svg)](https://github.com/dhruvbharti6060/photoscrub/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

</div>

---

Every photo from a phone carries hidden data: **GPS coordinates accurate to a few metres**, the device model, the exact second it was taken, sometimes your name or a serial number. Post a photo of something you're selling, email a picture of your kid, or share a house photo in a forum, and anyone can read your home address out of the file.

photoscrub shows you exactly what's in each photo and removes it in one step.

## Why it's different

| | photoscrub | Typical "EXIF remover" websites | Re-saving in an editor |
|---|---|---|---|
| Your photos leave your device | **Never** | Usually uploaded to a server | No |
| Image quality | **Untouched** (JPEG, PNG, WebP) | Re-compressed | Re-compressed |
| Shows what was hidden | **Yes**, with the location on a map | Sometimes | No |
| Keeps rotation | **Yes** | Often comes out sideways | Usually |
| Checks the result | **Yes**, re-reads every file | No | No |
| HEIC (iPhone) | Converts to JPEG | Rarely | Depends |
| Batch, ZIP, share sheet | Yes | Varies | No |
| Works offline / installable | Yes (PWA) | No | n/a |

## How it works

JPEG, PNG and WebP files are made of blocks. photoscrub cuts out only the metadata blocks and leaves the compressed image data **byte-for-byte untouched**:

- **JPEG:** removes EXIF (APP1), XMP, IPTC/Photoshop (APP13), comments, maker data (APP3–APP15) and thumbnails. Keeps the colour profile (optional), the JFIF header, and the Adobe block some JPEGs need to decode correctly.
- **PNG:** removes `tEXt`, `zTXt`, `iTXt` (incl. XMP), `eXIf` and `tIME` chunks.
- **WebP:** removes `EXIF` and `XMP ` chunks and fixes the `VP8X` flags and RIFF size.
- **Rotation:** if the photo was rotated by EXIF, a tiny 36-byte EXIF block holding *only* the orientation is written back, so it doesn't come out sideways.
- **HEIC, AVIF, GIF, TIFF:** decoded and re-encoded (JPEG by default), which drops all metadata.
- **Verification:** every result is read back with a metadata parser, and you only see ✓ when no location, device, date, owner, serial or text fields remain.

The lossless engine ([`src/strip.js`](src/strip.js)) has no dependencies and works in Node too:

```js
import { strip } from "./src/strip.js";
const { bytes, removed, kept } = strip(new Uint8Array(await file.arrayBuffer()));
// removed: ["EXIF", "XMP", "Comment"], kept: ["JFIF", "ICC color profile", "Orientation (6)"]
```

## Privacy, verifiable

- The page is static files on GitHub Pages: no server, no analytics, no cookies, no fonts or scripts from other sites.
- Its Content-Security-Policy only allows connections to the page itself (`connect-src 'self'`, `img-src 'self' blob: data:`), so **the browser itself would block any attempt to send your photos anywhere.** You can check it in [`index.html`](index.html).
- All libraries are vendored (pinned copies in [`vendor/`](vendor)), not loaded from a CDN.
- After the first visit it works with no internet connection at all.

## Tested

Every push runs three layers of tests:

1. **Unit tests** (`node --test`) on photos stuffed with GPS, camera, owner, comment, XMP and ICC data in every format, including progressive and rotated JPEGs and lossless WebP.
2. **Independent decode check** with Pillow: every cleaned file must decode to **exactly the same pixels** as the original, with no EXIF/GPS/text left.
3. **End-to-end test** in real Chrome: drops JPEG, PNG, WebP and HEIC files into the page, checks the location is detected, downloads the results, re-verifies them, and fails if the page makes a single request to another origin.

## Run it yourself

```bash
git clone https://github.com/dhruvbharti6060/photoscrub
cd photoscrub
python3 -m http.server 8000     # then open http://localhost:8000
```

No build step. To run the tests: `npm test` and `python3 test/e2e.py` (needs `pip install pillow pillow-heif playwright`).

## FAQ

**Doesn't WhatsApp / Instagram already remove this?** Some apps strip some metadata when they recompress your photo. Email, iMessage "send as file", Google Drive, Dropbox, marketplaces, forums, Discord and Telegram documents often keep it. When in doubt, scrub.

**Will it remove the location from my phone's gallery?** No. photoscrub gives you a clean copy to share and leaves your original untouched.

**Is the colour profile private?** It's a standard description of colours (e.g. "Display P3") shared by millions of devices, and removing it can make colours look washed out, so it's kept by default. You can turn that off in Options.

**What about videos?** Not yet. Planned.

## Credits

Built on [exifr](https://github.com/MikeKovarik/exifr) (metadata reading), [fflate](https://github.com/101arrowz/fflate) (ZIP) and [heic2any](https://github.com/alexcorvi/heic2any) (HEIC decoding), all MIT-licensed.

## License

[MIT](LICENSE)
