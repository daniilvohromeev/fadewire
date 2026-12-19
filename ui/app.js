"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const native = window.__TAURI__,
  invoke = (name, args = {}) =>
    native
      ? native.core.invoke(name, args).catch((error) => {
          throw localizedError(error);
        })
      : Promise.reject(tr("openTheFadewireAppToUse"));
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
  speaker:
    "M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2 M12 10a4 4 0 1 1 0 8a4 4 0 1 1 0-8 M11.8 6h.4",
  audio:
    "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2 M16 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6 M6 12h.2M9 12h.2",
  check: "M4 12l5 5L20 6",
  split: "M3 12h4c5 0 4-7 9-7h5m-4-4 4 4-4 4M7 12c5 0 4 7 9 7h5m-4-4 4 4-4 4",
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
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  immersion: [2, 4, 3, -1, -2, 0, 2, 4, 2, 1],
  speech: [-9, -6, -2, 0, -1, 2, 3, 2, 0, -2],
  bass: [4, 5, 3, 1, 0, 0, 0, -1, -1, 0],
  footsteps: [-5, -4, -2, 0, 1, 2, 3, 4, 2, -1],
  racing: [3, 4, 2, 1, -1, 0, 1, 2, 1, 0],
  dialogue: [0, 1, -1, -2, 0, 2, 3, 2, 1, 0],
  night: [-5, -4, -2, 0, 1, 2, 2, 0, -2, -3],
};
const presetTitles = () => ({
  flat: tr("flat"),
  immersion: tr("immersion"),
  speech: tr("clearSpeech"),
  bass: tr("warmBass"),
  footsteps: tr("tacticalFootsteps"),
  racing: tr("racing"),
  dialogue: tr("rpgDialogue"),
  night: tr("night"),
});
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
const db = (x) => (x > 0 ? "+" : "") + localNumber(x, 1);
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
  if (switching) return;
  try {
    localStorage.setItem("fadewire.v3", JSON.stringify(data));
  } catch {
    notify(tr("couldNotSaveYourProfileCheck"));
  }
}
window.addEventListener("pagehide", save);
window.addEventListener("beforeunload", save);
const pendingLevels = new Map();
let inFlight;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, 180);
}
// Serialize commands. A full mix supersedes all earlier level deltas.
// Keep only the latest value of each fader while IPC is in flight.
function update(changes) {
  scheduleSave();
  if (!running) return;
  if (!changes) dirty = true;
  else if (!dirty)
    for (const entry of changes)
      pendingLevels.set(entry[0] * 256 + entry[1], entry);
  if (!posting) inFlight = flushMix();
  return inFlight;
}
async function flushMix() {
  posting = true;
  try {
    while (running && (dirty || pendingLevels.size)) {
      const full = dirty;
      const changes = full ? null : [...pendingLevels.values()];
      dirty = false;
      pendingLevels.clear();
      try {
        if (!full) await invoke("levels", { changes });
        else {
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
            processing: {
              channels,
              echo: echo && !!activeGraph?.microphone,
              echo_delay,
            },
          });
        }
      } catch (error) {
        if (!full) dirty = true;
        else notify(error);
      }
    }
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
    `<div class="mode"><button id="stream-mode" role="switch" aria-checked="${streaming()}" ${disabledState()} title="${tr("virtualOutputForObsWithIndependent")}">${icon("stream", 18)}${tr("stream")}<i></i></button>${streaming() ? `<button class="stream-status ${readySlot(6) ? "" : "offline"}" title="${tr("inObsAddAnAudioInput")}" aria-label="${tr("streamSource")} · Fadewire Stream"><i></i><span>${readySlot(6) ? "Fadewire Stream" : tr("noOutput")}</span>${icon("down", 12)}</button>` : ""}</div>
    <div class="chat">${icon("game", 20)}${tr("game")}<label><input type="range" min="-100" max="100" value="${Math.round(current().balance * 100)}" aria-label="${tr("gameAndChatBalance")}"><small></small></label>${tr("chat")}${icon("chat", 19)}</div>
    ${channelTools()}<button id="power" class="${running ? "stopping" : "primary"}" ${busy ? "disabled" : ""}>${icon("power", 17)}${busy ? tr("pleaseWait") : running ? tr("stop") : tr("start")}</button>`;
  $("#stream-mode").onclick = toggleStreaming;
  if ($(".stream-status"))
    $(".stream-status").onclick = () => openSettings("stream");
  $(".chat").hidden = mix().chat === null;
  const balance = $(".chat input"),
    label = () =>
      ($(".chat small").textContent =
        balance.value == 0
          ? tr("balance")
          : (balance.value < 0 ? tr("gameBoost") : tr("chatBoost")) +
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
      `<i class="led"></i><span role="status">${tr("connectingAudioDevices")}</span>`;
    return;
  }
  const output = backupActive || routes().monitor;
  const micAction =
    (mix().mic_off ? tr("unmuteMicrophone") : tr("muteMicrophone")) +
    (data.keys[0] ? " · " + data.keys[0] : "");
  $("footer").innerHTML =
    `<i class="led ${running ? "live" : ""}"></i><span class="audio-state">${!native ? tr("preview") : running ? tr("audioOn") : tr("audioStopped")}</span>
    ${backupActive || !output ? `<button class="device">${backupActive ? `${tr("backup")} ` : ""}${esc(display(output) || tr("chooseOutput"))}</button>` : ""}
    ${drops ? `<span class="drops" title="${tr("droppedSamples")} ${drops}">${tr("droppedSamples")} ${drops}</span>` : ""}
    <span id="route-feedback" role="status" hidden></span>
    <button id="jump-channel" hidden></button>
    <button class="end ${mix().mic_off ? "danger" : ""}" aria-label="${esc(micAction)}" title="${esc(micAction)}">${icon("mic", 15)}<span>${esc(micAction)}</span></button>
    <span class="app-version" title="${tr("fadewireVersion")}">${esc(updates.version)}</span>`;
  drawRouteFeedback();
  updateOverflow();
  if ($("footer .device")) $("footer .device").onclick = openSettings;
  $("footer .end").onclick = () => shortcut(0);
  const hint = $("#setup-hint");
  if (hint) {
    if (awaitingDevice) {
      hint.hidden = false;
      hint.innerHTML = `<span>${tr("awaitingDevice")}</span><button id="cancel-retry">${tr("cancelRetry")}</button>`;
      $("#cancel-retry").onclick = () => {
        cancelRecovery();
        footer();
      };
      return;
    }
    const missing = requiredSlots().some((id) => !readySlot(id));
    hint.hidden = !connectionError && !missing;
    hint.innerHTML = hint.hidden
      ? ""
      : `<span>${esc(setupStatus())}</span><button id="fix-output">${tr("connect")}</button>`;
    if (!hint.hidden) $("#fix-output").onclick = () => recoverAudio(true);
  }
}
function presetName() {
  return (
    Object.keys(presets).find(
      (p) => JSON.stringify(bands(p)) === JSON.stringify(strip().bands),
    ) || "custom"
  );
}
function editor() {
  const s = strip(),
    el = $(".editor");
  el.style.setProperty("--accent", colors[channel]);
  el.dataset.slot = profile().channels[channel].slot;
  el.setAttribute(
    "aria-label",
    `${tr("channelSettings")} ` + profile().channels[channel].name,
  );
  const source = profile().channels[channel];
  const effects = [
    ["trim", tr("gain"), -18, 12, 1, ` ${tr("db")}`],
    ["width", tr("width"), 0, 200, 100, "%"],
    ["compression", tr("compression"), 0, 100, 100, "%"],
    ["gate", tr("gateThreshold"), -80, 0, 1, ` ${tr("db")}`],
    ["pan", tr("pan"), -100, 100, 100, "%"],
    ["normalize", tr("autoLevel"), 0, 100, 100, "%"],
    ["crossfeed", tr("crossfeed"), 0, 100, 100, "%"],
  ];
  el.innerHTML = `<div class="drawer-head">
    <h2>${icon(symbols[channel], 22)}<span>${names[channel]}</span></h2>
    <button id="drawer-format" class="cable-label" title="${tr("channelFormat")}">${esc(cableText(source.slot))}</button>
    <button id="panel-close" aria-label="${tr("closeChannelSettings")}" title="${tr("closeEsc")}">${icon("close")}</button>
  </div>
  <button id="drawer-device" aria-haspopup="menu" aria-expanded="false" title="${tr("chooseDevice")}">${icon(channelOutputIcon(channel), 15)}<span>${esc(hardwareSummary(channel))}</span>${icon("down", 14)}</button>
  <div class="eqhead">
    <h3>${tr("equalizer")}</h3>
    <button class="plain" id="reset" title="${tr("resetEqualizer")}" aria-label="${tr("resetEqualizer")}">${icon("reset", 15)}</button>
    <input type="checkbox" class="toggle" aria-label="${tr("enableEq")}" ${s.eq ? "checked" : ""}>
  </div>
  <select id="preset" aria-label="${tr("equalizerPreset")}">${Object.keys(
    presets,
  )
    .map((n) => `<option value="${n}">${presetTitles()[n]}</option>`)
    .join("")}<option value="custom" disabled>${tr("custom")}</option></select>
  <div class="graph" aria-label="${tr("frequencyResponseAt48Khz")}"></div>
  <div class="params">
    <label class="band-picker">${tr("band")} <select aria-label="${tr("band")}">${options(
      s.bands.map((_, i) => String(i + 1).padStart(2, "0")),
      band,
    )}</select></label>
    <select id="kind" aria-label="${tr("filter")}">${Object.entries(kinds())
      .map(([v, n]) => `<option value="${v}">${n}</option>`)
      .join("")}</select>
    ${[
      ["hz", tr("frequencyHz"), 20, 20000, 1],
      ["db", tr("gainDb"), -12, 12, 0.1],
      ["q", tr("qFactor"), 0.2, 12, 0.05],
    ]
      .map(
        ([k, n, min, max, step]) =>
          `<label>${n}<input type="number" data-key="${k}" min="${min}" max="${max}" step="${step}"></label>`,
      )
      .join("")}
  </div>
  <div class="eqhead">
    <button id="fx" aria-controls="effects" aria-expanded="${effectsOpen}">${tr("processing")} ${icon("down", 15)}</button>
    <button class="plain" id="reset-fx" aria-label="${tr("resetProcessing")}" title="${tr("resetProcessing")}">${icon("reset", 15)}</button>
  </div>
  <div class="dynamic" id="effects" role="region" aria-label="${tr("audioProcessing")}" tabindex="0" ${effectsOpen ? "" : "hidden"}>
    <label class="noise-control" title="${tr("reduceBackgroundNoiseInSpeech")}">${tr("noiseSuppression")}<input class="toggle" type="checkbox" data-noise="${channel}" ${source.denoise ? "checked" : ""}></label>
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
  $("#drawer-device").onclick = (e) =>
    toggleOutputMenu(e.currentTarget, channel);
  $("#fx").onclick = () => {
    effectsOpen = !effectsOpen;
    $("#fx").setAttribute("aria-expanded", effectsOpen);
    $("#effects").hidden = !effectsOpen;
  };
  $("#reset").onclick = () => {
    s.bands = bands("flat");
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
          key === "gate" && input.value == -80 ? tr("off") : input.value + unit;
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
        (_, i) =>
          `<button class="dot" aria-label="${tr("band")} ${i + 1}"></button>`,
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
    d.title = b.hz + ` ${tr("hz")} ` + db(b.db) + ` ${tr("db")}`;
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
  // A confirmed live bypass supersedes the old idle placement. Subsequent
  // silent polls must not bounce the tile back to a rejected channel.
  for (const app of apps) {
    const key = appKey(app);
    if (
      app.active &&
      !pendingMoves.has(key) &&
      pinnedDevice(key) !== app.endpoint
    )
      pins().delete(key);
  }
  if (data.link) await migrateRetiredOutput();
  if (!backgrounded()) renderTiles();
  return sessionSnapshot;
}
function keyboard() {
  const row = shortcutRow;
  $("#key-editor").innerHTML = `<section class="key-panel">
  <p>${tr("clickAssignThenPressAKey")}</p>
  <div id="key-status" role="status"></div>
  ${actions.slice(0, 8).map(row).join("")}
  ${[0, 1]
    .map(
      (side) =>
        `<details><summary>${tr("channels")} ${side ? tr("stream") : tr("forMe")}</summary>${actions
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
      $("#midi").innerHTML = selectHtml(midiPorts, data.midi, tr("deviceOff"));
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
      return notify(tr("useAUniqueMidiCcNumber"));
    try {
      await invoke("midi", { name });
      Object.assign(data, { midi: name, cc });
      saveBindings();
      save();
      footer();
      notify(tr("bindingsSaved"));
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
  if (posting) await inFlight;
  soundboard.reset();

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
  scheduleSave();
  poll();
}
async function power() {
  if (busy) return;
  if (feedback?.reason) {
    feedback.reason = null;
    if (feedback.ticket == null) clearFeedback();
  }
  cancelRecovery();
  lastRecovery = 0;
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
let trayHidden = false;
function backgrounded() {
  return trayHidden || document.hidden;
}
let fade = [],
  timer;
async function poll() {
  clearTimeout(timer);
  if (!running) return;
  try {
    const meters = !backgrounded() && !$("dialog[open]");
    const graph = activeGraph;
    const padGeneration = soundboard.generation;
    const status = await invoke("status", { meters });
    if (!running || graph !== activeGraph) return;
    if (status.failed && !busy) {
      if (Date.now() - lastRecovery < 3500) {
        busy = true;
        try {
          await stop();
          logAudio("unstable");
          notify(tr("unstable"));
        } finally {
          busy = false;
          render();
        }
        return;
      }
      logAudio("graphLost");
      await recoverAudio();
      return;
    }
    if (padGeneration === soundboard.generation) soundboard.status(status);
    if (status.drops !== drops) {
      drops = status.drops;
      footer();
    }
    if (meters && !backgrounded() && !$("dialog[open]"))
      drawMeters(status.peaks);
  } catch (e) {
    notify(e);
  }
  if (running)
    timer = setTimeout(
      poll,
      backgrounded() ? 500 : $("dialog[open]") ? 250 : 50,
    );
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
      tr("manualOnly"),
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
  $("#profile-editor").show();
  $("#name").select();
};
function unique(name, except = -1) {
  if (
    !name ||
    name.length > 32 ||
    data.profiles.some((p, i) => i !== except && p.name === name)
  ) {
    $("#issue").textContent = tr("chooseAUniqueNameUpTo");
    return false;
  }
  return true;
}
$("#rename").onclick = () => {
  const name = $("#name").value.trim();
  if (unique(name, data.index)) {
    profile().name = name;
    delete profile().stockName;
    save();
    $("#profile-editor").close();
    render();
  }
};
$("#copy").onclick = () => {
  const name = $("#name").value.trim();
  if (unique(name)) {
    addProfile({
      ...structuredClone(profile()),
      name,
      stockName: false,
      trigger: "",
    });
  }
};
$("#delete").onclick = async () => {
  if (data.profiles.length === 1) return;
  if (!$("#delete").dataset.confirm) {
    $("#delete").dataset.confirm = "yes";
    $("#delete").textContent = tr("confirm");
    return;
  }
  await activate(0, () => data.profiles.splice(data.index, 1)).catch(
    profileError,
  );
};
$("#profile-editor").onclose = () => {
  delete $("#delete").dataset.confirm;
  $("#delete").textContent = tr("delete");
};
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
    await addProfile(p);
  } catch {
    $("#issue").textContent = tr("couldNotReadTheFadewireProfile");
  } finally {
    e.target.value = "";
  }
};
syncLayout();
async function boot() {
  initLocale();
  if (!native) {
    skeleton = false;
    render();
    return;
  }
  native.event
    .listen("tray-hidden", (event) => {
      trayHidden = event.payload;
      watchDiagnostics();
      if (!trayHidden) scheduleDevices();
    })
    .catch(notify);
  native.event.listen("endpoints-changed", scheduleDevices).catch(notify);
  native.event
    .listen("format-rollback", ({ payload }) => {
      if (formatJob?.slot === payload) formatJob.restore();
    })
    .catch(notify);
  window.addEventListener("focus", scheduleDevices);
  render();
  const waiting = setTimeout(() => {
    if (skeleton) {
      $("footer [role=status]").textContent = tr(
        "waitingForWindowsAudioDevices",
      );
    }
  }, 6000);
  const launch = await invoke("launch_mode").catch(() => "off");
  if (launch !== "off" && native.window?.getCurrentWindow()?.isVisible) {
    trayHidden = !(await native.window
      .getCurrentWindow()
      .isVisible()
      .catch(() => true));
  }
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
        if (delay) {
          logAudio("repairFailed", e);
          notify(e);
        }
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
    if (
      !backgrounded() &&
      !dragging &&
      !sessionsBusy &&
      !pendingMoves.size &&
      !busy &&
      (!$("dialog[open]") || healthVisible())
    ) {
      sessionsBusy = true;
      try {
        const snapshot = await refreshApps();
        if (snapshot) await autoCheck(snapshot);
      } finally {
        sessionsBusy = false;
      }
    }
    setTimeout(pollSessions, 1700);
  };
  pollSessions();
  document.addEventListener("visibilitychange", () => {
    if (!backgrounded() && !busy) scheduleDevices();
  });
}
// A hidden login window may not receive any animation frames.
if (native) boot();
else requestAnimationFrame(boot);
