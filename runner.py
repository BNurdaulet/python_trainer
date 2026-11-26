"""
Запускает код ученика и проверяет его.

Этот файл запускается как ОТДЕЛЬНАЯ программа (процесс). Поэтому бесконечный
цикл в коде ученика не подвесит сайт: checker.py просто остановит процесс
по таймауту.

Получает JSON через stdin, печатает JSON-ответ в stdout.
"""

import io
import json
import sys
from contextlib import redirect_stdout

USER_FILE = "<код>"      # так код ученика будет назван в сообщениях об ошибках
OUTPUT_LIMIT = 20000     # максимум символов вывода


class LimitedBuffer(io.StringIO):
    """Буфер для вывода. Не даёт программе напечатать бесконечно много."""

    def write(self, text):
        if self.tell() > OUTPUT_LIMIT:
            raise RuntimeError("Слишком много вывода. Возможно, цикл не заканчивается.")
        return super().write(text)


def normalize(value):
    """Приводит результат к виду, который можно сравнить с данными из JSON."""
    if isinstance(value, (list, tuple)):
        return [normalize(item) for item in value]
    if isinstance(value, set):
        return sorted((normalize(item) for item in value), key=repr)
    if isinstance(value, dict):
        return {key: normalize(item) for key, item in value.items()}
    return value


def clean_text(text):
    """Убирает пробелы в конце строк и пустые строки в конце текста."""
    lines = [line.rstrip() for line in text.splitlines()]
    return "\n".join(lines).rstrip("\n")


def error_text(error):
    """Короткое понятное описание ошибки с номером строки кода ученика."""
    line = None
    if isinstance(error, SyntaxError):
        if error.filename == USER_FILE:
            line = error.lineno
        message = error.msg
    else:
        message = str(error)
        trace = error.__traceback__
        while trace is not None:
            if trace.tb_frame.f_code.co_filename == USER_FILE:
                line = trace.tb_lineno   # запоминаем последнюю строку из кода ученика
            trace = trace.tb_next

    text = type(error).__name__ + ": " + message
    if line:
        text += " (строка " + str(line) + ")"
    return text


def run_scenario(code, scenario):
    """
    Выполняет код ученика один раз.
    scenario["vars"]  - переменные, которые уже заданы до запуска кода
    scenario["after"] - дополнительный код, который выполнится после кода ученика
    Возвращает: (пространство имён, вывод программы, текст ошибки или None)
    """
    namespace = dict(scenario.get("vars", {}))
    namespace["__name__"] = "__main__"
    buffer = LimitedBuffer()
    error = None
    try:
        with redirect_stdout(buffer):
            exec(compile(code, USER_FILE, "exec"), namespace)
            if scenario.get("after"):
                exec(compile(scenario["after"], "<проверка>", "exec"), namespace)
    except BaseException as exc:    # ловим всё, включая SystemExit
        error = error_text(exc)
    return namespace, buffer.getvalue(), error


def describe(scenario):
    """Приписка вида «Когда score = 95: » для сообщений об ошибках."""
    given = scenario.get("vars")
    if not given:
        return ""
    parts = [name + " = " + repr(value) for name, value in given.items()]
    return "Когда " + ", ".join(parts) + ": "


def check_scenario(scenario, namespace, stdout, error):
    """Сравнивает результат с ожидаемым. Возвращает список проблем (пустой, если всё верно)."""
    prefix = describe(scenario)
    if error:
        return [prefix + "программа завершилась с ошибкой."]

    problems = []

    if "expected_output" in scenario:
        wanted = clean_text(scenario["expected_output"])
        got = clean_text(stdout)
        if wanted != got:
            problems.append(
                prefix + "ожидался вывод:\n" + wanted + "\nа программа вывела:\n" + (got or "(ничего)")
            )

    for test in scenario.get("tests", []):
        try:
            value = normalize(eval(test["expr"], namespace))
        except Exception as exc:
            problems.append(prefix + test["expr"] + " вызвало ошибку: " + error_text(exc))
            continue
        if value != test["expected"]:
            problems.append(
                prefix + test["expr"] + " даёт " + repr(value) + ", а нужно " + repr(test["expected"])
            )
    return problems


def check_code(code, spec):
    """Полная проверка задания: требования к коду + все сценарии."""
    failures = []

    for needle, message in spec.get("require", []):
        if needle not in code:
            failures.append(message)
    for needle, message in spec.get("forbid", []):
        if needle in code:
            failures.append(message)

    scenarios = spec.get("scenarios") or [{}]
    passed = 0
    first_stdout = None
    first_error = None

    for scenario in scenarios:
        namespace, stdout, error = run_scenario(code, scenario)
        problems = check_scenario(scenario, namespace, stdout, error)
        if first_stdout is None:
            first_stdout = stdout

        if not problems:
            passed += 1
            continue
        if error and error == first_error:
            continue            # такая же ошибка уже показана, не повторяем
        if error and first_error is None:
            first_error = error
        failures.extend(problems)

    return {
        "ok": not failures,
        "stdout": first_stdout or "",
        "error": first_error,
        "failures": failures[:6],
        "passed": passed,
        "total": len(scenarios),
    }


def main():
    real_stdout = sys.stdout
    sys.stdout = io.StringIO()      # всё лишнее, что напечатает код при проверках, уйдёт сюда

    data = json.loads(sys.stdin.read())
    code = data["code"]
    spec = data.get("spec")

    if spec is None:
        # Режим «просто запустить»: показываем вывод и ошибку
        _, stdout, error = run_scenario(code, {})
        result = {"ok": error is None, "stdout": stdout, "error": error,
                  "failures": [], "passed": 0, "total": 0}
    else:
        result = check_code(code, spec)

    real_stdout.write(json.dumps(result))   # ASCII-вид JSON: без проблем с кодировкой
    real_stdout.flush()


main()
