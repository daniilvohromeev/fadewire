"use strict";

// Windows can remember an assignment before the browser opens its new stream.
// A saved preference, an idle session and an audible session are different.
// A preference write can precede playback by minutes. Hold the last
// explicit destination per executable in this profile, not a transient PID.
// Windows is responsible for persisting the preference across app restarts.
const profileRoutes = new WeakMap();
function pins() {
  const p = profile();
  if (!profileRoutes.has(p)) profileRoutes.set(p, new Map());
  return profileRoutes.get(p);
}
function pinnedDevice(key) {
  const pin = pins().get(key);
  if (!pin) return "";
  const channel = profile().channels.find((c) => c.slot === pin.slot);
  if (!channel) {
    pins().delete(key);
    return "";
  }
  return endpoint(channel.slot);
}
function playbackState(snapshot, key) {
  const active = snapshot.filter((s) => appKey(s) === key && s.active);
  return {
    active: active.length > 0,
    signal: active.some((s) => s.has_signal && !s.silenced),
    pids: new Set(active.map((s) => s.pid)),
  };
}
function reconcilePlayback(snapshot) {
  if (
    !running ||
    busy ||
    skeleton ||
    dragging ||
    pendingMoves.size ||
    $("dialog[open]")
  )
    return;
  for (const [key, pin] of pins()) {
    const device = pinnedDevice(key);
    if (!device || activeGraph.slots[pin.slot] !== device) continue;
    const state = playbackState(snapshot, key);
    const started =
      (!pin.state.active && state.active) ||
      (!pin.state.signal && state.signal);
    const replaced = [...state.pids].some((pid) => !pin.state.pids.has(pid));
    const reattached = device !== pin.device;
    pin.state = state;
    pin.device = device;
    if (!state.active) {
      pin.attempted = false;
      pin.lastAttempt = 0;
      continue;
    }
    const live = routeState(snapshot, key, device);
    if (live.signal || (live.active && !live.elsewhere)) {
      if (live.signal) {
        pin.attempted = false;
        pin.waiting = false;
      }
      continue;
    }
    // A silent helper on another device (for example a voice call) should
    // not redirect an already verified, non-default media route. An idle drop
    // or a Windows-default target still needs its first live verification.
    if (!live.elsewhere && !pin.waiting && devices.system_default !== device)
      continue;
    if (!started && !replaced && !reattached) continue;
    if (pin.attempted && !replaced && !reattached) continue;
    // Do not loop on a player that insists on an explicit output of its own.
    if (pin.lastAttempt && Date.now() - pin.lastAttempt < 4000) continue;
    const app = snapshot.find(
      (a) => appKey(a) === key && a.active && a.endpoint !== device,
    );
    if (!app) continue;
    pin.attempted = true;
    pin.lastAttempt = Date.now();
    const i = profile().channels.findIndex((c) => c.slot === pin.slot);
    if (i >= 0) void moveSession(app, i, pin);
  }
}
function routeState(snapshot, key, device) {
  const sessions = snapshot.filter((a) => appKey(a) === key);
  const target = sessions.filter((a) => a.endpoint === device && a.active);
  const audible = (a) => a.active && a.has_signal && !a.silenced;
  return {
    active: target.length > 0,
    muted: target.length > 0 && target.every((a) => a.silenced),
    signal: target.some(audible),
    elsewhere: sessions.some((a) => a.endpoint !== device && audible(a)),
    previous: sessions.some((a) => a.endpoint !== device && a.active),
    idle: sessions.some((a) => a.endpoint === device),
  };
}
function sendEnabled(i, side) {
  const b = mix().buses[side];
  if (b.muted[i] || !b.levels[i]) return false;
  if (i === mic()) return !mix().mic_off && !!activeGraph?.microphone;
  if (
    mix().chat !== null &&
    ((i === 0 && b.balance === 1) || (i === mix().chat && b.balance === -1))
  )
    return false;
  return b.solo[i] || !b.solo.slice(0, mic()).some(Boolean);
}
// Use the permanent status line, never overlay the bank or steal focus.
let feedback = null,
  feedbackTimer;
