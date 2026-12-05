"""Independent check with Pillow: stripped files decode to the SAME pixels and carry no metadata.

Run after `node --test` (which writes test/out/): python3 test/verify_decode.py
"""
import sys
from pathlib import Path
from PIL import Image, ImageChops

HERE = Path(__file__).parent
failures = 0
for src in sorted((HERE / "fixtures").glob("*")):
    if src.suffix not in {".jpg", ".png", ".webp"}:
        continue
    out = HERE / "out" / src.name
    a, b = Image.open(src), Image.open(out)
    a.load(); b.load()
    same = a.size == b.size and a.mode == b.mode and ImageChops.difference(a.convert("RGBA"), b.convert("RGBA")).getbbox() is None
    exif = b.getexif()
    leftover = {k: v for k, v in exif.items() if k != 0x0112}  # only Orientation may remain
    gps = exif.get_ifd(0x8825)
    text = {k for k in b.info if k not in {"jfif", "jfif_version", "jfif_unit", "jfif_density", "dpi", "icc_profile", "exif", "loop", "background", "duration", "timestamp", "progressive", "progression", "adobe", "adobe_transform"}}
    if "exif" in b.info and leftover:
        text.add("exif")
    ok = same and not leftover and not gps and not text
    failures += not ok
    print(f"{'OK ' if ok else 'FAIL'} {src.name:18} pixels_identical={same} exif_left={dict(leftover)} gps={bool(gps)} extra_info={sorted(text)} size {src.stat().st_size}->{out.stat().st_size}")
sys.exit(1 if failures else 0)
