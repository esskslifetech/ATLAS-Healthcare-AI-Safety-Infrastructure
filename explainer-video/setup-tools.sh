#!/usr/bin/env bash
# One-time video toolchain: static ffmpeg (libx264/aac/drawtext/zoompan) plus the
# Caveat chalk handwriting font, installed to /home/user/video-tools.
#
# NOTE: /home/user/video-tools is OUTSIDE the repo and is NOT preserved between
# Arena sessions. Run this script first in any session that needs to render.
set -e
mkdir -p /home/user/video-tools/bin /home/user/video-tools/fonts /home/user/video-tools/pkg
cd /home/user/video-tools/pkg
npm config set strict-ssl false >/dev/null 2>&1
npm install --silent @ffmpeg-installer/linux-x64 @fontsource/caveat --no-audit --no-fund >/dev/null 2>&1
cp -f node_modules/@ffmpeg-installer/linux-x64/ffmpeg /home/user/video-tools/bin/ffmpeg
chmod +x /home/user/video-tools/bin/ffmpeg
pip3 install --break-system-packages --quiet fonttools brotli >/dev/null 2>&1
python3 - <<'PY'
from fontTools.ttLib import TTFont
import glob, os
for s in sorted(glob.glob('/home/user/video-tools/pkg/node_modules/@fontsource/caveat/files/*.woff2')):
    n = os.path.basename(s)
    for w, tag in (('400', 'Regular'), ('600', 'SemiBold'), ('700', 'Bold')):
        if f'latin-{w}' in n:
            f = TTFont(s)
            f.flavor = None
            f.save(f'/home/user/video-tools/fonts/Caveat-{tag}.ttf')
PY
/home/user/video-tools/bin/ffmpeg -version | head -1
echo "toolchain ready: /home/user/video-tools/bin/ffmpeg + fonts/Caveat-*.ttf"
