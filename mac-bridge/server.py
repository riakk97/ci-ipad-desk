"""FastAPI + WebSocket multi-device companion bridge for ci-ipad-desk (M1 Pro 16GB)."""
from __future__ import annotations

import asyncio
import json
import os
import platform
import socket
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from asr_backends import (
    MLX_QWEN3_AVAILABLE,
    MLX_WHISPER_AVAILABLE,
    BaseAsrBackend,
    create_asr_backend,
)
from audio_capture import SOUNDDEVICE_AVAILABLE, list_input_devices
from session_store import SessionStore
from translator import ContextualTranslator

BASE_DIR = Path(__file__).resolve().parent
WEB_ROOT = BASE_DIR.parent
RECORDINGS_DIR = BASE_DIR / "recordings"

load_dotenv(BASE_DIR / ".env")

app = FastAPI(title="CI 口譯工作台 · M1 Pro 本機伴侶主機")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

store = SessionStore(RECORDINGS_DIR)
translator = ContextualTranslator(max_context=8)


class ConnectionHub:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, payload: dict[str, Any], exclude: WebSocket | None = None) -> None:
        if not self.clients:
            return
        data = json.dumps(payload, ensure_ascii=False)
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            if ws is exclude:
                continue
            try:
                await ws.send_text(data)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.clients.discard(ws)


hub = ConnectionHub()
active_backend: BaseAsrBackend | None = None
active_overrides: dict[str, Any] = {}


def get_lan_ip() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except Exception:
        return "127.0.0.1"


def print_startup_banner(host: str, port: int) -> None:
    lan_ip = get_lan_ip()
    url = f"http://{lan_ip}:{port}/"
    print("\n" + "=" * 60)
    print("  CI 口譯工作台 · M1 Pro 16GB 本機伴侶主機 已啟動")
    print("=" * 60)
    print(f"  本機網址：http://127.0.0.1:{port}/")
    print(f"  iPad／手機區網掃碼直開：{url}")
    print(f"  MLX-Whisper: {'可用' if MLX_WHISPER_AVAILABLE else '未安裝（可用 mock 或 API 轉接）'}")
    print(f"  音訊擷取:    {'可用' if SOUNDDEVICE_AVAILABLE else '未偵測到 PortAudio'}")
    print(f"  預設引擎:    {os.getenv('DEFAULT_ASR_ENGINE', 'mlx-whisper')} / 翻譯: {os.getenv('DEFAULT_TRANSLATOR', 'gemini')}")
    print("  會場防隔離提示：可改用 iPhone 熱點或執行 tailscale serve https / http://127.0.0.1:" + str(port))
    print("-" * 60)
    try:
        import qrcode  # type: ignore

        qr = qrcode.QRCode(border=1)
        qr.add_data(url)
        qr.make(fit=True)
        qr.print_ascii(invert=True)
    except Exception:
        pass
    print("=" * 60 + "\n", flush=True)


async def _handle_final(
    text: str,
    preset_translation: str = "",
    preset_terms: list[dict[str, str]] | None = None,
) -> None:
    clean = (text or "").strip()
    if not clean:
        return

    mode = store.translator or "gemini"
    has_preset = bool(preset_translation) or bool(preset_terms)
    should_call_translator = mode != "off" and not (store.asr_engine == "mock" and has_preset and not active_overrides.get("geminiKey") and not os.getenv("GEMINI_API_KEY"))

    entry = store.add_utterance(
        text=clean,
        translation=preset_translation if not should_call_translator else "",
        ai_terms=(preset_terms or []) if not should_call_translator else [],
        pending=should_call_translator,
    )
    await hub.broadcast({"type": "final", "entry": entry})

    if should_call_translator:
        asyncio.create_task(_run_translation(entry["id"], clean, mode, preset_translation, preset_terms or []))


