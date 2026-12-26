"""ASR Backends for mac-bridge: MLX Whisper (M1 Pro default), Qwen3-ASR, Deepgram, Soniox, Mock."""
from __future__ import annotations

import asyncio
import importlib.util
import json
import os
from pathlib import Path
from typing import Any, Awaitable, Callable
from urllib.parse import urlencode

import numpy as np
import websockets

from audio_capture import SAMPLE_RATE, AudioRecorder, EnergyVadBuffer

MLX_WHISPER_AVAILABLE = importlib.util.find_spec("mlx_whisper") is not None
MLX_QWEN3_AVAILABLE = importlib.util.find_spec("mlx_qwen3_asr") is not None

LANG_TO_WHISPER = {
    "en-zh": "en",
    "zh-en": "zh",
    "fr-zh": "fr",
    "ko-zh": "ko",
}

MOCK_STEPS = [
    {
        "interim": "Good morning everyone, our total CapEx reaches USD 4.8 billion…",
        "text": "Good morning everyone, for fiscal year 2026 our total CapEx reaches USD 4.8 billion, up 32.5% YoY, strengthening EUV lithography and supply chain resilience before 2026 Q4.",
        "translation": "各位早安，2026 會計年度總資本支出達 48 億美元，年增 32.5%，於 2026 年第四季前強化極紫外光微影與供應鏈韌性。",
        "aiTerms": [
            {"src": "fiscal year", "tgt": "會計年度"},
            {"src": "YoY", "tgt": "年增率"},
            {"src": "strengthening", "tgt": "強化"},
        ],
    },
    {
        "interim": "Turning to operational execution, CoWoS output reached 12,500 wafers/month…",
        "text": "Turning to slide two, our CoWoS capacity has scaled to 12,500 wafers/month, and our 2nm node pilot line hit a 94.2% yield rate backed by NT$ 38.6 billion in local investment.",
        "translation": "請看第二頁，先進封裝 CoWoS 產能已擴至每月 12,500 片晶圓，2奈米製程節點試產線良率達 94.2%，本地投資新台幣 386 億元。",
        "aiTerms": [
            {"src": "pilot line", "tgt": "試產線"},
            {"src": "wafers/month", "tgt": "片晶圓／月"},
            {"src": "scaled to", "tgt": "擴增至"},
        ],
    },
    {
        "interim": "For European CBAM compliance, we target 45% lower Scope 3 emissions…",
        "text": "To meet European CBAM standards, we aim to cut Scope 3 emissions by 45% by 2030 using our €850 million green fund and 1.2 GW of renewable PPA contracts.",
        "translation": "為符合歐盟碳邊境調整機制標準，目標 2030 年前減少 45% 範疇三排放，投入 8.5 億歐元綠色基金並簽署 1.2 GW 再生能源購電協議。",
        "aiTerms": [
            {"src": "compliance", "tgt": "合規"},
            {"src": "green fund", "tgt": "綠色基金"},
            {"src": "renewable", "tgt": "再生能源"},
        ],
    },
    {
        "interim": "Before I jump back to the charts, let me tell a quick personal anecdote…",
        "text": "Before I jump back to the charts, let me tell a quick personal joke about getting stuck in rain outside a Taipei coffee shop looking for an umbrella and dumplings.",
        "translation": "回到圖表前，先分享我昨天在台北咖啡廳外躲雨找傘順便買水餃的小插曲。",
        "aiTerms": [
            {"src": "stuck in rain", "tgt": "被困在雨中"},
            {"src": "dumplings", "tgt": "水餃"},
        ],
    },
    {
        "interim": "Looking ahead to 2027, 18.4% CAGR and sovereign AI demand…",
        "text": "Looking ahead to 2027, forecasts show an 18.4% CAGR through 2030. We are scaling edge inference output by 3.2x for sovereign AI ahead of March 15, 2027.",
        "translation": "展望 2027 年，市場預估到 2030 年年複合成長率達 18.4%。將在 2027 年 3 月 15 日前把主權 AI 邊緣推論產能擴至 3.2 倍。",
        "aiTerms": [
            {"src": "forecasts", "tgt": "預測"},
            {"src": "scaling output", "tgt": "擴充產出"},
        ],
    },
]

OnInterim = Callable[[str], Awaitable[None]]
OnFinal = Callable[[str, str, list[dict[str, str]]], Awaitable[None]]
OnStatus = Callable[[str], Awaitable[None]]
OnError = Callable[[str], Awaitable[None]]


