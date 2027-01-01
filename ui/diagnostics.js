"use strict";

// Keep the device names and session list on screen only. The copy action
// deliberately excludes endpoint IDs, names, profiles, URLs and event text.
let diagnosticTimer,
  diagnosticRevision = 0,
  resourceSample,
  reportText = "";
function diagnosticsMarkup() {
  return `<div class="health-actions">
    <button id="recover" class="primary">${tr("repair")}</button>
    <button id="copy-health">${tr("copyHealth")}</button>
  </div>
  <p class="hint">${tr("repairHint")}</p>
  <div id="health-live"></div>
  <details id="health-queues"><summary>${tr("queueStats")}</summary><div id="queue-report"></div></details>
  <details id="health-history"><summary>${tr("sessionLog")}</summary><div id="health-log"></div></details>`;
}
function bindDiagnostics() {
  $("#recover").onclick = () => recoverAudio(true);
  $("#copy-health").disabled = !reportText;
  $("#copy-health").onclick = async () => {
    try {
      await navigator.clipboard.writeText(reportText);
      notify(tr("copiedHealth"));
    } catch {
      notify(tr("copyFailed"));
    }
  };
  $("#preferences").onclose = () => {
    watchDiagnostics();
    stopCapture();
  };
}
function healthVisible() {
  return (
    $("#preferences").open &&
    (prefPage === "health" || (prefPage === "stream" && streaming())) &&
    !backgrounded()
  );
}
function watchDiagnostics() {
  clearTimeout(diagnosticTimer);
  const rev = ++diagnosticRevision;
  if (!healthVisible()) {
    reportText = "";
    resourceSample = null;
    return;
  }
  async function refresh() {
    if (rev !== diagnosticRevision || !healthVisible()) return;
    try {
      const snapshot = await invoke("diagnostics");
      if (rev !== diagnosticRevision || !healthVisible()) return;
      if (prefPage === "stream") paintStreamProbe(snapshot);
      else showDiagnostics(snapshot);
    } catch (error) {
      if (rev === diagnosticRevision)
        $(prefPage === "stream" ? "#flow-help" : "#health-live").textContent =
          String(error);
    }
    if (rev === diagnosticRevision) diagnosticTimer = setTimeout(refresh, 1000);
  }
  refresh();
}
document.addEventListener("visibilitychange", watchDiagnostics);
function showDiagnostics(d) {
  const now = performance.now(),
    outlets = d.outputs || [];
  const queues = outlets.flatMap((o) => o.queues);
  const total = (name) => queues.reduce((sum, q) => sum + q[name], 0);
  const max = (rows, key) => Math.max(0, ...rows.map((v) => v[key]));
  let cpu = null;
  if (d.cpu_ms != null) {
    if (resourceSample && now - resourceSample.now >= 250)
      cpu = ((d.cpu_ms - resourceSample.ms) * 100) / (now - resourceSample.now);
    resourceSample = { ms: d.cpu_ms, now };
  }
  const memory =
    d.memory_bytes == null ? null : Math.round(d.memory_bytes / 1048576);
  const summary = {
    version: updates.version,
    lastMove: lastMoveTrace,
    lastFormat: lastFormatCheck,
    running: d.running,
    windowsMixInput: !!d.exact_input,
    windowsMixOutputs: d.exact_outputs ?? 0,
    failed: d.failed,
    cpuOneCore: cpu === null ? null : Math.round(cpu * 10) / 10,
    workingSetMiB: memory,
    drops: d.drops,
    shortages: total("shortages"),
    restarts: total("restarts"),
    peakRenderUs: max(outlets, "max_us"),
    micRate: d.mic_rate,
    elapsedMs: d.elapsed_ms ?? 0,
    micTiming: d.mic_timing ?? null,
    micProcessing: d.mic_timing
      ? {
          gateDb:
            mix().strips[mic()].gate <= -80 ? null : mix().strips[mic()].gate,
          denoise: profile().channels[mic()].denoise,
          echoRequested: routes().echo,
        }
      : null,
    outputs: outlets.map(
      ({ bus, name, rate, channels, blocks, max_us, queues }) => ({
        destination:
          bus === 2
            ? "mic"
            : bus === 0
              ? "monitor"
              : name === OBS
                ? "wav"
                : "stream",
        bus,
        rate,
        channels,
        blocks,
        max_us,
        queues: queues.map((q) => ({
          ...q,
          slot: profile().channels[q.index]?.slot,
        })),
      }),
    ),
    ports: requiredSlots().map((slot) => ({
      slot,
      online: readySlot(slot),
      format: devices.formats?.[slot] || null,
      windowsFormat: devices.windows_formats?.[slot] || null,
      playback24: playbackChecks.get(slot) || null,
      flow: d.usb?.[slot] || null,
    })),
  };
  reportText = JSON.stringify(summary, null, 2);
  $("#copy-health").disabled = false;
  const line = (label, value) =>
    `<div class="health-line"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  const rate = (n) => (n ? localNumber(n / 1000) + " " + tr("khz") : "—");
  const { byChannel, outside } = sessionTiles();
  const physical = (name) =>
    [
      display(name),
      rate(outlets.find((o) => o.bus === 0 && o.name === name)?.rate),
    ]
      .filter((x) => x && x !== "—")
      .join(" ");
  const path = profile()
    .channels.map((c, i) => {
      const micInput = c.slot === 5;
      const apps = byChannel[i].map((a) => a.name);
      const input = micInput
        ? [display(activeGraph?.microphone), rate(d.mic_rate)]
            .filter((x) => x && x !== "—")
            .join(" ") || tr("noInput")
        : apps.join(", ") || tr("noSessions");
      const endpoint = (slot, name) =>
        `<span class="route-endpoint"><span>${esc(name)}</span> ${cableMarkup(slot)}${d.usb?.[slot] ? ` <span>${tr(flowDescription(d.usb[slot], slot === 5 || slot === 6))}</span>` : ""}</span>`;
      const cable = endpoint(c.slot, channelBadge(c));
      const destinations = [];
      if (d.running && !d.failed && sendEnabled(i, 0)) {
        if (micInput && activeGraph?.microphone) destinations.push(cable);
        else if (!micInput)
          destinations.push(
            ...(activeGraph?.targets[i] || []).map((name) =>
              esc(physical(name)),
            ),
          );
      }
      if (
        d.running &&
        !d.failed &&
        streaming() &&
        sendEnabled(i, 1) &&
        (!micInput || activeGraph?.microphone)
      ) {
        destinations.push(endpoint(6, "Fadewire Stream"));
        if (routes().stream === OBS)
          destinations.push(`OBS WAV ${tr("value16Bit")} 48 ${tr("khz")}`);
      }
      const output =
        destinations.join("<br>") || tr(d.running ? "noSend" : "audioStopped");
      return `<section class="health-route">
        <h4>${esc(c.name)}</h4><dl>
        <dt>${tr("input")}</dt><dd>${esc(input)}</dd>
        ${micInput ? "" : `<dt>${tr("virtualDevice")}</dt><dd>${cable}</dd>`}
        <dt>${tr("outputName")}</dt><dd>${output}</dd>
        </dl></section>`;
    })
    .join("");
  // Session endpoints are factual. An intended route is separate, and
  // neither device nor executable names go into the copied JSON.
  const assignments = apps
    .map((app) => {
      const key = appKey(app),
        dest = pinnedDevice(key);
      const live = [
        ...new Set(
          sessionSnapshot
            .filter((s) => appKey(s) === key && s.active)
            .map((s) => s.endpoint),
        ),
      ];
      const target = profile().channels.find(
        (c) => endpoint(c.slot) === (dest || observedOutput(app)),
      );
      if (!target || (!dest && live.length < 2)) return "";
      const actual =
        live
          .map((id) => {
            const c = profile().channels.find((c) => endpoint(c.slot) === id);
            return c ? channelBadge(c) : display(id);
          })
          .join(", ") || tr("waitingPlayback");
      return `<tr><th scope="row">${esc(app.name)}</th><td>${esc(channelBadge(target))}</td><td>${esc(actual)}</td></tr>`;
    })
    .join("");
  const lastMove = lastMoveTrace?.attempts
    .map((step) => {
      const status = {
        waiting: "unknownFlow",
        request: "unknownFlow",
        noSession: "noLiveSession",
        previousOutput: "routeOld",
        noInput: "noCableSignal",
        error: "routeFailed",
        idle: "waitingPlayback",
        connected: step.usbSignal ? "audioDetected" : "routeOpen",
      }[step.stage];
      return line(slotLabel(step.port), tr(status));
    })
    .join("");
  const conflicts = summary.ports
    .filter(({ slot }) => formatConflict(slot))
    .map(({ slot }) =>
      line(
        "Fadewire " + slotLabel(slot),
        cableText(slot) + " / Windows " + windowsFormatLabel(slot),
      ),
    )
    .join("");
  const seconds = Math.floor(summary.elapsedMs / 1000);
  const uptime = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
  const micTap = outlets
    .find((o) => o.bus === 2)
    ?.queues.find((q) => q.index === mic());
  const timing = summary.micTiming;
  const ms = (us) => localNumber(us / 1000, 3) + " " + tr("ms");
  const micLines = timing?.blocks
    ? [
        line(tr("micPeak"), ms(timing.peak_us)),
        line(tr("micGap"), ms(timing.peak_gap_us)),
        line(tr("micLate"), timing.late),
        line(tr("micSlow"), timing.over_budget),
        line(tr("micUsbLate"), d.usb?.[5]?.late_transfers ?? "—"),
        line(
          tr("micReserve"),
          micTap?.reading
            ? localNumber(micTap.extra_frames / 48, 1) + " " + tr("ms")
            : "—",
        ),
      ].join("")
    : "";
  const rows = outlets.flatMap((o) =>
    o.queues.map((q) => {
      const dest =
        o.bus === 2
          ? "Fadewire Mic"
          : o.bus === 0
            ? display(o.name)
            : o.name === OBS
              ? "OBS WAV"
              : "Fadewire Stream";
      const source = profile().channels[q.index]?.name || "—";
      return `<tr><th scope="row">${esc(source)}</th><td>${esc(dest)}</td><td>${q.drops ?? 0}</td><td>${q.shortages}</td><td>${q.restarts}</td></tr>`;
    }),
  );
  $("#health-queues").hidden = !rows.length;
  $("#queue-report").innerHTML =
    `<table><thead><tr>${["virtualDevice", "outputName", "queueDrops", "queueShort", "queueRefill"].map((key) => `<th scope="col">${tr(key)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table><p class="hint">${tr("queueLegend")}</p>`;
  const alert =
    conflicts ||
    missingPorts().length ||
    connectionError ||
    d.failed ||
    awaitingDevice;
  const headline = alert
    ? tr("needsAttention")
    : d.running
      ? tr("audioOn")
      : tr("audioStopped");
  $("#health-live").innerHTML = `<h3>${headline}</h3>
    ${routeSummary()}
    ${line(tr("activeOutput"), d.running ? physical(activeGraph?.monitor) || "—" : "—")}
    ${d.exact_input ? line(tr("nativeMixInput"), "WASAPI") : ""}
    ${d.exact_outputs ? line(tr("nativeMixOutputs"), d.exact_outputs) : ""}
    ${!d.running || activeGraph?.monitor !== routes().monitor ? line(tr("mainOutput"), display(routes().monitor) || "—") : ""}
    ${conflicts ? `<h3>${tr("windowsFormatMismatch")}</h3>${conflicts}` : ""}
    ${lastMove ? `<h3>${tr("lastTransfer")}</h3>${lastMove}` : ""}
    ${
      assignments
        ? `<h3 id="routes-heading">${tr("applicationRoutes")}</h3>
      <table id="route-report" aria-labelledby="routes-heading"><thead><tr>${["routeApp", "routeTarget", "routeActual"].map((key) => `<th scope="col">${tr(key)}</th>`).join("")}</tr></thead><tbody>${assignments}</tbody></table>`
        : ""
    }
    <h3 class="signal-heading">${tr("signalPath")} <small>DSP 48 ${tr("khz")}</small></h3>${path}
    ${outside.length ? line(tr("outsideMix"), outside.map((a) => a.name).join(", ")) : ""}
    <h3>${tr("performance")}</h3>
    ${d.running ? line(tr("audioUptime"), uptime) : ""}
    ${line(tr("cpuLabel"), cpu === null ? "—" : localNumber(cpu, 1) + "%")}
    ${line(tr("memoryLabel"), memory === null ? "—" : memory + " MiB")}
    ${line(tr("maxRender"), d.running ? localNumber(summary.peakRenderUs / 1000, 3) + " " + tr("ms") : "—")}
    ${line(tr("queueDepth"), d.running ? localNumber(max(queues, "frames") / 48, 1) + " " + tr("ms") : "—")}
    ${line(tr("overflow"), d.drops)}${line(tr("shortages"), summary.shortages)}${line(tr("refills"), summary.restarts)}
    ${micLines}
    <p class="hint">${tr("metricsHint")}</p>`;
  $("#health-log").innerHTML =
    audioLog
      .map((e) =>
        line(
          new Date(e.time).toLocaleTimeString(localeTag()),
          tr(e.key) + " " + e.detail,
        ),
      )
      .join("") || `<p>${tr("noEvents")}</p>`;
}

// Stream is a capture endpoint. A connected device, a client reading packets
// and actual audio are three different states. Never infer one from another.
function streamProbe() {
  return `<section id="stream-probe" aria-labelledby="probe-title">
    <strong id="probe-title">${tr("gameProbeTitle")}</strong>
    <div><span>Fadewire Game</span><b id="flow-game">—</b></div>
    <div><span>${tr("personalMix")}</span><b id="flow-monitor">—</b></div>
    <div><span>${tr("gameSend")}</span><button id="game-send" aria-label="${tr("gameSend")}" role="switch" aria-checked="${!mix().buses[1].muted[0]}">${tr(mix().buses[1].muted[0] ? "sendDisabled" : "sendEnabled")}</button></div>
    <div><span>${tr("gameInStream")}</span><b id="flow-send">—</b></div>
    <div><span>Fadewire Stream</span><b id="flow-stream">—</b></div>
    <p class="hint" id="flow-help"></p>
  </section>`;
}
function flowDescription(flow, capture = false) {
  if (!flow) return "unknownFlow";
  if (flow.muted) return "usbMute";
  if (!flow.packets) return capture ? "noReader" : "noAudioPackets";
  return flow.signal ? "audioDetected" : "silentAudio";
}
function paintStreamProbe(d) {
  if (!$("#stream-probe")) return;
  const game = d.usb?.[1],
    stream = d.usb?.[6];
  const gameReady = readySlot(1) && devices.formats?.[1];
  const streamReady = readySlot(6) && devices.formats?.[6];
  const state = (selector, key) => {
    const el = $(selector);
    el.textContent = tr(key);
    el.classList.toggle(
      "signal",
      key === "audioDetected" || key === "sendEnabled",
    );
  };
  state("#flow-game", gameReady ? flowDescription(game) : "disconnected");
  const signalOn = (bus) =>
    d.outputs.some(
      (o) =>
        o.bus === bus &&
        o.name !== OBS &&
        o.queues.some((q) => q.index === 0 && q.signal),
    );
  const postFader = (side) =>
    !d.running || d.failed
      ? "audioStopped"
      : !sendEnabled(0, side)
        ? "sendDisabled"
        : side && !stream?.packets
          ? "noReader"
          : signalOn(side)
            ? "audioDetected"
            : "silentAudio";
  state("#flow-monitor", postFader(0));
  state("#flow-send", postFader(1));
  state(
    "#flow-stream",
    streamReady ? flowDescription(stream, true) : "disconnected",
  );
  const off = mix().buses[1].muted[0];
  const button = $("#game-send");
  button.setAttribute("aria-checked", !off);
  button.textContent = tr(off ? "sendDisabled" : "sendEnabled");
  button.disabled = busy;
  let hint = "streamCaptureHelp";
  if (!d.running || d.failed) hint = "startTheMixer";
  else if (!gameReady || !streamReady) hint = "checkReconnect";
  else if (game?.muted || stream?.muted) hint = "unmuteWindows";
  else if (!game?.signal) hint = "gameSourceHelp";
  else if (!sendEnabled(0, 0)) hint = "routePersonalOff";
  else if (!signalOn(0)) hint = "monitorSilent";
  else if (off) hint = "sendGameHelp";
  else if (!sendEnabled(0, 1)) hint = "streamGainHelp";
  else if (stream?.packets && !signalOn(1)) hint = "gameNotMixed";
  else if (stream?.signal) hint = "streamHasSignal";
  $("#flow-help").textContent = tr(hint);
}