async def _run_translation(
    entry_id: str,
    text: str,
    mode: str,
    fallback_translation: str,
    fallback_terms: list[dict[str, str]],
) -> None:
    try:
        result = await translator.translate_with_terms(
            text=text,
            lang_dir=store.lang_dir,
            glossary=store.glossary,
            mode=mode,
            overrides=active_overrides,
        )
        terms = result.get("terms") or fallback_terms
        trans = result.get("translation") or fallback_translation
        store.update_utterance_result(entry_id, trans, terms, failed=False)
        await hub.broadcast(
            {
                "type": "translation_update",
                "id": entry_id,
                "translation": trans,
                "aiTerms": terms,
                "failed": False,
            }
        )
    except Exception as exc:
        msg = fallback_translation or f"（譯文／單詞擷取失敗：{exc}）"
        store.update_utterance_result(entry_id, msg, fallback_terms, failed=True)
        await hub.broadcast(
            {
                "type": "translation_update",
                "id": entry_id,
                "translation": msg,
                "aiTerms": fallback_terms,
                "failed": True,
            }
        )


async def _stop_recording() -> None:
    global active_backend
    if active_backend is not None:
        backend = active_backend
        active_backend = None
        await backend.stop()
    store.recording = False
    await hub.broadcast({"type": "recording_state", "recording": False})
    await hub.broadcast({"type": "status", "text": "MBP 已停止收音"})


@app.get("/api/health")
async def api_health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "ci-ipad-desk-bridge",
        "platform": platform.system(),
        "arch": platform.machine(),
        "mlxWhisperAvailable": MLX_WHISPER_AVAILABLE,
        "mlxQwen3Available": MLX_QWEN3_AVAILABLE,
        "sounddeviceAvailable": SOUNDDEVICE_AVAILABLE,
        "recording": store.recording,
        "connectedClients": len(hub.clients),
        "defaults": {
            "asrEngine": os.getenv("DEFAULT_ASR_ENGINE", "mlx-whisper"),
            "translator": os.getenv("DEFAULT_TRANSLATOR", "gemini"),
            "geminiModel": os.getenv("GEMINI_MODEL", "gemini-helium"),
            "geminiThinkingLevel": os.getenv("GEMINI_THINKING_LEVEL", "low"),
            "localLlmModel": os.getenv("LOCAL_LLM_MODEL", "qwen2.5:3b"),
        },
        "envKeysConfigured": {
            "gemini": bool(os.getenv("GEMINI_API_KEY", "").strip()),
            "deepgram": bool(os.getenv("DEEPGRAM_API_KEY", "").strip()),
            "soniox": bool(os.getenv("SONIOX_API_KEY", "").strip()),
        },
    }


@app.get("/api/devices")
async def api_devices() -> dict[str, Any]:
    return {"devices": list_input_devices()}


@app.get("/api/recordings")
async def api_recordings() -> dict[str, Any]:
    return {"recordings": store.list_recordings()}


class LookupRequest(BaseModel):
    word: str
    context: str = ""
    langDir: str = "en-zh"
    translator: str = "gemini"
    geminiKey: str = ""
    geminiModel: str = ""
    geminiThinkingLevel: str = ""