class BaseAsrBackend:
    def __init__(
        self,
        *,
        on_interim: OnInterim,
        on_final: OnFinal,
        on_status: OnStatus,
        on_error: OnError,
    ) -> None:
        self.on_interim = on_interim
        self.on_final = on_final
        self.on_status = on_status
        self.on_error = on_error
        self._running = False
        self._task: asyncio.Task[None] | None = None

    async def start(self) -> None:
        self._running = True

    async def stop(self) -> None:
        self._running = False
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None


class MockBridgeBackend(BaseAsrBackend):
    """Streams realistic 5-step demo from MBP over WebSocket with instant AI word cards."""

    async def start(self) -> None:
        await super().start()
        await self.on_status("MBP 模擬演講中（含單詞卡與脫稿演示）")
        self._task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        try:
            for step in MOCK_STEPS:
                if not self._running:
                    break
                await self.on_interim(step["interim"])
                await asyncio.sleep(0.9)
                if not self._running:
                    break
                await self.on_interim("")
                await self.on_final(step["text"], step["translation"], step["aiTerms"])
                await asyncio.sleep(1.3)
        except asyncio.CancelledError:
            return


class MlxWhisperBackend(BaseAsrBackend):
    """Runs Whisper Large-v3-Turbo natively on Apple Silicon M1 Pro via MLX."""

    def __init__(
        self,
        *,
        recorder: AudioRecorder,
        lang_dir: str,
        glossary: list[dict[str, str]],
        model_name: str,
        **callbacks: Any,
    ) -> None:
        super().__init__(**callbacks)
        self.recorder = recorder
        self.lang_dir = lang_dir
        self.glossary = glossary
        self.model_name = model_name
        self.vad = EnergyVadBuffer(
            rms_threshold=float(os.getenv("VAD_RMS_THRESHOLD", "0.012")),
            silence_sec=float(os.getenv("VAD_SILENCE_SEC", "0.55")),
            max_utterance_sec=float(os.getenv("VAD_MAX_UTTERANCE_SEC", "8.0")),
        )

    def _build_initial_prompt(self) -> str:
        terms = [g.get("source", "").strip() for g in self.glossary[:40] if g.get("source")]
        if not terms:
            return ""
        return "Key terms: " + ", ".join(terms)

    def _transcribe_sync(self, audio_f32: np.ndarray) -> str:
        import mlx_whisper  # type: ignore

        lang = LANG_TO_WHISPER.get(self.lang_dir, "en")
        result = mlx_whisper.transcribe(
            audio_f32,
            path_or_hf_repo=self.model_name,
            language=lang,
            initial_prompt=self._build_initial_prompt(),
            condition_on_previous_text=False,
            fp16=True,
        )
        return str(result.get("text", "")).strip()

    async def start(self) -> None:
        if not MLX_WHISPER_AVAILABLE:
            raise RuntimeError("尚未安裝 mlx-whisper（請在 M1 Pro 執行 ./setup.sh）")
        await super().start()
        self.recorder.start()
        await self.on_status(f"M1 Pro 本地 MLX-Whisper 收音中（{self.model_name.split('/')[-1]}）")
        self._task = asyncio.create_task(self._loop())

    async def _loop(self) -> None:
        interim_busy = False
        try:
            while self._running:
                pcm = await self.recorder.queue.get()
                interim_audio, final_audio = self.vad.push(pcm)

                if final_audio is not None:
                    text = await asyncio.to_thread(self._transcribe_sync, final_audio)
                    await self.on_interim("")
                    if text:
                        await self.on_final(text, "", [])
                elif interim_audio is not None and not interim_busy:
                    interim_busy = True
                    try:
                        text = await asyncio.to_thread(self._transcribe_sync, interim_audio)
                        if text and self._running:
                            await self.on_interim(text)
                    finally:
                        interim_busy = False
        except asyncio.CancelledError:
            leftover = self.vad.flush()
            if leftover is not None:
                try:
                    txt = await asyncio.to_thread(self._transcribe_sync, leftover)
                    if txt:
                        await self.on_final(txt, "", [])
                except Exception:
                    pass
        except Exception as exc:
            await self.on_error(f"MLX-Whisper 辨識錯誤：{exc}")
        finally:
            self.recorder.stop()


