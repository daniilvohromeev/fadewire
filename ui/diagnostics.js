"use strict";

// Keep the device names and session list on screen only. The copy action
// deliberately excludes endpoint IDs, names, profiles, URLs and event text.
let diagnosticTimer,
  diagnosticRevision = 0,
  resourceSample,
  reportText = "";
function diagnosticsMarkup() {
  return `<div class="health-actions">
    <button id="recover" class="primary">${icon("reset", 15)}${tr("repair")}</button>
    <button id="copy-health">${tr("copyHealth")}</button>
  </div>
  <p class="hint">${tr("repairHint")}</p>
  <div id="health-live"></div>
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
  return $("#preferences").open && prefPage === "health" && !backgrounded();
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
      showDiagnostics(snapshot);
    } catch (error) {
      if (rev === diagnosticRevision)
        $("#health-live").textContent = String(error);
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
    running: d.running,
    failed: d.failed,
    cpuOneCore: cpu === null ? null : Math.round(cpu * 10) / 10,
    workingSetMiB: memory,
    drops: d.drops,
    shortages: total("shortages"),
    restarts: total("restarts"),
    peakRenderUs: max(outlets, "max_us"),
    micRate: d.mic_rate,
    outputs: outlets.map(({ bus, rate, channels, blocks, max_us, queues }) => ({
      bus,
      rate,
      channels,
      blocks,
      max_us,
      queues,
    })),
    ports: requiredSlots().map((slot) => ({
      slot,
      online: readySlot(slot),
      format: devices.formats?.[slot] || null,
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
      .join(" · ");
  const path = profile()
    .channels.map((c, i) => {
      const micInput = c.slot === 5,
        destinations = [];
      const apps = byChannel[i].map((a) => a.name);
      const input = micInput
        ? [display(activeGraph?.microphone), rate(d.mic_rate)]
            .filter((x) => x && x !== "—")
            .join(" · ") || tr("noInput")
        : apps.join(", ") || tr("noSessions");
      const cable = channelBadge(c) + " · " + cableText(c.slot);
      const enabled = (side) => {
        const b = mix().buses[side];
        return (
          !b.muted[i] &&
          b.levels[i] > 0 &&
          !(
            mix().chat !== null &&
            ((i === 0 && b.balance >= 1) ||
              (i === mix().chat && b.balance <= -1))
          ) &&
          (micInput
            ? !mix().mic_off
            : !b.solo.slice(0, mic()).some(Boolean) || b.solo[i])
        );
      };
      if (d.running && !d.failed && enabled(0)) {
        if (micInput && activeGraph?.microphone) destinations.push(cable);
        else if (!micInput)
          destinations.push(...(activeGraph?.targets[i] || []).map(physical));
      }
      if (
        d.running &&
        !d.failed &&
        streaming() &&
        enabled(1) &&
        (!micInput || activeGraph?.microphone)
      ) {
        destinations.push("Fadewire Stream · " + cableText(6));
        if (routes().stream === OBS)
          destinations.push("OBS WAV · 16 bit / 48 kHz");
      }
      const route = [
        input,
        ...(micInput ? [] : [cable]),
        "DSP · 48 " + tr("khz"),
        destinations.join(" + ") ||
          (d.running ? tr("noSend") : tr("audioStopped")),
      ];
      return `<div class="health-route"><b>${esc(c.name)}</b><span>${route.map(esc).join(" → ")}</span></div>`;
    })
    .join("");
  const alert =
    missingPorts().length || connectionError || d.failed || awaitingDevice;
  const headline = alert
    ? tr("needsAttention")
    : d.running
      ? tr("audioOn")
      : tr("audioStopped");
  const hint = alert ? connectionError || tr("repairHint") : setupStatus();
  $("#health-live").innerHTML = `<h3>${headline}</h3>
    <p class="hint">${esc(hint)}</p>
    ${line(tr("activeOutput"), d.running ? physical(activeGraph?.monitor) || "—" : "—")}
    ${line(tr("mainOutput"), display(routes().monitor) || "—")}
    <h3>${tr("signalPath")}</h3>${path}
    ${outside.length ? line(tr("outsideMix"), outside.map((a) => a.name).join(", ")) : ""}
    <h3>${tr("performance")}</h3>
    ${line(tr("cpuLabel"), cpu === null ? "—" : localNumber(cpu, 1) + "%")}
    ${line(tr("memoryLabel"), memory === null ? "—" : memory + " MiB")}
    ${line(tr("maxRender"), d.running ? localNumber(summary.peakRenderUs / 1000, 3) + " " + tr("ms") : "—")}
    ${line(tr("queueDepth"), d.running ? localNumber(max(queues, "frames") / 48, 1) + " " + tr("ms") : "—")}
    ${line(tr("overflow"), d.drops)}${line(tr("shortages"), summary.shortages)}${line(tr("refills"), summary.restarts)}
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
