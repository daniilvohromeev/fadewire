"use strict";

// Monitoring belongs to the current graph only. Never restore a live mic to
// a different output after a device switch or a restart.
let audition = false,
  changingAudition = false;
async function toggleAudition() {
  if (!running || busy || changingAudition || !streaming()) return;
  const graph = activeGraph;
  const enabled = !audition;
  changingAudition = true;
  try {
    await invoke("listen_stream", { enabled });
    if (graph === activeGraph) audition = enabled;
  } catch (e) {
    notify(e);
  } finally {
    changingAudition = false;
    const input = $("#listen-stream");
    if (input) input.checked = audition;
    footer();
    mini.sync();
  }
}
function duckOptions() {
  return (mix().duck ??= {
    enabled: false,
    threshold: -34,
    depth: 12,
    release: 450,
    slots: [1, 3],
    buses: [true, true],
  });
}
function enableDuck(on) {
  duckOptions().enabled = on;
  if ($("#duck-on")) $("#duck-on").checked = on;
  update();
  mini.sync();
}
function liveSettings() {
  const d = duckOptions();
  const slider = (id, key, min, max, step, unit) =>
    `<label class="fx-adjust">${tr(key)}<input type="range" min="${min}" max="${max}" step="${step}" value="${d[id]}" data-duck="${id}"><output>${d[id]} ${tr(unit)}</output></label>`;
  return `<details id="duck"><summary>${tr("duckTitle")}</summary>
  <label class="field">${tr("duckVoice")}<input type="checkbox" class="toggle" id="duck-on" ${d.enabled ? "checked" : ""}></label>
  <p class="hint">${tr("duckHint")}</p>
  <div class="duck-targets">${profile()
    .channels.slice(0, -1)
    .map(
      (c, i) =>
        `<label><input type="checkbox" data-duck-slot="${c.slot}" ${d.slots.includes(c.slot) ? "checked" : ""}>${names[i]}</label>`,
    )
    .join("")}</div>
  <div class="duck-targets">${[tr("forMe"), tr("live")].map((t, i) => `<label><input type="checkbox" data-duck-bus="${i}" ${d.buses[i] ? "checked" : ""}>${t}</label>`).join("")}</div>
  ${slider("depth", "duckDepth", 1, 30, 1, "db")}
  ${slider("threshold", "duckThreshold", -60, -10, 1, "db")}
  ${slider("release", "duckRelease", 100, 2000, 50, "ms")}</details>
  <details id="remember"><summary>${tr("savedRoutes")}</summary>
  <label class="field">${tr("routeMemory")}<input type="checkbox" class="toggle" id="remember-on" ${profile().rememberRoutes === false ? "" : "checked"}></label>
  <p class="hint">${tr("rememberHint")}</p>
  ${savedRoutes()
    .map(
      (r, i) =>
        `<div class="remember-rule"><span>${esc(r.name)}</span><b>${esc(profile().channels.find((c) => c.slot === r.slot)?.name || slotLabel(r.slot))}</b><button data-forget="${i}">${tr("forgetRoute")}</button></div>`,
    )
    .join("")}</details>`;
}
function bindLive() {
  const d = duckOptions();
  $("#duck-on").onchange = (e) => enableDuck(e.target.checked);
  for (const x of $$("[data-duck]"))
    x.oninput = () => {
      d[x.dataset.duck] = +x.value;
      x.nextElementSibling.textContent =
        x.value + " " + tr(x.dataset.duck === "release" ? "ms" : "db");
      update();
    };
  for (const x of $$("[data-duck-slot]"))
    x.onchange = () => {
      d.slots = $$("[data-duck-slot]:checked").map((v) => +v.dataset.duckSlot);
      update();
    };
  for (const x of $$("[data-duck-bus]"))
    x.onchange = () => {
      d.buses[+x.dataset.duckBus] = x.checked;
      update();
    };
  if ($("#listen-stream")) $("#listen-stream").onchange = toggleAudition;
  $("#remember-on").onchange = (e) => {
    profile().rememberRoutes = e.target.checked;
    seenRoutes.clear();
    save();
  };
  const rows = savedRoutes();
  for (const button of $$("[data-forget]"))
    button.onclick = () => {
      const r = rows[+button.dataset.forget];
      profile().remembered = savedRoutes().filter((x) => x.key !== r.key);
      pins().delete(r.key);
      save();
      button.closest(".remember-rule").remove();
    };
}
