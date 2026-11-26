"""
Проверка учебной программы: решение каждого задания должно проходить его тесты,
а заготовка (starter) тесты проходить не должна.

Запуск:  python check_lessons.py
"""

import checker
import lessons

problems = 0
count = 0

for level in lessons.LEVELS:
    for lesson in level["lessons"]:
        for task in lesson["tasks"]:
            count += 1
            solution = checker.check_task(task, task["solution"])
            starter = checker.check_task(task, task["starter"])

            if solution["ok"]:
                print("OK      ", task["id"], "-", task["title"])
            else:
                problems += 1
                print("ОШИБКА  ", task["id"], "- решение не проходит свои тесты:")
                print("         ", solution["failures"], solution["error"])

            if starter["ok"]:
                problems += 1
                print("ВНИМАНИЕ", task["id"], "- заготовка уже проходит тесты (задание слишком лёгкое)")

print()
print("Заданий:", count, "| Проблем:", problems)
