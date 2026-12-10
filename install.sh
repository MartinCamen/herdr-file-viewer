#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
target="$HOME/.config/herdr-app/mods/file-viewer"
mkdir -p "$target"
rsync -a --delete --exclude .git --exclude .gitignore --exclude .superpowers --exclude docs \
  --exclude '*.test.js' --exclude package.json --exclude install.sh --exclude README.md \
  --exclude gpui-kit.d.ts --exclude jsconfig.json ./ "$target/"
herdr-app check "$target"
