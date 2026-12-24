#!/bin/bash
set -eu
app="$HOME/Applications/MDTeX.app/Contents"
if [ ! -x "$app/MacOS/MDTeX" ]; then
  echo '请先安装 MDTeX 到 ~/Applications。'
  exit 1
fi
cd "$HOME"
ELECTRON_RUN_AS_NODE=1 "$app/MacOS/MDTeX" "$app/Resources/app/electron/checkCli.cjs"
