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
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42",
  moon: "M20.8 13.4A9 9 0 0 1 10.6 3.2a9 9 0 1 0 10.2 10.2Z",
  gear: "M10 2h4l.6 2.8 1.8 1 2.7-.85 2 3.5-2.05 2v3l2.05 2-2 3.5-2.7-.85-1.8 1-.6 2.9h-4l-.6-2.9-1.8-1-2.7.85-2-3.5 2.05-2v-3l-2.05-2 2-3.5 2.7.85 1.8-1zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0",
  dots: "M4 12h.2M12 12h.2M20 12h.2",
  plus: "M12 5v14M5 12h14",
  pads: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  grip: "M8 5h.3M8 12h.3M8 19h.3M15 5h.3M15 12h.3M15 19h.3",
  play: "M7 4l12 8-12 8z",
  down: "M6 9l6 6 6-6",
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
let data = { profiles: [defaults()], index: 0, keys: fill(7, "") };
try {
  data =
    JSON.parse(
      localStorage.getItem("fadewire.v3") ||
        localStorage.getItem("fadewire.v2") ||
        localStorage.getItem("fadewire.v1"),
    ) || data;
} catch {}
try {
  data.profiles = data.profiles.map(migrate);
  if (!data.profiles.every(validProfile) || !data.profiles[data.index])
    throw Error();
} catch {
  data = { profiles: [migrate(defaults())], index: 0, keys: fill(7, "") };
}
let channel = 0,
  band = 6,
  effectsOpen = true,
  running = false,
  busy = false,
  devices = { inputs: [], outputs: [] },
  apps = [],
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
  current = () => mix().buses[0],
  streaming = () => !!routes().stream;
const selected = (a, b) => (a === b ? "selected" : "");
const options = (items, x) =>
  items
    .map(
      (name, i) =>
        `<option value="${i}" ${selected(i, x)}>${esc(name)}</option>`,
    )
    .join("");
