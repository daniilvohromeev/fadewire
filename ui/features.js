"use strict";
const OBS = "OBS · Fadewire";
const kinds = {
  peak: "Пик",
  low_shelf: "Полка НЧ",
  high_shelf: "Полка ВЧ",
  low_pass: "Срез ВЧ",
  high_pass: "Срез НЧ",
};
const isCut = (b) => b.shape.endsWith("_pass");
function display(key) {
  return devices.labels?.[key] || data.known?.[key] || key;
}
// A master gesture rescales visible levels from a stable reference. Never
// derive that reference from rounded percentages or overwrite it at zero.
function setLevel(side, i, x) {
  const b = mix().buses[side],
    next = clamp(x, 0, 1);
  if (i === master()) {
    b.scale = next;
    for (let k = 0; k < mic(); k++) b.levels[k] = clamp(b.base[k] * next, 0, 1);
    return;
  }
  // The microphone is never a member of either master group. Its two
  // faders can still be explicitly linked to each other.
  const old = b.levels[i];
  const change = (state, value) => {
    if (i === mic()) {
      state.levels[i] = value;
      state.base[i] = value;
      return;
    }
    if (!state.scale && value > 0) {
      state.scale = 1;
      state.base = state.levels.slice();
    }
    state.levels[i] = value;
    state.base[i] = state.scale ? value / state.scale : 0;
  };
  change(b, next);
  if (streaming() && profile().linked[i]) {
    const other = mix().buses[1 - side];
    change(other, clamp(other.levels[i] + next - old, 0, 1));
  }
}
function toggleBus(side) {
  const b = mix().buses[side];
  if (b.scale > 0) {
    b.restore = b.scale;
    setLevel(side, master(), 0);
  } else setLevel(side, master(), b.restore || 1);
}
function response(bands) {
  const w = (h) => (2 * Math.PI * h) / 48000;
  const filters = bands
    .filter((b) => b.db !== 0 || isCut(b))
    .map((b) => {
      const a = 10 ** (b.db / 40),
        c = Math.cos(w(b.hz)),
        t = Math.sin(w(b.hz)) / (2 * b.q);
      const k = 2 * Math.sqrt(a) * t,
        p = a + 1,
        m = a - 1;
      switch (b.shape) {
        case "low_pass":
          return [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + t, -2 * c, 1 - t];
        case "high_pass":
          return [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + t, -2 * c, 1 - t];
        case "low_shelf":
          return [
            a * (p - m * c + k),
            2 * a * (m - p * c),
            a * (p - m * c - k),
            p + m * c + k,
            -2 * (m + p * c),
            p + m * c - k,
          ];
        case "high_shelf":
          return [
            a * (p + m * c + k),
            -2 * a * (m + p * c),
            a * (p + m * c - k),
            p - m * c + k,
            2 * (m - p * c),
            p - m * c - k,
          ];
        default:
          return [1 + t * a, -2 * c, 1 - t * a, 1 + t / a, -2 * c, 1 - t / a];
      }
    });
  return (hz) => {
    const c = Math.cos(w(hz)),
      s = Math.sin(w(hz)),
      energy = (a, b, d) => ((a + d) * c + b) ** 2 + ((a - d) * s) ** 2;
    let sum = 0;
    for (const [a, b, d, e, f, g] of filters)
      sum += 10 * Math.log10(energy(a, b, d) / energy(e, f, g));
    return sum;
  };
}
let clipUrl = "",
  recording = false,
  obsUrl = "";