function drawRouteFeedback() {
  const el = $("#route-feedback");
  if (!el) return;
  el.replaceChildren();
  el.hidden = !feedback;
  if (!feedback) return;
  const { app, slot, reason, ticket, detail } = feedback;
  el.toggleAttribute("data-error", !!reason);
  const label =
    app.name.replace(/\.exe$/i, "") + " → Fadewire " + slotLabel(slot);
  const action = (key, fn) => {
    const button = document.createElement("button");
    button.dataset.routeAction = key;
    button.textContent = tr(key);
    button.onclick = async () => {
      try {
        await fn();
        if (feedback?.app === app && feedback.reason) {
          feedback.reason = null;
          drawRouteFeedback();
        }
      } catch (error) {
        routeFeedback(app, slot, "routeFailed", null, error);
      }
    };
    el.append(button);
  };
  if (reason) {
    const text = document.createElement("span");
    text.textContent =
      app.name.replace(/\.exe$/i, "") + " · " + (detail || tr(reason));
    text.title = label + " · " + (detail || tr(reason));
    el.append(text);
    if (reason === "routeNoPackets")
      action("reconnectCable", () => recoverAudio(true, slot));
    else if (reason === "routeStopped") action("start", power);
    else if (reason !== "routePersonalOff")
      action("windowsMixer", () => invoke("volume_settings"));
  }
  if (ticket != null) {
    action("undoOutput", undoLastOutput);
    const undo = el.lastElementChild;
    undo.title = tr("undoOutput") + " · " + label + " (Ctrl+Z)";
    undo.setAttribute("aria-label", undo.title);
    undo.innerHTML = icon("reset", 14);
  }
}
function clearFeedback() {
  feedback = null;
  clearTimeout(feedbackTimer);
  drawRouteFeedback();
}
function routeFeedback(app, slot, reason, receipt, detail = "") {
  clearFeedback();
  if (reason) logAudio(reason, app.name + (detail ? " · " + detail : ""));
  if (!reason && receipt?.undo == null) return;
  feedback = {
    app,
    slot,
    reason,
    ticket: receipt?.undo,
    detail: String(detail),
  };
  drawRouteFeedback();
  feedbackTimer = setTimeout(
    () => {
      if (!reason || feedback.ticket == null) return clearFeedback();
      feedback.reason = null;
      drawRouteFeedback();
      feedbackTimer = setTimeout(clearFeedback, 55000);
    },
    reason ? 20000 : 75000,
  );
}
async function undoLastOutput() {
  if (feedback?.ticket == null || pendingMoves.size || busy) return;
  const { ticket, app, slot } = feedback;
  clearFeedback();
  try {
    await invoke("undo_route", { ticket });
    pins().delete(appKey(app));
    requestedOutputs.delete(appKey(app));
    await refreshApps();
    logAudio("outputRestored", app.name);
  } catch (error) {
    routeFeedback(app, slot, "routeFailed", null, error);
  }
}
document.addEventListener("keydown", (event) => {
  if (
    !event.ctrlKey ||
    event.code !== "KeyZ" ||
    event.shiftKey ||
    event.altKey ||
    event.repeat ||
    feedback?.ticket == null ||
    $("dialog[open]") ||
    event.target.closest?.("input,textarea,select,[contenteditable]")
  )
    return;
  event.preventDefault();
  undoLastOutput();
});
function routeIssue(app, i, state, usb) {
  if (!state) return "routeUnknown";
  if (!state.active) return state.previous ? "routeOld" : "routeWaiting";
  if (state.muted || usb?.muted) return "routeMuted";
  if (state.elsewhere && !state.signal) return "routeOld";
  if (!running) return "routeStopped";
  if (!sendEnabled(i, 0)) return "routePersonalOff";
  if (usb && !usb.signal && (!usb.packets || state.signal || app.has_signal))
    return "routeNoPackets";
  if (!state.signal && app.has_signal) return "routeSilent";
  if (state.elsewhere) return "routeSplit";
  return null;
}