function pickerOptions(markup) {
  return CSS.supports("appearance", "base-select")
    ? "<button type='button'><selectedcontent></selectedcontent></button>" +
        markup
    : markup;
}
const db = (x) => (x > 0 ? "+" : "") + x.toFixed(1);
function notify(message) {
  if ($("#preferences").open && $("#settings-note")) {
    $("#settings-note").textContent = String(message);
    return;
  }
  const el = $("#notice");
  el.hidden = false;
  el.textContent = String(message);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (el.hidden = true), 5500);
}
$("#notice").onclick = () => ($("#notice").hidden = true);
function save() {
  try {
    localStorage.setItem("fadewire.v3", JSON.stringify(data));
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
      const { echo, echo_delay } = routes();
      const channels = profile().channels.map(
        ({ slot, denoise, spatial, angle }) => ({
          slot,
          denoise,
          spatial,
          angle,
        }),
      );
      await invoke("apply", {
        mix: mix(),
        processing: { channels, echo, echo_delay },
      });
    }
  } catch (e) {
    notify(e);
  } finally {
    posting = false;
  }
}
function render() {
  $(".desk").classList.toggle("boot", skeleton);
  $("main").setAttribute("aria-busy", skeleton);
  $("#transport").inert = skeleton;

  $("#preferences-btn").innerHTML = icon("gear", 19);
  $("#preferences-btn").onclick = openSettings;
  $("#preferences-btn").disabled = busy || skeleton;
  $("#profile").innerHTML = pickerOptions(
    options(
      data.profiles.map((p) => p.name),
      data.index,
    ),
  );
  $("#profile").title = profile().name;
  $("#profile").disabled = busy || skeleton;
  $("#manage").disabled = busy || skeleton;
  $("#transport").innerHTML =
    `<div class="mode"><button id="stream-mode" role="switch" aria-checked="${streaming()}" ${disabledState()} title="Виртуальный выход для OBS и отдельные уровни для зрителей">${icon("stream", 18)}Стрим<i></i></button>${streaming() ? `<span class="stream-status" title="В OBS добавьте устройство захвата входного аудиопотока Fadewire Stream">${readySlot(6) ? "Fadewire Stream" : "Нет выхода"}</span>` : ""}</div>
    <div class="chat">${icon("game", 20)}Игра<label><input type="range" min="-100" max="100" value="${Math.round(current().balance * 100)}" aria-label="Баланс игры и чата"><small></small></label>Чат${icon("chat", 19)}</div>
    ${channelTools()}<button id="power" class="${running ? "stopping" : "primary"}" ${busy ? "disabled" : ""}>${icon("power", 17)}${busy ? "Подождите" : running ? "Остановить" : "Запустить"}</button>`;
  $("#stream-mode").onclick = toggleStreaming;
  $(".chat").hidden = mix().chat === null;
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
  bank();
  footer();
}
function footer() {
  if (skeleton) {
    $("footer").innerHTML =
      '<i class="led"></i><span role="status">Подключаем аудиоустройства…</span>';
    return;
  }
  const output = backupActive || routes().monitor;
  const micAction =
    (mix().mic_off ? "Включить микрофон" : "Отключить микрофон") +
    (data.keys[0] ? " · " + data.keys[0] : "");
  $("footer").innerHTML =
    `<i class="led ${running ? "live" : ""}"></i>${!native ? "Предпросмотр" : running ? "Звук включён" : "Звук остановлен"}
    <button class="device">${backupActive ? "Резерв · " : ""}${esc(display(output) || "Выбрать выход")}</button>
    ${drops ? `<span class="drops" title="Пропущено сэмплов · ${drops}">Пропущено сэмплов · ${drops}</span>` : ""}
    <button class="end ${mix().mic_off ? "danger" : ""}" aria-label="${esc(micAction)}" title="${esc(micAction)}">${icon("mic", 15)}<span>${esc(micAction)}</span></button>
    <span class="app-version" title="Версия Fadewire">${esc(updates.version)}</span>`;
  $(".device").onclick = openSettings;
  $("footer .end").onclick = () => shortcut(0);
  const hint = $("#setup-hint");
  if (hint) {
    const missing = requiredSlots().some((id) => !readySlot(id));
    hint.hidden =
      !connectionError && !missing && devices.system_default === endpoint(1);
    hint.innerHTML = hint.hidden
      ? ""
      : `<span>${esc(setupStatus())}</span><button id="fix-output">${missing || connectionError ? "Подключить" : "Звук Windows"}</button>`;
    if (!hint.hidden)
      $("#fix-output").onclick = async () => {
        if (!missing && !connectionError)
          return invoke("sound_settings").catch(notify);
        if (running || busy) return openSettings();
        $("#fix-output").disabled = true;
        await connectVirtual();
        render();
      };
  }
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
  el.dataset.slot = profile().channels[channel].slot;
  el.setAttribute(
    "aria-label",
    "Настройки канала " + profile().channels[channel].name,
  );
  const source = profile().channels[channel];
  const effects = [
    ["trim", "Усиление", -18, 12, 1, " дБ"],
    ["width", "Ширина", 0, 200, 100, "%"],
    ["compression", "Компрессия", 0, 100, 100, "%"],
    ["gate", "Порог гейта", -80, 0, 1, " дБ"],
    ["pan", "Панорама", -100, 100, 100, "%"],
    ["normalize", "Автогромкость", 0, 100, 100, "%"],
    ["crossfeed", "Кроссфид", 0, 100, 100, "%"],
  ];
  el.innerHTML = `<div class="drawer-head">
    <h2>${icon(symbols[channel], 22)}<span>${names[channel]}</span></h2>
    <button id="drawer-format" class="cable-label" title="Формат канала">${esc(cableText(source.slot))}</button>
    <button id="panel-close" aria-label="Закрыть настройки канала" title="Закрыть · Esc">${icon("close")}</button>
  </div>
  <button id="drawer-device" title="Выбрать устройство">${icon(channel === mic() ? "mic" : "headphones", 15)}<span>${esc(hardwareSummary(channel))}</span>${icon("down", 14)}</button>
  <div class="eqhead">
    <h3>Эквалайзер</h3>
    <button class="plain" id="reset" title="Сбросить эквалайзер" aria-label="Сбросить эквалайзер">${icon("reset", 15)}</button>
    <input type="checkbox" class="toggle" aria-label="Включить EQ" ${s.eq ? "checked" : ""}>
  </div>
  <select id="preset" aria-label="Пресет эквалайзера">${Object.keys(presets)
    .map((n) => `<option>${n}</option>`)
    .join("")}<option disabled>Свой</option></select>
  <div class="graph" aria-label="АЧХ при 48 кГц"></div>
  <div class="params">
    <label class="band-picker">Полоса <select aria-label="Полоса">${options(
      s.bands.map((_, i) => String(i + 1).padStart(2, "0")),
      band,
    )}</select></label>
    <select id="kind" aria-label="Фильтр">${Object.entries(kinds)
      .map(([v, n]) => `<option value="${v}">${n}</option>`)
      .join("")}</select>
    ${[
      ["hz", "Частота, Гц", 20, 20000, 1],
      ["db", "Уровень, дБ", -12, 12, 0.1],
      ["q", "Добр. Q", 0.2, 12, 0.05],
    ]
      .map(
        ([k, n, min, max, step]) =>
          `<label>${n}<input type="number" data-key="${k}" min="${min}" max="${max}" step="${step}"></label>`,
      )
      .join("")}
  </div>
  <div class="eqhead">
    <button id="fx" aria-controls="effects" aria-expanded="${effectsOpen}">Обработка ${icon("down", 15)}</button>
    <button class="plain" id="reset-fx" aria-label="Сбросить обработку" title="Сбросить обработку">${icon("reset", 15)}</button>
  </div>
  <div class="dynamic" id="effects" role="region" aria-label="Обработка звука" tabindex="0" ${effectsOpen ? "" : "hidden"}>
    <label class="noise-control" title="Подавление фонового шума для речи">Шумоподавление<input class="toggle" type="checkbox" data-noise="${channel}" ${source.denoise ? "checked" : ""}></label>
    ${channel !== mic() ? spatialControls(source, channel) : ""}
    ${effects.map(([k, n, min, max, scale]) => `<label>${n}<input type="range" data-effect="${k}" min="${min}" max="${max}" value="${Math.round(s[k] * scale)}"><output></output></label>`).join("")}
  </div>`;
  $("#effects [data-noise]").onchange = (e) => {
    source.denoise = e.target.checked;
    update();
  };
  bindSpatial(el);
  $("#panel-close").onclick = closeDrawer;
  $("#drawer-format").onclick = () => openChannel(channel, true);
  $("#drawer-device").onclick = () => openDevices(channel);
  $("#fx").onclick = () => {
    effectsOpen = !effectsOpen;
    $("#fx").setAttribute("aria-expanded", effectsOpen);
    $("#effects").hidden = !effectsOpen;
  };
  $("#reset").onclick = () => {
    s.bands = bands("Ровный");
    changed();
  };
  $("#reset-fx").onclick = () => {
    const initial = stripDefaults();
    for (const [key] of effects) s[key] = initial[key];
    source.denoise = false;
    source.spatial = 0;
    source.angle = 30;
    $("#effects [data-noise]").checked = false;
    syncSpatial(channel);
    refreshEffects();
    update();
  };
  function refreshEffects() {
    $$("#effects [data-effect]").forEach((input, i) => {
      const [key, , , , scale, unit] = effects[i];
      input.value = Math.round(s[key] * scale);
      const sync = () => {
        input.nextElementSibling.textContent =
          key === "gate" && input.value == -80 ? "Выкл." : input.value + unit;
        input.style.setProperty(
          "--position",
          (100 * (+input.value - input.min)) / (input.max - input.min) + "%",
        );
      };
      input.oninput = () => {
        s[key] = input.value / scale;
        sync();
        update();
      };
      sync();
    });
  }
  refreshEffects();
  $("#preset").value = presetName();
  $("#preset").onchange = (e) => {
    s.bands = bands(e.target.value);
    s.eq = true;
    $(".editor .toggle").checked = true;
    changed();
  };
  $(".editor .toggle").onchange = (e) => {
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
    ${ticks.map((h) => `<path d="M${pos(h) * 1000} 0v240" stroke="var(--grid-x)"/>`).join("")}
    ${gain.map((d) => `<path d="M0 ${120 - d * 10}h1000" stroke="${d ? "var(--grid-y)" : "var(--grid-zero)"}"/>`).join("")}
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
let appRevision = 0;
async function refreshApps() {
  const request = ++appRevision;
  try {
    const snapshot = await invoke("apps");
    if (request !== appRevision) return;
    sessionSnapshot = snapshot;
    apps = selectSessions(snapshot, apps);
    devices.programs = [...new Set(apps.map((a) => a.name))];
  } catch {
    // Keep the last confirmed assignment through a transient enumeration failure.
    return;
  }
  renderTiles();
}
function keyboard() {
  const row = shortcutRow;
  $("#key-editor").innerHTML = `<section class="key-panel">
  <p>Нажмите «Назначить», затем сочетание или F1–F24. Esc отменяет запись, Delete снимает назначение. Изменения сохраняются сразу.</p>
  <div id="key-status" role="status"></div>
  ${actions.slice(0, 8).map(row).join("")}
  ${[0, 1]
    .map(
      (side) =>
        `<details><summary>Каналы · ${side ? "Стрим" : "Для меня"}</summary>${actions
          .slice(
            8 + (side * maps.length) / 2,
            8 + ((side + 1) * maps.length) / 2,
          )
          .map((a, i) => row(a, 8 + (side * maps.length) / 2 + i))
          .join("")}</details>`,
    )
    .join("")}
  ${midiSettings()}</section>`;
  bindKeys();
  $("#rescan").onclick = async () => {
    try {
      midiPorts = await invoke("midi_ports");
      $("#midi").innerHTML = selectHtml(midiPorts, data.midi, "Выключен");
    } catch (e) {
      notify(e);
    }
  };
  $("#register").onclick = async () => {
    const cc = $$("[data-cc]").map((x) =>
        x.value === "" ? null : x.valueAsNumber,
      ),
      name = $("#midi").value;
    if (
      cc.some(
        (x) => x !== null && (!Number.isInteger(x) || x < 0 || x > 127),
      ) ||
      new Set(cc.filter((x) => x !== null)).size !==
        cc.filter((x) => x !== null).length
    )
      return notify("Укажите уникальные номера MIDI CC от 0 до 127");
    try {
      await invoke("midi", { name });
      Object.assign(data, { midi: name, cc });
      saveBindings();
      save();
      footer();
      notify("Назначения сохранены");
    } catch (e) {
      notify(e);
      await invoke("midi", { name: data.midi || "" }).catch(notify);
    }
  };
}
function shortcut(i) {
  const m = mix(),
    b = m.buses[0];
  if (i === 7) return nextDevice().catch(notify);
  if (i >= 8) {
    if (!maps[i - 8]) return;
    const { side, i: n, action } = maps[i - 8];
    const target = m.buses[side];
    if (n === master()) {
      if (action === "mute") toggleBus(side);
      else setLevel(side, n, target.scale + (action === "up" ? 0.05 : -0.05));
    } else if (action === "mute") toggleSend(side, n);
    else setLevel(side, n, target.levels[n] + (action === "up" ? 0.05 : -0.05));
  }
  if (i === 0) m.mic_off = !m.mic_off;
  if (i === 1 || i === 2) {
    toggleBus(i - 1);
  }
  if (i === 3 || i === 4)
    setLevel(0, master(), b.scale + (i === 3 ? 0.05 : -0.05));
  if (i === 5 || i === 6)
    b.balance = clamp(b.balance + (i === 5 ? -0.1 : 0.1), -1, 1);
  update();
  if ([5, 6].includes(i)) render();
  else {
    showLevels();
    footer();
  }
}
async function stop() {
  clearTimeout(timer);
  padToken++;
  padState(null);

  await invoke("stop");
  running = false;
  activeGraph = null;
  backupActive = false;
  drops = 0;
}
async function startPlayback() {
  await connectVirtual();
  if (connectionError) throw Error(connectionError);
  if (!requiredSlots().every(readySlot)) throw Error(setupStatus());
  await startGraph(chooseRoutes());
  update();
  poll();
}
async function power() {
  if (busy) return;
  busy = true;
  render();
  try {
    if (running) await stop();
    else await startPlayback();
  } catch (e) {
    notify(e);
    backupActive = false;
  } finally {
    busy = false;
    render();
  }
}
let fade = [],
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
        inventoryRevision++;
        devices = await invoke("devices");
        rememberIds();
        const r = chooseRoutes();
        if (
          r.monitor !== previous ||
          profile().channels.some(
            (c, i) => c.targets.length !== r.channels[i].targets.length,
          )
        ) {
          await startGraph(r);
          notify("Выход · " + display(r.monitor));
        } else
          notify(
            "Устройство отключено. Проверьте устройства в настройках и запустите звук снова.",
          );
      } finally {
        busy = false;
        render();
      }
    }
    if (!status.playing && activePad !== null) padState(null);
    if (status.drops !== drops) {
      drops = status.drops;
      footer();
    }
    $$(".channel .meter i").forEach((m) => {
      const side = Number(m.dataset.bus),
        index = Number(m.dataset.peak),
        i = side * names.length * 2 + index;
      const x = status.peaks[side]?.[index] || 0;
      fade[i] = Math.max(x, (fade[i] || 0) * 0.72);
      m.style.setProperty(
        "--peak",
        clamp(100 + (20 * Math.log10(fade[i] || 1e-8) * 100) / 48, 0, 100) +
          "%",
      );
      m.classList.toggle("hot", x >= 1);
    });
  } catch (e) {
    notify(e);
  }
  if (running) timer = setTimeout(poll, document.hidden ? 500 : 50);
}
function mixSafeOff() {
  return profile()?.mix.mic_off ?? true;
}
async function activate(i) {
  const micOff = mixSafeOff();
  if (running) await stop();
  data.index = i;
  channel = 0;
  channelOpen = padsOpen = false;
  syncLayout();
  if (native) await invoke("shortcuts", { keys: data.keys }).catch(notify);
  if (micOff) mix().mic_off = true;
  save();
  $("dialog").close();
  await connectVirtual();
  render();
}
$("#profile").onchange = (e) => activate(+e.target.value).catch(notify);
$("#manage").innerHTML = icon("edit");
$("#close").innerHTML = icon("close");
$("#manage").onclick = () => {
  $("#name").value = profile().name;
  const list = devices.programs || [];
  $("#trigger").innerHTML = pickerOptions(
    selectHtml(
      [...new Set([...list, profile().trigger].filter(Boolean))],
      profile().trigger,
      "Только вручную",
    ),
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
    if (file.size > 32000000) throw Error();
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
syncLayout();
async function boot() {
  if (!native) {
    skeleton = false;
    render();
    return;
  }
  native.event.listen("endpoints-changed", scheduleDevices).catch(notify);
  window.addEventListener("focus", scheduleDevices);
  render();
  const waiting = setTimeout(() => {
    if (skeleton) {
      $("footer [role=status]").textContent =
        "Ожидание аудиоустройств Windows…";
    }
  }, 6000);
  const launch = await invoke("launch_mode").catch(() => "off");
  if (launch === "tray") await connectVirtual();
  else {
    // At sign-in Windows may still be starting its audio service. Retry once
    // while the controls are inert, never after a manual stop.
    for (const delay of [0, 750]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        await startPlayback();
        break;
      } catch (e) {
        backupActive = false;
        if (delay) notify(e);
      }
    }
  }
  clearTimeout(waiting);
  skeleton = false;
  render();
  connectControls();
  updates.init();
  if (launch === "audio" && !running) await invoke("show_window").catch(notify);
  native.event
    .listen("shortcut", (e) => receiveShortcut(e.payload))
    .then(() => invoke("shortcuts", { keys: data.keys }))
    .catch(notify);
  const pollSessions = async () => {
    if (!document.hidden && !dragging && !tileMenu && !sessionsBusy) {
      sessionsBusy = true;
      try {
        await refreshApps();
      } finally {
        sessionsBusy = false;
      }
    }
    setTimeout(pollSessions, 1700);
  };
  pollSessions();
}
// A hidden login window may not receive any animation frames.
if (native) boot();
else requestAnimationFrame(boot);
