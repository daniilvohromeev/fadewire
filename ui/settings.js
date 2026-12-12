"use strict";
let inventoryRevision = 0,
  refreshTimer,
  activeGraph = null,
  connectionError = "";
function requiredSlots() {
  const ids = profile().channels.map((c) => c.slot);
  if (streaming()) ids.push(6);
  return ids;
}
function setupStatus() {
  if (connectionError) return connectionError;
  const missing = requiredSlots().filter((slot) => !readySlot(slot));
  if (missing.length)
    return "Ожидаем устройства Windows · " + missing.map(slotLabel).join(", ");
  if (devices.system_default !== endpoint(1))
    return "В Windows выберите Fadewire Game выходом по умолчанию. В игре оставьте системное устройство.";
  return "Основной выход Windows — Fadewire Game.";
}
const prefTabs = {
  sound: "Звук",
  stream: "Стрим",
  keys: "Клавиши",
  look: "Вид",
  app: "Приложение",
};
let prefPage = "sound",
  prefDraft;
function deviceSelection() {
  const { monitor, microphone, stream } = routes();
  const { priority, exclude } = profile();
  return {
    monitor,
    microphone,
    stream,
    priority: priority.slice(),
    exclude: exclude.slice(),
  };
}
function showPage(key, focus = false) {
  stopCapture();
  prefPage = key;
  for (const tab of $$("#preferences [data-page]")) {
    const active = tab.dataset.page === key;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
    if (active && focus) tab.focus();
  }
  $("#pref-scroll").scrollTop = 0;
}
function openSettings(page) {
  if (busy) return;
  prefPage = Object.hasOwn(prefTabs, page) ? page : "sound";
  settingsBody();
  const box = $("#preferences");
  if (!box.open) box.show();
}
function markDeviceChanges() {
  const dirty = JSON.stringify(prefDraft) !== JSON.stringify(deviceSelection());
  $("#apply-devices").disabled = !dirty || busy;
  $("#apply-hint").textContent = dirty
    ? running
      ? "Звук ненадолго прервётся"
      : "Изменения устройств не сохранены"
    : "";
  if ($("#apply-stream-format"))
    $("#apply-stream-format").disabled =
      dirty || !$("#stream-format [data-reconnect]:not([hidden])");
}
function settingsBody(keepDraft = false) {
  const box = $("#preferences"),
    r = routes();
  if (!keepDraft) prefDraft = deviceSelection();
  const outputs = devices.outputs.filter(
    (id) => !prefDraft.exclude.includes(id),
  );
  const expanded = box.open
    ? [...box.querySelectorAll("details[open]")].map((x) => x.id)
    : [];
  const previousScroll = $("#pref-scroll")?.scrollTop || 0;
  box.innerHTML = `<form method="dialog" class="pref-head"><h2>Настройки</h2><button aria-label="Закрыть настройки">${icon("close")}</button></form>
  <div class="pref-tabs" role="tablist" aria-label="Разделы настроек">${Object.entries(
    prefTabs,
  )
    .map(
      ([id, label]) =>
        `<button role="tab" data-page="${id}" id="tab-${id}" aria-controls="prefs-${id}">${label}</button>`,
    )
    .join("")}</div>
  <div id="pref-scroll">
  <section id="prefs-sound" role="tabpanel" aria-labelledby="tab-sound">
  <div class="route-summary"><i></i><span>${esc(setupStatus())}</span></div>
  <label class="field">Основной выход<select id="monitor">${selectHtml(outputs, prefDraft.monitor, "Выберите выход")}</select></label>
  <label class="field">Микрофон<select id="mic-source">${selectHtml(devices.inputs, prefDraft.microphone, "Выключен")}</select></label>
  <label class="field">Резервный выход<select id="backup">${selectHtml(
    outputs.filter((v) => v !== prefDraft.monitor),
    prefDraft.priority[0],
    "Не выбран",
  )}</select></label>
  ${backupActive ? `<p class="hint">Используется резерв · ${esc(display(backupActive))}</p>` : ""}
  <div id="advanced"></div>
  <div class="device-tools"><button id="sound-settings">Звук Windows</button><button id="refresh">${icon("reset", 15)}Обновить устройства</button></div>
  </section>
  <section id="prefs-stream" role="tabpanel" aria-labelledby="tab-stream">
  ${
    streaming()
      ? `<label class="field">Выход для зрителей<select id="stream"><option value="virtual" ${selected("virtual", prefDraft.stream)}>Fadewire Stream</option><option value="${OBS}" ${selected(OBS, prefDraft.stream)}>Fadewire Stream + ссылка OBS</option></select></label>
  <details id="stream-format"><summary>Формат Fadewire Stream · ${esc(cableText(6))}</summary>
  ${formatFields(6)}<button class="primary" id="apply-stream-format">Применить формат</button></details>
  ${mix().chat !== null ? `<label class="field">Игра / чат в эфире<input type="range" id="stream-balance" min="-100" max="100" value="${Math.round(mix().buses[1].balance * 100)}"></label>` : ""}
  <p class="hint">В OBS выберите вход Fadewire Stream. Используйте только один источник звука микшера.</p>`
      : `<p>Включите стрим, чтобы настроить выход для зрителей.</p><button id="enable-stream" class="primary">Включить стрим</button>`
  }
  <div id="stream-extra"></div></section>
  <section id="prefs-keys" role="tabpanel" aria-labelledby="tab-keys"><div id="keys">
  <div class="key-filter"><input type="search" id="find-key" aria-label="Поиск команды" placeholder="Поиск команды"><label><input id="assigned" type="checkbox">Только назначенные</label></div>
  <div id="key-editor"></div></div></section>
  <section id="prefs-look" role="tabpanel" aria-labelledby="tab-look">
 <div class="field theme-field">
   <span id="theme-label">Тема</span>
   <div class="theme-options" role="radiogroup" aria-labelledby="theme-label">
     <label><input type="radio" name="theme" value="light">${icon("sun", 16)}Светлая</label>
     <label><input type="radio" name="theme" value="dark">${icon("moon", 16)}Тёмная</label>
   </div>
 </div>
 <div class="palette-grid" role="radiogroup" aria-label="Цветовая палитра">
 ${Object.entries(palettes)
   .map(
     ([id, name]) => `<label>
   <input type="radio" name="palette" value="${id}">
   <span data-sample="${id}" aria-hidden="true"><i></i><i></i><i></i></span>
   ${name}
 </label>`,
   )
   .join("")}</div>
 <label class="palette-link"><input type="checkbox" class="toggle" id="pair-themes" ${choicesByTheme.linked ? "checked" : ""}>Одна палитра для обеих тем</label>

  </section><section id="prefs-app" role="tabpanel" aria-labelledby="tab-app">
 <label class="field">Автозапуск с Windows<select id="startup-mode" disabled>
   <option value="off">Выключен</option><option value="tray">В трее</option><option value="audio">В трее со звуком</option>
 </select></label>
 <p class="hint login-hint" id="login-hint"></p>

  <details id="updates"></details></section></div>
  <div class="pref-bottom"><div role="status" id="settings-note"></div><span id="apply-hint"></span><button class="primary" id="apply-devices">Применить</button></div>`;
  for (const tab of box.querySelectorAll("[role=tab]")) {
    tab.onclick = () => showPage(tab.dataset.page);
    tab.onkeydown = (e) => {
      const ids = Object.keys(prefTabs),
        i = ids.indexOf(prefPage);
      const next = {
        ArrowLeft: (i + ids.length - 1) % ids.length,
        ArrowRight: (i + 1) % ids.length,
        Home: 0,
        End: ids.length - 1,
      }[e.key];
      if (next !== undefined) {
        e.preventDefault();
        showPage(ids[next], true);
      }
    };
  }
  const paletteOptions = box.querySelectorAll('input[name="palette"]');
  const refreshSelection = () => {
    for (const choice of paletteOptions)
      choice.checked =
        choice.value === document.documentElement.dataset.palette;
  };
  const failed = () =>
    notify(
      "Не удалось сохранить оформление. Оно действует до закрытия приложения.",
    );
  const linked = $("#pair-themes");
  linked.onchange = () => {
    if (
      !choosePalette(document.documentElement.dataset.palette, linked.checked)
    )
      failed();
  };
  for (const choice of paletteOptions)
    choice.onchange = () => {
      if (choice.checked && !choosePalette(choice.value)) failed();
    };
  for (const choice of box.querySelectorAll('input[name="theme"]')) {
    choice.checked = choice.value === document.documentElement.dataset.theme;
    choice.onchange = () => {
      if (!choice.checked) return;
      if (!setTheme(choice.value)) failed();
      applyPalette();
      refreshSelection();
    };
  }
  refreshSelection();
  bindStartup();
  $("#sound-settings").onclick = () => invoke("sound_settings").catch(notify);
  const guarded = async (action) => {
    box.inert = true;
    let message = "";
    try {
      await action();
    } catch (e) {
      message = String(e);
    } finally {
      box.inert = false;
      settingsBody();
      if (message) notify(message);
      if (box.open) $("#tab-" + prefPage).focus();
    }
  };
  $("#refresh").onclick = () =>
    guarded(async () => {
      if (running) await refreshDevices();
      else await connectVirtual();
      render();
    });
  $("#monitor").onchange = (e) => {
    prefDraft.monitor = e.target.value;
    prefDraft.priority = prefDraft.priority.filter(
      (v) => v !== prefDraft.monitor,
    );
    settingsBody(true);
  };
  $("#mic-source").onchange = (e) => {
    prefDraft.microphone = e.target.value;
    markDeviceChanges();
  };
  $("#backup").onchange = (e) => {
    const id = e.target.value;
    prefDraft.priority = id
      ? [id, ...prefDraft.priority.filter((v) => v !== id)]
      : [];
    settingsBody(true);
  };
  if ($("#stream"))
    $("#stream").onchange = (e) => {
      prefDraft.stream = e.target.value;
      markDeviceChanges();
    };
  if ($("#enable-stream"))
    $("#enable-stream").onclick = () => guarded(() => toggleStreaming());
  $("#apply-devices").onclick = () =>
    guarded(() =>
      switchAudio(
        () => {
          const { monitor, microphone, stream, priority, exclude } = prefDraft;
          Object.assign(routes(), { monitor, microphone, stream });
          if (!microphone) routes().echo = false;
          data.micInitialized = true;
          Object.assign(profile(), { priority, exclude });
          chooseRoutes();
        },
        { reconnect: false },
      ),
    );
  if ($("#stream-format")) {
    const button = $("#apply-stream-format");
    const read = bindFormat($("#stream-format"), button);
    button.onclick = () => guarded(() => changeCable(6, read()));
    $("#stream-format").onchange = markDeviceChanges;
  }
  if ($("#stream-balance"))
    $("#stream-balance").oninput = (e) => {
      mix().buses[1].balance = e.target.value / 100;
      update();
    };
  updates.mount();
  extras();
  keyboard();
  const filterKeys = () => {
    const query = $("#find-key").value.trim().toLowerCase();
    const assigned = $("#assigned").checked;
    for (const row of $$("#keys .key-row")) {
      row.hidden =
        !row.textContent.toLowerCase().includes(query) ||
        (assigned &&
          !data.keys[+row.querySelector("[data-keymap]").dataset.keymap]);
    }
    for (const group of $$("#keys details")) {
      if (!group.querySelector(".key-row")) continue;
      group.hidden = !group.querySelector(".key-row:not([hidden])");
      if (query || assigned) group.open = !group.hidden;
    }
  };
  $("#find-key").oninput = filterKeys;
  $("#assigned").onchange = filterKeys;
  showPage(prefPage);
  markDeviceChanges();
  for (const key of expanded)
    if (key && document.getElementById(key))
      document.getElementById(key).open = true;
  if (box.open) $("#pref-scroll").scrollTop = previousScroll;
}
function scheduleDevices() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    if (
      busy ||
      skeleton ||
      dragging ||
      tileMenu ||
      $("dialog[open]") ||
      $(".fader input:active")
    ) {
      scheduleDevices();
      return;
    }
    refreshDevices(true);
  }, 350);
}
function inventory(next) {
  devices = next;
  rememberIds();
  const r = routes();
  if (!running && !r.monitor) {
    const outputs = availableOutputs();
    r.monitor = outputs.includes(devices.default_output)
      ? devices.default_output
      : outputs[0] || "";
  }
  if (
    !r.microphone &&
    !data.micInitialized &&
    !running &&
    devices.default_input
  ) {
    r.microphone = devices.default_input;
    data.micInitialized = true;
  }
  if (requiredSlots().every(readySlot)) connectionError = "";
}
async function connectVirtual(change) {
  if (running) return;
  const rev = ++inventoryRevision;
  connectionError = "";
  try {
    const slots = requiredSlots();
    const next = await connectSlots(slots, change);
    if (rev === inventoryRevision) {
      inventory(next);
      if (slots.some((id) => !next.formats?.[id]))
        connectionError = "Виртуальные каналы не подключены";
    }
  } catch (e) {
    if (rev !== inventoryRevision) return;
    try {
      inventory(await invoke("devices"));
    } catch {}
    connectionError = String(e);
  }
}
async function refreshDevices(background = false) {
  if (!native) return;
  const rev = ++inventoryRevision;
  try {
    const next = await invoke("devices");
    if (rev !== inventoryRevision) return;
    if (background && (busy || dragging || tileMenu || $("dialog[open]"))) {
      scheduleDevices();
      return;
    }
    inventory(next);
    if (!running && !skeleton) {
      bank();
    } else {
      renderTiles();
      refreshFormatLabels();
    }
    footer();
    await refreshApps();
  } catch (e) {
    notify(e);
  }
}
async function startGraph(r) {
  activeGraph = await invoke("start", { routes: r, mix: mix() });
  running = true;
  obsUrl = "";
  if (r.stream === OBS) {
    try {
      obsUrl = await invoke("obs_url");
    } catch (e) {
      notify(e);
    }
  }
}

