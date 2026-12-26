# M1 Pro 16GB 本機伴侶主機（`mac-bridge`）

當你的 **M1 Pro MacBook Pro (16GB)** 與 iPad／手機在同一個空間時，可以把所有「收音、語音辨識、單詞與上下文翻譯、全程錄音備份」交給 MBP，iPad 與手機只負責當超省電的無線手持控台（**免開麥克風、不怕 Safari 斷線、可雙機同時同步看單詞與書籤**）。

---

## 3 步驟快速啟動

```bash
cd mac-bridge
chmod +x setup.sh start.sh
./setup.sh     # 僅首次：建立 .venv 並安裝 MLX-Whisper (M1 Pro 原生加速)
./start.sh     # 啟動主機並在終端機印出 iPad / iPhone 掃碼用 QR Code
```

1. 確認 iPad / 手機與 MBP 連在同一個 Wi-Fi（或直接連 **iPhone 個人熱點** 最穩，可避開飯店 AP 隔離）。
2. 用 iPad / 手機相機掃描終端機印出的 **QR Code**，即可直接開啟 `http://<MBP-IP>:8787/`（同源直連，完全避開 iOS Mixed Content 阻擋）。
3. 網頁會**自動偵測並顯示 `MBP 已連線`**！點「開始收音」就能遙控 MBP 麥克風，並在 iPad／手機上即時看到 **AI 單詞卡**、數字安全網、參考譯文與自動追稿翻頁。

> **免設定快測**：還沒下載 MLX 模型或沒填金鑰前，可直接到網頁右上角「設定」→ MBP 語音引擎選 **`mock`（模擬演講）** → 按「開始收音」，立刻驗證 iPad＋手機多裝置同步與 AI 單詞卡！

---

## M1 Pro 16GB 推薦配置

| 項目 | 建議設定 | 記憶體佔用 |
| :--- | :--- | :---: |
| **日常最強（推薦）** | `mlx-whisper`（`whisper-large-v3-turbo`）＋ 雲端 `gemini-helium`（`low`） | **~2.5 GB** |
| **中英混講進階** | `mlx-qwen3-asr`（`Qwen3-ASR-1.7B-bf16`，需於 `requirements-mlx.txt` 取消註解）＋ `gemini-helium` | **~3.2 GB** |
| **100% 離線保密場** | `mlx-whisper` ＋ Ollama `qwen2.5:3b`（`DEFAULT_TRANSLATOR=local-llm`） | **~5.5 GB** |

---

## 進階實用技巧

- **抓取 Zoom / Teams 線上講者純淨音訊**：安裝免費的 [BlackHole 2ch](https://existential.audio/blackhole/) 並設定多輸出裝置後，於 iPad「設定 → MBP 音訊輸入裝置」選取 `BlackHole 2ch` 即可零回音直抓音訊。
- **自動錄音與文字備份**：每次收音自動存檔至 `mac-bridge/recordings/`（`.wav` 無損音檔 ＋ `.jsonl` ＋ `.txt` 含單詞卡與書籤），已加入 `.gitignore` 絕不上傳 GitHub。
- **跨網段／會場防隔離（HTTPS）**：若雙方都安裝免費的 **Tailscale**，執行：
  ```bash
  tailscale serve https / http://127.0.0.1:8787
  ```
  即可取得正式 `https://*.ts.net` 網址，直接填進 GitHub Pages 版的設定視窗就能安全 `wss://` 連線！
