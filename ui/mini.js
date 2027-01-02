"use strict";
const bus = new BroadcastChannel("fadewire-mini");
const $ = (s) => document.querySelector(s);
const button = (a) => $('[data-act="' + a + '"]');
const send = (kind, slot, side, value) =>
  bus.postMessage({ kind, slot, side, value });
// Use the rendered CSS radius. devicePixelRatio includes both monitor
// density and WebView zoom. Do not touch the native region on meter updates.
let lastMask = "";
function roundWindow() {
  if (!window.__TAURI__?.core || document.body.hidden) return;
  const radius = Math.round(
    parseFloat(getComputedStyle(document.body).borderTopLeftRadius) *
      devicePixelRatio,
  );
  const next = [innerWidth, innerHeight, devicePixelRatio, radius].join("/");
  if (next === lastMask || !radius) return;
  lastMask = next;
  window.__TAURI__.core.invoke("overlay_corners", { radius }).catch(() => {
    lastMask = "";
  });
}
window.addEventListener("resize", roundWindow);
function watchScale() {
  matchMedia("(resolution: " + devicePixelRatio + "dppx)").addEventListener(
    "change",
    () => {
      roundWindow();
      watchScale();
    },
    { once: true },
  );
}
watchScale();

let state,
  side = 0,
  signature = "",
  drag = null,
  peaks = [],
  masters = [],
  lastIcon = "";
