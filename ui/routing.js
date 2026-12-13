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
const recentRoutes = new Map();
function undoOffer(app) {
  const key = appKey(app),
    entry = recentRoutes.get(key);
  if (!entry || entry.expires <= Date.now()) {
    recentRoutes.delete(key);
    return null;
  }
  return entry.ticket;
}
async function undoOutput(app, ticket) {
  if (pendingMoves.has(appKey(app))) return;
  await invoke("undo_route", { ticket });
  requestedOutputs.delete(appKey(app));
  recentRoutes.delete(appKey(app));
  await refreshApps();
  notify(tr("outputRestored"));
}
function routeNotice(app, slot, reason, receipt) {
  const message =
    app.name.replace(/\.exe$/i, "") +
    " → Fadewire " +
    slotLabel(slot) +
    " · " +
    tr(reason);
  logAudio(reason, app.name);
  notify(message);
  const el = $("#notice");
  if ($("#preferences").open) return;
  clearTimeout(noticeTimer);
  const action = (key, fn) => {
    const button = document.createElement("button");
    button.textContent = tr(key);
    button.dataset.routeAction = key;
    button.onclick = async (e) => {
      e.stopPropagation();
      el.hidden = true;
      try {
        await fn();
      } catch (error) {
        notify(error);
      }
    };
    el.append(button);
  };
  if (reason === "routeStart")
    action("startAndMove", async () => {
      if (!running) await power();
      const i = profile().channels.findIndex((c) => c.slot === slot);
      if (running && i >= 0) await moveSession(app, i);
    });
  else if (reason === "routeStopped") action("start", power);
  else if (reason === "routeNoPackets") {
    action("reconnectCable", () => recoverAudio(true, slot));
    action("health", () => openSettings("health"));
  } else if (["routeSilent", "routePersonalOff"].includes(reason))
    action("health", () => openSettings("health"));
  else action("windowsMixer", () => invoke("volume_settings"));
  if (receipt?.undo != null)
    action("undoOutput", () => undoOutput(app, receipt.undo));
  noticeTimer = setTimeout(() => {
    el.hidden = true;
  }, 18000);
}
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
  if (running && activeGraph.slots[c.slot] !== device)
    return notify(tr("restartTheMixerToConnectThis"));
  if (!device || i === mic())
    return notify(tr("connectTheVirtualChannelFirst"));
  if (busy || skeleton) return;
  if (!running && app.active) return routeNotice(app, c.slot, "routeStart");
  if ($("#notice [data-route-action]")) $("#notice").hidden = true;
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
    if (receipt?.undo != null) {
      for (const [id, entry] of recentRoutes)
        if (entry.expires <= Date.now()) recentRoutes.delete(id);
      recentRoutes.set(key, {
        ticket: receipt.undo,
        expires: Date.now() + 75000,
      });
    } else recentRoutes.delete(key);
    if (!app.active && last?.idle && !last.previous && !last.active) return;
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
    if (reason) routeNotice(app, c.slot, reason, receipt);
  } catch (error) {
    if (currentJob()) notify(error);
  } finally {
    if (pendingMoves.get(key) === job) {
      pendingMoves.delete(key);
      requestedOutputs.delete(key);
      renderTiles();
    }
  }
}
