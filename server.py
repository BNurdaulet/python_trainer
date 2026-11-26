"""
Сервер учебного сайта «Python с нуля».
Работает на стандартной библиотеке Python: ничего устанавливать не нужно.

Запуск:  python server.py        (или: python server.py 8080, чтобы выбрать порт)
"""

import json
import os
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

import checker
import lessons

BASE_DIR = Path(__file__).parent
STATIC_DIR = BASE_DIR / "static"
PROGRESS_FILE = BASE_DIR / "progress.json"

MAX_BODY = 100_000      # максимум байт в запросе
MAX_CODE = 20_000       # максимум символов в коде ученика

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
}

# Быстрый поиск по id: урок -> (уровень, урок), задание -> задание
LESSONS = {}
TASKS = {}
for level in lessons.LEVELS:
    for lesson in level["lessons"]:
        LESSONS[lesson["id"]] = (level, lesson)
        for task in lesson["tasks"]:
            TASKS[task["id"]] = task

progress_lock = threading.Lock()   # чтобы два запроса не писали в файл одновременно


# ---------- Прогресс (хранится в progress.json) ----------

def load_progress():
    """Возвращает список id решённых заданий."""
    try:
        data = json.loads(PROGRESS_FILE.read_text(encoding="utf-8"))
        return [task_id for task_id in data.get("solved", []) if task_id in TASKS]
    except (OSError, ValueError):
        return []


def save_progress(solved):
    PROGRESS_FILE.write_text(
        json.dumps({"solved": solved}, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def mark_solved(task_id):
    with progress_lock:
        solved = load_progress()
        if task_id not in solved:
            solved.append(task_id)
            save_progress(solved)
        return solved


def reset_progress():
    with progress_lock:
        save_progress([])


# ---------- Что отправляем в браузер ----------

def curriculum_view():
    """Список уровней и уроков (без теории) + прогресс."""
    levels = []
    for level in lessons.LEVELS:
        levels.append({
            "id": level["id"],
            "title": level["title"],
            "description": level["description"],
            "lessons": [
                {
                    "id": lesson["id"],
                    "title": lesson["title"],
                    "task_ids": [task["id"] for task in lesson["tasks"]],
                }
                for lesson in level["lessons"]
            ],
        })
    return {"levels": levels, "solved": load_progress()}


def lesson_view(lesson_id):
    """Один урок. Тесты и решения браузеру НЕ отправляем."""
    found = LESSONS.get(lesson_id)
    if found is None:
        return None
    level, lesson = found
    return {
        "id": lesson["id"],
        "title": lesson["title"],
        "level_id": level["id"],
        "level_title": level["title"],
        "number": level["lessons"].index(lesson) + 1,
        "theory": lesson["theory"],
        "tasks": [
            {key: task[key] for key in ("id", "title", "description", "starter", "hint")}
            for task in lesson["tasks"]
        ],
    }


# ---------- Обработчик запросов ----------

class Handler(BaseHTTPRequestHandler):

    def log_message(self, format, *args):
        pass    # не засоряем консоль

    # --- ответы ---

    def send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path):
        if not path.is_file():
            self.send_json({"error": "Не найдено"}, 404)
            return
        body = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", CONTENT_TYPES.get(path.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            return None
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except ValueError:
            return None

    # --- GET: страницы и данные ---

    def do_GET(self):
        path = unquote(urlparse(self.path).path)

        if path == "/":
            self.send_file(STATIC_DIR / "index.html")
        elif path.startswith("/static/"):
            target = (STATIC_DIR / path[len("/static/"):]).resolve()
            if STATIC_DIR.resolve() in target.parents:      # защита от путей вида ../
                self.send_file(target)
            else:
                self.send_json({"error": "Не найдено"}, 404)
        elif path == "/api/curriculum":
            self.send_json(curriculum_view())
        elif path.startswith("/api/lesson/"):
            view = lesson_view(path[len("/api/lesson/"):])
            if view is None:
                self.send_json({"error": "Урок не найден"}, 404)
            else:
                self.send_json(view)
        else:
            self.send_json({"error": "Не найдено"}, 404)

    # --- POST: запуск и проверка кода ---

    def do_POST(self):
        path = urlparse(self.path).path
        data = self.read_json()
        if not isinstance(data, dict):
            self.send_json({"error": "Неверный запрос"}, 400)
            return

        code = str(data.get("code", ""))[:MAX_CODE]

        if path == "/api/run":
            self.send_json(checker.run_code(code))

        elif path == "/api/check":
            task = TASKS.get(data.get("task_id"))
            if task is None:
                self.send_json({"error": "Задание не найдено"}, 404)
                return
            result = checker.check_task(task, code)
            result["solved"] = mark_solved(task["id"]) if result["ok"] else load_progress()
            self.send_json(result)

        elif path == "/api/solution":
            task = TASKS.get(data.get("task_id"))
            if task is None:
                self.send_json({"error": "Задание не найдено"}, 404)
                return
            self.send_json({"solution": task["solution"]})

        elif path == "/api/reset":
            reset_progress()
            self.send_json({"solved": []})

        else:
            self.send_json({"error": "Не найдено"}, 404)


def main():
    # На хостинге (Render и т.п.) порт приходит в переменной окружения PORT
    hosted = "PORT" in os.environ
    if hosted:
        port = int(os.environ["PORT"])
    else:
        port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    host = "0.0.0.0" if hosted else "127.0.0.1"
    try:
        server = ThreadingHTTPServer((host, port), Handler)
    except OSError:
        print("Порт", port, "занят. Попробуй другой: python server.py 8080")
        return

    url = "http://127.0.0.1:" + str(port)
    print("Сайт запущен:", url if not hosted else host + ":" + str(port), flush=True)
    if not hosted:
        print("Остановить: Ctrl+C")
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nСайт остановлен.")


if __name__ == "__main__":
    main()
