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

// Contains only port numbers and coarse signal flags. Never persist an app
// name, Windows ID, PID, exception text or audio in the copied report.
let lastMoveTrace = null;
const portNumber = (id) =>
  Number(Object.keys(devices.sockets || {}).find((k) => endpoint(k) === id)) ||
  0;
async function handoff({ app, key, source, slot, current, trace, viaLink }) {
  const target = endpoint(slot);
  const step = { port: slot, stage: "request" };
  trace.attempts.push(step);
  const write = async () => {
    try {
      return await native.core.invoke("route_app", {
        appId: key,
        name: app.name,
        device: target,
      });
    } catch (error) {
      // Only a rejection with no partial assignment can use another port.
      step.rejected = [
        "fw.err_busyChannel",
        "fw.err_selectCable",
        "fw.err_routeRejected",
      ].includes(error);
      throw localizedError(error);
    }
  };
  let receipt,
    state,
    usb,
    armed = false,
    replaced = false;
  const before = activeGraph?.linkSlot || 0;
  const restore = async () => {
    if (!current()) return false;
    if (armed) {
      armed = false;
      await setLink(before);
    }
    const ticket = receipt?.undo;
    if (ticket == null || !current()) return false;
    receipt = null;
    await invoke("undo_route", { ticket });
    step.restored = true;
    requestedOutputs.delete(key);
    if (current()) await refreshApps();
    return true;
  };
  try {
    receipt = await write();
    if (!current()) return;
    requestedOutputs.set(key, target);
    step.stage = "waiting";
    step.default = receipt?.system_default;
    if (receipt?.probe) {
      const { wasapi_rate, packets_before, packets_after } = receipt.probe;
      step.probe = { wasapi_rate, packets_before, packets_after };
    }
    // A cold Chrome renderer can disappear for several polls. Only an
    // observed target or a verified idle assignment can finish early.
    const waits = viaLink
      ? [0, 60, 120, 240, 400, 600, 800]
      : [0, 70, 140, 240, 360, 540];
    for (const delay of waits) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (!current()) return;
      const snapshot = await refreshApps();
      if (!current()) return;
      if (!snapshot) continue;
      if (viaLink && !linkIsolated(snapshot, key))
        throw Error(tr("linkShared"));
      state = routeState(snapshot, key, target);
      step.active = state.active;
      step.signal = state.signal;
      step.other = state.elsewhere;
      step.livePorts = [
        ...new Set(
          snapshot
            .filter((s) => appKey(s) === key && s.active)
            .map((s) => portNumber(s.endpoint)),
        ),
      ];
      if (!source.active && !state.previous && !state.active) {
        step.stage = "idle";
        return { receipt, idle: true, state };
      }
      if (!state.active) {
        if (
          !replaced &&
          receipt?.pids &&
          snapshot.some(
            (s) =>
              appKey(s) === key && s.active && !receipt.pids.includes(s.pid),
          )
        ) {
          replaced = step.replaced = true;
          const replacement = await write();
          if (replacement?.undo != null) receipt = replacement;
        }
        continue;
      }
      // Start consuming the first packet as soon as the owner appears.
      // A Windows session can start well before the USB playback clock.
      if (viaLink && !armed) {
        await setLink(trace.destination);
        armed = true;
        if (!current()) return;
      }
      if (running && !state.muted) {
        usb = (await invoke("diagnostics").catch(() => null))?.usb?.[slot];
        if (!current()) return;
        step.packets = usb?.packets;
        step.usbSignal = usb?.signal;
      }
      if (state.elsewhere && !state.signal) continue;
      if (viaLink && !state.muted && !usb?.muted && !usb?.packets) continue;
      if (
        state.muted ||
        usb?.muted ||
        !running ||
        !source.has_signal ||
        (viaLink ? usb?.signal : state.signal && (!usb || usb.signal))
      )
        break;
    }
    if (!current()) return;
    const missingAudio =
      !state?.muted &&
      !usb?.muted &&
      running &&
      (viaLink
        ? usb?.packets === false || (source.has_signal && !usb?.signal)
        : source.has_signal &&
          ((!state?.signal && usb?.packets === false) ||
            (trace.attempts.length > 1 && usb?.signal === false)));
    if (!state?.active || (state.elsewhere && !state.signal) || missingAudio) {
      step.stage = !state?.active
        ? "noSession"
        : state.elsewhere && !state.signal
          ? "previousOutput"
          : "noInput";
      const restored = await restore();
      return {
        failed: true,
        restored,
        state,
        usb,
        unchanged: receipt?.undo === null,
      };
    }
    step.stage = "connected";
    return { receipt, state, usb };
  } catch (error) {
    step.stage = "error";
    if (current() && (armed || receipt)) await restore();
    else if (
      viaLink &&
      step.rejected &&
      current() &&
      source.active &&
      source.endpoint !== target
    )
      return { failed: true, unchanged: true };
    throw error;
  }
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
      (!data.link || old);
    const trace = {
      systemDefault: portNumber(devices.system_default),
      origin: portNumber(app.endpoint),
      destination: c.slot,
      attempts: [],
    };
    lastMoveTrace = trace;
    let initial = sessionSnapshot;
    if (canLink) {
      reservingLink = job;
      initial = await refreshApps();
      if (!current()) return;
      if (!initial) return routeFeedback(app, c.slot, "routeUnknown");
    }
    let useLink = canLink && linkIsolated(initial, key);
    trace.link = !browser
      ? "unused"
      : !link || !devices.formats?.[LINK]
        ? "missing"
        : !canLink
          ? "unavailable"
          : !useLink
            ? "shared"
            : "ready";
    const source =
      selectSessions(initial, [app]).find((a) => appKey(a) === key) || app;
    const target = useLink ? link : device;
    const live = routeState(initial, key, target);
    // Once Chrome is on Link, switching strips never reopens its audio device.
    const local =
      useLink &&
      !live.elsewhere &&
      (live.active || (old && live.idle && !live.previous));
    if (local) {
      trace.attempts.push({ port: LINK, stage: "internal" });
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
    const request = { app, key, source, current, trace };
    let result;
    if (useLink) {
      result = await handoff({ ...request, slot: LINK, viaLink: true });
      if (!current() || !result) return;
      // Do not strand Chrome on the old channel if Windows cannot open Link.
      // Restore first, then try the actual strip once in this same gesture.
      if (
        result.failed &&
        (result.restored || result.unchanged) &&
        source.active &&
        source.endpoint !== link
      ) {
        useLink = false;
        result = null;
      }
    }
    if (!result)
      result = await handoff({ ...request, slot: c.slot, viaLink: false });
    if (!current() || !result) return;
    const { receipt, state, usb, idle, failed, restored } = result;
    if (failed) {
      const reason = restored
        ? "routeRestored"
        : routeIssue(source, i, state, usb) || "routeUnknown";
      return routeFeedback(app, c.slot, reason);
    }
    if (useLink) {
      if (!idle) await setLink(c.slot);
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
    let reason = idle ? null : routeIssue(source, i, state, usb);
    if (useLink && reason === "routeNoPackets") reason = "routeSilent";
    routeFeedback(app, c.slot, reason, receipt);
    if (!reason)
      logAudio(
        "pinSaved",
        app.name + (useLink ? " → Link" : "") + " → " + channelBadge(c),
      );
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
