"use strict";

// Only a previously playing graph can resume automatically. A manual stop,
// tray-only launch, or explicit cancellation must stay silent.
let awaitingDevice = false,
  retryTimer,
  retryCount = 0,
  lastRecovery = 0;
const audioLog = [];
function logAudio(key, detail = "") {
  audioLog.unshift({ time: Date.now(), key, detail: String(detail) });
  if (audioLog.length > 20) audioLog.length = 20;
}
function cancelRecovery() {
  clearTimeout(retryTimer);
  retryCount = 0;
  awaitingDevice = false;
}
function missingPorts() {
  return requiredSlots().filter(
    (slot) => !readySlot(slot) || !devices.formats?.[slot],
  );
}
function graphNeedsRepair() {
  if (!running) return false;
  if (missingPorts().length) return true;
  try {
    const next = chooseRoutes();
    return (
      next.microphone !== activeGraph.microphone ||
      next.monitor !== activeGraph.monitor ||
      next.channels.some(
        (c, i) =>
          JSON.stringify(c.targets) !== JSON.stringify(activeGraph.targets[i]),
      ) ||
      requiredSlots().some((id) => activeGraph.attached[id] !== endpoint(id))
    );
  } catch {
    return true;
  }
}
function queueRetry() {
  clearTimeout(retryTimer);
  if (!awaitingDevice || retryCount >= 3) return;
  retryTimer = setTimeout(() => {
    if (!awaitingDevice) return;
    if (busy || dragging || $("dialog[open]")) return queueRetry();
    retryCount++;
    recoverAudio();
  }, [1200, 3500, 9000][retryCount]);
}
async function recoverAudio(manual = false, repairSlot = null) {
  if (busy || skeleton || !native) return;
  const resume = running || awaitingDevice;
  if (!resume && !manual) return;
  clearTimeout(retryTimer);
  if (manual) retryCount = 0;
  lastRecovery = Date.now();
  busy = true;
  const old = activeGraph;
  const box = $("#preferences");
  if (box.open) box.inert = true;
  render();
  try {
    if (running) await stop();
    inventoryRevision++;
    inventory(await invoke("devices"));
    const missing = missingPorts();
    // A user can also request one silent, still enumerated virtual port.
    if (
      manual &&
      requiredSlots().includes(repairSlot) &&
      !missing.includes(repairSlot)
    )
      missing.push(repairSlot);
    if (
      manual ||
      missing.length ||
      connectionError ||
      (data.link && !devices.formats?.[LINK])
    )
      await connectVirtual(undefined, missing);
    if (connectionError || missingPorts().length) throw Error(setupStatus());
    if (resume) await startGraph(chooseRoutes());
    cancelRecovery();
    const key = !resume
      ? "devicesReady"
      : backupActive
        ? "usingBackup"
        : routes().microphone && !activeGraph.microphone
          ? "micMissing"
          : old?.monitor !== activeGraph.monitor
            ? "activeOutput"
            : "audioRecovered";
    const detail =
      resume && (key === "activeOutput" || key === "usingBackup")
        ? display(activeGraph.monitor)
        : "";
    logAudio(key, detail);
    notify(tr(key) + " " + detail);
  } catch (error) {
    awaitingDevice = resume && !running;
    logAudio("repairFailed", error);
    notify(tr("repairFailed") + " " + error);
    queueRetry();
  } finally {
    busy = false;
    box.inert = false;
    render();
    if (running) poll();
    if (box.open) {
      const message = $("#settings-note").textContent;
      settingsBody(true);
      notify(message);
    }
  }
}

function endpointSignature(d) {
  return JSON.stringify([d.inputs, d.outputs, d.sockets, d.formats]);
}
