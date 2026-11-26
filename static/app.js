"use strict";

/* Python с нуля: логика страницы.
   Страница только показывает данные и отправляет код на сервер (server.py).
   Всю проверку выполняет Python на стороне сервера. */

const state = {
  levels: [],            // уровни и уроки (без теории)
  solved: new Set(),     // id решённых заданий
  current: null,         // id открытого урока
  lesson: null,          // данные открытого урока
  tasks: {},             // задания открытого урока по id
  attempts: {},          // неудачные проверки в этой сессии
};

const $ = (id) => document.getElementById(id);

/* ---------- Мелкие помощники ---------- */

async function api(path, body) {
  const options = body === undefined
    ? {}
    : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
  const response = await fetch(path, options);
  return response.json();
}

function esc(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Обычный текст урока: `код` и **жирный**
function inline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
}

// Простая подсветка синтаксиса Python для примеров
const KEYWORDS = new Set([
  "def", "return", "if", "elif", "else", "for", "while", "in", "not", "and", "or", "is",
  "class", "try", "except", "finally", "raise", "import", "from", "as", "break",
  "continue", "pass", "None", "True", "False", "with", "lambda",
]);
const BUILTINS = new Set([
  "print", "len", "range", "int", "float", "str", "list", "dict", "sum", "max", "min",
  "type", "sorted", "abs", "round", "input",
]);

