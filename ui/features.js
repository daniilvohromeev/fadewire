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
  drawMaster();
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
  const programs = (devices.programs || []).map((n) => "App · " + n);
  box.innerHTML = `
    ${r.stream === OBS ? `<div class="obs"><label>OBS · источник «Медиа», снимите флажок «Локальный файл»<input readonly value="${esc(obsUrl)}" id="url"></label><button id="copyurl">Копировать</button></div><p>Ссылка действует до закрытия Fadewire. Не передавайте её другим программам.</p>` : ""}
    <details id="driver"><summary>Виртуальные устройства Fadewire</summary>
    <p>Каждому миксу соответствует отдельное устройство Windows. При выборе режима физического микрофона канал Mic не требуется.</p>
    <div id="driver-body" aria-live="polite">Проверка устройств…</div></details>
    <details id="group"><summary>Захват программ без драйвера</summary>
    <p>Если устройство микса ещё не установлено, можно захватить копию программы для стрима. Оригинал продолжит играть в Windows. При установке устройства применяется его собственный сигнал.</p>
    ${p.channels
      .slice(0, -1)
      .map((c, i) =>
        readySlot(c.slot)
          ? ""
          : `<div class="line"><strong>${names[i]}</strong>
    ${c.copies.map((n, j) => `<button data-remove="${i}:${j}" ${disabled}>${esc(n.slice(6))}${icon("close", 14)}</button>`).join("")}
    <select data-add="${i}" aria-label="Добавить в ${names[i]}" ${disabled}>${selectHtml(
      programs.filter((n) => !p.channels.some((c) => c.copies.includes(n))),
      "",
      "Добавить программу",
    )}</select></div>`,
      )
      .join("")}</details>
    <details id="space"><summary>Пространственный звук · 5.1 и 7.1</summary>
    <p>Профиль MIT KEMAR для наушников. Выберите канал, долю бинауральной обработки и угол передних динамиков. При стереосигнале обрабатываются два передних виртуальных динамика.</p>
    ${names
      .slice(0, -1)
      .map(
        (n, i) =>
          `<div class="line"><strong>${n}</strong><label>Пространство <input type="range" min="0" max="100" data-space="${i}" value="${Math.round(p.channels[i].spatial * 100)}" ${disabled}><output>${Math.round(p.channels[i].spatial * 100)}%</output></label><label>Угол <input type="range" min="15" max="75" step="5" data-angle="${i}" value="${p.channels[i].angle}" ${disabled}><output>${p.channels[i].angle}°</output></label></div>`,
      )
      .join("")}</details>
    <details id="voice"><summary>Микрофон · выход, эхо и тестовая запись</summary>
    <p>Для Discord выберите Fadewire Mic в качестве устройства записи. Эхоподавление использует основной выход. Тестируйте в наушниках.</p>
    <div class="line"><button id="mic-config">Настроить микрофон</button>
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
    save();
    routing();
    $("#" + id).open = true;
  };
  $$("[data-add]").forEach(
    (x) =>
      (x.onchange = () => {
        if (!x.value) return;
        const list = p.channels[x.dataset.add].copies;
        mix().buses[0].muted[x.dataset.add] = true;
        list.push(x.value);
        rebuild("group");
      }),
  );
  $$("[data-remove]").forEach(
    (x) =>
      (x.onclick = () => {
        const [i, j] = x.dataset.remove.split(":");
        p.channels[i].copies.splice(j, 1);
        rebuild("group");
      }),
  );
  $$("[data-role]").forEach(
    (x) =>
      (x.onchange = () => {
        const k = ordered[x.dataset.role];
        if (
          +x.value === 2 &&
          [r.stream, ...p.channels.flatMap((c) => c.targets)].includes(k)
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
        if (a !== undefined) p.channels[a].angle = +x.value;
        else if (s !== undefined) p.channels[s].spatial = x.value / 100;
        else r.echo_delay = +x.value;
        x.nextElementSibling.textContent =
          x.value + (a !== undefined ? "°" : s !== undefined ? "%" : " мс");
        save();
      }),
  );
  $("#mic-config").onclick = () => openChannel(mic());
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
      if (i < 0 || i > master() + 1) return;
      if (i === master() + 1) {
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
  const labels = [...names, "Мастер", "Баланс игры и чата"];
  return `<details><summary>MIDI · фейдеры и баланс</summary><p>Назначьте номера Control Change на контроллере. Они управляют выбранным миксом.</p>
    <div class="line"><label>Контроллер<select id="midi">${selectHtml(midiPorts, data.midi, "Выключен")}</select></label><button id="rescan">Обновить</button></div>
    <div class="line">${labels.map((n, i) => `<label>${n} <input data-cc="${i}" type="number" min="0" max="127" value="${data.cc?.[i] ?? ""}"></label>`).join("")}</div></details>`;
}
async function driverPanel() {
  const target = $("#driver-body");
  if (!target || target.dataset.ready) return;
  target.dataset.ready = "1";
  try {
    const info = await invoke("driver_info");
    if (!info) throw Error("Диагностика недоступна");
    driverStatus = info;
    const present = info.devices.length;
    const absent = requiredSlots().filter(
      (slot) => !info.devices.some(([id]) => id === slot),
    );
    target.innerHTML = `<p>${info.verified ? "Подпись пакета проверена при сборке." : info.embedded ? "Драйвер встроен в Fadewire. Установка недоступна до получения подписи Microsoft." : "В этой сборке нет пакета драйвера."} Подключено устройств: ${present}.</p>
    <p>${absent.length ? "Нужны устройства · " + absent.map(slotLabel).join(", ") : "Устройства активного профиля установлены."}</p>
    <div class="line"><button id="driver-install" ${info.verified && !running && !busy && absent.length ? "" : "disabled"}>Установить устройства</button>
    <button id="driver-remove" ${present && !running && !busy ? "" : "disabled"}>Удалить устройства</button>
    <button id="driver-refresh">Обновить статус</button>
</div>
    ${info.devices.map(([id, text]) => `<div class="line"><span>${esc(text)}</span><label>Буфер, сэмплы<input type="number" step="1" min="48" max="480" value="96" data-id="${id}"></label><button data-buffer="${id}" ${running || busy ? "disabled" : ""}>Применить</button></div>`).join("")}
    <p>${info.apo_verified ? "Пакет эффекта для совместимого физического микрофона имеет подпись." : info.apo_embedded ? "Модуль APO встроен. Для активации нужен подписанный пакет, совместимый с вашей моделью микрофона." : "Для этого микрофона нет комплекта APO."}</p>
    <button id="install-apo" ${info.apo_verified && !busy && !running ? "" : "disabled"}>Установить эффект микрофона</button>
    <pre></pre>`;
    $("#install-apo").onclick = async (e) => {
      if (!e.target.dataset.ok) {
        e.target.dataset.ok = "1";
        e.target.textContent = "Подтвердить установку";
        return;
      }
      try {
        await invoke("install_effect");
        notify(
          "Пакет эффекта зарегистрирован. Проверьте устройство после перезапуска Windows.",
        );
      } catch (error) {
        notify(error);
      }
    };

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
          await provision(
            action === "install" ? absent : info.devices.map(([id]) => id),
            action === "install",
          );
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
