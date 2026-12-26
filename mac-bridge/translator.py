"""Contextual vocabulary-first translator (Gemini gemini-helium / local OpenAI-compatible LLM)."""
from __future__ import annotations

import json
import os
import re
from collections import deque
from typing import Any

import httpx

LANG_LABELS = {
    "en-zh": ("英文", "台灣繁體中文"),
    "zh-en": ("繁體中文", "英文"),
    "fr-zh": ("法文", "台灣繁體中文"),
    "ko-zh": ("韓文", "台灣繁體中文"),
}


def _strip_json_fences(raw: str) -> str:
    txt = (raw or "").strip()
    txt = re.sub(r"^```(?:json)?\s*", "", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\s*```$", "", txt)
    return txt.strip()


def _parse_structured_result(raw_text: str) -> dict[str, Any]:
    cleaned = _strip_json_fences(raw_text)
    if not cleaned:
        return {"terms": [], "translation": ""}
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            terms_out: list[dict[str, str]] = []
            for item in parsed.get("terms", []) or []:
                if isinstance(item, dict):
                    src = str(item.get("src") or item.get("source") or "").strip()
                    tgt = str(item.get("tgt") or item.get("target") or "").strip()
                    if src and tgt:
                        terms_out.append({"src": src, "tgt": tgt})
            trans = str(parsed.get("translation") or "").strip()
            return {"terms": terms_out[:6], "translation": trans}
    except json.JSONDecodeError:
        pass
    return {"terms": [], "translation": cleaned}


class ContextualTranslator:
    """Maintains rolling 8-utterance context and extracts key vocabulary FIRST."""

    def __init__(self, max_context: int = 8) -> None:
        self.history: deque[tuple[str, str]] = deque(maxlen=max_context)

    def reset_context(self) -> None:
        self.history.clear()

    def _build_system_prompt(
        self,
        lang_dir: str,
        glossary: list[dict[str, str]],
    ) -> str:
        src_name, tgt_name = LANG_LABELS.get(lang_dir, LANG_LABELS["en-zh"])
        glossary_lines = "\n".join(
            f"- {g.get('source', '')} => {g.get('target', '')}"
            for g in (glossary or [])[:45]
            if g.get("source") and g.get("target")
        )
        history_block = ""
        if self.history:
            history_lines = [f"Q: {s}\nA: {t}" for s, t in self.history if s]
            history_block = "【前文語境參考（僅供代名詞與術語連貫）】\n" + "\n".join(history_lines[-6:])

        parts = [
            f"你是專業現場逐步口譯（CI）的即時輔助 AI。講者語言為「{src_name}」，目標口譯語言為「{tgt_name}」。",
            "口譯員最需要的是「即時單詞／關鍵詞譯名」，其次才是精簡參考譯句。",
            "請務必只回傳 JSON 物件，格式嚴格如下：",
            '{"terms":[{"src":"原文關鍵詞/縮寫","tgt":"簡短精準譯名"}],"translation":"一句精簡口語化參考譯句"}',
            "規則：",
            "1. terms：挑出 2 到 5 個最容易卡住口譯員的專業單詞、縮寫、動詞片語或專有名詞（排除基礎常用字與下方已列術語）。tgt 要短、準、可直接唸出口。",
            "2. translation：保留所有數字、貨幣、百分比、單位與日期，精簡自然適合掃視。",
        ]
        if glossary_lines:
            parts.append(f"【使用者既有術語表（務必遵循且勿重複放入 terms）】\n{glossary_lines}")
        if history_block:
            parts.append(history_block)
        return "\n".join(parts)

    async def translate_with_terms(
        self,
        text: str,
        lang_dir: str,
        glossary: list[dict[str, str]],
        mode: str = "gemini",
        overrides: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        clean = (text or "").strip()
        if not clean or mode == "off":
            return {"terms": [], "translation": ""}

        overrides = overrides or {}
        system_prompt = self._build_system_prompt(lang_dir, glossary)

        if mode == "local-llm":
            result = await self._call_local_llm(system_prompt, clean, overrides, expect_json=True)
        else:
            result = await self._call_gemini(system_prompt, clean, overrides, expect_json=True)

        if clean:
            self.history.append((clean, result.get("translation", "")))
        return result

    async def lookup_word(
        self,
        word: str,
        context: str,
        lang_dir: str,
        glossary: list[dict[str, str]],
        mode: str = "gemini",
        overrides: dict[str, Any] | None = None,
    ) -> dict[str, str]:
        w = (word or "").strip()
        if not w:
            return {"src": "", "tgt": "", "note": ""}

        # Fast path: check user glossary first
        for g in glossary or []:
            if (g.get("source") or "").strip().lower() == w.lower():
                return {"src": g["source"], "tgt": g["target"], "note": "來自您的術語表"}

        if mode == "off":
            return {"src": w, "tgt": "", "note": "翻譯引擎已關閉"}

        src_name, tgt_name = LANG_LABELS.get(lang_dir, LANG_LABELS["en-zh"])
        sys_prompt = (
            f"你是現場逐步口譯即時字典。請依語境將「{src_name}」詞彙精準翻成「{tgt_name}」，"
            '只輸出 JSON：{"src":"原詞","tgt":"最貼切簡短譯名","note":"可選 8 字內補充"}'
        )
        user_msg = f"單詞：{w}\n語境：{context or w}"
        overrides = overrides or {}
        if mode == "local-llm":
            raw_res = await self._call_local_llm_raw(sys_prompt, user_msg, overrides, max_tokens=120)
        else:
            raw_res = await self._call_gemini_raw(sys_prompt, user_msg, overrides, max_tokens=120)

        cleaned = _strip_json_fences(raw_res)
        try:
            obj = json.loads(cleaned)
            return {
                "src": str(obj.get("src") or w).strip(),
                "tgt": str(obj.get("tgt") or cleaned).strip(),
                "note": str(obj.get("note") or "").strip(),
            }
        except json.JSONDecodeError:
            return {"src": w, "tgt": cleaned[:40], "note": ""}

    async def _call_gemini(
        self,
        system_prompt: str,
        user_text: str,
        overrides: dict[str, Any],
        expect_json: bool = True,
    ) -> dict[str, Any]:
        raw = await self._call_gemini_raw(
            system_prompt, user_text, overrides, max_tokens=320, json_mode=expect_json
        )
        return _parse_structured_result(raw)

    async def _call_gemini_raw(
        self,
        system_prompt: str,
        user_text: str,
        overrides: dict[str, Any],
        max_tokens: int = 320,
        json_mode: bool = True,
    ) -> str:
        api_key = (overrides.get("geminiKey") or os.getenv("GEMINI_API_KEY") or "").strip()
        if not api_key:
            raise RuntimeError("未設定 GEMINI_API_KEY（請於 .env 或 iPad 設定視窗填入）")

        model = (overrides.get("geminiModel") or os.getenv("GEMINI_MODEL") or "gemini-helium").strip()
        thinking_level = (
            overrides.get("geminiThinkingLevel") or os.getenv("GEMINI_THINKING_LEVEL") or "low"
        ).strip()

        gen_config: dict[str, Any] = {
            "temperature": 0.2,
            "maxOutputTokens": max_tokens,
        }
        if json_mode:
            gen_config["responseMimeType"] = "application/json"

        if re.match(r"^gemini-2\.5", model, re.IGNORECASE):
            budget = 0 if thinking_level == "minimal" else 128 if thinking_level == "low" else 512
            gen_config["thinkingConfig"] = {"thinkingBudget": budget}
        else:
            gen_config["thinkingConfig"] = {"thinkingLevel": thinking_level}

        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        async with httpx.AsyncClient(timeout=18.0) as client:
            res = await client.post(
                url,
                headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
                json={
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"role": "user", "parts": [{"text": user_text}]}],
                    "generationConfig": gen_config,
                },
            )
            if res.status_code >= 400:
                raise RuntimeError(f"Gemini HTTP {res.status_code}: {res.text[:180]}")
            data = res.json()
            parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
            return "".join(
                p.get("text", "") for p in parts if not p.get("thought") and isinstance(p.get("text"), str)
            ).strip()

    async def _call_local_llm(
        self,
        system_prompt: str,
        user_text: str,
        overrides: dict[str, Any],
        expect_json: bool = True,
    ) -> dict[str, Any]:
        raw = await self._call_local_llm_raw(system_prompt, user_text, overrides, max_tokens=300)
        return _parse_structured_result(raw)

    async def _call_local_llm_raw(
        self,
        system_prompt: str,
        user_text: str,
        overrides: dict[str, Any],
        max_tokens: int = 300,
    ) -> str:
        base_url = (
            overrides.get("localLlmUrl") or os.getenv("LOCAL_LLM_URL") or "http://127.0.0.1:11434/v1"
        ).rstrip("/")
        model = (
            overrides.get("localLlmModel") or os.getenv("LOCAL_LLM_MODEL") or "qwen2.5:3b"
        ).strip()

        async with httpx.AsyncClient(timeout=25.0) as client:
            res = await client.post(
                f"{base_url}/chat/completions",
                json={
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_text},
                    ],
                    "temperature": 0.2,
                    "max_tokens": max_tokens,
                },
            )
            if res.status_code >= 400:
                raise RuntimeError(f"本地 LLM HTTP {res.status_code}: {res.text[:160]}")
            data = res.json()
            return str(data.get("choices", [{}])[0].get("message", {}).get("content", "")).strip()