class MlxQwen3AsrBackend(BaseAsrBackend):
    """Optional Qwen3-ASR 1.7B MLX backend (outstanding for Chinese & code-switching)."""

    def __init__(
        self,
        *,
        recorder: AudioRecorder,
        lang_dir: str,
        model_name: str,
        **callbacks: Any,
    ) -> None:
        super().__init__(**callbacks)
        self.recorder = recorder
        self.lang_dir = lang_dir
        self.model_name = model_name
        self.vad = EnergyVadBuffer(
            rms_threshold=float(os.getenv("VAD_RMS_THRESHOLD", "0.012")),
            silence_sec=float(os.getenv("VAD_SILENCE_SEC", "0.55")),
            max_utterance_sec=float(os.getenv("VAD_MAX_UTTERANCE_SEC", "8.0")),
        )

    def _transcribe_sync(self, audio_f32: np.ndarray) -> str:
        import mlx_qwen3_asr  # type: ignore

        if hasattr(mlx_qwen3_asr, "transcribe"):
            res = mlx_qwen3_asr.transcribe(audio_f32, model=self.model_name)
            return str(res.get("text", res) if isinstance(res, dict) else res).strip()
        raise RuntimeError("mlx_qwen3_asr 版本 API 不符，請先使用 mlx-whisper")

    async def start(self) -> None:
        if not MLX_QWEN3_AVAILABLE:
            raise RuntimeError(
                "尚未安裝 mlx-qwen3-asr（可在 requirements-mlx.txt 取消註解並執行 ./setup.sh，或先改用 mlx-whisper）"
            )
        await super().start()
        self.recorder.start()
        await self.on_status(f"M1 Pro 本地 Qwen3-ASR 收音中")
        self._task = asyncio.create_task(self._loop())

    async def _loop(self) -> None:
        try:
            while self._running:
                pcm = await self.recorder.queue.get()
                _, final_audio = self.vad.push(pcm)
                if final_audio is not None:
                    text = await asyncio.to_thread(self._transcribe_sync, final_audio)
                    await self.on_interim("")
                    if text:
                        await self.on_final(text, "", [])
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            await self.on_error(f"Qwen3-ASR 錯誤：{exc}")
        finally:
            self.recorder.stop()


class DeepgramRelayBackend(BaseAsrBackend):
    """Streams MBP 16kHz PCM audio to Deepgram Nova-3 WebSocket."""

    def __init__(
        self,
        *,
        recorder: AudioRecorder,
        api_key: str,
        model: str,
        lang_dir: str,
        **callbacks: Any,
    ) -> None:
        super().__init__(**callbacks)
        self.recorder = recorder
        self.api_key = api_key
        self.model = model
        self.lang_dir = lang_dir

    async def start(self) -> None:
        if not self.api_key:
            raise RuntimeError("未設定 Deepgram API Key")
        await super().start()
        self.recorder.start()
        self._task = asyncio.create_task(self._loop())

    async def _loop(self) -> None:
        dg_lang = {"en-zh": "en", "zh-en": "zh-TW", "fr-zh": "fr", "ko-zh": "ko"}.get(self.lang_dir, "en")
        qs = urlencode(
            {
                "model": self.model or "nova-3",
                "language": dg_lang,
                "encoding": "linear16",
                "sample_rate": str(SAMPLE_RATE),
                "channels": "1",
                "interim_results": "true",
                "punctuate": "true",
                "smart_format": "true",
                "endpointing": "250",
            }
        )
        url = f"wss://api.deepgram.com/v1/listen?{qs}"
        try:
            async with websockets.connect(url, subprotocols=["token", self.api_key]) as ws:
                await self.on_status(f"MBP 轉接 Deepgram ({self.model}) 收音中")

                async def sender() -> None:
                    while self._running:
                        pcm = await self.recorder.queue.get()
                        await ws.send(pcm)

                async def receiver() -> None:
                    async for raw in ws:
                        msg = json.loads(raw)
                        alt = (msg.get("channel", {}).get("alternatives") or [{}])[0]
                        text = str(alt.get("transcript") or "").strip()
                        if not text:
                            continue
                        if msg.get("is_final"):
                            await self.on_interim("")
                            await self.on_final(text, "", [])
                        else:
                            await self.on_interim(text)

                await asyncio.gather(sender(), receiver())
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            await self.on_error(f"MBP Deepgram 轉接中斷：{exc}")
        finally:
            self.recorder.stop()