function highlight(code) {
  const pattern = /(#.*)|([fFrR]?(?:"[^"\n]*"|'[^'\n]*'))|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)/g;
  let out = "";
  let last = 0;
  let match;
  while ((match = pattern.exec(code)) !== null) {
    out += esc(code.slice(last, match.index));
    const [text, comment, string, number, word] = match;
    if (comment) out += `<span style="color:var(--tok-c)">${esc(text)}</span>`;
    else if (string) out += `<span style="color:var(--tok-s)">${esc(text)}</span>`;
    else if (number) out += `<span style="color:var(--tok-n)">${esc(text)}</span>`;
    else if (word && KEYWORDS.has(word)) out += `<span style="color:var(--tok-k)">${esc(text)}</span>`;
    else if (word && BUILTINS.has(word)) out += `<span style="color:var(--tok-b)">${esc(text)}</span>`;
    else out += esc(text);
    last = pattern.lastIndex;
  }
  return out + esc(code.slice(last));
}

// Черновик кода хранится в браузере, чтобы он не пропадал при перезагрузке
function loadDraft(id) {
  try { return localStorage.getItem("draft:" + id); } catch { return null; }
}
function saveDraft(id, value) {
  try { localStorage.setItem("draft:" + id, value); } catch { /* не страшно */ }
}
function clearDraft(id) {
  try { localStorage.removeItem("draft:" + id); } catch { /* не страшно */ }
}

/* ---------- Прогресс ---------- */

function allLessons() {
  return state.levels.flatMap((level) => level.lessons);
}

function lessonStats(lesson) {
  const done = lesson.task_ids.filter((id) => state.solved.has(id)).length;
  return { done, total: lesson.task_ids.length };
}

function updateOverall() {
  const ids = allLessons().flatMap((lesson) => lesson.task_ids);
  const done = ids.filter((id) => state.solved.has(id)).length;
  $("overall-text").textContent = `Решено ${done} из ${ids.length}`;
  $("overall-fill").style.width = ids.length ? Math.round((done / ids.length) * 100) + "%" : "0";
}

function renderNav() {
  let html = "";
  for (const level of state.levels) {
    const ids = level.lessons.flatMap((lesson) => lesson.task_ids);
    const done = ids.filter((id) => state.solved.has(id)).length;
    html += `<section class="level">
      <h2><span class="level-num">Уровень ${level.id}</span>${esc(level.title)}</h2>
      <p class="level-desc">${esc(level.description)}</p>
      <p class="level-progress">${done} из ${ids.length} заданий</p>
      <ul>`;
    for (const lesson of level.lessons) {
      const stats = lessonStats(lesson);
      const finished = stats.done === stats.total;
      const current = lesson.id === state.current;
      html += `<li><a class="lesson-link${current ? " current" : ""}" href="#${lesson.id}"${current ? ' aria-current="page"' : ""}>
          <span class="mark" aria-hidden="true">${finished ? "✓" : ""}</span>
          <span>${esc(lesson.title)}${finished ? '<span class="sr-only"> (пройден)</span>' : ""}</span>
          <span class="count" aria-label="решено ${stats.done} из ${stats.total}">${stats.done}/${stats.total}</span>
        </a></li>`;
    }
    html += "</ul></section>";
  }
  html += `<div class="nav-footer"><button type="button" class="reset-progress">Сбросить прогресс</button></div>`;
  $("nav").innerHTML = html;
}

/* ---------- Урок ---------- */

function renderBlock(block, index) {
  if (block.type === "text") return `<p>${inline(block.text)}</p>`;
  if (block.type === "note") return `<aside class="note">${inline(block.text)}</aside>`;
  return `<div class="example" data-index="${index}">
      <pre class="code" translate="no"><code>${highlight(block.code)}</code></pre>
      <div class="example-actions"><button type="button" class="run-example"><span aria-hidden="true">▶ </span>Запустить пример</button></div>
      <pre class="out" translate="no" aria-live="polite" hidden></pre>
    </div>`;
}

function renderTask(task, number) {
  const draft = loadDraft(task.id);
  const value = draft === null ? task.starter : draft;
  return `<section class="task" data-task="${task.id}">
      <h3>Задание ${number}: ${esc(task.title)}
        <span class="badge"${state.solved.has(task.id) ? "" : " hidden"}>Решено</span></h3>
      <p>${inline(task.description)}</p>
      <textarea class="editor" id="editor-${task.id}" name="code-${task.id}" spellcheck="false" autocomplete="off"
        autocapitalize="off" translate="no" aria-label="Код для задания ${number}"
        aria-describedby="help-${task.id}">${esc(value)}</textarea>
      <p class="editor-help" id="help-${task.id}">Tab ставит отступ, Ctrl+Enter проверяет. Чтобы выйти из поля клавишей Tab, сначала нажми Esc.</p>
      <div class="task-actions">
        <button type="button" class="primary check">Проверить</button>
        <button type="button" class="run"><span aria-hidden="true">▶ </span>Запустить</button>
        <div class="aside">
          <button type="button" class="hint-btn" aria-expanded="false" aria-controls="hint-${task.id}">Подсказка</button>
          <button type="button" class="solution-btn" aria-expanded="false" aria-controls="solution-${task.id}">Решение</button>
          <button type="button" class="reset-code">Сбросить код</button>
        </div>
      </div>
      <div class="hint-box" id="hint-${task.id}" hidden></div>
      <div class="solution-box" id="solution-${task.id}" hidden></div>
      <div class="feedback" aria-live="polite"></div>
    </section>`;
}

function autosize(editor) {
  editor.style.height = "auto";
  editor.style.height = editor.scrollHeight + 2 + "px";
}

function nextLessonId(id) {
  const lessons = allLessons();
  const index = lessons.findIndex((lesson) => lesson.id === id);
  return index >= 0 && index + 1 < lessons.length ? lessons[index + 1].id : null;
}

function lessonIsDone() {
  return state.lesson.tasks.every((task) => state.solved.has(task.id));
}

function refreshProgress() {
  renderNav();
  updateOverall();
  document.querySelectorAll(".task").forEach((card) => {
    card.querySelector(".badge").hidden = !state.solved.has(card.dataset.task);
  });
  const banner = document.querySelector(".lesson-done");
  if (banner) banner.hidden = !lessonIsDone();
}

async function openLesson(id, { focus = true } = {}) {
  const lesson = await api("/api/lesson/" + id);
  if (lesson.error) return;

  state.current = lesson.id;
  state.lesson = lesson;
  state.tasks = {};
  lesson.tasks.forEach((task) => { state.tasks[task.id] = task; });
  history.replaceState(null, "", "#" + lesson.id);
  document.title = lesson.title + " | Python с нуля";

  const next = nextLessonId(lesson.id);
  const doneText = next ? "Урок пройден! Можно переходить дальше." : "Ты прошёл весь курс. Отличная работа!";

  $("content").innerHTML = `<article>
      <p class="eyebrow">Уровень ${lesson.level_id} · ${esc(lesson.level_title)} · урок ${lesson.number}</p>
      <h1 tabindex="-1">${esc(lesson.title)}</h1>
      <section class="theory">${lesson.theory.map(renderBlock).join("")}</section>
      <h2 class="tasks-title">Практика</h2>
      ${lesson.tasks.map((task, i) => renderTask(task, i + 1)).join("")}
      <div class="lesson-footer">
        <div class="lesson-done" hidden>${doneText}</div>
        ${next ? `<a class="next-lesson" href="#${next}">Следующий урок <span aria-hidden="true">→</span></a>` : ""}
      </div>
    </article>`;

  document.querySelectorAll(".editor").forEach(autosize);
  closeNav();
  refreshProgress();
  window.scrollTo(0, 0);
  // Чтобы экранный диктор и клавиатура начинали с заголовка нового урока
  if (focus) $("content").querySelector("h1").focus({ preventScroll: true });
}

function closeNav() {
  document.body.classList.remove("nav-open");
  $("nav-toggle").setAttribute("aria-expanded", "false");
}

/* ---------- Запуск и проверка ---------- */

function showError(card, message) {
  card.querySelector(".feedback").innerHTML = `<div class="result bad">${esc(message)}</div>`;
}

async function runExample(example) {
  const block = state.lesson.theory[Number(example.dataset.index)];
  const out = example.querySelector(".out");
  out.hidden = false;
  out.classList.remove("error");
  out.textContent = "Запускаю…";
  try {
    const result = await api("/api/run", { code: block.code });
    let text = result.stdout || "";
    if (result.error) {
      text += (text ? "\n" : "") + result.error;
      out.classList.add("error");
    }
    out.textContent = text || "(программа ничего не вывела)";
  } catch {
    out.textContent = "Нет связи с сервером. Запущен ли server.py?";
    out.classList.add("error");
  }
}

async function runTask(card) {
  const code = card.querySelector(".editor").value;
  try {
    const result = await api("/api/run", { code });
    let html = "";
    if (result.error) html += `<pre class="out error">${esc(result.error)}</pre>`;
    html += `<div class="out-label">Вывод программы:</div><pre class="out">${esc(result.stdout || "(пусто)")}</pre>`;
    card.querySelector(".feedback").innerHTML = html;
  } catch {
    showError(card, "Нет связи с сервером. Запущен ли server.py?");
  }
}

function renderResult(card, result) {
  let html = "";
  if (result.ok) {
    html += `<div class="result good"><strong>Верно!</strong> Пройдено ${result.passed} из ${result.total}.</div>`;
  } else {
    const items = (result.failures || []).map((f) => `<li>${esc(f)}</li>`).join("");
    html += `<div class="result bad"><strong>Пока не получилось.</strong> Пройдено ${result.passed} из ${result.total}.
      ${items ? `<ul>${items}</ul>` : ""}</div>`;
  }
  if (result.error) html += `<pre class="out error">${esc(result.error)}</pre>`;
  if (result.stdout) html += `<div class="out-label">Вывод программы:</div><pre class="out">${esc(result.stdout)}</pre>`;
  card.querySelector(".feedback").innerHTML = html;
}

async function checkTask(card) {
  const id = card.dataset.task;
  const button = card.querySelector(".check");
  button.disabled = true;
  button.textContent = "Проверяю…";
  try {
    const result = await api("/api/check", { task_id: id, code: card.querySelector(".editor").value });
    state.solved = new Set(result.solved || []);
    if (!result.ok) state.attempts[id] = (state.attempts[id] || 0) + 1;
    renderResult(card, result);
    refreshProgress();
  } catch {
    showError(card, "Нет связи с сервером. Запущен ли server.py?");
  } finally {
    button.disabled = false;
    button.textContent = "Проверить";
  }
}

function toggleHint(card) {
  const box = card.querySelector(".hint-box");
  if (box.hidden) box.textContent = "Подсказка: " + state.tasks[card.dataset.task].hint;
  box.hidden = !box.hidden;
  card.querySelector(".hint-btn").setAttribute("aria-expanded", String(!box.hidden));
}

async function showSolution(card) {
  const id = card.dataset.task;
  const box = card.querySelector(".solution-box");
  const button = card.querySelector(".solution-btn");
  if (!box.hidden) { box.hidden = true; button.setAttribute("aria-expanded", "false"); return; }

  // Решение открывается после двух неудачных проверок или после того, как задание решено
  if (!state.solved.has(id) && (state.attempts[id] || 0) < 2) {
    showError(card, "Решение откроется после двух неудачных проверок. Попробуй ещё раз или возьми подсказку.");
    return;
  }
  try {
    const data = await api("/api/solution", { task_id: id });
    box.innerHTML = `<div class="label">Один из возможных вариантов:</div><pre class="code" translate="no"><code>${highlight(data.solution)}</code></pre>`;
    box.hidden = false;
    button.setAttribute("aria-expanded", "true");
  } catch {
    showError(card, "Нет связи с сервером. Запущен ли server.py?");
  }
}

// Сброс можно отменить в течение 6 секунд: кнопка превращается в «Вернуть мой код»
const undoTimers = {};

function resetCode(card) {
  const id = card.dataset.task;
  const editor = card.querySelector(".editor");
  const button = card.querySelector(".reset-code");

  if (undoTimers[id]) {
    clearTimeout(undoTimers[id].timer);
    editor.value = undoTimers[id].previous;
    saveDraft(id, editor.value);
    delete undoTimers[id];
    button.textContent = "Сбросить код";
    autosize(editor);
    return;
  }
  if (editor.value === state.tasks[id].starter) return;

  const previous = editor.value;
  editor.value = state.tasks[id].starter;
  clearDraft(id);
  autosize(editor);
  button.textContent = "Вернуть мой код";
  undoTimers[id] = {
    previous,
    timer: setTimeout(() => { delete undoTimers[id]; button.textContent = "Сбросить код"; }, 6000),
  };
}

/* ---------- События ---------- */

let resetArmed = false;

$("content").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const card = button.closest(".task");

  if (button.classList.contains("run-example")) runExample(button.closest(".example"));
  else if (card && button.classList.contains("check")) checkTask(card);
  else if (card && button.classList.contains("run")) runTask(card);
  else if (card && button.classList.contains("hint-btn")) toggleHint(card);
  else if (card && button.classList.contains("solution-btn")) showSolution(card);
  else if (card && button.classList.contains("reset-code")) resetCode(card);
});

