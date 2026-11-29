"""Выбор номера кандидата: грамматика, вопрос, разбор ответа, молчание."""
import os
import sys

import pytest

_THIS = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(_THIS, "..", "app")))

from llm import choice, client  # noqa: E402


def test_грамматика_перечисляет_номера_с_нулём():
    assert choice.answer_grammar(1) == 'root ::= ("0" | "1")'
    assert choice.answer_grammar(3) == 'root ::= ("0" | "1" | "2" | "3")'


def test_грамматика_держит_двузначные_номера():
    grammar = choice.answer_grammar(12)
    assert grammar.endswith('| "11" | "12")')
    assert '"13"' not in grammar


def test_грамматика_без_кандидатов_это_ошибка():
    with pytest.raises(ValueError):
        choice.answer_grammar(0)


def test_вопрос_нумерует_кандидатов_и_даёт_ноль():
    question = choice.build_question("Долг 100 руб.", "Какой это долг?", ["100", "200"])
    assert "1. 100" in question and "2. 200" in question
    assert "0. ни одно из перечисленных" in question
    assert question.endswith("Ответь одним числом.")


def test_вопрос_детерминирован():
    args = ("фрагмент", "вопрос", ["а", "б"])
    assert choice.build_question(*args) == choice.build_question(*args)


def test_вопрос_без_кандидатов_это_ошибка():
    with pytest.raises(ValueError):
        choice.build_question("фрагмент", "вопрос", [])


@pytest.mark.parametrize("raw,ожидаем", [
    ("2", 2), (" 2 ", 2), ("2.", 2), ("0", 0), ("12", None),
    ("4", None), ("", None), (None, None), ("два", None), ("1 2", None),
    ("вариант 2", None), ("2,", None),
])
def test_разбор_ответа(raw, ожидаем):
    assert choice.read_answer(raw, 3) == ожидаем


def test_разбор_ответа_двузначного():
    assert choice.read_answer("12", 12) == 12
    assert choice.read_answer("13", 12) is None


class ФальшивыйСервер:
    """Отвечает как llama-server: шаблон и ответ с вероятностями."""

    def __init__(self, content, logprob=-0.01):
        self.content = content
        self.logprob = logprob
        self.calls = []

    def __call__(self, path, payload, timeout):
        self.calls.append((path, payload))
        if path == "/apply-template":
            return {"prompt": "<шаблон>"}
        return {"content": self.content, "completion_probabilities": [
            {"token": self.content, "logprob": self.logprob,
             "top_logprobs": [{"token": self.content, "logprob": self.logprob}]},
            {"token": "", "logprob": -0.76}]}


def test_выбор_отдаёт_номер_и_уверенность(monkeypatch):
    сервер = ФальшивыйСервер("2")
    monkeypatch.setattr(client, "_post", сервер)
    ответ = client.choose("фрагмент", "вопрос", ["сто", "двести"])
    assert ответ["index"] == 2
    assert ответ["logprob"] == pytest.approx(-0.01)
    assert ответ["alternatives"][0]["token"] == "2"


def test_конец_строки_в_уверенность_не_идёт(monkeypatch):
    """Токен конца строки приходит с logprob -0.76 и уверенность бы занизил."""
    monkeypatch.setattr(client, "_post", ФальшивыйСервер("1", logprob=-0.02))
    assert client.choose("ф", "в", ["а"])["logprob"] == pytest.approx(-0.02)


def test_грамматика_идёт_на_сервер_по_числу_кандидатов(monkeypatch):
    сервер = ФальшивыйСервер("3")
    monkeypatch.setattr(client, "_post", сервер)
    client.choose("фрагмент", "вопрос", ["а", "б", "в"])
    payload = dict(сервер.calls)["/completion"]
    assert payload["grammar"] == choice.answer_grammar(3)
    assert payload["temperature"] == 0.0


def test_ноль_это_ответ_а_не_молчание(monkeypatch):
    monkeypatch.setattr(client, "_post", ФальшивыйСервер("0"))
    assert client.choose("ф", "в", ["а", "б"])["index"] == 0


def test_ответ_вне_списка_это_молчание(monkeypatch):
    monkeypatch.setattr(client, "_post", ФальшивыйСервер("5"))
    assert client.choose("ф", "в", ["а", "б"]) is None


def test_болтовня_вместо_номера_это_молчание(monkeypatch):
    monkeypatch.setattr(client, "_post", ФальшивыйСервер("вариант 2"))
    assert client.choose("ф", "в", ["а", "б"]) is None


def test_сервер_лежит_молчим(monkeypatch):
    def падает(path, payload, timeout):
        raise OSError("connection refused")

    monkeypatch.setattr(client, "_post", падает)
    assert client.choose("ф", "в", ["а"]) is None


def test_без_кандидатов_сервер_не_зовём(monkeypatch):
    def нельзя(path, payload, timeout):
        raise AssertionError("вызова быть не должно")

    monkeypatch.setattr(client, "_post", нельзя)
    assert client.choose("ф", "в", []) is None


def test_ответ_одним_токеном_пока_номера_однозначные():
    """Замер 7.7: один токен вместо трёх — 520 мс против 658 мс."""
    assert client.predict_tokens(1) == 1
    assert client.predict_tokens(9) == 1
    assert client.predict_tokens(10) == 3


def test_число_токенов_уходит_на_сервер_по_числу_кандидатов(monkeypatch):
    сервер = ФальшивыйСервер("2")
    monkeypatch.setattr(client, "_post", сервер)
    client.choose("ф", "в", ["а", "б"])
    assert dict(сервер.calls)["/completion"]["n_predict"] == 1
    сервер.calls.clear()
    client.choose("ф", "в", ["%d" % i for i in range(12)])
    assert dict(сервер.calls)["/completion"]["n_predict"] == 3
