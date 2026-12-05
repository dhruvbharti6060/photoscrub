"""End-to-end test in real Chrome: drop photos in, check what's shown, download results, verify with Pillow.

Run: python3 test/e2e.py   (needs: pip install playwright pillow pillow-heif; Chrome at $CHROME or /usr/bin/google-chrome)
"""
import asyncio, base64, functools, http.server, io, os, sys, threading
from pathlib import Path
from playwright.async_api import async_playwright
from PIL import Image
from pillow_heif import register_heif_opener
register_heif_opener()

ROOT = Path(__file__).resolve().parents[1]
FIX = ROOT / "test" / "fixtures"
HEIC = ROOT / "test" / "out" / "phone.heic"
HEIC.parent.mkdir(exist_ok=True)
src = Image.open(FIX / "gps.jpg")
src.save(HEIC, exif=src.getexif().tobytes(), quality=90)
FILES = [str(FIX / f) for f in ["gps.jpg", "rotated.jpg", "meta.png", "meta.webp", "clean.jpg"]] + [str(HEIC)]

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

handler = functools.partial(Quiet, directory=str(ROOT))
server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f"http://127.0.0.1:{server.server_address[1]}"

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
        page = await b.new_page(viewport={"width": 1100, "height": 900})
        logs, reqs = [], []
        page.on("console", lambda m: logs.append(f"{m.type}: {m.text}"))
        page.on("pageerror", lambda e: logs.append(f"pageerror: {e}"))
        page.on("request", lambda r: reqs.append(r.url))
        await page.goto(BASE + "/")
        await page.set_input_files("#file", FILES)
        for _ in range(240):
            n = await page.evaluate("() => document.querySelectorAll('.status.ok, .status.err').length")
            if n == 6: break
            await asyncio.sleep(0.25)
        else:
            print("TIMEOUT", await page.evaluate("() => [...document.querySelectorAll('.status')].map(s => s.textContent)"))
        rows = await page.eval_on_selector_all(".item", """els => els.map(e => ({
            name: e.querySelector('.name').textContent,
            chips: [...e.querySelectorAll('.chip')].map(c => c.textContent),
            status: e.querySelector('.status').textContent,
            href: e.querySelector('.dl').href, out: e.querySelector('.dl').download }))""")
        print(await page.text_content("#summary"))
        bad = 0
        for r in rows:
            data = await page.evaluate("async (u) => { const b = new Uint8Array(await (await fetch(u)).arrayBuffer()); let s=''; for (const x of b) s += String.fromCharCode(x); return btoa(s); }", r["href"])
            raw = base64.b64decode(data)
            im = Image.open(io.BytesIO(raw)); im.load()
            ex = im.getexif()
            left = {k: v for k, v in ex.items() if k != 0x0112}
            secrets = [s for s in [b"SecretCam", b"Jane Secret", b"Model X-1000", b"xmpmeta"] if s in raw]
            shows_loc = any(c.startswith("📍") for c in r["chips"])
            expect_loc = r["name"] != "clean.jpg"
            ok = not left and not ex.get_ifd(0x8825) and not secrets and shows_loc == expect_loc
            bad += not ok
            print(("PASS" if ok else "FAIL"), r["name"], "->", r["out"], im.format, im.size, "orient", ex.get(0x0112))
            print("   chips:", r["chips"])
            print("   status:", r["status"])
        external = [u for u in reqs if not u.startswith((BASE, "blob:", "data:"))]
        print("external requests:", external)
        print("console:", [l for l in logs if "error" in l.lower() or "violat" in l.lower()][:10])
        await b.close()
        sys.exit(1 if bad or external else 0)

asyncio.run(main())