// Уроки открываются по адресу #id: работают ссылки, «назад» и открытие в новой вкладке
window.addEventListener("hashchange", () => {
  const id = location.hash.slice(1);
  if (id && id !== state.current) openLesson(id);
});

$("nav").addEventListener("click", async (event) => {
  if (event.target.closest(".lesson-link")) { closeNav(); return; }

  const reset = event.target.closest(".reset-progress");
  if (!reset) return;
  if (!resetArmed) {
    resetArmed = true;
    reset.classList.add("armed");
    reset.textContent = "Точно сбросить? Нажми ещё раз";
    setTimeout(() => { resetArmed = false; reset.classList.remove("armed"); reset.textContent = "Сбросить прогресс"; }, 4000);
    return;
  }
  resetArmed = false;
  await api("/api/reset", {});
  state.solved = new Set();
  state.attempts = {};
  refreshProgress();
});

$("nav-toggle").addEventListener("click", () => {
  const open = document.body.classList.toggle("nav-open");
  $("nav-toggle").setAttribute("aria-expanded", String(open));
  if (open) ($("nav").querySelector(".lesson-link.current") || $("nav").querySelector(".lesson-link"))?.focus();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.body.classList.contains("nav-open")) {
    closeNav();
    $("nav-toggle").focus();
  }
});