// Mode switching changes the device set, not just the visible controls.
// Keep the previous live graph usable if the extra USB port is unavailable.
async function toggleStreaming() {
  if (busy) return;
  const r = routes(),
    wasRunning = running,
    previous = r.stream,
    stream = mix().buses[1];
  const before = structuredClone(stream);
  const initial = !previous && !r.lastStream;
  busy = true;
  render();
  try {
    // When enabling, attach Stream while the previous personal graph
    // continues playing. Only stop after Windows exposes the new endpoint.
    let attached;
    if (wasRunning && !previous) {
      attached = await connectSlots([...requiredSlots(), 6]);
      if (!attached.sockets[6])
        throw Error("Windows не подключила Fadewire Stream");
    }
    if (wasRunning) await stop();
    r.stream = previous ? "" : r.lastStream === OBS ? OBS : "virtual";
    if (initial) {
      stream.muted.fill(true);
      stream.solo.fill(false);
    }
    if (native) {
      if (attached) inventory(attached);
      else await connectVirtual();
      if (connectionError) throw Error(connectionError);
      if (streaming() && !readySlot(6))
        throw Error("Windows не подключила Fadewire Stream");
      if (wasRunning) await startGraph(chooseRoutes());
    }
    r.lastStream = previous || r.stream;
    save();
    if (initial)
      notify(
        "Нажмите значок трансляции у нужных каналов. В OBS выберите вход Fadewire Stream.",
      );
  } catch (error) {
    r.stream = previous;
    Object.assign(stream, before);
    if (running && !previous) {
      // Release a partially attached stream endpoint without touching playback.
      try {
        inventory(await connectSlots(requiredSlots()));
      } catch {}
    } else if (!running) {
      await connectVirtual();
      if (wasRunning) {
        try {
          await startGraph(chooseRoutes());
        } catch (recovery) {
          notify("Микшер остановлен · " + recovery);
          return;
        }
      }
    }
    notify("Не удалось переключить режим · " + error);
  } finally {
    busy = false;
    render();
    if (running) poll();
  }
}

// This is a per-user Windows preference, never a setting imported from a profile.
function bindStartup() {
  const field = $("#startup-mode"),
    note = $("#login-hint");
  function displayMode(value) {
    field.value = value;
    field.disabled = false;
    note.textContent =
      value === "audio"
        ? "При входе включится микшер с последним профилем, включая выбранный микрофон."
        : value === "tray"
          ? "При входе приложение откроется в трее. Звук включается вручную."
          : "Крестик сворачивает окно в трей. Для полного выхода выберите «Выйти» в меню значка.";
  }
  const read = () =>
    invoke("startup_mode")
      .then(displayMode)
      .catch((e) => {
        field.disabled = true;
        note.textContent = String(e);
      });
  field.onchange = async () => {
    field.disabled = true;
    try {
      displayMode(await invoke("startup_mode", { mode: field.value }));
    } catch (e) {
      await read();
      notify(e);
    }
  };
  read();
}
