#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

PYTHON_BIN="${PYTHON_BIN:-python3}"
if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "找不到 python3，請先安裝 Python 3.10+（建議：brew install python）"
  exit 1
fi

echo "==> 建立虛擬環境 .venv ..."
if [ ! -d ".venv" ]; then
  "$PYTHON_BIN" -m venv .venv
fi

source .venv/bin/activate
pip install --upgrade pip >/dev/null

echo "==> 安裝核心相依套件 ..."
pip install -r requirements.txt

OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"
if [ "$OS_NAME" = "Darwin" ] && [ "$ARCH_NAME" = "arm64" ]; then
  echo "==> 偵測到 Apple Silicon ($ARCH_NAME)，安裝 M1 Pro MLX 加速套件 (mlx-whisper) ..."
  pip install -r requirements-mlx.txt
else
  echo "==> 目前環境為 $OS_NAME / $ARCH_NAME，略過 MLX（仍可用 mock / Deepgram / Soniox 模式）。"
fi

if [ ! -f ".env" ]; then
  cp .env.example .env
  echo "==> 已建立 .env（可填入 GEMINI_API_KEY 或留空由 iPad 設定視窗同步）。"
fi

echo ""
echo "✅ 安裝完成！接下來執行 ./start.sh 並用 iPad / iPhone 掃碼即可連線。"
