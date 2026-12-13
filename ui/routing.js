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
  if (linkedSlot(key)) return endpoint(linkedSlot(key));
  const pin = pins().get(key);
  if (!pin) return "";
  const channel = profile().channels.find((c) => c.slot === pin.slot);
  if (!channel) {
    pins().delete(key);
    return "";
  }
  return endpoint(channel.slot);
}
// Link is a transport, never a mixer strip or a hardware monitor.
const LINK = 256;
function linkIsolated(snapshot, key) {
  const id = endpoint(LINK);
  return (
    !!id &&
    devices.system_default !== id &&
    !snapshot.some((s) => s.active && s.endpoint === id && appKey(s) !== key)
  );
}
function linkedSlot(key) {
  if (data.link?.key !== key) return 0;
  const slot = data.link.slot;
  if (slot === 5 || !profile().channels.some((c) => c.slot === slot)) return 0;
  return running && activeGraph?.linkSlot !== slot ? 0 : slot;
}
function observedOutput(app) {
  const key = appKey(app);
  if (app.endpoint === endpoint(LINK)) return endpoint(linkedSlot(key));
  return app.active ? app.endpoint : pinnedDevice(key) || app.endpoint;
}
async function setLink(slot) {
  const graph = activeGraph;
  if (!running || !graph || graph.linkSlot === slot) return;
  await invoke("switch_link", { slot });
  if (graph === activeGraph) graph.linkSlot = slot;
}
function rememberLink(next) {
  data.link = next;
  save();
}
// Session refreshes may close a shared cable or resume an established
// internal feed. They must never write a Windows output preference.
async function reconcileLink(snapshot) {
  const owner = data.link;
  if (!running || !owner || !activeGraph?.attached[LINK] || pendingMoves.size)
    return;
  const safe = linkIsolated(snapshot, owner.key);
  const known = safe && owner.slot !== 5 && !!activeGraph.slots[owner.slot];
  const present = snapshot.some(
    (s) => s.endpoint === endpoint(LINK) && appKey(s) === owner.key,
  );
  const next = known && present ? owner.slot : 0;
  if ((activeGraph.linkSlot || 0) === next) return;
  try {
    await setLink(next);
    if (!safe) logAudio("linkShared");
  } catch (e) {
    logAudio("routeFailed", e);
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
    if (ticket.local) {
      if (!linkIsolated(sessionSnapshot, appKey(app)))
        throw Error(tr("linkShared"));
      await setLink(ticket.local.slot);
      rememberLink(ticket.local);
    } else {
      await invoke("undo_route", { ticket: ticket.windows ?? ticket });
      if (ticket.windows) {
        await setLink(0);
        rememberLink(ticket.previous);
      }
    }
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
  if (!state.signal && !usb?.signal && app.has_signal) return "routeSilent";
  if (state.elsewhere) return "routeSplit";
  return null;
}

// Only user gestures can change the Windows preference. Serialize the entire
// transaction (including any guarded restore) for each executable.
const pendingMoves = new Map();
let reservingLink = null;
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
  const job = { app, device },
    graph = activeGraph;
  pendingMoves.set(key, job);
  requestedOutputs.delete(key);
  renderTiles();
  const current = () =>
    pendingMoves.get(key) === job &&
    graph === activeGraph &&
    endpoint(c.slot) === device &&
    profile().channels[i] === c;
  const run = async () => {
    if (!current()) return;
    const link = endpoint(LINK);
    const old = data.link?.key === key ? data.link : null;
    const browser = /^chrome\.exe$/i.test(app.name);
    const canLink =
      running &&
      browser &&
      link &&
      graph.attached[LINK] === link &&
      devices.formats?.[LINK] &&
      !reservingLink &&
      (!data.link || old) &&
      (old ||
        c.slot === 1 ||
        device === devices.system_default ||
        app.endpoint === link);
    let initial = sessionSnapshot;
    if (canLink) {
      reservingLink = job;
      initial = await refreshApps();
      if (!current()) return;
      if (!initial) return routeFeedback(app, c.slot, "routeUnknown");
    }
    const useLink = canLink && linkIsolated(initial, key);
    const source =
      selectSessions(initial, [app]).find((a) => appKey(a) === key) || app;
    const target = useLink ? link : device;
    const live = routeState(initial, key, target);
    // Once Chrome is on Link, switching strips never reopens its audio device.
    const local =
      useLink &&
      !live.elsewhere &&
      (live.active || (live.idle && !live.previous));
    if (local) {
      await setLink(c.slot);
      rememberLink({ key, slot: c.slot });
      pins().set(key, { slot: c.slot });
      if (!current()) return;
      const undo = old && old.slot !== c.slot ? { local: old } : null;
      routeFeedback(
        app,
        c.slot,
        !sendEnabled(i, 0) ? "routePersonalOff" : null,
        { undo },
      );
      logAudio("pinSaved", app.name + " → Link → " + channelBadge(c));
      return;
    }
    let receipt, last, snapshot, usb;
    const write = () =>
      invoke("route_app", { appId: key, name: app.name, device: target });
    try {
      receipt = await write();
      if (!current()) return;
      requestedOutputs.set(key, target);
      let retried = false;
      for (const delay of [0, 70, 140, 240, 360]) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (!current()) return;
        snapshot = await refreshApps();
        if (!current()) return;
        if (!snapshot) continue;
        last = routeState(snapshot, key, target);
        if (useLink && !linkIsolated(snapshot, key))
          throw Error(tr("linkShared"));
        if (
          last.active &&
          !last.elsewhere &&
          (last.signal || !source.has_signal || last.muted || useLink)
        )
          break;
        if (!source.active && !last.previous && !last.active) break;
        // A *new* audio process during this gesture can require its own write.
        // Never repeat a write for the same PID or from the idle poller.
        if (
          !retried &&
          !last.active &&
          receipt?.pids &&
          snapshot.some(
            (s) =>
              appKey(s) === key && s.active && !receipt.pids.includes(s.pid),
          )
        ) {
          retried = true;
          const replacement = await write();
          receipt = replacement?.undo != null ? replacement : receipt;
          if (!current()) return;
        }
      }
      if (last?.active && running && !last.muted) {
        const read = async () =>
          (await invoke("diagnostics").catch(() => null))?.usb?.[
            useLink ? LINK : c.slot
          ];
        usb = await read();
        if (usb && !usb.signal && !usb.muted) {
          await new Promise((resolve) =>
            setTimeout(resolve, useLink ? 380 : 200),
          );
          if (!current()) return;
          usb = await read();
          if (useLink) {
            snapshot = await refreshApps();
            if (snapshot) {
              if (!linkIsolated(snapshot, key)) throw Error(tr("linkShared"));
              last = routeState(snapshot, key, target);
            }
          }
        }
      }
      if (!current()) return;
      const idle = !source.active && last && !last.previous && !last.active;
      const failed =
        !idle &&
        (!last?.active ||
          (last.elsewhere && !last.signal) ||
          (source.has_signal &&
            !last.muted &&
            !usb?.muted &&
            ((usb?.packets === false && (useLink || !last.signal)) ||
              (useLink && !last.signal && usb?.signal === false))));
      if (failed) {
        if (receipt?.undo != null) {
          const ticket = receipt.undo;
          receipt = null;
          await invoke("undo_route", { ticket });
          if (!current()) return;
          requestedOutputs.delete(key);
          await refreshApps();
          if (current()) routeFeedback(app, c.slot, "routeRestored");
        } else
          routeFeedback(
            app,
            c.slot,
            routeIssue(app, i, last, usb) || "routeUnknown",
          );
        return;
      }
      if (useLink) {
        await setLink(c.slot);
        rememberLink({ key, slot: c.slot });
        if (receipt?.undo != null)
          receipt.undo = { windows: receipt.undo, previous: old };
      } else if (old) {
        await setLink(0);
        rememberLink(null);
        if (receipt?.undo != null)
          receipt.undo = { windows: receipt.undo, previous: old };
      }
      if (!current()) return;
      pins().set(key, { slot: c.slot });
      let reason = idle ? null : routeIssue(source, i, last, usb);
      if (useLink && reason === "routeNoPackets") reason = "routeSilent";
      routeFeedback(app, c.slot, reason, receipt);
      if (!reason)
        logAudio(
          "pinSaved",
          app.name + (useLink ? " → Link" : "") + " → " + channelBadge(c),
        );
    } catch (error) {
      if (!current()) return;
      if (typeof receipt?.undo === "number")
        await invoke("undo_route", { ticket: receipt.undo }).catch(() => {});
      if (current()) routeFeedback(app, c.slot, "routeFailed", null, error);
    }
  };
  job.write = (previous?.write || Promise.resolve()).catch(() => {}).then(run);
  try {
    await job.write;
  } catch (error) {
    if (current()) routeFeedback(app, c.slot, "routeFailed", null, error);
  } finally {
    if (reservingLink === job) reservingLink = null;
    if (pendingMoves.get(key) === job) {
      pendingMoves.delete(key);
      requestedOutputs.delete(key);
      renderTiles();
    }
  }
}
