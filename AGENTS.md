# photoscrub

Static, client-side web app (no build step, no backend) that shows and removes photo metadata.

## Layout

- `index.html`, `style.css`: the page; the Content-Security-Policy meta tag is the privacy guarantee, keep `connect-src` and `img-src` locked to `'self'`
- `src/strip.js`: lossless metadata removal for JPEG/PNG/WebP, pure functions, runs in Node and browsers
- `src/app.js`: UI, metadata display (exifr), re-encoding via canvas, HEIC via heic2any, ZIP via fflate
- `vendor/`: pinned copies of exifr 7.1.3, fflate 0.8.3, heic2any 0.0.4 (no CDN, so no third-party requests)
- `sw.js`: offline cache; bump `VERSION` whenever a cached file changes
- `test/`: `strip.test.js` (node:test), `verify_decode.py` (Pillow pixel check), `e2e.py` (Playwright in Chrome)

## Working on it

- Run `npm test` and `python3 test/e2e.py` before committing.
- Preview locally with `python3 -m http.server` and open http://localhost:8000.
- Never add analytics, fonts or scripts from other origins.