// Serialize writes per executable. A superseded drag never overwrites a newer
// drop or reports a stale error when the old Windows request finishes.
const pendingMoves = new Map();
async function moveSession(app, i, retryPin = null) {
  const c = profile().channels[i],
    device = endpoint(c.slot);
  if (busy || skeleton) return;
  if (running && activeGraph.slots[c.slot] !== device)
    return routeFeedback(app, c.slot, "restartTheMixerToConnectThis");
  if (!device || i === mic())
    return routeFeedback(app, c.slot, "connectTheVirtualChannelFirst");
  if (!retryPin) clearFeedback();
  const key = appKey(app),
    previous = pendingMoves.get(key);
  const job = { app, device };
  pendingMoves.set(key, job);
  requestedOutputs.delete(key);
  renderTiles();
  const currentJob = () =>
    pendingMoves.get(key) === job &&
    endpoint(c.slot) === device &&
    profile().channels[i] === c;
  const write = () =>
    invoke("route_app", { appId: key, name: app.name, device });
  job.write = (previous?.write || Promise.resolve())
    .catch(() => {})
    .then(() => {
      if (currentJob()) return write();
    });
  try {
    let receipt = await job.write;
    if (!currentJob()) return;
    requestedOutputs.set(key, device);
    const pin = retryPin || { slot: c.slot, device, attempted: false };
    pin.state = playbackState(sessionSnapshot, key);
    pin.waiting = !app.active;
    pins().set(key, pin);
    let last = null,
      retried = false;
    for (const delay of [0, 80, 160, 320, 560, 800, 1050]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (!currentJob()) return;
      const snapshot = await refreshApps();
      if (!currentJob()) return;
      if (!snapshot) continue;
      last = routeState(snapshot, key, device);
      pin.state = playbackState(snapshot, key);
      pin.waiting = !pin.state.active;
      // Chrome may reopen directly on hardware while the drag is settling.
      // Retry once for a replacement PID or a newly observed bypass.
      if (
        !retried &&
        !last.signal &&
        receipt?.pids &&
        snapshot.some(
          (s) =>
            appKey(s) === key &&
            s.active &&
            s.endpoint !== device &&
            (!receipt.pids.includes(s.pid) ||
              (!retryPin &&
                delay >= 160 &&
                (!app.active || s.endpoint !== app.endpoint) &&
                devices.outputs.includes(s.endpoint))),
        )
      ) {
        retried = true;
        job.write = write();
        receipt = await job.write;
        if (!currentJob()) return;
        continue;
      }
      if (last.signal && !last.elsewhere) break;
      if (last.active && !last.elsewhere && !app.has_signal && !last.muted)
        break;
      if (!app.active && last.idle && !last.previous) break;
    }
    if (!app.active && last?.idle && !last.previous && !last.active) {
      routeFeedback(app, c.slot, null, receipt);
      return;
    }
    let usb;
    if (last?.active && running && !last.muted) {
      const read = async () =>
        (await invoke("diagnostics").catch(() => null))?.usb?.[c.slot];
      usb = await read();
      if (usb && !usb.signal && !usb.muted) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (!currentJob()) return;
        usb = await read();
      }
    }
    if (!currentJob()) return;
    const reason = routeIssue(app, i, last, usb);
    if (!retryPin || reason || (feedback && appKey(feedback.app) === key))
      routeFeedback(app, c.slot, reason, receipt);
    if (!reason) logAudio("pinSaved", app.name + " → " + channelBadge(c));
  } catch (error) {
    if (currentJob()) routeFeedback(app, c.slot, "routeFailed", null, error);
  } finally {
    if (pendingMoves.get(key) === job) {
      pendingMoves.delete(key);
      requestedOutputs.delete(key);
      renderTiles();
    }
  }
}
