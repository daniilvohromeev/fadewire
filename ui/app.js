"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const native = window.__TAURI__,
  invoke = (name, args = {}) =>
    native
      ? native.core.invoke(name, args)
      : Promise.reject("Откройте приложение Fadewire для работы со звуком");
const esc = (x) =>
  String(x)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const paths = {
  link: "M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2",
  tray: "M3 15v5h18v-5M12 3v12m-5-5 5 5 5-5",
  mixer:
    "M5 3v6m0 4v8M12 3v11m0 4v3M19 3v3m0 4v11M2 9h6v4H2zM9 14h6v4H9zM16 6h6v4h-6z",
  route:
    "M3 4h6v6H3zM15 14h6v6h-6zM9 7h7q2 0 2 2v5M6 14v4q0 1 1 1h4m-2-2 2 2-2 2",
  apps: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  keys: "M2 5h20v14H2zM6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1M8 15h8",
  game: "M8 6h8c3 0 4 2 5 7l.5 3c.4 3-2.2 4-4.1 2L15 15H9l-2.4 3C4.7 20 2 19 2.5 16l.5-3c1-5 2-7 5-7ZM6 10.5h4M8 8.5v4m7-1h.1m2.4-2h.1",
  chat: "M4 17a9 8 0 1 1 4 2l-5 2zM8 12h.1m3.9 0h.1m3.9 0h.1",
  media:
    "M9 17V6l12-3v11M9 9l12-3M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0ZM21 14a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z",
  aux: "M3 10v4m4-8v12m5-15v18m5-13v8m4-6v4",
  mic: "M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8",
  master: "M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14",
  mute: "M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6",
  headphones:
    "M3 14v-2a9 9 0 0 1 18 0v2M3 13h5v8H6q-3 0-3-3zM21 13h-5v8h2q3 0 3-3z",
  stream:
    "M8 7a7 7 0 0 0 0 10m8-10a7 7 0 0 1 0 10M5 4a11 11 0 0 0 0 16M19 4a11 11 0 0 1 0 16M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  power: "M12 2v9M6 5a9 9 0 1 0 12 0",
  reset: "M4 9a8.5 8.5 0 1 1 0 7M4 4v5h5",
  edit: "M4 5h6M4 11h4m-4 6h2m5-3 8-8 3 3-8 8-5 2z",
  close: "m6 6 12 12M6 18 18 6",
};
const icon = (key, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const names = ["Игра", "Чат", "Медиа", "AUX", "Микрофон", "Мастер"],
  symbols = ["game", "chat", "media", "aux", "mic", "master"];
const colors = [
  "#b99aff",
  "#64dfbd",
  "#ffbb6f",
  "#75baff",
  "#ff899f",
  "#e9ebfa",
];
const pages = ["Микшер", "Маршруты", "Приложения", "Клавиши"];
const presets = {
  Ровный: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  Погружение: [2, 4, 3, -1, -2, 0, 2, 4, 2, 1],
  "Чёткая речь": [-9, -6, -2, 0, -1, 2, 3, 2, 0, -2],
  "Мягкий бас": [4, 5, 3, 1, 0, 0, 0, -1, -1, 0],
  "Шаги · тактика": [-5, -4, -2, 0, 1, 2, 3, 4, 2, -1],
  "Гонки · мотор": [3, 4, 2, 1, -1, 0, 1, 2, 1, 0],
  "RPG · диалоги": [0, 1, -1, -2, 0, 2, 3, 2, 1, 0],
  Ночной: [-5, -4, -2, 0, 1, 2, 2, 0, -2, -3],
};
const frequencies = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const bands = (p) =>
  frequencies.map((hz, i) => ({
    hz,
    q: 1.15,
    db: presets[p][i],
    shape: "peak",
  }));
const fill = (n, v) => Array(n).fill(v);
const defaults = () => ({
  name: "Основной",
  routes: {
    inputs: fill(5, ""),
    denoise: fill(5, false),
    monitor: "",
    stream: "",
    overrides: fill(5, ""),
  },
  backup: "",
  mix: {
    mic_off: false,
    strips: names.slice(0, 5).map(() => ({
      eq: true,
      bands: bands("Ровный"),
      gate: -80,
      compression: 0,
      width: 1,
      pan: 0,
      trim: 0,
      normalize: 0,
      crossfeed: 0,
    })),
    buses: [
      [0.82, 0.7, 0.56, 0.4, 0.75, 0.86],
      [0.67, 0.6, 0.35, 0.3, 0.85, 0.85],
    ].map((levels, i) => ({
      levels,
      muted: [false, false, false, false, i === 0, false],
      solo: fill(5, false),
      balance: 0,
    })),
  },
});
let data = { profiles: [defaults()], index: 0, keys: fill(7, "") };
try {
  data = JSON.parse(localStorage.getItem("fadewire.v1")) || data;
} catch {}
try {
  data.profiles = data.profiles.map(migrate);
  if (!data.profiles.every(validProfile) || !data.profiles[data.index])
    throw Error();
} catch {
  data = { profiles: [migrate(defaults())], index: 0, keys: fill(7, "") };
}
let page = 0,
  bus = 0,
  channel = 0,
  band = 6,
  dynamics = false,
  running = false,
  busy = false,
  devices = { inputs: [], outputs: [] },
  apps = [],
  appError = "",
  drops = 0,
  backupActive = false;
let noticeTimer,
  saveTimer,
  posting = false,
  dirty = false;
const profile = () => data.profiles[data.index],
  routes = () => profile().routes,
  mix = () => profile().mix,
  strip = () => mix().strips[channel],
  current = () => mix().buses[bus];
const selected = (a, b) => (a === b ? "selected" : "");
const options = (items, x) =>
  items
    .map(
      (name, i) =>
        `<option value="${i}" ${selected(i, x)}>${esc(name)}</option>`,
    )
    .join("");
const db = (x) => (x > 0 ? "+" : "") + x.toFixed(1);
function notify(message) {
  const el = $("#notice");
  el.hidden = false;
  el.textContent = String(message);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (el.hidden = true), 5500);
}
$("#notice").onclick = () => ($("#notice").hidden = true);
function save() {
  try {
    localStorage.setItem("fadewire.v1", JSON.stringify(data));
  } catch {
    notify("Профиль не сохранён. Проверьте свободное место.");
  }
}
window.addEventListener("pagehide", save);
window.addEventListener("beforeunload", save);
async function update() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 180);
  if (!running) return;
  dirty = true;
  if (posting) return;
  posting = true;
  try {
    while (dirty && running) {
      dirty = false;
      await invoke("apply", { mix: mix() });
    }
  } catch (e) {
    notify(e);
  } finally {
    posting = false;
  }
}
function selectChannel(i) {
  if (i === 5) {
    go(1);
    return;
  }
  channel = i;
  $$(".strip").forEach((el, k) =>
    el.classList.toggle("selected", k === channel),
  );
  editor();
}
function render() {
  if (page === 0) $(".workspace").scrollTop = 0;
  $("nav").innerHTML = pages
    .map(
      (n, i) =>
        `<button title="${n}" aria-label="${n}" class="${i === page ? "on" : ""}" ${i === page ? 'aria-current="page"' : ""}>${icon(["mixer", "route", "apps", "keys"][i])}<span>${n}</span></button>`,
    )
    .join("");
  $$("nav button").forEach((b, i) => (b.onclick = () => go(i)));
  $("#profile").innerHTML = options(
    data.profiles.map((p) => p.name),
    data.index,
  );
  $("#profile").disabled = busy;
  $("#manage").disabled = busy;
  $("#transport").innerHTML =
    `<div class="switch">${["Для меня", "Стрим"].map((n, i) => `<button aria-pressed="${bus === i}" class="${bus === i ? "on" : ""}">${icon(i ? "stream" : "headphones")}${n}</button>`).join("")}</div>
    <div class="chat">${icon("game", 20)}Игра<label><input type="range" min="-100" max="100" value="${Math.round(current().balance * 100)}" aria-label="Баланс игры и чата"><small></small></label>Чат${icon("chat", 19)}</div>
    <button id="power" class="${running ? "stopping" : "primary"}" ${busy ? "disabled" : ""}>${icon("power", 17)}${busy ? "Подождите" : running ? "Остановить" : "Запустить"}</button>`;
  $$(".switch button").forEach(
    (b, i) =>
      (b.onclick = () => {
        bus = i;
        go(0);
      }),
  );
  const balance = $(".chat input"),
    label = () =>
      ($(".chat small").textContent =
        balance.value == 0
          ? "Баланс"
          : (balance.value < 0 ? "Игра +" : "Чат +") +
            Math.abs(balance.value) +
            "%");
  balance.oninput = () => {
    current().balance = balance.value / 100;
    label();
    update();
  };
  balance.ondblclick = () => {
    balance.value = 0;
    balance.oninput();
  };
  label();
  $("#power").onclick = power;
  if (page === 0) bank();
  else if (page === 1) routing();
  else if (page === 2) applications();
  else keyboard();
  footer();
}
function go(i) {
  if (page !== i) $(".workspace").scrollTop = 0;
  page = i;
  fade.fill(0);
  render();
  if (i === 2) refreshApps();
  if (i === 1) refreshDevices();
}
function footer() {
  const output = bus
    ? routes().stream
    : backupActive
      ? backupActive
      : routes().monitor;
  $("footer").innerHTML =
    `<i class="led ${running ? "live" : ""}"></i>${!native ? "Предпросмотр" : running ? "Звук включён" : "Звук остановлен"}
    <button class="device">${backupActive && !bus ? "Резерв · " : ""}${esc(display(output) || (bus ? "Выбрать выход стрима" : "Выбрать выход"))}</button>
    <span>${drops ? "Пропущено сэмплов · " + drops : ""}</span>
    <span>${waiting ? "Ожидание программ · " + waiting : ""}</span><button id="hide" title="Свернуть в трей">${icon("tray", 16)}</button><button class="end ${mix().mic_off ? "danger" : ""}">${icon("mic", 15)}${mix().mic_off ? "Включить микрофон" : "Отключить микрофон"}${data.keys[0] ? " · " + esc(data.keys[0]) : ""}</button>`;
  $(".device").onclick = () => go(1);
  $("#hide").onclick = () => invoke("hide_window").catch(notify);
  $("footer .end").onclick = () => shortcut(0);
}
function bank() {
  const b = current();
  $("main").innerHTML = `<section class="bank" aria-label="Каналы">${names
    .map((n, i) => {
      const key =
        i === 5
          ? bus
            ? routes().stream
            : backupActive
              ? backupActive
              : routes().monitor
          : routes().inputs[i];
      const source =
        (display(key) || "").replace(/^(Loop|In|App) · /, "") +
        (i < 5 && routes().extra[i].length
          ? " +" + routes().extra[i].length
          : "");
      const v = Math.round(b.levels[i] * 100);
      return `<div class="strip ${i === channel ? "selected" : ""} ${i === 5 ? "master" : ""}" style="--accent:${colors[i]}">
    <button class="stripname" title="${i === 5 ? "Выходы" : "Настроить канал"}">${icon(symbols[i], 21)}${n}</button>
    <button class="source" title="${esc(source || "Настроить маршрут")}">${esc(source || (i === 5 ? "Выбрать выход" : "Назначить вход"))}</button>
    <div class="readout"><span>${v}</span><small>%</small></div>
    <div class="fader"><div class="rail"><i style="height:${v}%"></i></div>
    <input type="range" min="0" max="100" value="${v}" aria-label="Громкость · ${n}">
    <div class="scale" aria-hidden="true">${[0, 6, 12, 24, 36, 48].map((d) => `<i style="top:${(d / 48) * 100}%">${d === 0 ? 0 : "−" + d}</i>`).join("")}</div>
    <div class="meter" title="Пиковый уровень, дБFS"><b><i></i></b><b><i></i></b></div></div>
    <div class="buttons"><button class="cut" aria-label="Отключить · ${n}" title="Отключить звук · ${n}">${icon("mute", 17)}</button>
    ${i < 5 ? `<button class="solo" aria-label="Соло · ${n}" title="Соло · ${n}">S</button>` : ""}<button class="link" aria-label="Связать уровни · ${n}" aria-pressed="${profile().linked[i]}" title="Менять громкость в обоих миксах">${icon("link", 15)}</button></div></div>`;
    })
    .join("")}</section><section class="editor"></section>`;
  $$(".strip").forEach((el, i) => {
    const input = el.querySelector("input");
    el.querySelector(".stripname").onclick = () => selectChannel(i);
    el.querySelector(".source").onclick = () => {
      if (i < 5) channel = i;
      go(1);
    };
    el.querySelector(".link").onclick = (e) => {
      profile().linked[i] = !profile().linked[i];
      e.currentTarget.setAttribute("aria-pressed", profile().linked[i]);
      save();
    };
    input.oninput = () => {
      setLevel(bus, i, input.value / 100);
      el.querySelector(".readout span").textContent = input.value;
      el.querySelector(".rail i").style.height = input.value + "%";
      update();
    };
    input.ondblclick = () => {
      input.value = 100;
      input.oninput();
    };
    el.querySelector(".cut").onclick = () => {
      b.muted[i] = !b.muted[i];
      states();
      update();
    };
    if (i < 5)
      el.querySelector(".solo").onclick = () => {
        b.solo[i] = !b.solo[i];
        states();
        update();
      };
  });
  states();
  editor();
}
function states() {
  const b = current();
  $$(".strip").forEach((el, i) => {
    el.classList.toggle(
      "mute",
      b.muted[i] ||
        (mix().mic_off && i === 4) ||
        (i < 5 && b.solo.some(Boolean) && !b.solo[i]),
    );
    el.querySelector(".cut").setAttribute("aria-pressed", b.muted[i]);
    if (i < 5)
      el.querySelector(".solo").setAttribute("aria-pressed", b.solo[i]);
  });
}
function presetName() {
  return (
    Object.keys(presets).find(
      (p) => JSON.stringify(bands(p)) === JSON.stringify(strip().bands),
    ) || "Свой"
  );
}
function editor() {
  const s = strip(),
    el = $(".editor");
  el.style.setProperty("--accent", colors[channel]);
  el.innerHTML = `<div class="eqtop"><div class="title">${icon(symbols[channel], 20)}${names[channel]}</div>
    <button class="plain ${dynamics ? "" : "on"}" id="eq">Эквалайзер</button><button class="plain ${dynamics ? "on" : ""}" id="fx">Обработка</button>
    <div class="tools">${
      dynamics
        ? ""
        : `<select id="preset" aria-label="Пресет эквалайзера">${Object.keys(
            presets,
          )
            .map((n) => `<option>${n}</option>`)
            .join("")}<option disabled>Свой</option></select>`
    }
    <button id="reset" title="Сбросить ${dynamics ? "обработку" : "эквалайзер"}">${icon("reset", 16)}</button>
    ${dynamics ? "" : `<input type="checkbox" class="toggle" aria-label="Включить EQ" ${s.eq ? "checked" : ""}>`}</div></div>`;
  $("#eq").onclick = () => {
    dynamics = false;
    editor();
  };
  $("#fx").onclick = () => {
    dynamics = true;
    editor();
  };
  $("#reset").onclick = () => {
    if (dynamics)
      Object.assign(s, {
        gate: -80,
        compression: 0,
        width: 1,
        pan: 0,
        trim: 0,
        normalize: 0,
        crossfeed: 0,
      });
    else s.bands = bands("Ровный");
    editor();
    update();
  };
  if (dynamics) {
    const params = [
      ["trim", "Усиление", -18, 12, 1, " дБ"],
      ["gate", "Порог гейта", -80, 0, 1, " дБ"],
      ["compression", "Компрессия", 0, 100, 100, "%"],
      ["width", "Ширина стерео", 0, 200, 100, "%"],
      ["pan", "Панорама", -100, 100, 100, "%"],
      ["normalize", "Автогромкость", 0, 100, 100, "%"],
      ["crossfeed", "Кроссфид", 0, 100, 100, "%"],
    ];
    el.insertAdjacentHTML(
      "beforeend",
      `<div class="dynamic">${params.map(([k, n, min, max, scale]) => `<label>${n}<output></output><input type="range" min="${min}" max="${max}" value="${Math.round(s[k] * scale)}"></label>`).join("")}</div>`,
    );
    $$(".dynamic input").forEach((x, i) => {
      const [k, , , , scale, unit] = params[i],
        label = () =>
          (x.previousElementSibling.textContent =
            k === "gate" && x.value == -80 ? "Выкл." : x.value + unit);
      x.oninput = () => {
        s[k] = x.value / scale;
        label();
        update();
      };
      label();
    });
    return;
  }
  el.insertAdjacentHTML(
    "beforeend",
    `<div class="shape"><div class="graph" aria-label="АЧХ при 48 кГц"></div><div class="params">
  <label>Полоса<select>${options(
    s.bands.map((_, i) => String(i + 1).padStart(2, "0")),
    band,
  )}</select></label>
  <label>Фильтр<select id="kind">${Object.entries(kinds)
    .map(([v, n]) => `<option value="${v}">${n}</option>`)
    .join("")}</select></label>
  ${[
    ["hz", "Частота, Гц", 20, 20000, 1],
    ["db", "Уровень, дБ", -12, 12, 0.1],
    ["q", "Добр. Q", 0.2, 12, 0.05],
  ]
    .map(
      ([k, n, min, max, step]) =>
        `<label>${n}<input type="number" data-key="${k}" min="${min}" max="${max}" step="${step}"></label>`,
    )
    .join("")}</div></div>`,
  );
  $("#preset").value = presetName();
  $("#preset").onchange = (e) => {
    s.bands = bands(e.target.value);
    s.eq = true;
    editor();
    update();
  };
  $(".toggle").onchange = (e) => {
    s.eq = e.target.checked;
    draw();
    update();
  };
  $("#kind").onchange = (e) => {
    s.bands[band].shape = e.target.value;
    changed();
  };
  $(".params select").onchange = (e) => {
    band = +e.target.value;
    draw();
  };
  $$(".params input").forEach(
    (x) =>
      (x.onchange = () => {
        s.bands[band][x.dataset.key] = clamp(+x.value, +x.min, +x.max);
        changed();
      }),
  );
  graph();
}
const clamp = (x, a, b) => Math.max(a, Math.min(x, b)),
  pos = (h) => Math.log10(h / 20) / 3;
