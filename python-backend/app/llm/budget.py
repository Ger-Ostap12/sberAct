"""Бюджет времени и порог отключения: слабая машина не должна мешать работе.

Порог считается не по железу, а по фактическому времени проверок: модель
одного и того же размера на разных машинах идёт по-разному, и угадывать
конфигурацию незачем.
"""
import logging
import threading

logger = logging.getLogger(__name__)

# Замер 7.8 на этой машине: без видеоядра и на двух потоках проверка идёт
# 1,98 с медианой (худшая 2,48 с), документ — 7,2 с. Бюджет берём с запасом
# в несколько раз: машине, которой не хватает минуты на документ, фоновая
# проверка не по силам.
DOCUMENT_BUDGET_SEC = 60.0
SLOW_CALL_SEC = 10.0
# Одна медленная проверка — случайность (подкачка весов с диска), две подряд
# — уже свойство машины.
SLOW_CALLS_TO_DISABLE = 2

BUDGET_REASON = "бюджет времени на документ исчерпан"
SLOW_REASON = "проверка идёт дольше %.0f с: на этой машине слой отключён"

_disabled_reason = None
_lock = threading.Lock()


def disabled():
    """Причина отключения слоя на этой машине или None."""
    with _lock:
        return _disabled_reason


def disable(reason: str) -> None:
    global _disabled_reason
    with _lock:
        if _disabled_reason is None:
            logger.warning("LLM: слой отключён до перезапуска — %s", reason)
            _disabled_reason = reason


def reset() -> None:
    """Снять отключение. Нужно тестам и перезапуску слоя вручную."""
    global _disabled_reason
    with _lock:
        _disabled_reason = None


class Budget:
    """Бюджет одного документа: сколько ушло и не пора ли остановиться."""

    def __init__(self, seconds: float = DOCUMENT_BUDGET_SEC):
        self.seconds = seconds
        self.spent = 0.0
        self.slow_in_row = 0

    def note(self, duration: float) -> None:
        """Засечь одну проверку. Медленные считаем подряд, а не всего."""
        self.spent += duration
        if duration >= SLOW_CALL_SEC:
            self.slow_in_row += 1
            if self.slow_in_row >= SLOW_CALLS_TO_DISABLE:
                disable(SLOW_REASON % SLOW_CALL_SEC)
        else:
            self.slow_in_row = 0

    def stop_reason(self):
        """Причина остановить прогон или None."""
        already = disabled()
        if already:
            return already
        if self.spent >= self.seconds:
            return BUDGET_REASON
        return None
