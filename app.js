// One lesson, one step at a time. Opened by the Telegram bot with
//   ?day=2                 the whole lesson
//   &review=d1-cout,...    earlier steps to ask again first
//   &only=d2-build         just these steps (a retry)
// Answers go back through Telegram.WebApp.sendData, which allows 4096 bytes.
const tg = window.Telegram?.WebApp;
const params = new URLSearchParams(location.search);
const day = Number(params.get("day")) || 1;
const ids = (name) => (params.get(name) || "").split(",").filter(Boolean);
const key = "cpp:" + location.search;
const $ = (id) => document.getElementById(id);

let lesson, steps;
let state = { at: 0, answers: {}, ms: 0 };
let lastSeen = Date.now();

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function highlight(line) {
  const node = el("span");
  const token = /(\/\/.*)|("(?:\\.|[^"\\])*"|<\w+>)|(#\w+|\b(?:int|double|void|bool|char|auto|const|return|if|else|for|while|struct|class|true|false)\b)|(\b\d[\d.]*)/g;
  let last = 0;
  for (const m of line.matchAll(token)) {
    node.append(line.slice(last, m.index));
    node.append(el("span", { className: m[1] ? "cm" : m[2] ? "str" : m[3] ? "kw" : "num" }, m[0]));
    last = m.index + m[0].length;
  }
  node.append(line.slice(last));
  return node;
}

const row = (line, i, tag = "div") =>
  el(tag, { className: "row" }, el("b", {}, String(i + 1)), highlight(line));

const code = (lines) => el("div", { className: "code" }, ...lines.map((l, i) => row(l, i)));

function save() {
  // Time away from the page does not count: at most 3 minutes per action.
  state.ms += Math.min(Date.now() - lastSeen, 180000);
  lastSeen = Date.now();
  try { localStorage.setItem(key, JSON.stringify(state)); } catch { /* private mode */ }
}

function reveal(box, step, right) {
  box.append(el("p", { className: "verdict " + (right ? "good" : "bad") }, right ? "答對了" : "不是這個"));
  if (step.diag) box.append(el("p", { className: "label" }, "編譯器說"), el("pre", { className: "wrap" }, step.diag));
  if (step.output) box.append(el("p", { className: "label" }, "實際執行的輸出"), el("pre", { className: "wrap" }, step.output));
  box.append(...step.why.map((t) => el("p", {}, t)));
}

const views = {
  read(box, step) {
    if (step.diagram) box.append(el("pre", {}, step.diagram.join("\n")));
    if (step.code) box.append(code(step.code));
    if (step.notes) {
      box.append(el("dl", {}, ...step.notes.flatMap(([line, note]) =>
        [el("dt", {}, highlight(line)), el("dd", {}, note)])));
    }
    if (step.after) box.append(...step.after.map((t) => el("p", {}, t)));
    return true;
  },

  choice(box, step) {
    const picked = state.answers[step.id];
    const done = picked !== undefined;
    if (step.code) box.append(code(step.code));
    step.options.forEach((text, i) => {
      const button = el("button", { type: "button", className: "option", disabled: done }, text);
      if (done && i === step.correct) button.classList.add("good");
      else if (i === picked) button.classList.add("bad");
      button.onclick = () => answer(step, i);
      box.append(button);
    });
    if (done) reveal(box, step, picked === step.correct);
    return done;
  },

  bug(box, step) {
    const picked = state.answers[step.id];
    const done = picked !== undefined;
    box.append(el("div", { className: "code" }, ...step.code.map((line, i) => {
      const button = row(line, i, "button");
      button.type = "button";
      button.disabled = done;
      if (done && i === step.line - 1) button.classList.add("good");
      else if (i + 1 === picked) button.classList.add("bad");
      button.onclick = () => answer(step, i + 1);
      return button;
    })));
    if (done) reveal(box, step, picked === step.line);
    return done;
  },

  arrange(box, step) {
    const order = state.answers[step.id] || [];
    // Numbered like the real file, so they match the compiler's messages.
    const before = step.before || [];
    const fixed = (lines, from) => lines.map((l, i) => {
      const node = row(l, from + i);
      node.classList.add("fixed");
      return node;
    });
    const lines = order.map((t, at) => {
      const button = row(step.tiles[t], before.length + at, "button");
      button.type = "button";
      button.setAttribute("aria-label", "移除 " + step.tiles[t].trim());
      button.onclick = () => answer(step, order.filter((x) => x !== t));
      return button;
    });
    if (!lines.length) lines.push(el("div", { className: "row cm" }, "（點下面的程式碼放進來）"));
    box.append(
      el("p", { className: "label" }, "你的程式，點一下可以拿掉"),
      el("div", { className: "code" }, ...fixed(before, 0), ...lines, ...fixed(step.tail || [], before.length + order.length)),
      el("p", { className: "label" }, "可以用的程式碼，有幾行是多的"),
      ...step.tiles.map((text, t) => [text, t]).filter(([, t]) => !order.includes(t)).map(([text, t]) => {
        const button = el("button", { type: "button", className: "tile" }, highlight(text.trim()));
        button.onclick = () => answer(step, [...order, t]);
        return button;
      }));
    return order.length > 0;
  },

  say(box, step) {
    const input = el("textarea", { maxLength: 400, value: state.answers[step.id] || "", placeholder: step.hint });
    input.setAttribute("aria-label", "你的回答");
    input.oninput = () => {
      state.answers[step.id] = input.value;
      save();
      $("next").disabled = !input.value.trim();
    };
    box.append(input);
    return Boolean(input.value.trim());
  },
};

