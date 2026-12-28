"use strict";
const OBS = "OBS · Fadewire";
function kinds() {
  return {
    peak: tr("peak"),
    low_shelf: tr("lowShelf"),
    high_shelf: tr("highShelf"),
    low_pass: tr("lowPass"),
    high_pass: tr("highPass"),
  };
}
const isCut = (b) => b.shape.endsWith("_pass");
function display(key) {
  // Windows capture identifiers are persisted with a prefix. Never alter
  // a device's supplied display name or the ID used to select it.
  return (
    devices.labels?.[key] ||
    data.known?.[key] ||
    (key === OBS ? "OBS WAV" : key?.replace(/^In · /, ""))
  );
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
    return notify(tr("chooseAMicrophoneAndStartAudio"));
  if (mix().mic_off) return notify(tr("microphoneMutedForBothMixes"));
  if (recording) return;
  recording = true;
  const button = $("#record");
  button.disabled = true;
  try {
    await invoke("clip", { start: true });
    for (let i = 0; i < 32 && running; i++) {
      button.textContent =
        `${tr("recording")} ` +
        Math.max(1, 5 - Math.floor(i / 4)) +
        ` ${tr("s")}`;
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
    notify(tr("notEnoughMicrophoneDataCheckYour"));
  } catch (e) {
    notify(e);
  } finally {
    recording = false;
    button.disabled = false;
    button.textContent = tr("record5S");
  }
}
function spatialControls(c, i) {
  return `<label>${tr("spatialAudio")} <input type="range" min="0" max="100" data-space="${i}" value="${Math.round(c.spatial * 100)}"><output></output></label>
 <label>${tr("angle")} <input type="range" min="15" max="75" step="5" data-angle="${i}" value="${c.angle}"><output></output></label>`;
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
    disabled = busy ? "disabled" : "";
  const box = $("#advanced");
  if (!box) return;
  const ordered = [
    ...new Set([
      ...prefDraft.priority,
      ...devices.outputs,
      ...prefDraft.exclude,
    ]),
  ].filter((k) => k !== prefDraft.monitor);
  $("#stream-extra").innerHTML = `
    ${r.stream === OBS && running && obsUrl ? `<div class="obs"><label>${tr("obsMediaSourceClearLocalFile")}<input readonly value="${esc(obsUrl)}" id="url"></label><button id="copyurl">${tr("copy")}</button></div><p>${tr("checkThisUrlAfterRestartingThe")}</p>` : ""}
    ${r.stream === OBS && !running ? `<p>${tr("startTheMixerThenOpenSettings")}</p>` : ""}
  `;

  box.innerHTML = `
    <details id="voice"><summary>${tr("microphoneAndTestRecording")}</summary>
    <p>${tr("selectFadewireMicInDiscordEcho")}</p>
    <div class="line">
    <label><input id="echo" type="checkbox" class="toggle" ${r.echo ? "checked" : ""}> ${tr("echoCancellation")}</label>
    <label>${tr("delay")} <input type="range" min="0" max="200" value="${r.echo_delay}" id="delay"><output>${r.echo_delay} ${tr("ms")}</output></label></div>
    <div class="line"><button id="record" ${recording ? "disabled" : ""}>${tr("record5S")}</button><audio id="clip" controls ${clipUrl ? `src="${clipUrl}"` : "hidden"}></audio><span>${tr("storedInMemoryOnly")}</span></div></details>
    <details id="order"><summary>${tr("devicePriorityAndExclusions")}</summary>
    <p>${tr("ifYourMainOutputDisconnectsThe")}</p>
    ${
      ordered
        .map(
          (
            key,
            i,
          ) => `<div class="line"><strong>${esc(display(key))}</strong><select aria-label="${tr("outputRole")} ${i + 1}" data-role="${i}" ${disabled}>${options([tr("normal"), tr("backupRole"), tr("exclude")], prefDraft.priority.includes(key) ? 1 : prefDraft.exclude.includes(key) ? 2 : 0)}</select>
    ${prefDraft.priority.includes(key) ? `<button data-up="${i}" ${disabled || prefDraft.priority.indexOf(key) === 0 ? "disabled" : ""}>${tr("moveUp")}</button><span>№ ${prefDraft.priority.indexOf(key) + 1}</span>` : ""}</div>`,
        )
        .join("") || `<p>${tr("connectAnotherDevice")}</p>`
    }</details>`;

  if ($("#copyurl"))
    $("#copyurl").onclick = async () => {
      const field = $("#url");
      field.select();
      try {
        await navigator.clipboard.writeText(field.value);
        notify(tr("urlCopied"));
      } catch {
        notify(tr("pressCtrlCToCopy"));
      }
    };
  $$("[data-role]").forEach(
    (x) =>
      (x.onchange = () => {
        const k = ordered[x.dataset.role];
        if (
          +x.value === 2 &&
          [r.stream, ...p.channels.flatMap((c) => c.targets)].includes(k)
        ) {
          notify(tr("removeThisDeviceFromTheChannel"));
          x.value = prefDraft.priority.includes(k) ? "1" : "0";
          return;
        }
        prefDraft.priority = prefDraft.priority.filter((v) => v !== k);
        prefDraft.exclude = prefDraft.exclude.filter((v) => v !== k);
        if (+x.value === 1) prefDraft.priority.push(k);
        if (+x.value === 2) prefDraft.exclude.push(k);
        settingsBody(true);
      }),
  );
  $$("[data-up]").forEach(
    (b) =>
      (b.onclick = () => {
        const list = prefDraft.priority;
        const i = list.indexOf(ordered[b.dataset.up]);
        if (i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
        settingsBody(true);
      }),
  );
  $("#delay").oninput = (e) => {
    r.echo_delay = +e.target.value;
    e.target.nextElementSibling.textContent = r.echo_delay + ` ${tr("ms")}`;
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
      notify(tr("selectAPhysicalMicrophoneAndMain"));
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
  if (opts.length < 2) return notify(tr("connectASecondOutput"));
  const next =
    opts[(opts.indexOf(backupActive || r.monitor) + 1) % opts.length];
  await switchAudio(
    () => {
      const previous = r.monitor;
      r.monitor = next;
      profile().priority = [
        ...new Set([previous, ...profile().priority]),
      ].filter((x) => x && x !== next);
    },
    { reconnect: false },
  );
  notify(`${tr("output")} ` + display(next));
}
async function autoCheck(snapshot) {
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
    const active = snapshot ?? (await invoke("apps"));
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
    await activate(target);
    notify(`${tr("autoProfile")} ` + profile().name);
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
        moveFader(0, i, value / 127);
      }
    })
    .catch(notify);
  invoke("midi_ports")
    .then((list) => {
      midiPorts = list || [];
      if (data.midi) return invoke("midi", { name: data.midi });
    })
    .catch(notify);
  setInterval(() => {
    if (
      !backgrounded() ||
      sessionsBusy ||
      busy ||
      pendingMoves.size ||
      (running && savedRoutes().length && profile().rememberRoutes !== false)
    )
      return;
    autoCheck();
  }, 3500);
}
function midiSettings() {
  const labels = [...names, tr("master"), tr("gameAndChatBalance")];
  return `<details><summary>${tr("midiFadersAndBalance")}</summary><p>${tr("assignControlChangeNumbersFromYour")}</p>
    <div class="line"><label>${tr("controller")}<select id="midi">${selectHtml(midiPorts, data.midi, tr("deviceOff"))}</select></label><button id="rescan">${tr("refresh")}</button></div>
    <div class="line">${labels.map((n, i) => `<label>${n} <input data-cc="${i}" type="number" min="0" max="127" value="${data.cc?.[i] ?? ""}"></label>`).join("")}</div><button id="register" class="primary">${tr("applyMidi")}</button></details>`;
}