@app.post("/api/lookup-word")
async def api_lookup_word(req: LookupRequest) -> dict[str, Any]:
    overrides = {
        "geminiKey": req.geminiKey,
        "geminiModel": req.geminiModel,
        "geminiThinkingLevel": req.geminiThinkingLevel,
    }
    try:
        res = await translator.lookup_word(
            word=req.word,
            context=req.context,
            lang_dir=req.langDir or store.lang_dir,
            glossary=store.glossary,
            mode=req.translator or store.translator or "gemini",
            overrides=overrides,
        )
        return {"ok": True, **res}
    except Exception as exc:
        return {"ok": False, "src": req.word, "tgt": "", "note": str(exc)}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    global active_backend, active_overrides
    await hub.connect(ws)
    await ws.send_text(json.dumps(store.snapshot(), ensure_ascii=False))

    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue

            cmd = msg.get("type")

            if cmd == "start_recording":
                await _stop_recording()
                store.lang_dir = msg.get("langDir") or store.lang_dir
                store.asr_engine = msg.get("asrEngine") or os.getenv("DEFAULT_ASR_ENGINE", "mlx-whisper")
                store.translator = msg.get("translator") or os.getenv("DEFAULT_TRANSLATOR", "gemini")
                store.device_id = msg.get("deviceId") or None
                if isinstance(msg.get("glossary"), list):
                    store.glossary = msg["glossary"]
                active_overrides = {
                    "geminiKey": msg.get("geminiKey") or "",
                    "geminiModel": msg.get("geminiModel") or "",
                    "geminiThinkingLevel": msg.get("geminiThinkingLevel") or "",
                    "deepgramKey": msg.get("deepgramKey") or "",
                    "deepgramModel": msg.get("deepgramModel") or "",
                    "sonioxKey": msg.get("sonioxKey") or "",
                    "sonioxModel": msg.get("sonioxModel") or "",
                }
                store.start_new_session_files()
                loop = asyncio.get_running_loop()

                async def on_interim(text: str) -> None:
                    await hub.broadcast({"type": "interim", "text": text})

                async def on_status(text: str) -> None:
                    await hub.broadcast({"type": "status", "text": text})

                async def on_error(text: str) -> None:
                    await hub.broadcast({"type": "error", "text": text})
                    await _stop_recording()

                backend = create_asr_backend(
                    store.asr_engine,
                    loop=loop,
                    wav_path=store.recording_wav if store.asr_engine != "mock" else None,
                    device_id=store.device_id,
                    lang_dir=store.lang_dir,
                    glossary=store.glossary,
                    overrides=active_overrides,
                    on_interim=on_interim,
                    on_final=_handle_final,
                    on_status=on_status,
                    on_error=on_error,
                )
                try:
                    await backend.start()
                    active_backend = backend
                    store.recording = True
                    await hub.broadcast(
                        {
                            "type": "recording_state",
                            "recording": True,
                            "asrEngine": store.asr_engine,
                            "recordingWav": store.recording_wav.name if store.recording_wav else "",
                        }
                    )
                except Exception as exc:
                    store.recording = False
                    await hub.broadcast({"type": "error", "text": str(exc)})
                    await hub.broadcast({"type": "recording_state", "recording": False})

            elif cmd == "stop_recording":
                await _stop_recording()

            elif cmd == "bookmark":
                bm = store.add_bookmark()
                await hub.broadcast({"type": "bookmark", "entry": bm, "segmentNumber": store.segment_number})

            elif cmd == "clear_transcript":
                store.clear()
                translator.reset_context()
                await hub.broadcast({"type": "clear_transcript"})

            elif cmd == "sync_glossary":
                if isinstance(msg.get("glossary"), list):
                    store.glossary = msg["glossary"]
                    await hub.broadcast({"type": "glossary_sync", "glossary": store.glossary}, exclude=ws)

            elif cmd == "sync_slide":
                page = int(msg.get("page") or 1)
                store.current_page = page
                await hub.broadcast({"type": "slide_page", "page": page}, exclude=ws)

            elif cmd == "lookup_word":
                word = str(msg.get("word") or "").strip()
                context = str(msg.get("context") or "").strip()
                if word:
                    try:
                        res = await translator.lookup_word(
                            word=word,
                            context=context,
                            lang_dir=msg.get("langDir") or store.lang_dir,
                            glossary=store.glossary,
                            mode=store.translator or "gemini",
                            overrides={
                                "geminiKey": msg.get("geminiKey") or active_overrides.get("geminiKey") or "",
                                "geminiModel": msg.get("geminiModel") or active_overrides.get("geminiModel") or "",
                                "geminiThinkingLevel": msg.get("geminiThinkingLevel") or active_overrides.get("geminiThinkingLevel") or "",
                            },
                        )
                        if res.get("tgt"):
                            store.ingest_ai_terms([{"src": res["src"], "tgt": res["tgt"]}])
                        await hub.broadcast({"type": "word_lookup", "ok": True, **res})
                    except Exception as exc:
                        await ws.send_text(
                            json.dumps({"type": "word_lookup", "ok": False, "src": word, "tgt": "", "note": str(exc)}, ensure_ascii=False)
                        )
    except WebSocketDisconnect:
        pass
    finally:
        hub.disconnect(ws)


# Serve ci-ipad-desk PWA static files at the same origin to avoid iOS Mixed Content blocks
app.mount("/", StaticFiles(directory=str(WEB_ROOT), html=True), name="static")


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("BRIDGE_HOST", "0.0.0.0")
    port = int(os.getenv("BRIDGE_PORT", "8787"))
    print_startup_banner(host, port)
    uvicorn.run(app, host=host, port=port, log_level="info")