function selectHtml(list, current, placeholder) {
  return [
    `<option value="">${esc(placeholder)}</option>`,
    ...list.map(
      (k) =>
        `<option value="${esc(k)}" ${selected(k, current)}>${esc(display(k))}</option>`,
    ),
  ].join("");
}
async function recordTest() {
  if (!running || !routes().microphone)
    return notify("Назначьте микрофон и запустите звук");
  if (mix().mic_off) return notify("Микрофон отключён для обоих миксов");
  if (recording) return;
  recording = true;
  const button = $("#record");
  button.disabled = true;
  try {
    await invoke("clip", { start: true });
    for (let i = 0; i < 32 && running; i++) {
      button.textContent =
        "Запись · " + Math.max(1, 5 - Math.floor(i / 4)) + " с";
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (i < 19) continue;
      const bytes = await invoke("clip", { start: false });
      if (bytes?.byteLength) {
        if (clipUrl) URL.revokeObjectURL(clipUrl);
        clipUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
        if ($("#clip")) {
          $("#clip").src = clipUrl;
          $("#clip").hidden = false;
        }
        return;
      }
    }
    notify("Недостаточно данных с микрофона. Проверьте источник.");
  } catch (e) {
    notify(e);
  } finally {
    recording = false;
    button.disabled = false;
    button.textContent = "Записать 5 с";
  }
}
function spatialControls(c, i) {
  return `<label>Пространство <input type="range" min="0" max="100" data-space="${i}" value="${Math.round(c.spatial * 100)}"><output></output></label>
 <label>Угол <input type="range" min="15" max="75" step="5" data-angle="${i}" value="${c.angle}"><output></output></label>`;
}
function setProgress(x) {
  x.style.setProperty(
    "--position",
    (100 * (+x.value - x.min)) / (x.max - x.min) + "%",
  );
}
function syncSpatial(i) {
  const c = profile().channels[i];
  for (const x of $$(`[data-space="${i}"],[data-angle="${i}"]`)) {
    const angle = x.hasAttribute("data-angle");
    x.value = angle ? c.angle : Math.round(c.spatial * 100);
    x.nextElementSibling.textContent = x.value + (angle ? "°" : "%");
    setProgress(x);
  }
}
function bindSpatial(root) {
  for (const x of root.querySelectorAll("[data-space],[data-angle]")) {
    const index = Number(x.dataset.space ?? x.dataset.angle);
    x.oninput = () => {
      const c = profile().channels[index];
      if (x.hasAttribute("data-angle")) c.angle = +x.value;
      else c.spatial = +x.value / 100;
      syncSpatial(index);
      update();
    };
    syncSpatial(index);
  }
}
function extras() {
  const p = profile(),
    r = p.routes,
    disabled = busy || running ? "disabled" : "";
  const out = devices.outputs.filter((k) => !p.exclude.includes(k));
  const box = $("#advanced");
  if (!box) return;
  const ordered = [
    ...new Set([...p.priority, ...devices.outputs, ...p.exclude]),
  ].filter((k) => k !== r.monitor);
  box.innerHTML = `
    ${r.stream === OBS && running && obsUrl ? `<div class="obs"><label>OBS · источник «Медиа», снимите флажок «Локальный файл»<input readonly value="${esc(obsUrl)}" id="url"></label><button id="copyurl">Копировать</button></div><p>Проверьте ссылку после перезапуска микшера. Не передавайте её другим программам.</p>` : ""}
    ${r.stream === OBS && !running ? "<p>Запустите микшер, затем откройте настройки, чтобы скопировать ссылку OBS.</p>" : ""}
    <details id="space"><summary>Пространственный звук</summary>
    <p>Для наушников. Поднимите долю обработки выше нуля и подберите угол виртуальных динамиков.</p>
    ${p.channels
      .slice(0, -1)
      .map(
        (c, i) =>
          `<div class="line"><strong>${names[i]}</strong>${spatialControls(c, i)}</div>`,
      )
      .join("")}</details>
    <details id="voice"><summary>Микрофон и тестовая запись</summary>
    <p>Для Discord выберите Fadewire Mic в качестве устройства записи. Эхоподавление использует основной выход. Тестируйте в наушниках.</p>
    <div class="line">
    <label><input id="echo" type="checkbox" class="toggle" ${r.echo ? "checked" : ""}> Эхоподавление</label>
    <label>Задержка <input type="range" min="0" max="200" value="${r.echo_delay}" id="delay"><output>${r.echo_delay} мс</output></label></div>
    <div class="line"><button id="record" ${recording ? "disabled" : ""}>Записать 5 с</button><audio id="clip" controls ${clipUrl ? `src="${clipUrl}"` : "hidden"}></audio><span>Только в памяти приложения</span></div></details>
    <details id="order"><summary>Приоритет и исключения устройств</summary>
    <p>При отключении основного выхода используется первый доступный резерв из списка. Исключённые устройства не участвуют в переключении.</p>
    ${
      ordered
        .map(
          (
            key,
            i,
          ) => `<div class="line"><strong>${esc(display(key))}</strong><select aria-label="Роль выхода ${i + 1}" data-role="${i}" ${disabled}>${options(["Обычный", "Резерв", "Исключить"], p.priority.includes(key) ? 1 : p.exclude.includes(key) ? 2 : 0)}</select>
    ${p.priority.includes(key) ? `<button data-up="${i}" ${disabled || p.priority.indexOf(key) === 0 ? "disabled" : ""}>Выше</button><span>№ ${p.priority.indexOf(key) + 1}</span>` : ""}</div>`,
        )
        .join("") || "<p>Подключите ещё одно устройство.</p>"
    }</details>`;
  bindSpatial(box);
  if ($("#copyurl"))
    $("#copyurl").onclick = async () => {
      const field = $("#url");
      field.select();
      try {
        await navigator.clipboard.writeText(field.value);
        notify("Ссылка скопирована");
      } catch {
        notify("Нажмите Ctrl+C для копирования");
      }
    };
  const rebuild = (id) => {
    save();
    settingsBody();
    $("#" + id).open = true;
  };
  $$("[data-role]").forEach(
    (x) =>
      (x.onchange = () => {
        const k = ordered[x.dataset.role];
        if (
          +x.value === 2 &&
          [r.stream, ...p.channels.flatMap((c) => c.targets)].includes(k)
        ) {
          notify("Сначала уберите устройство из выходов канала");
          rebuild("order");
          return;
        }
        p.priority = p.priority.filter((v) => v !== k);
        p.exclude = p.exclude.filter((v) => v !== k);
        if (+x.value === 1) p.priority.push(k);
        if (+x.value === 2) p.exclude.push(k);
        rebuild("order");
      }),
  );
  $$("[data-up]").forEach(
    (x) =>
      (x.onclick = () => {
        const i = p.priority.indexOf(ordered[x.dataset.up]);
        if (i > 0) {
          [p.priority[i], p.priority[i - 1]] = [
            p.priority[i - 1],
            p.priority[i],
          ];
          rebuild("order");
        }
      }),
  );
  $("#delay").oninput = (e) => {
    r.echo_delay = +e.target.value;
    e.target.nextElementSibling.textContent = r.echo_delay + " мс";
    update();
  };
  $("#echo").onchange = (e) => {
    if (
      e.target.checked &&
      (!r.microphone ||
        (running &&
          !activeGraph.targets.some((t) =>
            t.includes(backupActive || r.monitor),
          )))
    ) {
      e.target.checked = false;
      notify("Выберите физический микрофон и основной выход для эхоподавления");
      return;
    }
    r.echo = e.target.checked;
    update();
  };
  $("#record").onclick = recordTest;
}
let midiPorts = [],
  autoBusy = false,
  lastTrigger = "",
  manualIndex = null;