const tr = (k) => messages[k][state.locale === "ru" ? 0 : 1];
const pct = (x) => Math.max(0, Math.min(100, Math.round(x)));
const lanes = new Map();
// Use the same drag path in an interactive window and a non-activating
// fullscreen overlay. The browser's native range drag can require focus.
function bindDrag(el, slot, readout = false) {
  function valueAt(e) {
    if (readout) return drag.value + (drag.y - e.clientY) / 1.5;
    const rect = el.getBoundingClientRect();
    const vertical = state.layout === "console";
    const length = vertical ? rect.height : rect.width;
    const offset = vertical ? rect.bottom - e.clientY : e.clientX - rect.left;
    const handle = vertical ? (state.small ? 7 : 12) : 12;
    return ((offset - handle / 2) * 100) / Math.max(1, length - handle);
  }
  el.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary || state.busy || drag) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    drag = {
      slot,
      el,
      id: e.pointerId,
      y: e.clientY,
      value: +lanes.get(slot).input.value,
    };
    if (!readout) change(slot, valueAt(e));
  };
  el.onpointermove = (e) => {
    if (drag?.el === el && drag.id === e.pointerId) change(slot, valueAt(e));
  };
  el.onpointerup = (e) => {
    if (drag?.el !== el || drag.id !== e.pointerId) return;
    const value = valueAt(e);
    drag = null;
    change(slot, value);
  };
  el.onlostpointercapture = el.onpointercancel = () => {
    if (drag?.el === el) drag = null;
  };
}
function setup() {
  document.body.hidden = false;
  document.documentElement.lang = state.locale;
  document.body.className =
    state.layout +
    (state.small ? " small" : "") +
    (state.stream ? " streaming" : "");
  const inline = state.small || state.layout === "bar";
  if (inline) $("header").insertBefore($(".tools"), button("hide"));
  else $("footer").append($(".tools"));
  $(".logo").dataset.stopped = tr("miniStopped");
  $(".logo").title = tr("miniDrag");
  for (const [a, key, text] of [
    ["me", "headphones", "miniMe"],
    ["live", "stream", "live"],
    ["duck", "aux", "duckTitle"],
    ["listen", "headphones", "listenStream"],
    ["mic", "mic", "muteMicrophone"],
    ["hide", "close", "close"],
  ]) {
    const b = button(a);
    b.title = tr(text);
    b.setAttribute("aria-label", tr(text));
    b.innerHTML =
      icon(key, state.small ? 15 : 16) +
      (state.small || a === "mic" || a === "hide"
        ? ""
        : "<span>" + tr(text) + "</span>");
    b.hidden = !state.stream && ["live", "listen"].includes(a);
  }
  roundWindow();
  drag = null;
  $("section").replaceChildren();
  lanes.clear();
  for (const c of state.channels) {
    const item = document.createElement("div");
    item.className = "lane";
    item.dataset.slot = c.slot;
    item.style.setProperty("--c", c.color);
    item.innerHTML = `<button class="toggle"></button><span class="name"></span><div class="rail"><input type="range" min="0" max="100"><i></i></div><output></output><button class="send"></button>`;
    item.querySelector(".name").textContent = c.name;
    item.title = c.name;
    const input = item.querySelector("input"),
      level = item.querySelector("output");
    input.oninput = () => change(c.slot, +input.value);
    bindDrag(input, c.slot);
    bindDrag(level, c.slot, true);
    item.querySelector(".toggle").onclick = () => toggleChannel(c.slot, 0);
    const antenna = item.querySelector(".send");
    antenna.innerHTML = icon("stream", state.small ? 15 : 17);
    antenna.onclick = () => toggleChannel(c.slot, 1);
    item.onwheel = (e) => {
      if (state.busy || e.shiftKey) return;
      e.preventDefault();
      change(c.slot, +input.value - 2 * Math.sign(e.deltaY));
    };
    lanes.set(c.slot, {
      item,
      input,
      level,
      toggle: item.querySelector(".toggle"),
      send: item.querySelector(".send"),
      meter: item.querySelector("i"),
    });
    $("section").append(item);
  }
}
function paintLevel(lane, x) {
  if (lane.painted === x && +lane.input.value === x) return;
  lane.painted = x;
  lane.input.value = x;
  lane.level.innerHTML = x + (state.small ? "" : "<small>%</small>");
  lane.item.style.setProperty("--v", x + "%");
}
// Show a gesture immediately, then reconcile the authoritative mix. Keep
// relative master scaling, linked channels and audio commands in main only.
function toggleChannel(slot, mixSide) {
  const c = state.channels.find((c) => c.slot === slot);
  if (!c || state.busy) return;
  c.muted[mixSide] = !c.muted[mixSide];
  show(state);
  send("send", slot, mixSide);
}
function change(slot, value) {
  const n = pct(value);
  const lane = lanes.get(slot);
  if (!lane || state.busy) return;
  state.channels.find((c) => c.slot === slot).levels[side] = n;
  paintLevel(lane, n);
  send("level", slot, side, n);
}
function show(next) {
  state = next;
  if (!state.stream) side = 0;
  const root = document.documentElement;
  root.dataset.theme = state.theme;
  root.dataset.palette = state.palette;
  document.body.style.setProperty("--opacity", 100 - state.transparent + "%");
  const id = state.theme + state.palette;
  if (id !== lastIcon) {
    $(".logo img").src =
      "data:image/svg+xml," +
      encodeURIComponent(ribbonSvg(state.palette, state.theme));
    lastIcon = id;
  }
  const key = JSON.stringify([
    state.layout,
    state.small,
    state.stream,
    state.locale,
    state.channels.map((c) => [c.slot, c.name, c.symbol, c.color]),
  ]);
  if (signature !== key) {
    signature = key;
    setup();
  }
  if (!state.running) {
    peaks = [];
    masters = [];
  }
  document.body.classList.toggle("stopped", !state.running);
  for (const a of ["me", "live", "listen", "duck", "mic"]) {
    const b = button(a);
    b.setAttribute(
      "aria-pressed",
      a === "me"
        ? !side
        : a === "live"
          ? !!side
          : a === "listen"
            ? state.audition
            : a === "mic"
              ? state.mute
              : state.duck,
    );
    b.disabled =
      (state.busy && !["me", "live"].includes(a)) ||
      (a === "listen" && !state.running);
  }
  button("mic").title = tr(state.mute ? "unmuteMicrophone" : "muteMicrophone");
  button("mic").setAttribute("aria-label", button("mic").title);
  button("listen").title = tr(state.audition ? "listenStop" : "listenHint");
  button("listen").setAttribute(
    "aria-label",
    tr(state.audition ? "listenStop" : "listenStream"),
  );
  if (!state.small)
    button("listen").querySelector("span").textContent = tr(
      state.audition ? "listenStop" : "listenStream",
    );
  for (const c of state.channels) {
    const l = lanes.get(c.slot);
    const off = c.muted[side] || (c.slot === 5 && state.mute);
    l.item.classList.toggle("muted", off);
    l.input.disabled = l.toggle.disabled = l.send.disabled = state.busy;
    l.input.setAttribute(
      "aria-label",
      c.name + " " + tr(side ? "live" : "miniMe"),
    );
    if (drag?.slot !== c.slot) paintLevel(l, c.levels[side]);
    l.toggle.title =
      c.name +
      " " +
      tr(c.slot === 5 ? "microphone" : "miniMe") +
      " " +
      tr(c.muted[0] ? "appUnmute" : "appMute");
    l.toggle.setAttribute("aria-label", l.toggle.title);
    l.toggle.setAttribute("aria-pressed", !c.muted[0]);
    if (l.muted !== c.muted[0]) {
      l.muted = c.muted[0];
      l.toggle.innerHTML = icon(
        c.muted[0] ? "mute" : c.symbol,
        state.small ? 15 : 17,
      );
    }
    l.send.hidden = !state.stream;
    const on = !c.muted[1];
    l.send.setAttribute("aria-label", c.name + " " + tr("miniSend"));
    l.send.setAttribute("aria-pressed", on);
    const caption = !on
      ? "miniOff"
      : c.quiet || !state.running
        ? "miniSilent"
        : "miniOn";
    if (l.caption !== caption) {
      l.caption = caption;
      l.send.classList.toggle("quiet", caption === "miniSilent");
      l.send.title = c.name + " " + tr(caption);
    }
  }
  draw();
}
function draw() {
  state.channels.forEach((c, i) => {
    const lane = lanes.get(c.slot);
    const values = peaks[side] || [];
    const x = i
      ? Math.max(values[(i - 1) * 2] || 0, values[(i - 1) * 2 + 1] || 0)
      : Math.max(0, ...(masters[side] ?? values.slice(0, -2)));
    const amount = pct(100 + (20 * Math.log10(x || 1e-6) * 100) / 48);
    if (lane.amount !== amount) {
      lane.amount = amount;
      lane.meter.style.setProperty("--m", amount + "%");
    }
  });
}
document.addEventListener("click", (e) => {
  const k = e.target.closest("[data-act]")?.dataset.act;
  if (!k) return;
  if (k === "me" || k === "live") {
    side = +(k === "live");
    show(state);
  } else {
    if (k === "duck" || k === "mic") {
      const prop = k === "mic" ? "mute" : "duck";
      state[prop] = !state[prop];
      show(state);
    }
    send(k);
  }
});
let lastRevision = 0;
function receive(data) {
  if (data.revision <= lastRevision) return;
  lastRevision = data.revision;
  show(data);
}
bus.onmessage = ({ data }) => {
  if (data.kind === "state") receive(data);
  if (data.kind === "peaks" && state) {
    peaks = data.peaks || [];
    masters = data.masters || [];
    draw();
    button("duck").classList.toggle("active", !!data.ducking);
  }
};
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") send("hide");
});
// Do not request the initial state before the reply listener is installed.
const events = window.__TAURI__?.event;
if (events)
  events
    .listen("mini-state", ({ payload }) => receive(payload))
    .then(() => send("ready", undefined, undefined, true))
    .catch(() => send("ready"));
else send("ready");
