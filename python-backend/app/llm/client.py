# -*- coding: utf-8 -*-
"""Разговор с llama-server по локальному HTTP.

Заменяет прямой вызов llama-cpp-python. Транспорт — единственное, что
поменялось: окна, промпты, разбор ответа и сравнение остались теми же
функциями, что и раньше, поэтому цифры качества сравнимы с прежними прогонами.

Кеш префикса здесь НЕ нужен: llama-server держит его сам по слотам. Наша
самодельная версия складывала состояния файлами по 250 МБ и требовала уборки
за собой — всё это ушло вместе с переездом.
"""
from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request

from . import server

logger = logging.getLogger(__name__)

# Сколько ждать ответа. Самый долгий вызов (ответчики) укладывается в ~30с на
# видеоядре и ~60с на процессоре; берём с большим запасом, чтобы на слабой
# машине не рвать работу на середине.
TIMEOUT_SEC = 600


# Ответ на выбор кандидата — одно число, и ждать его минуты незачем: замер
# 7.1.0 дал 1,2-1,5 с на тёплом кеше и 8 с на самом длинном фрагменте.
CHOICE_TIMEOUT_SEC = 60


def _post(path: str, payload: dict, timeout: float):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(server.base_url() + path, data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _answer_logprob(probs: list) -> float:
    """Уверенность по всем токенам ответа, кроме конца строки: у номера «12»
    первый токен — это «1», и по нему одному судить нельзя."""
    return sum(float(p.get("logprob") or 0.0) for p in probs if p.get("token"))


def predict_tokens(count: int) -> int:
    """Сколько токенов ждать от ответа. Один номер — один токен: замер 7.7 дал
    520 мс против 658 мс. Двузначному номеру одного токена может не хватить."""
    return 1 if count <= 9 else 3


def choose(fragment: str, ask: str, candidates: list):
    """Номер кандидата или 0 («ни один»). Формат зажат грамматикой.

    Считаем через /apply-template + /completion, а не через чат: в чате
    top_logprobs отдаёт распределение ДО грамматики и как уверенность
    непригоден (замер 7.1.0). Любая неудача — None, то есть молчание.
    """
    from . import choice

    if not candidates:
        return None
    try:
        question = choice.build_question(fragment, ask, candidates)
        grammar = choice.answer_grammar(len(candidates))
        templated = _post("/apply-template", {"messages": [
            {"role": "system", "content": choice.SYSTEM},
            {"role": "user", "content": question}]}, CHOICE_TIMEOUT_SEC)
        out = _post("/completion", {
            "prompt": templated["prompt"], "temperature": 0.0,
            "n_predict": predict_tokens(len(candidates)),
            "grammar": grammar, "n_probs": 5}, CHOICE_TIMEOUT_SEC)
    except Exception as exc:  # noqa: BLE001
        logger.warning("LLM: выбор кандидата не удался: %s", exc)
        return None
    index = choice.read_answer(out.get("content"), len(candidates))
    if index is None:
        logger.warning("LLM: ответ не номер кандидата: %r", out.get("content"))
        return None
    probs = out.get("completion_probabilities") or []
    return {"index": index, "logprob": _answer_logprob(probs),
            "alternatives": (probs[0].get("top_logprobs") if probs else None) or []}


def _messages(cfg: dict, user_text: str) -> list:
    msgs = [{"role": "system", "content": cfg["system"]}]
    for u, a in cfg.get("fewshot", []):
        msgs.append({"role": "user", "content": u})
        msgs.append({"role": "assistant", "content": a})
    msgs.append({"role": "user", "content": "Текст:\n«%s»" % user_text})
    return msgs


def chat(cfg: dict, user_text: str, max_tokens: int, expect: str = "object"):
    """Один вызов модели. Ошибку НЕ поднимаем: слой теневой и не имеет права
    ломать работу пользователя — максимум промолчать."""
    from .parsing import extract_json, extract_json_array

    body = json.dumps({
        "messages": _messages(cfg, user_text),
        "temperature": 0.0,
        "max_tokens": max_tokens,
    }, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        server.base_url() + "/v1/chat/completions", data=body,
        headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as r:
            out = json.loads(r.read().decode("utf-8"))
        raw = (out["choices"][0]["message"]["content"] or "")
    except Exception as exc:  # noqa: BLE001
        logger.warning("LLM: вызов не удался: %s", exc)
        return None
    return extract_json_array(raw) if expect == "array" else extract_json(raw)
