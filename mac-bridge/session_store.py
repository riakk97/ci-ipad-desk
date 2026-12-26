"""Authoritative session state and disk backup for ci-ipad-desk mac-bridge."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any

NUMBER_RE = re.compile(
    r"(?:\b(?:USD|EUR|GBP|JPY|KRW|TWD|NTD|CNY|RMB|HKD|SGD)\s*\$?\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:trillion|billion|million|thousand|[TBMK]))?)"
    r"|(?:(?:NT\$|US\$|\$|€|£|¥|₩)\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:trillion|billion|million|thousand|萬億|兆|億|萬|[TBMK]))?)"
    r"|(?:\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,\s*\d{4})?\b)"
    r"|(?:\b20\d{2}\s*Q[1-4]\b|\bQ[1-4]\s*20\d{2}\b)"
    r"|(?:\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:%|％|x\b|X\b|倍|GW|MW|kW|nm|wafers\/month|wafers|bps))"
    r"|(?:\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b)"
    r"|(?:\b\d+\.\d+\b)"
    r"|(?:\b(?:19|20)\d{2}\b)",
    re.IGNORECASE,
)


def extract_numbers(text: str) -> list[str]:
    if not text:
        return []
    seen: set[str] = set()
    out: list[str] = []
    for m in NUMBER_RE.finditer(text):
        tok = m.group(0).strip().rstrip(".,;:")
        if not tok:
            continue
        norm = re.sub(r"\s+", " ", tok.lower())
        if norm in seen:
            continue
        seen.add(norm)
        out.append(tok)
    return out


def extract_glossary_hits(text: str, glossary: list[dict[str, str]]) -> list[dict[str, str]]:
    if not text or not glossary:
        return []
    hits: list[dict[str, str]] = []
    seen: set[str] = set()
    sorted_terms = sorted(
        glossary,
        key=lambda g: max(len(g.get("source", "")), len(g.get("target", ""))),
        reverse=True,
    )
    for item in sorted_terms:
        src = (item.get("source") or "").strip()
        tgt = (item.get("target") or "").strip()
        if not src or not tgt:
            continue
        matched = False
        if re.fullmatch(r"[\x00-\x7F]+", src):
            sb = r"\b" if re.match(r"^\w", src) else ""
            eb = r"\b" if re.search(r"\w$", src) else ""
            matched = bool(re.search(f"{sb}{re.escape(src)}{eb}", text, re.IGNORECASE))
        else:
            matched = src.lower() in text.lower()
        if not matched and len(tgt) >= 2:
            matched = tgt.lower() in text.lower()
        if matched and src.lower() not in seen:
            seen.add(src.lower())
            hits.append({"source": src, "target": tgt})
    return hits


class SessionStore:
    def __init__(self, recordings_dir: Path) -> None:
        self.recordings_dir = recordings_dir
        self.recordings_dir.mkdir(parents=True, exist_ok=True)

        self.recording: bool = False
        self.asr_engine: str = "mlx-whisper"
        self.translator: str = "gemini"
        self.lang_dir: str = "en-zh"
        self.device_id: str | None = None
        self.segment_number: int = 1
        self.current_page: int = 1
        self.glossary: list[dict[str, str]] = []
        self.entries: list[dict[str, Any]] = []
        self.safety_numbers: list[str] = []
        self.safety_terms: list[dict[str, str]] = []
        self.safety_ai_terms: list[dict[str, str]] = []

        self.session_stamp: str = ""
        self.recording_wav: Path | None = None
        self.log_jsonl: Path | None = None
        self.log_txt: Path | None = None
        self._utterance_seq: int = 0

    def start_new_session_files(self) -> None:
        self.session_stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        self.recording_wav = self.recordings_dir / f"session-{self.session_stamp}.wav"
        self.log_jsonl = self.recordings_dir / f"session-{self.session_stamp}.jsonl"
        self.log_txt = self.recordings_dir / f"session-{self.session_stamp}.txt"
        self._append_txt(
            f"CI 口譯工作台 · M1 Pro 本機備份\n"
            f"開始時間：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n"
            f"語言方向：{self.lang_dir}\n"
            f"------------------------------------------------------------\n"
        )

    def _ensure_log_files(self) -> None:
        if self.log_jsonl is None or self.log_txt is None:
            self.start_new_session_files()

    def _append_jsonl(self, payload: dict[str, Any]) -> None:
        self._ensure_log_files()
        assert self.log_jsonl is not None
        with self.log_jsonl.open("a", encoding="utf-8") as f:
            f.write(json.dumps(payload, ensure_ascii=False) + "\n")

    def _append_txt(self, text: str) -> None:
        if self.log_txt is None:
            return
        with self.log_txt.open("a", encoding="utf-8") as f:
            f.write(text + "\n")

    def _now_clock(self) -> str:
        return datetime.now().strftime("%H:%M:%S")

    def _ingest_safety(self, text: str) -> None:
        norm_nums = {re.sub(r"\s+", " ", n.lower()) for n in self.safety_numbers}
        for num in extract_numbers(text):
            norm = re.sub(r"\s+", " ", num.lower())
            if norm not in norm_nums:
                self.safety_numbers.append(num)
                norm_nums.add(norm)

        seen_terms = {t["source"].lower() for t in self.safety_terms}
        for hit in extract_glossary_hits(text, self.glossary):
            if hit["source"].lower() not in seen_terms:
                self.safety_terms.append(hit)
                seen_terms.add(hit["source"].lower())

    def ingest_ai_terms(self, terms: list[dict[str, str]]) -> list[dict[str, str]]:
        glossary_keys = {
            (g.get("source") or "").strip().lower() for g in self.glossary
        }
        seen_ai = {t["src"].lower() for t in self.safety_ai_terms}
        added: list[dict[str, str]] = []
        for term in terms or []:
            src = (term.get("src") or "").strip()
            tgt = (term.get("tgt") or "").strip()
            if not src or not tgt:
                continue
            key = src.lower()
            if key in glossary_keys or key in seen_ai:
                continue
            pair = {"src": src, "tgt": tgt}
            self.safety_ai_terms.append(pair)
            seen_ai.add(key)
            added.append(pair)
        return added

    def add_utterance(
        self,
        text: str,
        translation: str = "",
        ai_terms: list[dict[str, str]] | None = None,
        pending: bool = False,
    ) -> dict[str, Any]:
        self._utterance_seq += 1
        entry: dict[str, Any] = {
            "type": "utterance",
            "id": f"mbp-{self.session_stamp or 'live'}-{self._utterance_seq}",
            "time": self._now_clock(),
            "text": text.strip(),
            "translation": translation.strip(),
            "aiTerms": ai_terms or [],
            "offScript": False,
            "pending": pending,
        }
        self.entries.append(entry)
        self._ingest_safety(entry["text"])
        if entry["aiTerms"]:
            self.ingest_ai_terms(entry["aiTerms"])
        self._append_jsonl(entry)
        self._append_txt(f"[{entry['time']}] {entry['text']}")
        if entry["aiTerms"]:
            terms_str = " / ".join(f"{t['src']}→{t['tgt']}" for t in entry["aiTerms"])
            self._append_txt(f"關鍵單詞：{terms_str}")
        if entry["translation"]:
            self._append_txt(f"參考譯文：{entry['translation']}")
        return entry

    def update_utterance_result(
        self,
        entry_id: str,
        translation: str,
        ai_terms: list[dict[str, str]],
        failed: bool = False,
    ) -> dict[str, Any] | None:
        for entry in reversed(self.entries):
            if entry.get("id") == entry_id:
                entry["translation"] = translation
                entry["aiTerms"] = ai_terms
                entry["pending"] = False
                entry["failed"] = failed
                if ai_terms:
                    self.ingest_ai_terms(ai_terms)
                self._append_jsonl(
                    {
                        "type": "translation_update",
                        "id": entry_id,
                        "translation": translation,
                        "aiTerms": ai_terms,
                        "failed": failed,
                    }
                )
                if ai_terms:
                    terms_str = " / ".join(f"{t['src']}→{t['tgt']}" for t in ai_terms)
                    self._append_txt(f"關鍵單詞({entry_id})：{terms_str}")
                if translation:
                    self._append_txt(f"參考譯文({entry_id})：{translation}")
                return entry
        return None

    def add_bookmark(self) -> dict[str, Any]:
        self.segment_number += 1
        self.safety_numbers = []
        self.safety_terms = []
        self.safety_ai_terms = []
        entry: dict[str, Any] = {
            "type": "bookmark",
            "id": f"bm-{self.segment_number}-{int(datetime.now().timestamp())}",
            "segment": self.segment_number,
            "time": self._now_clock(),
        }
        self.entries.append(entry)
        self._append_jsonl(entry)
        self._append_txt(f"\n=== [分段書籤 · 第 {self.segment_number} 段 · {entry['time']}] ===\n")
        return entry

    def clear(self) -> None:
        self.entries = []
        self.segment_number = 1
        self.safety_numbers = []
        self.safety_terms = []
        self.safety_ai_terms = []

    def snapshot(self) -> dict[str, Any]:
        return {
            "type": "state_snapshot",
            "recording": self.recording,
            "asrEngine": self.asr_engine,
            "translator": self.translator,
            "langDir": self.lang_dir,
            "deviceId": self.device_id,
            "segmentNumber": self.segment_number,
            "currentPage": self.current_page,
            "glossary": self.glossary,
            "entries": self.entries,
            "safetyNumbers": self.safety_numbers,
            "safetyTerms": self.safety_terms,
            "safetyAiTerms": self.safety_ai_terms,
            "recordingWav": self.recording_wav.name if self.recording_wav else "",
        }

    def list_recordings(self, limit: int = 20) -> list[dict[str, Any]]:
        files = sorted(
            (p for p in self.recordings_dir.iterdir() if p.is_file()),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        return [
            {
                "name": p.name,
                "sizeBytes": p.stat().st_size,
                "updatedAt": datetime.fromtimestamp(p.stat().st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
            }
            for p in files[:limit]
        ]