async function nextDevice() {
  if (busy) return;
  const r = routes(),
    opts = [
      ...new Set([r.monitor, ...profile().priority, ...devices.outputs]),
    ].filter(
      (x) =>
        devices.outputs.includes(x) &&
        !profile().exclude.includes(x) &&
        r.stream !== x,
    );
  if (opts.length < 2) return notify("Подключите второй выход");
  const next =
      opts[(opts.indexOf(backupActive || r.monitor) + 1) % opts.length],
    previous = r.monitor,
    wasRunning = running;
  if (wasRunning) await stop();
  r.monitor = next;
  profile().priority = [...new Set([previous, ...profile().priority])].filter(
    (x) => x && x !== next,
  );

  save();
  if (wasRunning) await power();
  else render();
  notify("Выход · " + display(next));
}
async function autoCheck() {
  if (
    !native ||
    busy ||
    autoBusy ||
    $("dialog[open]") ||
    !data.profiles.some((p) => p.trigger)
  )
    return;
  autoBusy = true;
  try {
    const active = await invoke("apps");
    const names = active
      .filter((a) => a.active)
      .map((a) => a.name.toLowerCase());
    const idx = data.profiles.findIndex(
      (p) => p.trigger && names.includes(p.trigger.toLowerCase()),
    );
    const next = idx < 0 ? "" : data.profiles[idx].trigger;
    if (next === lastTrigger || $("dialog[open]") || busy) return;
    lastTrigger = next;
    if (idx >= 0 && manualIndex === null) manualIndex = data.index;
    const target = idx < 0 ? manualIndex : idx;
    if (idx < 0) manualIndex = null;
    if (target == null || target === data.index || !data.profiles[target])
      return;
    const wasRunning = running;
    await activate(target);
    if (wasRunning) await power();
    notify("Автопрофиль · " + profile().name);
  } catch (e) {
    notify(e);
  } finally {
    autoBusy = false;
  }
}
function connectControls() {
  data.midi ??= "";
  data.cc ??= [0, 1, 2, 3, 4, 5, 6];
  native.event
    .listen("midi-cc", ({ payload: [cc, value] }) => {
      const i = data.cc.indexOf(cc);
      if (i < 0 || i > master() + 1) return;
      if (i === master() + 1) {
        current().balance = clamp((value - 64) / (value < 64 ? 64 : 63), -1, 1);
        $(".chat input").value = current().balance * 100;
        $(".chat input").oninput();
      } else {
        setLevel(0, i, value / 127);
        showLevels();
        update();
      }
    })
    .catch(notify);
  invoke("midi_ports")
    .then((list) => {
      midiPorts = list || [];
      if (data.midi) return invoke("midi", { name: data.midi });
    })
    .catch(notify);
  setInterval(autoCheck, 3500);
}
function midiSettings() {
  const labels = [...names, "Мастер", "Баланс игры и чата"];
  return `<details><summary>MIDI · фейдеры и баланс</summary><p>Назначьте номера Control Change на контроллере. Они управляют выбранным миксом.</p>
    <div class="line"><label>Контроллер<select id="midi">${selectHtml(midiPorts, data.midi, "Выключен")}</select></label><button id="rescan">Обновить</button></div>
    <div class="line">${labels.map((n, i) => `<label>${n} <input data-cc="${i}" type="number" min="0" max="127" value="${data.cc?.[i] ?? ""}"></label>`).join("")}</div><button id="register" class="primary">Применить MIDI</button></details>`;
}
