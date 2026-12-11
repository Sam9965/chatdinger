#!/bin/sh
set -eu

version="$(node -p "require('./manifest.json').version")"
output="${1:-dist/chat-dinger-${version}.zip}"
output_dir="$(dirname "$output")"

mkdir -p "$output_dir"
rm -f "$output"

if command -v zip >/dev/null 2>&1; then
  zip -q -r "$output" \
    manifest.json \
    shared.js \
    metrics.js \
    i18n.js \
    detector.js \
    diagnostics.js \
    background.js \
    content.js \
    offscreen.html \
    offscreen.js \
    popup.html \
    popup.css \
    popup.js \
    popup-review.js \
    onboarding.html \
    onboarding.css \
    onboarding.js \
    LICENSE \
    PRIVACY.md \
    THIRD_PARTY_NOTICES.md \
    images \
    sounds \
    -x '*/.DS_Store'
else
  python_cmd=""
  for candidate in python3 python; do
    if command -v "$candidate" >/dev/null 2>&1; then
      python_cmd="$candidate"
      break
    fi
  done
  if [ -z "$python_cmd" ]; then
    echo "Neither zip nor Python 3 is available; cannot create $output" >&2
    exit 1
  fi

  "$python_cmd" - "$output" <<'PY'
import sys
import zipfile
from pathlib import Path

output = Path(sys.argv[1])
entries = [
    'manifest.json',
    'shared.js',
    'metrics.js',
    'i18n.js',
    'detector.js',
    'diagnostics.js',
    'background.js',
    'content.js',
    'offscreen.html',
    'offscreen.js',
    'popup.html',
    'popup.css',
    'popup.js',
    'popup-review.js',
    'onboarding.html',
    'onboarding.css',
    'onboarding.js',
    'LICENSE',
    'PRIVACY.md',
    'THIRD_PARTY_NOTICES.md',
    'images',
    'sounds',
]

with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for entry in entries:
        path = Path(entry)
        if path.is_dir():
            children = sorted(
                child for child in path.rglob('*')
                if child.is_file() and child.name != '.DS_Store'
            )
            for child in children:
                archive.write(child, child.as_posix())
        elif path.is_file():
            archive.write(path, entry)
PY
fi

unzip -t "$output"
echo "Created $output"