class SonioxRelayBackend(BaseAsrBackend):
    """Streams MBP 16kHz PCM audio to Soniox WebSocket."""

    def __init__(
        self,
        *,
        recorder: AudioRecorder,
        api_key: str,
        model: str,
        lang_dir: str,
        **callbacks: Any,
    ) -> None:
        super().__init__(**callbacks)
        self.recorder = recorder
        self.api_key = api_key
        self.model = model
        self.lang_dir = lang_dir

    async def start(self) -> None:
        if not self.api_key:
            raise RuntimeError("未設定 Soniox API Key")
        await super().start()
        self.recorder.start()
        self._task = asyncio.create_task(self._loop())

    async def _loop(self) -> None:
        hint = {"en-zh": "en", "zh-en": "zh", "fr-zh": "fr", "ko-zh": "ko"}.get(self.lang_dir, "en")
        buf = ""
        try:
            async with websockets.connect("wss://stt-rt.soniox.com/transcribe-websocket") as ws:
                await ws.send(
                    json.dumps(
                        {
                            "api_key": self.api_key,
                            "model": self.model or "stt-rt-preview",
                            "audio_format": "pcm_s16le",
                            "sample_rate": SAMPLE_RATE,
                            "num_channels": 1,
                            "language_hints": [hint],
                            "enable_endpoint_detection": True,
                        }
                    )
                )
                await self.on_status(f"MBP 轉接 Soniox ({self.model}) 收音中")

                async def sender() -> None:
                    while self._running:
                        pcm = await self.recorder.queue.get()
                        await ws.send(pcm)

                async def receiver() -> None:
                    nonlocal buf
                    async for raw in ws:
                        msg = json.loads(raw)
                        if msg.get("error_message"):
                            await self.on_error(f"Soniox 錯誤：{msg['error_message']}")
                            break
                        interim = ""
                        flush = False
                        for tok in msg.get("tokens") or []:
                            if tok.get("text") == "<end>":
                                flush = True
                                continue
                            if tok.get("is_final"):
                                buf += str(tok.get("text") or "")
                            else:
                                interim += str(tok.get("text") or "")
                        if flush and buf.strip():
                            await self.on_final(buf.strip(), "", [])
                            buf = ""
                        await self.on_interim((buf + interim).strip())

                await asyncio.gather(sender(), receiver())
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            await self.on_error(f"MBP Soniox 轉接中斷：{exc}")
        finally:
            self.recorder.stop()


def create_asr_backend(
    engine: str,
    *,
    loop: asyncio.AbstractEventLoop,
    wav_path: Path | None,
    device_id: str | None,
    lang_dir: str,
    glossary: list[dict[str, str]],
    overrides: dict[str, Any],
    on_interim: OnInterim,
    on_final: OnFinal,
    on_status: OnStatus,
    on_error: OnError,
) -> BaseAsrBackend:
    callbacks = dict(
        on_interim=on_interim,
        on_final=on_final,
        on_status=on_status,
        on_error=on_error,
    )
    if engine == "mock":
        return MockBridgeBackend(**callbacks)

    recorder = AudioRecorder(loop=loop, wav_path=wav_path, device_id=device_id)
    if engine == "mlx-qwen3-asr":
        return MlxQwen3AsrBackend(
            recorder=recorder,
            lang_dir=lang_dir,
            model_name=os.getenv("MLX_QWEN3_MODEL", "mlx-community/Qwen3-ASR-1.7B-bf16"),
            **callbacks,
        )
    if engine == "deepgram":
        return DeepgramRelayBackend(
            recorder=recorder,
            api_key=(overrides.get("deepgramKey") or os.getenv("DEEPGRAM_API_KEY") or "").strip(),
            model=(overrides.get("deepgramModel") or os.getenv("DEEPGRAM_MODEL") or "nova-3").strip(),
            lang_dir=lang_dir,
            **callbacks,
        )
    if engine == "soniox":
        return SonioxRelayBackend(
            recorder=recorder,
            api_key=(overrides.get("sonioxKey") or os.getenv("SONIOX_API_KEY") or "").strip(),
            model=(overrides.get("sonioxModel") or os.getenv("SONIOX_MODEL") or "stt-rt-preview").strip(),
            lang_dir=lang_dir,
            **callbacks,
        )
    return MlxWhisperBackend(
        recorder=recorder,
        lang_dir=lang_dir,
        glossary=glossary,
        model_name=os.getenv("MLX_WHISPER_MODEL", "mlx-community/whisper-large-v3-turbo"),
        **callbacks,
    )
