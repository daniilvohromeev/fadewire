"use strict";
let driverStatus = null;
function modeControl() {
  const mode = routes().mic_mode;
  return `<label class="field">Куда передавать голос<select id="mic-mode">
 ${[
   ["auto", readySlot(5) ? "Микрофон Fadewire" : "Авто · пока только микс"],
   ["virtual", "Микрофон Fadewire"],
   ["original", "Физический микрофон · APO"],
   ["stream_only", "Только микс и запись"],
 ]
   .map(
     ([value, label]) =>
       `<option value="${value}" ${selected(mode, value)}>${label}</option>`,
   )
   .join("")}</select></label>`;
}
function routing() {
  const disabled = busy || running ? "disabled" : "",
    r = routes(),
    out = availableOutputs();
  $("main").innerHTML = `<section class="page">
 <div class="section"><h2>Маршруты</h2><div class="actions"><button id="refresh">${icon("reset")}Обновить</button><button id="system">Звук Windows</button></div></div>
 <div class="settings">
 <label>Основное устройство<select id="monitor" ${disabled}>${selectHtml(out, r.monitor, "Выберите выход")}</select></label>
 <label>Стрим<select id="stream" ${disabled}>${selectHtml([...out, OBS], r.stream, "Без трансляции")}<option value="virtual" ${selected("virtual", r.stream)}>Fadewire Stream</option></select></label></div>
 <p>Выберите Fadewire Game выходом по умолчанию в Windows. Для игры и дополнительных миксов вход назначается автоматически. В микшере можно выбрать несколько устройств воспроизведения.</p>
 <div class="routing top"><span>Микс</span><span>Вход</span><span>Устройства</span><span>Шумоподавление</span></div>
 ${profile()
   .channels.map(
     (
       c,
       i,
     ) => `<div class="routing"><span class="title" style="--accent:${c.color}">${icon(c.symbol)}${names[i]}</span>
 <span title="${esc(i === mic() ? display(r.microphone) : channelBadge(c))}">${i === mic() ? esc(display(r.microphone) || "Нет входа") : channelBadge(c) + (readySlot(c.slot) ? "" : " · нет")}</span>
 <button class="edit-devices" data-route-index="${i}">${i === mic() ? (c.targets.length ? c.targets.length + " для себя" : "Без мониторинга") : esc(hardwareSummary(i))}</button>
 <input type="checkbox" class="toggle" aria-label="Шумоподавление · ${names[i]}" data-noise="${i}" ${c.denoise ? "checked" : ""} ${disabled}></div>`,
   )
   .join("")}
 <div id="advanced"></div></section>`;
  $("#system").onclick = () => invoke("sound_settings").catch(notify);
  $("#refresh").onclick = refreshDevices;
  $$("[data-route-index]").forEach(
    (b) => (b.onclick = () => openChannel(+b.dataset.routeIndex)),
  );
  $$("[data-noise]").forEach(
    (b) =>
      (b.onchange = () => {
        profile().channels[b.dataset.noise].denoise = b.checked;
        save();
      }),
  );
  for (const key of ["monitor", "stream"])
    $("#" + key).onchange = (e) => {
      r[key] = e.target.value;
      save();
      routing();
      footer();
    };
  extras();
}
function openDriver() {
  const section = $("#driver");
  if (section) {
    section.open = true;
    section.scrollIntoView({ block: "start" });
  }
}
async function provision(slots, install = true) {
  if (!driverStatus?.verified && install)
    throw Error("Установка недоступна без подписи Microsoft");
  const live = running;
  if (live) await stop();
  try {
    await invoke("driver_change", { install, slots });
    await refreshDevices();
    notify("Виртуальные устройства обновлены");
  } finally {
    if (live) await power();
  }
}
async function refreshDevices() {
  if (!native) return;
  const wasOpen = $("#driver")?.open;
  try {
    devices = await invoke("devices");
    rememberIds();
    const r = routes();
    if (!r.monitor) r.monitor = devices.default_output;
    if (!r.microphone && !data.micInitialized) {
      r.microphone = devices.default_input || "";
      data.micInitialized = true;
    }
    if (page === 1) routing();
    else if (page === 0 && !running && !skeleton) bank();
    footer();
    if (wasOpen) openDriver();
  } catch (e) {
    notify(e);
  }
}
function requiredSlots() {
  const r = routes();
  const slots = profile()
    .channels.filter(
      (c) => c.slot !== 5 || ["auto", "virtual"].includes(r.mic_mode),
    )
    .map((c) => c.slot);
  if (r.stream === "virtual") slots.push(6);
  return slots;
}
