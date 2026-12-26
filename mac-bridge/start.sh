#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -d ".venv" ]; then
  echo "尚未執行安裝，請先執行：./setup.sh"
  exit 1
fi

source .venv/bin/activate
echo "提示：首次於 macOS 收音時，系統會詢問終端機的「麥克風」權限，請點擊「允許」。"
exec python server.py
