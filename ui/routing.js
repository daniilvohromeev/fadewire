"use strict";

// Windows can remember an assignment before the browser opens its new stream.
// A saved preference, an idle session and an audible session are different.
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
async function moveSession(app, i) {
  const c = profile().channels[i],
    device = endpoint(c.slot);
  if (busy || skeleton) return;
  if (running && activeGraph.slots[c.slot] !== device)
    return routeFeedback(app, c.slot, "restartTheMixerToConnectThis");
  if (!device || i === mic())
    return routeFeedback(app, c.slot, "connectTheVirtualChannelFirst");
  clearFeedback();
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
    let last = null,
      retried = false;
    for (const delay of [0, 80, 160, 320, 560, 800, 1050]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (!currentJob()) return;
      const snapshot = await refreshApps();
      if (!currentJob()) return;
      if (!snapshot) continue;
      last = routeState(snapshot, key, device);
      // The audio service can respawn during a move. Retry just once and only
      // for a newly observed active PID of the exact same executable.
      if (
        !retried &&
        !last.signal &&
        receipt?.pids &&
        snapshot.some(
          (s) =>
            appKey(s) === key &&
            s.active &&
            s.endpoint !== device &&
            !receipt.pids.includes(s.pid),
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
    const follow =
      receipt?.system_default && ["routeOld", "routeWaiting"].includes(reason);
    routeFeedback(
      app,
      c.slot,
      follow
        ? reason === "routeWaiting"
          ? "routePendingIdle"
          : "routeDefaultPending"
        : reason,
      receipt,
    );
    if (!reason && receipt?.system_default)
      logAudio("followingSystem", app.name + " → " + channelBadge(c));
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