function changed() {
  draw();
  $("#preset").value = presetName();
  update();
}
function graph() {
  const g = $(".graph"),
    ticks = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000],
    gain = [12, 6, 0, -6, -12];
  g.innerHTML = `<svg viewBox="0 0 1000 240" preserveAspectRatio="none">
    <defs><linearGradient id="wash" x1="0" y1="0" x2="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".29"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
    ${ticks.map((h) => `<path d="M${pos(h) * 1000} 0v240" stroke="#31333d"/>`).join("")}
    ${gain.map((d) => `<path d="M0 ${120 - d * 10}h1000" stroke="${d ? "#373843" : "#686a7c"}"/>`).join("")}
    <path id="area" fill="url(#wash)"/><path id="curve" fill="none" stroke="var(--accent)" stroke-width="2.3" vector-effect="non-scaling-stroke"/></svg>
    ${ticks.map((h) => `<span class="hz" style="left:${pos(h) * 100}%">${h >= 1000 ? h / 1000 + "k" : h}</span>`).join("")}
    ${gain.map((d) => `<span class="db" style="top:${50 - (d * 100) / 24}%">${d > 0 ? "+" : ""}${d}</span>`).join("")}
    ${strip()
      .bands.map(
        (_, i) => `<button class="dot" aria-label="Полоса ${i + 1}"></button>`,
      )
      .join("")}`;
  $$(".dot").forEach((dot, i) => {
    dot.onpointerdown = (e) => {
      band = i;
      dot.setPointerCapture(e.pointerId);
      draw();
    };
    dot.onpointermove = (e) => {
      if (!dot.hasPointerCapture(e.pointerId)) return;
      const r = g.getBoundingClientRect(),
        b = strip().bands[i];
      b.hz = Math.round(
        20 * 1000 ** clamp((e.clientX - r.left) / r.width, 0, 1),
      );
      if (!isCut(b))
        b.db =
          Math.round(
            clamp(12 - (24 * (e.clientY - r.top)) / r.height, -12, 12) * 10,
          ) / 10;
      changed();
    };
    dot.onclick = () => {
      band = i;
      draw();
    };
    dot.onkeydown = (e) => {
      const delta = { ArrowDown: -0.5, ArrowUp: 0.5 }[e.key];
      if (!delta) return;
      e.preventDefault();
      band = i;
      const b = strip().bands[i];
      if (isCut(b))
        b.hz = Math.round(clamp(b.hz * 2 ** (delta / 6), 20, 20000));
      else b.db = clamp(b.db + delta, -12, 12);
      changed();
    };
    dot.ondblclick = () => {
      strip().bands[i].db = 0;
      changed();
    };
  });
  draw();
}
function draw() {
  const s = strip(),
    amplitude = response(s.bands);
  const path = Array.from(
    { length: 401 },
    (_, i) =>
      `${i ? "L" : "M"}${i * 2.5} ${(120 - amplitude(20 * 1000 ** (i / 400)) * 10).toFixed(2)}`,
  ).join("");
  $("#curve").setAttribute("d", path);
  $("#area").setAttribute("d", path + "L1000 240H0Z");
  $(".graph").classList.toggle("off", !s.eq);
  $$(".dot").forEach((d, i) => {
    const b = s.bands[i];
    d.classList.toggle("active", i === band);
    d.style.left = pos(b.hz) * 100 + "%";
    d.style.top = clamp(50 - (amplitude(b.hz) * 100) / 24, 0, 100) + "%";
    d.title = b.hz + " Гц · " + db(b.db) + " дБ";
  });
  $(".params select").value = band;
  $("#kind").value = s.bands[band].shape;
  $('[data-key="db"]').disabled = isCut(s.bands[band]);
  $$(".params input").forEach((x) => (x.value = s.bands[band][x.dataset.key]));
}
function deviceMenu(list, value, placeholder, key, i = "") {
  const choices = ["", ...new Set([...list, ...(value ? [value] : [])])];
  return `<select aria-label="${placeholder} ${names[i] || ""}" data-route="${key}" data-index="${i}" ${running || busy ? "disabled" : ""}>${choices.map((n) => `<option value="${esc(n)}" ${selected(n, value)}>${esc(display(n) || placeholder)}${n && !list.includes(n) ? " (недоступно)" : ""}</option>`).join("")}</select>`;
}
function routing() {
  const r = routes(),
    out = devices.outputs.filter((n) => !profile().exclude.includes(n));
  $("main").innerHTML = `<section class="page">
  <div class="section"><h2>Маршруты</h2><div class="actions"><button id="refresh">${icon("reset")}Обновить</button><button id="system">Микшер Windows</button></div></div>
  <div class="settings"><label>Для меня${deviceMenu(out, r.monitor, "Выберите выход", "monitor")}</label>
  <label>Стрим${deviceMenu([...out, OBS], r.stream, "Без трансляции", "stream")}</label>
  </div>
  <div class="routing top"><span>Канал</span><span>Источник звука</span><span>Выход для меня</span><span>Шумоподавление</span></div>
  ${r.inputs
    .map(
      (
        input,
        i,
      ) => `<div class="routing"><span class="title" style="--accent:${colors[i]}">${icon(symbols[i])}${names[i]}</span>
    ${deviceMenu(devices.inputs, input, "Не назначен", "inputs", i)}${deviceMenu(out, r.overrides[i], "Общий выход", "overrides", i)}<input type="checkbox" class="toggle" aria-label="Шумоподавление · ${names[i]}" data-noise="${i}" ${r.denoise[i] ? "checked" : ""} ${running || busy ? "disabled" : ""}></div>`,
    )
    .join("")}
  <p>${running ? "Остановите звук, чтобы изменить маршруты." : "In — вход устройства. App — звук программы. Loop — весь выход Windows. Для OBS выберите «OBS · Fadewire» в поле «Стрим»."}</p>
  <p>App и Loop сохраняют исходное воспроизведение. Чтобы избежать эха, не дублируйте его в наушниках. Шумоподавление речи сводит звук в моно.</p><div id="advanced"></div></section>`;
  extras();
  $("#refresh").onclick = refreshDevices;
  $("#system").onclick = () => invoke("system_mixer").catch(notify);
  $$("[data-noise]").forEach(
    (x) =>
      (x.onchange = () => {
        r.denoise[+x.dataset.noise] = x.checked;
        save();
      }),
  );
  $$("[data-route]").forEach(
    (x) =>
      (x.onchange = () => {
        const k = x.dataset.route;
        if (k === "inputs") r.extra[+x.dataset.index] = [];
        if (k === "inputs" && x.value.startsWith("App · ")) {
          mix().buses[0].muted[+x.dataset.index] = true;
          notify(
            "Копия программы отключена в миксе «Для меня». Оригинал по-прежнему играет в Windows.",
          );
        }
        if (x.dataset.index !== "") r[k][+x.dataset.index] = x.value;
        else r[k] = x.value;
        save();
        extras();
        footer();
      }),
  );
}
async function refreshDevices() {
  if (!native) return;
  try {
    devices = await invoke("devices");
    rememberIds();
    if (!routes().monitor && !running)
      routes().monitor = devices.default_output;
    if (page === 1) routing();
    else if (page === 0 && !running) bank();
    footer();
  } catch (e) {
    notify(e);
  }
}
function applications() {
  $("main").innerHTML =
    `<section class="page"><div class="section"><h2>Приложения Windows</h2><div class="actions"><button id="refresh">${icon("reset")}Обновить</button><button id="system">Назначить выход в Windows</button></div></div>
  <p>Громкость приложения меняется во всей системе, включая сеансы одного процесса на разных выходах. Windows запоминает выбранный выход, в том числе после перезапуска. В списке можно вернуть выход по умолчанию.</p>
  ${
    apps.length
      ? apps
          .map(
            (
              a,
            ) => `<div class="row approle"><span>${esc(a.name)} · ${a.pid}</span><input aria-label="Громкость ${esc(a.name)}" type="range" min="0" max="100" value="${Math.round(a.volume * 100)}">
    <select aria-label="Выход приложения"><option disabled selected value="pending">Назначить выход</option>${selectHtml(
      devices.outputs.filter((n) => !profile().exclude.includes(n)),
      "none",
      "По умолчанию",
    )}</select>
    <button class="${a.muted ? "danger" : ""}">${icon(a.muted ? "mute" : "master")}${a.muted ? "Включить" : "Отключить"}</button></div>`,
          )
          .join("")
      : `<p>${esc(appError || "Запустите воспроизведение в приложении и обновите список.")}</p>`
  }</section>`;
  $("#refresh").onclick = () => refreshApps();
  $("#system").onclick = () => invoke("system_mixer").catch(notify);
  $$(".row").forEach((el, i) => {
    const a = apps[i];
    el.querySelector("select").onchange = async (e) => {
      const target = e.target;
      target.disabled = true;
      try {
        await invoke("route_app", {
          pid: a.pid,
          name: a.name,
          device: target.value,
        });
        notify(
          "Windows запомнила выход для " +
            a.name +
            ". При необходимости перезапустите программу.",
        );
      } catch (error) {
        target.value = "pending";
        notify(error);
      } finally {
        target.disabled = false;
      }
    };
    el.querySelector("input").onchange = (e) =>
      refreshApps({ pid: a.pid, volume: e.target.value / 100 });
    el.querySelector("button").onclick = () =>
      refreshApps({ pid: a.pid, muted: !a.muted });
  });
}
async function refreshApps(args = {}) {
  try {
    apps = await invoke("apps", args);
    appError = "";
  } catch (e) {
    apps = [];
    appError = String(e);
  }
  if (page === 2) applications();
}
const maps = [];
for (let side = 0; side < 2; side++)
  for (let i = 0; i < 6; i++)
    for (const [action, label] of [
      ["mute", "Вкл/выкл"],
      ["up", "Громче"],
      ["down", "Тише"],
    ])
      maps.push({
        side,
        i,
        action,
        label: `${side ? "Стрим" : "Для меня"} · ${names[i]} · ${label}`,
      });
const actions = [
  "Микрофон в обоих миксах",
  "Звук для меня",
  "Звук стрима",
  "Громче для меня",
  "Тише для меня",
  "Больше игры для меня",
  "Больше чата для меня",
  "Следующий выход для меня",
  ...maps.map((m) => m.label),
];
function keyboard() {
  const row = (a, i) =>
    `<label class="row"><span>${a}</span><input data-keymap="${i}" placeholder="Не назначено" maxlength="45" value="${esc(data.keys[i] || "")}"></label>`;
  $("main").innerHTML =
    `<section class="page"><div class="section"><h2>Глобальные клавиши</h2><button id="register" class="primary">Применить</button></div>
  <p>Например, Ctrl+Alt+M. Оставьте поле пустым, чтобы снять назначение.</p>
  ${actions.slice(0, 8).map(row).join("")}
  ${[0, 1]
    .map(
      (side) =>
        `<details><summary>Каналы · ${side ? "Стрим" : "Для меня"}</summary>${actions
          .slice(8 + side * 18, 26 + side * 18)
          .map((a, i) => row(a, 8 + side * 18 + i))
          .join("")}</details>`,
    )
    .join("")}
  ${midiSettings()}</section>`;
  $("#rescan").onclick = async () => {
    try {
      midiPorts = await invoke("midi_ports");
      $("#midi").innerHTML = selectHtml(midiPorts, data.midi, "Выключен");
    } catch (e) {
      notify(e);
    }
  };
  $("#register").onclick = async () => {
    const keys = $$("[data-keymap]").map((x) => x.value.trim());
    const cc = $$("[data-cc]").map((x) => x.valueAsNumber),
      name = $("#midi").value;
    if (
      cc.some((x) => !Number.isInteger(x) || x < 0 || x > 127) ||
      new Set(cc).size !== cc.length
    )
      return notify("Укажите уникальные номера MIDI CC от 0 до 127");
    if (
      keys.some(
        (k) => k && !/^(ctrl|control|shift|alt|super|cmdorctrl)\+/i.test(k),
      )
    )
      return notify("Добавьте Ctrl, Shift или Alt к каждой клавише");
    try {
      await invoke("shortcuts", { keys });
      await invoke("midi", { name });
      Object.assign(data, { keys, midi: name, cc });
      save();
      footer();
      notify("Назначения сохранены");
    } catch (e) {
      notify(e);
      await invoke("shortcuts", { keys: data.keys }).catch(notify);
      await invoke("midi", { name: data.midi || "" }).catch(notify);
    }
  };
}
function shortcut(i) {
  const m = mix(),
    b = m.buses[0];
  if (i === 7) return nextDevice().catch(notify);
  if (i >= 8) {
    const { side, i: n, action } = maps[i - 8];
    const target = m.buses[side];
    if (action === "mute") target.muted[n] = !target.muted[n];
    else setLevel(side, n, target.levels[n] + (action === "up" ? 0.05 : -0.05));
  }
  if (i === 0) m.mic_off = !m.mic_off;
  if (i === 1 || i === 2) {
    const target = m.buses[i - 1];
    target.muted[5] = !target.muted[5];
  }
  if (i === 3 || i === 4)
    setLevel(0, 5, b.levels[5] + (i === 3 ? 0.05 : -0.05));
  if (i === 5 || i === 6)
    b.balance = clamp(b.balance + (i === 5 ? -0.1 : 0.1), -1, 1);
  update();
  if (page === 0 && [5, 6].includes(i)) render();
  else {
    showLevels();
    footer();
  }
}
async function stop() {
  clearTimeout(timer);
  waiting = 0;
  await invoke("stop");
  running = false;
  backupActive = false;
  drops = 0;
}
async function power() {
  if (busy) return;
  if (!running && !routes().inputs.some(Boolean)) {
    go(1);
    notify("Выберите источник звука хотя бы для одного канала");
    return;
  }
  busy = true;
  render();
  try {
    if (running) await stop();
    else {
      devices = await invoke("devices");
      rememberIds();
      const r = chooseRoutes();
      await invoke("start", { routes: r, mix: mix() });
      running = true;
      update();
      page = 0;
      poll();
    }
  } catch (e) {
    notify(e);
    backupActive = false;
    if (!running) page = 1;
  } finally {
    busy = false;
    render();
  }
}
let fade = fill(12, 0),
  timer;
async function poll() {
  clearTimeout(timer);
  if (!running) return;
  try {
    const status = await invoke("status");
    if (!running) return;
    if (status.failed && !busy) {
      busy = true;
      try {
        const previous = backupActive || routes().monitor;
        await stop();
        devices = await invoke("devices");
        rememberIds();
        const r = chooseRoutes();
        if (
          r.monitor !== previous ||
          routes().overrides.some((k, i) => k && r.overrides[i] !== k)
        ) {
          await invoke("start", { routes: r, mix: mix() });
          running = true;
          notify("Выход · " + display(r.monitor));
        } else
          notify(
            "Устройство отключено. Проверьте маршруты и запустите звук снова.",
          );
      } finally {
        busy = false;
        render();
      }
    }
    if (status.waiting !== waiting) {
      waiting = status.waiting;
      footer();
    }
    if (status.drops !== drops) {
      drops = status.drops;
      footer();
    }
    if (page === 0)
      $$(".meter i").forEach((m, i) => {
        const x = status.peaks[bus][i];
        fade[i] = Math.max(x, fade[i] * 0.72);
        m.style.height =
          clamp(100 + (20 * Math.log10(fade[i] || 1e-8) * 100) / 48, 0, 100) +
          "%";
        m.classList.toggle("hot", x >= 1);
      });
  } catch (e) {
    notify(e);
  }
  if (running)
    timer = setTimeout(poll, document.hidden || page !== 0 ? 500 : 50);
}
function mixSafeOff() {
  return profile()?.mix.mic_off ?? true;
}
async function activate(i) {
  const micOff = mixSafeOff();
  if (running) await stop();
  data.index = i;
  if (micOff) mix().mic_off = true;
  save();
  $("dialog").close();
  go(0);
}
$("#profile").onchange = (e) => activate(+e.target.value).catch(notify);
$("#manage").innerHTML = icon("edit");
$("#close").innerHTML = icon("close");
$("#manage").onclick = () => {
  $("#name").value = profile().name;
  const list = devices.inputs
    .filter((n) => n.startsWith("App · "))
    .map((n) => n.slice(6));
  $("#trigger").innerHTML = selectHtml(
    [...new Set([...list, profile().trigger].filter(Boolean))],
    profile().trigger,
    "Только вручную",
  );
  $("#trigger").onchange = (e) => {
    const t = e.target.value;
    for (const p of data.profiles) if (p.trigger === t) p.trigger = "";
    profile().trigger = t;
    manualIndex = null;
    lastTrigger = "";
    save();
  };
  $("#delete").disabled = data.profiles.length === 1;
  $("#issue").textContent = "";
  $("dialog").show();
  $("#name").select();
};
function unique(name, except = -1) {
  if (
    !name ||
    name.length > 32 ||
    data.profiles.some((p, i) => i !== except && p.name === name)
  ) {
    $("#issue").textContent =
      "Выберите уникальное название длиной до 32 символов.";
    return false;
  }
  return true;
}
$("#rename").onclick = () => {
  const name = $("#name").value.trim();
  if (unique(name, data.index)) {
    profile().name = name;
    save();
    $("dialog").close();
    render();
  }
};
$("#copy").onclick = () => {
  const name = $("#name").value.trim();
  if (unique(name)) {
    data.profiles.push({ ...structuredClone(profile()), name, trigger: "" });
    activate(data.profiles.length - 1).catch(notify);
  }
};
$("#delete").onclick = async () => {
  if (data.profiles.length === 1) return;
  if ($("#delete").textContent === "Удалить") {
    $("#delete").textContent = "Подтвердить";
    return;
  }
  if (running) await stop();
  data.profiles.splice(data.index, 1);
  await activate(0);
};
$("dialog").onclose = () => ($("#delete").textContent = "Удалить");
$("#export").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(profile(), null, 2)], {
      type: "application/json",
    }),
  );
  a.download = "Fadewire.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("#import").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 50000) throw Error();
    const p = JSON.parse(await file.text());
    if (!validProfile(migrate(p))) throw Error();
    p.trigger = "";
    await invoke("validate", { mix: p.mix });
    if (!unique(p.name)) return;
    if (running) await stop();
    data.profiles.push(p);
    await activate(data.profiles.length - 1);
  } catch {
    $("#issue").textContent = "Не удалось прочитать профиль Fadewire.";
  } finally {
    e.target.value = "";
  }
};
render();
if (native) {
  connectControls();
  refreshDevices();
  native.event
    .listen("shortcut", (e) => shortcut(e.payload))
    .then(() => invoke("shortcuts", { keys: data.keys }))
    .catch(notify);
}
