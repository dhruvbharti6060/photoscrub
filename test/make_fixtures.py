"""Generate test photos full of metadata (GPS, camera, owner, comments, XMP, ICC).

Run: python3 test/make_fixtures.py   (needs Pillow >= 11)
"""
from pathlib import Path
from PIL import Image, ImageCms, PngImagePlugin

OUT = Path(__file__).parent / "fixtures"
OUT.mkdir(exist_ok=True)

XMP = (b'<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">'
       b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description '
       b'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Jane Secret</dc:creator>'
       b'</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>')
ICC = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()


def picture(w=64, h=48):
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y in range(h):
        for x in range(w):
            px[x, y] = (x * 4 % 256, y * 5 % 256, (x * y) % 256)
    return img


def exif(orientation=1):
    e = Image.Exif()
    e[0x010F] = "SecretCam"  # Make
    e[0x0110] = "Model X-1000"  # Model
    e[0x0131] = "PhoneOS 17.2"  # Software
    e[0x013B] = "Jane Secret"  # Artist
    e[0x0132] = "2024:06:01 18:30:00"  # DateTime
    e[0x0112] = orientation
    gps = {
        1: "N", 2: (40.0, 41.0, 21.12),  # 40.6892 N (Statue of Liberty)
        3: "W", 4: (74.0, 2.0, 40.2),
    }
    e[0x8825] = gps
    return e.tobytes()


img = picture()
img.save(OUT / "gps.jpg", quality=90, exif=exif(), comment=b"shot at home", icc_profile=ICC, xmp=XMP)
img.save(OUT / "rotated.jpg", quality=90, exif=exif(orientation=6))
img.save(OUT / "progressive.jpg", quality=85, progressive=True, exif=exif(), xmp=XMP)
img.save(OUT / "clean.jpg", quality=90)

info = PngImagePlugin.PngInfo()
info.add_text("Author", "Jane Secret")
info.add_text("Location", "40.6892,-74.0445", zip=True)
info.add_itxt("XML:com.adobe.xmp", XMP.decode(), zip=False)
img.save(OUT / "meta.png", pnginfo=info, exif=exif(), icc_profile=ICC)

img.save(OUT / "meta.webp", quality=90, exif=exif(), xmp=XMP, icc_profile=ICC)
img.save(OUT / "lossless.webp", lossless=True, exif=exif())
print("fixtures written to", OUT)
