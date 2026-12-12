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
function migrate(p) {
  const r = p.routes;
  r.extra ??= Array.from({ length: 5 }, () => []);
  r.spatial ??= Array(5).fill(0);
  r.angle ??= Array(5).fill(30);
  r.echo ??= false;
  r.echo_delay ??= 35;
  r.mic_out ??= "";
  p.linked ??= Array(6).fill(false);
  p.priority ??= p.backup ? [p.backup] : [];
  p.exclude ??= [];
  p.trigger ??= "";
  for (const s of p.mix.strips) for (const b of s.bands) b.shape ??= "peak";
  return p;
}
function validProfile(p) {
  function same(x, ref) {
    if (Array.isArray(ref))
      return (
        Array.isArray(x) &&
        (ref.length === 0
          ? x.length <= 128 && x.every((s) => typeof s === "string")
          : x.length === ref.length && ref.every((v, i) => same(x[i], v)))
      );
    if (typeof ref === "object")
      return (
        !!x &&
        Object.keys(x).length === Object.keys(ref).length &&
        Object.keys(ref).every((k) => same(x[k], ref[k]))
      );
    return typeof ref === typeof x;
  }
  return (
    same(p, migrate(defaults())) &&
    p.routes.extra.every(
      (list) => list.length <= 7 && list.every((s) => s.startsWith("App · ")),
    ) &&
    p.routes.spatial.every((x) => x >= 0 && x <= 1) &&
    p.routes.angle.every((x) => Number.isInteger(x) && x >= 15 && x <= 75) &&
    p.mix.strips.every((s) =>
      s.bands.every((b) => Object.hasOwn(kinds, b.shape)),
    )
  );
}
function display(key) {
  return devices.labels?.[key] || data.known?.[key] || key;
}
function rememberIds() {
  data.known = { ...data.known, ...devices.labels };

  const upgrade = (k) => {
    if (!k || k === OBS || k.startsWith("App · ")) return k;
    const matches = Object.entries(devices.labels || {}).filter(
      ([, n]) => n === k,
    );
    return matches.length === 1 ? matches[0][0] : k;
  };
  for (const p of data.profiles) {
    const r = p.routes;
    for (const key of ["inputs", "overrides"]) r[key] = r[key].map(upgrade);
    for (const key of ["monitor", "stream", "mic_out"])
      r[key] = upgrade(r[key]);
    p.priority = p.priority.map(upgrade);
    p.exclude = p.exclude.map(upgrade);
    p.backup = p.priority[0] || "";
  }
}
function setLevel(side, i, x) {
  const m = mix(),
    old = m.buses[side].levels[i],
    next = clamp(x, 0, 1);
  m.buses[side].levels[i] = next;
  if (profile().linked[i]) {
    const other = m.buses[1 - side].levels;
    other[i] = clamp(other[i] + next - old, 0, 1);
  }
}
function showLevels() {
  $$(".strip").forEach((el, i) => {
    const n = Math.round(current().levels[i] * 100);
    el.querySelector("input").value = n;
    el.querySelector(".readout span").textContent = n;
    el.querySelector(".rail i").style.height = n + "%";
  });
  states();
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
function available() {
  const p = profile(),
    r = p.routes;
  return [...new Set([r.monitor, ...p.priority])].filter(
    (k) =>
      devices.outputs.includes(k) &&
      !p.exclude.includes(k) &&
      k !== r.stream &&
      k !== r.mic_out &&
      !r.inputs.includes("Loop · " + k),
  );
}
function chooseRoutes() {
  const r = structuredClone(routes());
  const choices = available();
  if (!choices.length && r.inputs.some((v, i) => v && !r.overrides[i]))
    throw Error(
      "Нет доступного выхода. Проверьте общий выход и список резерва.",
    );
  r.monitor = choices[0] || r.monitor;
  r.overrides = r.overrides.map((k) =>
    k && (!devices.outputs.includes(k) || profile().exclude.includes(k))
      ? ""
      : k,
  );
  const listening = r.inputs.map(socket).filter(Boolean);
  for (const key of [r.monitor, r.stream, r.mic_out, ...r.overrides]) {
    if (key && listening.includes(socket(key)))
      throw Error("Петля сигнала Fadewire · " + socket(key));
  }
  backupActive = r.monitor !== routes().monitor ? r.monitor : "";
  return r;
}
let clipUrl = "",
  recording = false,
  obsUrl = "",
  waiting = 0;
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
  if (!running || !routes().inputs[4])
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
  const apps = devices.inputs.filter((n) => n.startsWith("App · "));
  box.innerHTML = `
    ${r.stream === OBS ? `<div class="obs"><label>OBS · источник «Медиа», снимите флажок «Локальный файл»<input readonly value="${esc(obsUrl)}" id="url"></label><button id="copyurl">Копировать</button></div><p>Ссылка действует до закрытия Fadewire. Не передавайте её другим программам.</p>` : ""}
    <details id="driver"><summary>Виртуальные устройства Fadewire</summary>
    <p>Game, Chat, Media и Aux принимают звук из приложений. Mic передаёт обработанную речь, Stream — микс для трансляции. Для установки или удаления остановите микшер.</p>
    <div id="driver-body" aria-live="polite">Проверка устройств…</div></details>
    <details id="group"><summary>Группы приложений</summary><p>Выберите App как основной источник выше, затем добавьте другие программы на ту же дорожку.</p>
    ${r.inputs
      .map((input, i) =>
        input.startsWith("App · ")
          ? `<div class="line"><strong>${names[i]}</strong>${[input, ...r.extra[i]].map((n, j) => (j ? `<button data-remove="${i}:${j - 1}" ${disabled}>${esc(n.slice(6))}${icon("close", 14)}</button>` : `<span>${esc(n.slice(6))}</span>`)).join("")}
    <select data-add="${i}" aria-label="Добавить в ${names[i]}" ${disabled}>${selectHtml(
      apps.filter((n) => !r.inputs.includes(n) && !r.extra.flat().includes(n)),
      "",
      "Добавить программу",
    )}</select></div>`
          : "",
      )
      .join("")}</details>
    <details id="space"><summary>Пространственный звук · 5.1 и 7.1</summary>
    <p>Профиль MIT KEMAR для наушников. Выберите канал, долю бинауральной обработки и угол передних динамиков. App передаёт стерео, для 5.1 и 7.1 нужен многоканальный источник In или Loop.</p>
    ${names
      .slice(0, 5)
      .map(
        (n, i) =>
          `<div class="line"><strong>${n}</strong><label>Пространство <input type="range" min="0" max="100" data-space="${i}" value="${Math.round(r.spatial[i] * 100)}" ${disabled}><output>${Math.round(r.spatial[i] * 100)}%</output></label><label>Угол <input type="range" min="15" max="75" step="5" data-angle="${i}" value="${r.angle[i]}" ${disabled}><output>${r.angle[i]}°</output></label></div>`,
      )
      .join("")}</details>
    <details id="voice"><summary>Микрофон · выход, эхо и тестовая запись</summary>
    <p>Выход передаёт обработанный микрофон на отдельное устройство. В Discord выберите парный вход кабеля. Эхоподавление использует звук общего выхода Fadewire. Для теста отключите мониторинг микрофона и используйте наушники.</p>
    <div class="line"><label>Выход микрофона<select id="micout" ${disabled}>${selectHtml(out, r.mic_out, "Выключен")}</select></label>
    <label><input id="echo" type="checkbox" class="toggle" ${r.echo ? "checked" : ""} ${disabled}> Эхоподавление</label>
    <label>Задержка <input type="range" min="0" max="200" value="${r.echo_delay}" id="delay" ${disabled}><output>${r.echo_delay} мс</output></label></div>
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
  $("#driver").ontoggle = (e) => {
    if (e.target.open) driverPanel();
  };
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
    p.backup = p.priority[0] || "";
    save();
    routing();
    $("#" + id).open = true;
  };
  $$("[data-add]").forEach(
    (x) =>
      (x.onchange = () => {
        if (!x.value) return;
        const list = r.extra[x.dataset.add];
        if (list.length >= 7) return notify("До 8 программ на канал");
        list.push(x.value);
        rebuild("group");
      }),
  );
  $$("[data-remove]").forEach(
    (x) =>
      (x.onclick = () => {
        const [i, j] = x.dataset.remove.split(":");
        r.extra[i].splice(j, 1);
        rebuild("group");
      }),
  );
  $$("[data-role]").forEach(
    (x) =>
      (x.onchange = () => {
        const k = ordered[x.dataset.role];
        if (
          +x.value === 2 &&
          [r.stream, r.mic_out, ...r.overrides].includes(k)
        ) {
          notify("Сначала уберите устройство из активных маршрутов");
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
  $$("[data-space],[data-angle],#delay").forEach(
    (x) =>
      (x.oninput = () => {
        const a = x.dataset.angle,
          s = x.dataset.space;
        if (a !== undefined) r.angle[a] = +x.value;
        else if (s !== undefined) r.spatial[s] = x.value / 100;
        else r.echo_delay = +x.value;
        x.nextElementSibling.textContent =
          x.value + (a !== undefined ? "°" : s !== undefined ? "%" : " мс");
        save();
      }),
  );
  $("#micout").onchange = (e) => {
    r.mic_out = e.target.value;
    save();
  };
  $("#echo").onchange = (e) => {
    r.echo = e.target.checked;
    save();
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
        ![r.stream, r.mic_out].includes(x) &&
        !r.inputs.includes("Loop · " + x),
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
  profile().backup = profile().priority[0] || "";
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
    $("dialog").open ||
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
    if (next === lastTrigger || $("dialog").open || busy) return;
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
      if (i < 0) return;
      if (i === 6) {
        current().balance = clamp((value - 64) / (value < 64 ? 64 : 63), -1, 1);
        $(".chat input").value = current().balance * 100;
        $(".chat input").oninput();
      } else {
        setLevel(bus, i, value / 127);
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
  invoke("obs_url")
    .then((url) => {
      obsUrl = url || "";
      if ($("#url")) $("#url").value = obsUrl;
    })
    .catch(notify);
  setInterval(autoCheck, 3500);
}
function midiSettings() {
  const labels = [...names, "Баланс игры и чата"];
  return `<details><summary>MIDI · фейдеры и баланс</summary><p>Назначьте номера Control Change на контроллере. Они управляют выбранным миксом.</p>
    <div class="line"><label>Контроллер<select id="midi">${selectHtml(midiPorts, data.midi, "Выключен")}</select></label><button id="rescan">Обновить</button></div>
    <div class="line">${labels.map((n, i) => `<label>${n} <input data-cc="${i}" type="number" min="0" max="127" value="${data.cc?.[i] ?? i}"></label>`).join("")}</div></details>`;
}
async function driverPanel() {
  const target = $("#driver-body");
  if (!target || target.dataset.ready) return;
  target.dataset.ready = "1";
  try {
    const info = await invoke("driver_info");
    if (!info) throw Error("Диагностика недоступна");
    const present = info.devices.length;
    target.innerHTML = `<p>${info.verified ? "Подпись пакета проверена при сборке." : info.embedded ? "Драйвер встроен в Fadewire. Установка недоступна до получения подписи Microsoft." : "В этой сборке нет пакета драйвера."} Подключено устройств: ${present}.</p>
    <div class="line"><button id="driver-install" ${info.verified && !running && !busy && present < 6 ? "" : "disabled"}>Установить устройства</button>
    <button id="driver-remove" ${present && !running && !busy ? "" : "disabled"}>Удалить устройства</button>
    <button id="driver-refresh">Обновить статус</button>
    ${present ? '<button id="wire">Заполнить пустые маршруты</button>' : ""}</div>
    ${info.devices.map(([id, text]) => `<div class="line"><span>${esc(text)}</span><label>Буфер, сэмплы<input type="number" step="1" min="48" max="480" value="96" data-id="${id}"></label><button data-buffer="${id}" ${running || busy ? "disabled" : ""}>Применить</button></div>`).join("")}
    <pre></pre>`;
    if ($("#wire")) {
      $("#wire").disabled = busy || running;
      $("#wire").onclick = wireDriver;
    }
    target.querySelector("pre").textContent = info.diagnostics;
    $("#driver-refresh").onclick = () => {
      delete target.dataset.ready;
      driverPanel();
    };
    for (const action of ["install", "remove"]) {
      $("#driver-" + action).onclick = async (e) => {
        const button = e.target;
        if (!button.dataset.confirm) {
          button.dataset.confirm = "1";
          button.textContent =
            action === "install"
              ? "Подтвердить установку"
              : "Подтвердить удаление";
          return;
        }
        button.disabled = true;
        try {
          await invoke("driver_change", { install: action === "install" });
          notify("Устройства обновлены");
          await refreshDevices();
        } catch (error) {
          notify(error);
          button.disabled = false;
        }
      };
    }
    $$("[data-buffer]").forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            await invoke("driver_delay", {
              id: +b.dataset.buffer,
              frames: b.parentElement.querySelector("input").valueAsNumber,
            });
            $("#driver-refresh").click();
          } catch (e) {
            notify(e);
          }
        }),
    );
  } catch (e) {
    target.textContent = String(e);
  }
}

const sockets = ["Game", "Chat", "Media", "Aux", "Mic", "Stream"];
function socket(key) {
  return sockets.find((n) =>
    display(key)
      ?.toLowerCase()
      .includes("fadewire " + n.toLowerCase()),
  );
}
function wireDriver() {
  // Fill unused slots only. Never change a Windows default endpoint.
  const r = routes();
  const inputs = devices.inputs.filter((k) => k.startsWith("In · "));
  const outputs = devices.outputs.filter((k) => !profile().exclude.includes(k));
  const only = (list, name) => {
    const found = list.filter((k) => socket(k) === name);
    return found.length === 1 ? found[0] : "";
  };
  for (let i = 0; i < 4; i++) r.inputs[i] ||= only(inputs, sockets[i]);
  r.mic_out ||= only(outputs, "Mic");
  r.stream ||= only(outputs, "Stream");
  save();
  routing();
  footer();
  notify("Проверьте назначенные каналы и физический выход для наушников.");
}
