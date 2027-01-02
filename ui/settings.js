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
    return (
      `${tr("waitingForWindowsDevices")} ` + missing.map(slotLabel).join(", ")
    );
  const selected = windowsMix();
  return selected
    ? tr("windowsDefaultOutput") + " " + channelBadge(selected)
    : tr("defaultOutside");
}
function routeSummary() {
  const selected = windowsMix();
  if (connectionError || !requiredSlots().every(readySlot) || !selected)
    return `<div class="route-summary warning">${esc(setupStatus())}</div>`;
  return `<div class="route-summary"><span>${tr("windowsDefaultOutput")}</span> <strong>${esc(channelBadge(selected))}</strong></div>`;
}
function prefTabs() {
  return {
    sound: tr("audio"),
    stream: tr("stream"),
    keys: tr("shortcuts"),
    look: tr("appearance"),
    app: tr("app"),
    health: tr("health"),
  };
}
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
  const oldPage = prefPage;
  prefPage = key;
  for (const tab of $$("#preferences [data-page]")) {
    const active = tab.dataset.page === key;
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
    if (active && focus) tab.focus();
  }
  mixerMotion.prefs(key, oldPage);
  $("#pref-scroll").scrollTop = 0;
  watchDiagnostics();
  markDeviceChanges();
}
function openSettings(page) {
  if (busy) return;
  prefPage = Object.hasOwn(prefTabs(), page) ? page : "sound";
  settingsBody();
  const box = $("#preferences");
  if (!box.open) box.show();
  watchDiagnostics();
}
function markDeviceChanges() {
  const dirty = JSON.stringify(prefDraft) !== JSON.stringify(deviceSelection());
  $("#apply-devices").disabled = !dirty || busy;
  $("#apply-devices").hidden =
    !dirty && !["sound", "stream"].includes(prefPage);
  $("#apply-hint").textContent = dirty
    ? running
      ? tr("audioWillPauseBriefly")
      : tr("unsavedDeviceChanges")
    : ["sound", "stream"].includes(prefPage)
      ? tr("changesNow")
      : ["keys", "health"].includes(prefPage)
        ? ""
        : tr("liveChanges");
  if ($("#enable-stream")) $("#enable-stream").disabled = dirty;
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
  const fieldOptions = (items, value, placeholder) => {
    const absent = value && !items.includes(value);
    return (
      selectHtml(items, value, placeholder) +
      (absent
        ? `<option selected disabled value="${esc(value)}">${esc(display(value))} (${tr("disconnected")})</option>`
        : "")
    );
  };
  const expanded = box.open
    ? [...box.querySelectorAll("details[open]")].map((x) => x.id)
    : [];
  const previousScroll = $("#pref-scroll")?.scrollTop || 0;
  box.innerHTML = `<form method="dialog" class="pref-head"><h2>${tr("settingsTitle")}</h2><button aria-label="${tr("closeSettings")}">${icon("close")}</button></form>
  <div class="pref-tabs" role="tablist" aria-label="${tr("settingsSections")}">${Object.entries(
    prefTabs(),
  )
    .map(
      ([id, label]) =>
        `<button role="tab" data-page="${id}" id="tab-${id}" aria-controls="prefs-${id}">${label}</button>`,
    )
    .join("")}</div>
  <div id="pref-scroll">
  <section id="prefs-sound" role="tabpanel" aria-labelledby="tab-sound">
  ${routeSummary()}
  <label class="field">${tr("mainOutput")}<select id="monitor">${fieldOptions(outputs, prefDraft.monitor, tr("selectAnOutput"))}</select></label>
  <label class="field">${tr("microphone")}<select id="mic-source">${fieldOptions(devices.inputs, prefDraft.microphone, tr("deviceOff"))}</select></label>
  <label class="field">${tr("backupOutput")}<select id="backup">${fieldOptions(
    outputs.filter((v) => v !== prefDraft.monitor),
    prefDraft.priority[0],
    tr("none"),
  )}</select></label>
  ${backupActive ? `<p class="hint">${tr("usingBackup")} ${esc(display(backupActive))}</p>` : ""}
  ${liveSettings()}
  <div id="advanced"></div>
  <div class="device-tools"><button id="sound-settings">${tr("windowsSound")}</button><button id="refresh">${tr("refreshDevices")}</button></div>
  </section>
  <section id="prefs-stream" role="tabpanel" aria-labelledby="tab-stream">
  ${
    streaming()
      ? `<label class="field">${tr("listenStream")}<input id="listen-stream" type="checkbox" class="toggle" ${audition ? "checked" : ""} ${!running || busy ? "disabled" : ""}></label><p class="hint">${tr("listenHint")}</p>${streamProbe()}<label class="field">${tr("streamSource")}<select id="stream"><option value="virtual" ${selected("virtual", prefDraft.stream)}>Fadewire Stream</option><option value="${OBS}" ${selected(OBS, prefDraft.stream)}>${tr("fadewireStreamObsUrl")}</option></select></label>
  <details id="stream-format"><summary>${tr("fadewireStreamFormat")} ${cableMarkup(6)}</summary>
  ${formatFields(6)}<button class="primary" id="apply-stream-format">${tr("applyFormat")}</button></details>
  ${mix().chat !== null ? `<label class="field">${tr("gameAndChatOnStream")}<input type="range" id="stream-balance" min="-100" max="100" value="${Math.round(mix().buses[1].balance * 100)}"></label>` : ""}
  <p class="hint">${tr("streamWindowsInput")}</p>`
      : `<p>${tr("enableStreamingToConfigureTheAudience")}</p><button id="enable-stream" class="primary">${tr("enableStreaming")}</button>`
  }
  <div id="stream-extra"></div></section>
  <section id="prefs-keys" role="tabpanel" aria-labelledby="tab-keys"><div id="keys">
  <div class="key-filter"><input type="search" id="find-key" aria-label="${tr("findAction")}" placeholder="${tr("findAction")}"><label><input id="assigned" type="checkbox" class="toggle">${tr("assignedOnly")}</label></div>
  <p id="no-keys" hidden>${tr("noBindings")}</p><div id="key-editor"></div></div></section>
  <section id="prefs-look" role="tabpanel" aria-labelledby="tab-look">
 <label class="field">${tr("language")}<select id="locale"><option value="auto">${tr("windowsDefault")}</option><option lang="ru" value="ru">Русский</option><option lang="en" value="en">English</option></select></label>
 <label class="field">${tr("interfaceScale")}<select id="ui-scale">${[90, 100, 110, 125, 150].map((v) => `<option value="${v}">${v}%</option>`).join("")}</select></label>
 <label class="field">${tr("reduceMotion")}<input type="checkbox" class="toggle" id="reduce-motion"></label>
 <label class="field">${tr("rowsChoice")}<input type="checkbox" class="toggle" id="prefer-rows"></label>
 <div class="field theme-field">
   <span id="theme-label">${tr("theme")}</span>
   <div class="theme-options" role="radiogroup" aria-labelledby="theme-label">
     <label><input type="radio" name="theme" value="light">${icon("sun", 16)}${tr("light")}</label>
     <label><input type="radio" name="theme" value="dark">${icon("moon", 16)}${tr("dark")}</label>
   </div>
 </div>
 <div class="palette-grid" role="radiogroup" aria-label="${tr("colorPalette")}">
 ${Object.entries(palettes())
   .map(
     ([id, name]) => `<label>
   <input type="radio" name="palette" value="${id}">
   <span data-sample="${id}" aria-hidden="true"><i></i><i></i><i></i></span>
   ${name}
 </label>`,
   )
   .join("")}</div>
 <label class="field">${tr("useOnePaletteForBothThemes")}<input type="checkbox" class="toggle" id="pair-themes" ${choicesByTheme.linked ? "checked" : ""}></label>
 ${mini.settings()}
 ${appVolume.settings()}
 ${soundboard.settings()}

  </section><section id="prefs-app" role="tabpanel" aria-labelledby="tab-app">
 <label class="field">${tr("startWithWindows")}<select id="startup-mode" disabled>
   <option value="off">${tr("deviceOff")}</option><option value="tray">${tr("inTray")}</option><option value="audio">${tr("inTrayWithAudio")}</option>
 </select></label>
 <p class="hint login-hint" id="login-hint"></p>

  <details id="updates"></details></section>
  <section id="prefs-health" role="tabpanel" aria-labelledby="tab-health">${diagnosticsMarkup()}</section></div>
  <div class="pref-bottom"><div role="status" id="settings-note"></div><span id="apply-hint"></span><button class="primary" id="apply-devices">${tr("apply")}</button></div>`;
  for (const tab of box.querySelectorAll("[role=tab]")) {
    tab.onclick = () => showPage(tab.dataset.page);
    tab.onkeydown = (e) => {
      const ids = Object.keys(prefTabs()),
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
  const failed = () => notify(tr("appearanceWillOnlyBeSavedFor"));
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
  bindLive();
  mini.bind();
  bindDiagnostics();
  bindAppearance();
  appVolume.bindSettings();
  soundboard.bindSettings();
  bindStartup();
  $("#sound-settings").onclick = () => invoke("sound_settings").catch(notify);
  const guarded = async (action) => {
    box.inert = true;
    let message = "";
    try {
      await action();
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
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
          if (!monitor || !outputs.includes(monitor))
            throw Error(tr("selectAnOutput"));
          if (
            microphone !== r.microphone &&
            microphone &&
            !devices.inputs.includes(microphone)
          )
            throw Error(tr("err_hardwareMic"));
          Object.assign(routes(), { monitor, microphone, stream });
          if (!microphone) routes().echo = false;
          data.micInitialized = true;
          Object.assign(profile(), { priority, exclude });
          chooseRoutes();
        },
        { reconnect: awaitingDevice },
      ),
    );
  if ($("#stream-format")) {
    $("#game-send").onclick = () => {
      if (busy) return;
      toggleSend(1, 0);
      states();
      update();
      const on = !mix().buses[1].muted[0];
      $("#game-send").setAttribute("aria-checked", on);
      $("#game-send").textContent = tr(on ? "sendEnabled" : "sendDisabled");
      watchDiagnostics();
    };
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
  for (const slider of box.querySelectorAll("input[type=range]")) {
    setProgress(slider);
    slider.addEventListener("input", () => setProgress(slider));
  }
  stylePickers(box);
  // Reveal the expanded choices without scrolling past their heading.
  for (const summary of box.querySelectorAll(
    "#prefs-look > details > summary",
  )) {
    summary.onclick = () =>
      requestAnimationFrame(() => {
        const group = summary.parentElement;
        if (group?.open && group.isConnected)
          group.scrollIntoView({ block: "nearest" });
      });
  }
  const filterKeys = () => {
    const query = $("#find-key").value.trim().toLowerCase();
    const assigned = $("#assigned").checked;
    for (const row of $$("#keys .key-row")) {
      row.hidden =
        !row.textContent.toLowerCase().includes(query) ||
        (assigned &&
          !data.keys[+row.querySelector("[data-keymap]").dataset.keymap]);
    }
    $("#no-keys").hidden = !!$("#keys .key-row:not([hidden])");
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
      $("dialog[open]:not(#preferences)") ||
      $(".fader input:active")
    ) {
      scheduleDevices();
      return;
    }
    refreshDevices(true);
  }, 350);
}
function inventory(next) {
  readPlaybackChecks(next);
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
async function connectVirtual(change, repair = []) {
  if (running) return;
  const rev = ++inventoryRevision;
  connectionError = "";
  try {
    const slots = requiredSlots();
    const next = await connectSlots(slots, change, repair);
    if (rev === inventoryRevision) {
      inventory(next);
      if (slots.some((id) => !next.formats?.[id]))
        connectionError = tr("virtualChannelsAreDisconnected");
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
    if (
      background &&
      (busy || dragging || $("dialog[open]:not(#preferences)"))
    ) {
      scheduleDevices();
      return;
    }
    const previous = endpointSignature(devices);
    inventory(next);
    if (
      !busy &&
      !skeleton &&
      (graphNeedsRepair() ||
        (awaitingDevice && previous !== endpointSignature(devices)))
    ) {
      await recoverAudio();
      return;
    }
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
  const opened = await invoke("start", { routes: r, mix: mix() });
  activeGraph = {
    ...opened,
    monitor: r.monitor,
    microphone: r.microphone,
    attached: { ...devices.sockets },
  };
  backupActive = r.monitor !== routes().monitor ? r.monitor : "";
  cancelRecovery();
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
        throw Error(tr("windowsDidNotConnectFadewireStream"));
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
        throw Error(tr("windowsDidNotConnectFadewireStream"));
      if (wasRunning) await startGraph(chooseRoutes());
    }
    r.lastStream = previous || r.stream;
    save();
    if (initial) notify(tr("clickTheBroadcastIconOnEach"));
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
          notify(`${tr("mixerStopped")}. ` + recovery);
          return;
        }
      }
    }
    notify(`${tr("couldNotChangeMode")}. ` + error);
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
        ? tr("atSignInTheMixerOpens")
        : value === "tray"
          ? tr("startsInTheTrayAtSign")
          : tr("closingTheWindowKeepsTheApp");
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
