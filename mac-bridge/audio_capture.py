"""Audio capture (16kHz mono PCM int16 + lossless WAV recording) and low-latency Energy VAD."""
from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any
import wave

import numpy as np

SAMPLE_RATE = 16000
CHANNELS = 1
CHUNK_SAMPLES = 1600  # 100ms per frame

try:
    import sounddevice as sd  # type: ignore

    SOUNDDEVICE_AVAILABLE = True
    SOUNDDEVICE_ERROR = ""
except Exception as exc:  # pragma: no cover - headless environments may lack PortAudio
    sd = None
    SOUNDDEVICE_AVAILABLE = False
    SOUNDDEVICE_ERROR = str(exc)


def list_input_devices() -> list[dict[str, Any]]:
    if not SOUNDDEVICE_AVAILABLE or sd is None:
        return []
    devices: list[dict[str, Any]] = []
    try:
        default_in = None
        if isinstance(sd.default.device, (list, tuple)):
            default_in = sd.default.device[0]
        else:
            default_in = sd.default.device
        for idx, dev in enumerate(sd.query_devices()):
            if int(dev.get("max_input_channels", 0)) <= 0:
                continue
            devices.append(
                {
                    "id": str(idx),
                    "name": str(dev.get("name", f"Input {idx}")),
                    "channels": int(dev.get("max_input_channels", 1)),
                    "defaultSamplerate": int(dev.get("default_samplerate", SAMPLE_RATE)),
                    "isDefault": idx == default_in,
                }
            )
    except Exception:
        return []
    return devices


class AudioRecorder:
    """Captures 16kHz mono int16 PCM from MBP mic/BlackHole, saves WAV, and queues bytes."""

    def __init__(
        self,
        loop: asyncio.AbstractEventLoop,
        wav_path: Path | None = None,
        device_id: str | None = None,
    ) -> None:
        self.loop = loop
        self.wav_path = wav_path
        self.device_id = device_id
        self.queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=200)
        self._stream: Any = None
        self._wav: wave.Wave_write | None = None
        self._running = False

    def start(self) -> None:
        if not SOUNDDEVICE_AVAILABLE or sd is None:
            raise RuntimeError(
                f"找不到可用音訊擷取元件（sounddevice）：{SOUNDDEVICE_ERROR or '請確認已安裝 PortAudio'}"
            )
        if self._running:
            return

        if self.wav_path is not None:
            self.wav_path.parent.mkdir(parents=True, exist_ok=True)
            self._wav = wave.open(str(self.wav_path), "wb")
            self._wav.setnchannels(CHANNELS)
            self._wav.setsampwidth(2)  # int16
            self._wav.setframerate(SAMPLE_RATE)

        device_arg: int | None = None
        if self.device_id not in (None, "", "default"):
            try:
                device_arg = int(self.device_id)
            except ValueError:
                device_arg = None

        def _callback(indata: np.ndarray, frames: int, time_info: Any, status: Any) -> None:
            if not self._running:
                return
            pcm_bytes = indata.copy().tobytes()
            if self._wav is not None:
                try:
                    self._wav.writeframesraw(pcm_bytes)
                except Exception:
                    pass
            try:
                self.loop.call_soon_threadsafe(self._enqueue, pcm_bytes)
            except RuntimeError:
                pass

        self._running = True
        self._stream = sd.InputStream(
            samplerate=SAMPLE_RATE,
            channels=CHANNELS,
            dtype="int16",
            blocksize=CHUNK_SAMPLES,
            device=device_arg,
            callback=_callback,
        )
        self._stream.start()

    def _enqueue(self, pcm_bytes: bytes) -> None:
        if self.queue.full():
            try:
                self.queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        try:
            self.queue.put_nowait(pcm_bytes)
        except asyncio.QueueFull:
            pass

    def stop(self) -> None:
        self._running = False
        if self._stream is not None:
            try:
                self._stream.stop()
                self._stream.close()
            except Exception:
                pass
            self._stream = None
        if self._wav is not None:
            try:
                self._wav.close()
            except Exception:
                pass
            self._wav = None


class EnergyVadBuffer:
    """Low-latency RMS VAD tuned for fast word/term delivery on M1 Pro."""

    def __init__(
        self,
        sample_rate: int = SAMPLE_RATE,
        rms_threshold: float = 0.012,
        silence_sec: float = 0.55,
        max_utterance_sec: float = 8.0,
        min_utterance_sec: float = 0.45,
        interim_interval_sec: float = 1.1,
    ) -> None:
        self.sample_rate = sample_rate
        self.rms_threshold = rms_threshold
        self.silence_sec = silence_sec
        self.max_samples = int(max_utterance_sec * sample_rate)
        self.min_samples = int(min_utterance_sec * sample_rate)
        self.interim_interval_samples = int(interim_interval_sec * sample_rate)

        self._chunks: list[np.ndarray] = []
        self._buffered_samples = 0
        self._silent_samples = 0
        self._since_interim = 0
        self._speaking = False

    def push(self, pcm_bytes: bytes) -> tuple[np.ndarray | None, np.ndarray | None]:
        """Returns (interim_audio_float32, final_audio_float32)."""
        arr_i16 = np.frombuffer(pcm_bytes, dtype=np.int16)
        if arr_i16.size == 0:
            return None, None
        arr_f32 = arr_i16.astype(np.float32) / 32768.0
        rms = float(np.sqrt(np.mean(arr_f32 * arr_f32)))
        is_voiced = rms >= self.rms_threshold

        if not self._speaking:
            if not is_voiced:
                return None, None
            self._speaking = True
            self._silent_samples = 0
            self._since_interim = 0
            self._chunks = [arr_f32]
            self._buffered_samples = arr_f32.size
            return None, None

        self._chunks.append(arr_f32)
        self._buffered_samples += arr_f32.size
        self._since_interim += arr_f32.size

        if is_voiced:
            self._silent_samples = 0
        else:
            self._silent_samples += arr_f32.size

        silence_hit = self._silent_samples >= int(self.silence_sec * self.sample_rate)
        max_hit = self._buffered_samples >= self.max_samples

        if silence_hit or max_hit:
            final_audio = self.flush()
            return None, final_audio

        if self._since_interim >= self.interim_interval_samples and self._buffered_samples >= self.min_samples:
            self._since_interim = 0
            return np.concatenate(self._chunks), None

        return None, None

    def flush(self) -> np.ndarray | None:
        if not self._chunks or self._buffered_samples < self.min_samples:
            self._reset()
            return None
        audio = np.concatenate(self._chunks)
        self._reset()
        return audio

    def _reset(self) -> None:
        self._chunks = []
        self._buffered_samples = 0
        self._silent_samples = 0
        self._since_interim = 0
        self._speaking = False
