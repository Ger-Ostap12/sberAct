"""Замер размеров и сложности: считаем на известном куске кода, не на корпусе."""
import ast
import os
import sys
import textwrap

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "tools")))

import code_metrics as cm  # noqa: E402


def дерево(код):
    return ast.parse(textwrap.dedent(код))


def сложность(код, имя):
    по_имени = dict(cm.functions(дерево(код)))
    return cm.complexity(по_имени[имя])


ВЕТВЛЕНИЯ = """
    def f(a, b, c):
        if a:
            return 1
        for x in b:
            while x:
                x -= 1
        try:
            pass
        except ValueError:
            pass
        except Exception:
            pass
        y = 1 if a else 2
        z = [i for i in b if i and i > 2]
        return (a and b) or c, y, z
"""


def test_прямая_функция_имеет_сложность_один():
    assert сложность("def f(a):\n    return a + 1\n", "f") == 1


def test_каждое_ветвление_добавляет_единицу():
    # 1 + if + for + while + 2 except + тернарник + comprehension(1+1 условие)
    # + and + or = 12
    assert сложность(ВЕТВЛЕНИЯ, "f") == 12


def test_вложенная_функция_считается_отдельно():
    код = """
        def внешняя(a):
            def внутренняя(b):
                if b:
                    return 1
                return 2
            return внутренняя(a)
    """
    assert сложность(код, "внешняя") == 1
    assert сложность(код, "внешняя.внутренняя") == 2


def test_метод_класса_с_квалифицированным_именем():
    код = """
        class C:
            def m(self, a):
                return 1 if a else 2
    """
    assert сложность(код, "C.m") == 2


def test_длина_функции_по_номерам_строк():
    код = "def f(a):\n    x = 1\n    y = 2\n    return x + y + a\n"
    по_имени = dict(cm.functions(дерево(код)))
    assert cm.function_length(по_имени["f"]) == 4


def test_длинная_функция_попадает_в_список():
    тело = "\n".join("    x = %d" % i for i in range(cm.LONG_FUNCTION + 5))
    метрики = _метрики_одного_файла("def f():\n" + тело + "\n    return x\n")
    assert [f["name"] for f in метрики["longFunctions"]] == ["f"]
    assert метрики["longFunctions"][0]["lines"] > cm.LONG_FUNCTION


def test_короткая_функция_в_список_не_попадает():
    метрики = _метрики_одного_файла("def f():\n    return 1\n")
    assert метрики["longFunctions"] == []


def test_except_exception_считается_в_том_числе_в_кортеже():
    код = """
        def f():
            try:
                pass
            except ValueError:
                pass
            try:
                pass
            except Exception:
                pass
            try:
                pass
            except (OSError, Exception):
                pass
    """
    assert cm.except_exception_count(дерево(код)) == 2


def test_справочник_данных_определяется_по_доле_литералов():
    строки = "\n".join('    "к%d": "з%d",' % (i, i) for i in range(50))
    код = "ТАБЛИЦА = {\n" + строки + "\n}\n"
    assert cm.data_share(код) > cm.DATA_SHARE


def test_код_с_логикой_справочником_не_считается():
    код = ВЕТВЛЕНИЯ + "\n" + ВЕТВЛЕНИЯ.replace("def f(", "def g(")
    assert cm.data_share(код) < cm.DATA_SHARE


def test_однострочный_кортеж_за_данные_не_принимается():
    assert cm.data_share("A = (1, 2, 3)\nB = (4, 5)\n") == 0.0


def test_импорты_считаются_по_верхнему_уровню_имени():
    код = "import os\nimport os.path\nfrom a.b import c\nfrom . import d\n"
    assert cm.imported_modules(дерево(код)) == ["os", "os", "a"]


def _метрики_одного_файла(источник, tmp=None):
    """Прогон collect() по каталогу из одного файла: без корпуса и без ruff."""
    import tempfile

    каталог = tempfile.mkdtemp()
    with open(os.path.join(каталог, "m.py"), "w", encoding="utf-8") as f:
        f.write(источник)
    return cm.collect(каталог)


def test_collect_считает_файлы_и_строки():
    метрики = _метрики_одного_файла("x = 1\ny = 2\n")
    assert метрики["filesCount"] == 1
    assert метрики["totalLines"] == 2
    assert метрики["syntaxErrors"] == []


def test_битый_файл_не_валит_замер():
    метрики = _метрики_одного_файла("def f(:\n")
    assert len(метрики["syntaxErrors"]) == 1
    assert метрики["filesCount"] == 1