// Редактор кода: Tab, автоотступ, Ctrl+Enter, сохранение черновика
$("content").addEventListener("keydown", (event) => {
  const editor = event.target;
  if (!editor.classList || !editor.classList.contains("editor")) return;

  if (event.key === "Escape") { editor.dataset.free = "1"; return; }

  if (event.key === "Tab" && !event.shiftKey && editor.dataset.free !== "1") {
    event.preventDefault();
    editor.setRangeText("    ", editor.selectionStart, editor.selectionEnd, "end");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }

  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    checkTask(editor.closest(".task"));
    return;
  }

  if (event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    const pos = editor.selectionStart;
    const lineStart = editor.value.lastIndexOf("\n", pos - 1) + 1;
    const line = editor.value.slice(lineStart, pos);
    const indent = line.match(/^ */)[0] + (line.trimEnd().endsWith(":") ? "    " : "");
    editor.setRangeText("\n" + indent, pos, editor.selectionEnd, "end");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }
});

$("content").addEventListener("blur", (event) => {
  if (event.target.classList && event.target.classList.contains("editor")) delete event.target.dataset.free;
}, true);

$("content").addEventListener("input", (event) => {
  const editor = event.target;
  if (!editor.classList || !editor.classList.contains("editor")) return;
  saveDraft(editor.closest(".task").dataset.task, editor.value);
  autosize(editor);
});

/* ---------- Старт ---------- */

async function init() {
  try {
    const data = await api("/api/curriculum");
    state.levels = data.levels;
    state.solved = new Set(data.solved);

    const lessons = allLessons();
    const fromHash = lessons.find((lesson) => lesson.id === location.hash.slice(1));
    const firstOpen = lessons.find((lesson) => lessonStats(lesson).done < lesson.task_ids.length);
    updateOverall();
    renderNav();
    await openLesson((fromHash || firstOpen || lessons[0]).id, { focus: false });
  } catch {
    $("content").innerHTML = "<p>Не удалось связаться с сервером. Запусти <code>python server.py</code> и обнови страницу.</p>";
  }
}

init();
