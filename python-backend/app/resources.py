"""Чтение справочников из app/data: таблицы лежат файлами, а не кодом."""
import csv
import io
import sys
from pathlib import Path
from typing import Dict, List

# Разделитель — точка с запятой: в адресах справочников есть запятые.
SEP = ";"


def data_dir() -> Path:
    """Каталог справочников; в собранном приложении — распакованный бандл."""
    bundle = getattr(sys, "_MEIPASS", None)
    if bundle:
        return Path(bundle) / "data"
    return Path(__file__).resolve().parent / "data"


def read_table(name: str) -> List[Dict[str, str]]:
    """Строки CSV-справочника словарями по заголовку."""
    path = data_dir() / name
    with io.open(path, encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source, delimiter=SEP))
