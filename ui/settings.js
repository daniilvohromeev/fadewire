"use strict";
let inventoryRevision = 0,
  refreshTimer,
  activeGraph = null,
  connectionError = "";
function requiredSlots() {
  const ids = profile().channels.map((c) => c.slot);
  if (routes().stream === "virtual") ids.push(6);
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
function openSettings() {
  settingsBody();
  const box = $("#preferences");
  if (!box.open) box.show();
}
function settingsBody() {
  const box = $("#preferences"),
    r = routes(),
    disabled = busy || running ? "disabled" : "";
  const expanded = [...box.querySelectorAll("details[open]")].map((x) => x.id);
  box.innerHTML = `<form method="dialog" class="pref-head"><h2>Настройки</h2><button aria-label="Закрыть настройки">${icon("close")}</button></form>
 <div class="pref-status"><span>${esc(setupStatus())}</span>
 <div class="actions"><button id="sound-settings">Звук Windows</button><button id="refresh" title="Переподключить каналы" ${disabled}>${icon("reset", 16)}Обновить</button></div></div>
 <label class="field">Наушники или колонки<select id="monitor" ${disabled}>${selectHtml(availableOutputs(), r.monitor, "Выберите выход")}</select></label>
 <label class="field">Микрофон<select id="mic-source" ${disabled}>${selectHtml(devices.inputs, r.microphone, "Выключен")}</select></label>
 <label class="field">Звук для стрима<select id="stream" ${disabled}><option value="">Выключен</option><option value="virtual" ${selected("virtual", r.stream)}>Fadewire Stream</option><option value="${OBS}" ${selected(OBS, r.stream)}>OBS · локальный поток</option></select></label>
 <p class="hint">${running ? "Остановите микшер, чтобы изменить устройства." : "Для голосового чата выберите Fadewire Mic в качестве входа."}</p>
 <div id="advanced"></div><details id="keys"><summary>Горячие клавиши и MIDI</summary><div id="key-editor"></div></details><div role="status" id="settings-note"></div>`;
  $("#sound-settings").onclick = () => invoke("sound_settings").catch(notify);
  $("#refresh").onclick = async () => {
    await connectVirtual();
    settingsBody();
    render();
  };
  $("#monitor").onchange = (e) => {
    r.monitor = e.target.value;
    save();
    render();
    settingsBody();
  };
  $("#mic-source").onchange = (e) => {
    r.microphone = e.target.value;
    data.micInitialized = true;
    save();
    render();
    settingsBody();
  };
  $("#stream").onchange = async (e) => {
    r.stream = e.target.value;
    save();
    await connectVirtual();
    settingsBody();
    render();
  };
  extras();
  keyboard();
  for (const key of expanded)
    if (key && document.getElementById(key))
      document.getElementById(key).open = true;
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
async function connectVirtual() {
  if (running) return;
  const rev = ++inventoryRevision;
  connectionError = "";
  try {
    const next = await invoke("connect_channels", { slots: requiredSlots() });
    if (rev === inventoryRevision) inventory(next);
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
      const x = $(".bank")?.scrollLeft || 0;
      bank();
      $(".bank").scrollLeft = x;
    } else renderTiles();
    footer();
    await refreshApps();
  } catch (e) {
    notify(e);
  }
}
async function startGraph(r) {
  activeGraph = await invoke("start", { routes: r, mix: mix() });
  running = true;
}