function answer(step, value) {
  state.answers[step.id] = value;
  save();
  const y = scrollY;
  render();
  scrollTo(0, y);
}

function render() {
  const step = steps[state.at];
  const box = $("step");
  box.replaceChildren(el("h1", {}, step.title), ...(step.text || []).map((t) => el("p", {}, t)));
  const ready = views[step.type](box, step);
  $("where").textContent = `Day ${day}　${lesson.title}　${state.at + 1}／${steps.length}` + (step.again ? "　複習" : "");
  $("bar").replaceChildren(...steps.map((_, i) => el("i", { className: i <= state.at ? "on" : "" })));
  $("next").textContent = state.at < steps.length - 1 ? "下一步" : "送出，讓 Mac 執行和批改";
  $("next").disabled = !ready;
}

$("next").onclick = () => {
  if (state.at < steps.length - 1) {
    state.at += 1;
    save();
    render();
    scrollTo(0, 0);
    return;
  }
  save();
  const data = JSON.stringify({ day, answers: state.answers, minutes: Math.round(state.ms / 60000) });
  if (!tg || tg.platform === "unknown") {
    alert("請從 Telegram 的按鈕打開，才能送出答案。");
    return;
  }
  tg.sendData(data);
  try { localStorage.removeItem(key); } catch { /* private mode */ }
};

async function load(n) {
  const res = await fetch(`lessons/day${String(n).padStart(2, "0")}.json`, { cache: "no-cache" });
  if (!res.ok) throw new Error(`第 ${n} 課讀不到（${res.status}）`);
  return res.json();
}

async function start() {
  tg?.ready();
  tg?.expand();
  if (tg?.colorScheme) document.documentElement.style.colorScheme = tg.colorScheme;
  lesson = await load(day);
  const again = await Promise.all(ids("review").map(async (id) => {
    const old = await load(Number(id.match(/^d(\d+)-/)[1]));
    return { ...old.steps.find((s) => s.id === id), again: true };
  }));
  const only = ids("only");
  steps = [...again, ...lesson.steps.filter((s) => !only.length || only.includes(s.id))];
  try { state = JSON.parse(localStorage.getItem(key)) || state; } catch { /* start fresh */ }
  render();
}

start().catch((err) => {
  $("step").replaceChildren(el("h1", {}, "課程沒有載入成功"), el("p", {}, String(err.message)), el("p", {}, "確認網路後，關掉再打開一次。"));
  $("next").hidden = true;
});
