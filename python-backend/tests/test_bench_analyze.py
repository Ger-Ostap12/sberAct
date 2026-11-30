"""Замер времени: проверяем сами расчёты, прогон корпуса здесь не делается."""
import os
import sys

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "tools")))

import bench_analyze as bench  # noqa: E402

ДЕСЯТЬ = [10, 1, 2, 3, 4, 5, 6, 7, 8, 9]


def test_медиана_чётного_набора_это_середина():
    assert bench.median([1, 2, 3, 4]) == 2.5


def test_медиана_нечётного_набора_это_элемент():
    assert bench.median([3, 1, 2]) == 2


def test_перцентиль_ноль_и_сто_это_края():
    assert bench.percentile(ДЕСЯТЬ, 0.0) == 1
    assert bench.percentile(ДЕСЯТЬ, 1.0) == 10


def test_p95_интерполируется_между_соседями():
    # Позиция 0.95 * 9 = 8.55, то есть между 9 и 10.
    assert round(bench.percentile(ДЕСЯТЬ, 0.95), 6) == 9.55


def test_один_замер_даёт_сам_себя():
    assert bench.percentile([4.2], 0.95) == 4.2
    assert bench.median([4.2]) == 4.2


def test_пустой_набор_даёт_ноль_а_не_падение():
    assert bench.percentile([], 0.95) == 0.0
    assert bench.stats([])["count"] == 0


def test_сводка_набора():
    s = bench.stats([1.0, 2.0, 3.0, 4.0])
    assert s["count"] == 4
    assert s["median"] == 2.5
    assert s["max"] == 4.0
    assert s["total"] == 10.0


def _сводка(строки, повторов=1):
    return bench.summarize({"corpus": "корпус", "repeat": повторов, "rows": строки,
                            "startup": {"import": 0.0, "analyzer": 0.0,
                                        "generator": 0.0, "total": 0.0}})


def test_ошибка_разбора_в_перцентили_не_попадает():
    строки = [
        {"rel": "a", "file": "a", "run": 1, "analyze": 1.0, "generate": 0.5},
        {"rel": "b", "file": "b", "run": 1, "analyze": 9.0, "analyzeError": "ValueError: x"},
    ]
    s = _сводка(строки)
    assert s["analyze"]["count"] == 1
    assert s["analyze"]["max"] == 1.0
    assert len(s["analyzeErrors"]) == 1
    assert s["docs"] == 2


def test_повторы_не_раздувают_число_документов():
    строки = [{"rel": "a", "file": "a", "run": n, "analyze": 1.0, "generate": 0.1}
              for n in (1, 2, 3)]
    s = _сводка(строки, повторов=3)
    assert s["docs"] == 1
    assert s["analyze"]["count"] == 3


def test_самые_медленные_идут_по_убыванию():
    строки = [{"rel": str(i), "file": str(i), "run": 1, "analyze": float(i), "generate": 0.1}
              for i in range(1, 8)]
    s = _сводка(строки)
    assert [row["file"] for row in s["slowest"]] == ["7", "6", "5", "4", "3"]


def test_недоступная_ветка_шаблонов_это_не_ошибка():
    строки = [{"rel": "a", "file": "a", "run": 1, "analyze": 1.0, "generate": 0.2,
               "generateSkipped": "templates_unavailable"}]
    s = _сводка(строки)
    assert s["generateErrors"] == []
    assert s["generateSkipped"] == [{"file": "a", "reason": "templates_unavailable"}]
    assert s["generate"]["count"] == 1
