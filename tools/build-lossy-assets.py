"""Writes the lossy download copies of the built-in art and sound effects into assets/atlas-lossy.

The web editor downloads these by default to build the default pack and turns them back into
PNG and WAV in the browser; the lossless originals in assets/atlas stay for pixel-exact work.
PNGs become AVIF (quality 70, 4:4:4 chroma), WAVs become Ogg Opus. manifest.json records each
source's SHA-256, so tools/build-html.mjs can tell when a copy is stale.

Needs Pillow with AVIF support and soundfile (libsndfile with Opus):
    python -m pip install pillow soundfile
    python tools/build-lossy-assets.py
"""
import hashlib
import io
import json
import os
import sys

import soundfile
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, 'assets', 'atlas')
TARGET = os.path.join(ROOT, 'assets', 'atlas-lossy')
MANIFEST = os.path.join(TARGET, 'manifest.json')


def encode_png(path):
    image = Image.open(path).convert('RGBA')
    out = io.BytesIO()
    image.save(out, format='AVIF', quality=70, subsampling='4:4:4', speed=4)
    back = Image.open(io.BytesIO(out.getvalue()))
    if back.size != image.size:
        sys.exit(f'{path}: AVIF changed the size')
    return out.getvalue()


def encode_wav(path):
    data, rate = soundfile.read(path, dtype='int16')
    if rate != 48000:
        sys.exit(f'{path}: Opus needs 48 kHz, got {rate}')
    out = io.BytesIO()
    soundfile.write(out, data, rate, format='OGG', subtype='OPUS', compression_level=0.7)
    return out.getvalue()


def main():
    try:
        with open(MANIFEST, encoding='utf-8') as f:
            manifest = json.load(f)
    except FileNotFoundError:
        manifest = {}
    sources = {}
    for folder, _, names in os.walk(SOURCE):
        for name in names:
            if name.endswith(('.png', '.wav')):
                path = os.path.join(folder, name)
                sources[os.path.relpath(path, SOURCE).replace(os.sep, '/')] = path
    result = {}
    for key in sorted(sources):
        path = sources[key]
        with open(path, 'rb') as f:
            digest = hashlib.sha256(f.read()).hexdigest()
        target = os.path.join(TARGET, *(key[:-4] + ('.avif' if key.endswith('.png') else '.opus')).split('/'))
        if manifest.get(key) != digest or not os.path.exists(target):
            data = encode_png(path) if key.endswith('.png') else encode_wav(path)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, 'wb') as f:
                f.write(data)
            print(f'{len(data):>9}  {key}')
        result[key] = digest
    with open(MANIFEST, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(result, f, indent=2, sort_keys=True)
        f.write('\n')


if __name__ == '__main__':
    main()
