"""
Запуск кода ученика в отдельном процессе с ограничением по времени.
Сам код выполняет runner.py, а здесь мы его запускаем и забираем ответ.
"""

import json
import subprocess
import sys
from pathlib import Path

RUNNER = Path(__file__).with_name("runner.py")
TIMEOUT_SECONDS = 3


def run_code(code, spec=None):
    """
    Запускает код. Если spec не задан, просто выполняет его и возвращает вывод.
    Если задан, ещё и проверяет результат по тестам задания.
    """
    payload = json.dumps({"code": code, "spec": spec})   # ASCII-строка

    try:
        done = subprocess.run(
            [sys.executable, "-I", str(RUNNER)],   # -I: изолированный режим Python
            input=payload,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=TIMEOUT_SECONDS,
        )
    except subprocess.TimeoutExpired:
        return {
            "ok": False, "stdout": "", "passed": 0, "total": 0, "failures": [],
            "error": "Программа работала дольше "
                     + str(TIMEOUT_SECONDS)
                     + " секунд. Проверь, нет ли бесконечного цикла.",
        }

    try:
        return json.loads(done.stdout)
    except ValueError:
        details = done.stderr.strip().splitlines()
        return {
            "ok": False, "stdout": "", "passed": 0, "total": 0, "failures": [],
            "error": "Не удалось проверить код. " + (details[-1] if details else ""),
        }


def check_task(task, code):
    """Проверяет решение ученика по описанию задания из lessons.py."""
    spec = {
        "require": task.get("require", []),
        "forbid": task.get("forbid", []),
        "scenarios": task["cases"],
    }
    return run_code(code, spec)
