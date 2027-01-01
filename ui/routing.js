"use strict";

// Windows can remember an assignment before the browser opens its new stream.
// A saved preference, an idle session and an audible session are different.
// A preference write can precede playback by minutes. Hold the last
// explicit destination per executable in this profile, not a transient PID.
// Durable rules live only in local profiles. Runtime pins never fabricate
// a live Windows session. Try a rule once per app appearance or profile.
let seenProfile;
const seenRoutes = new Set();
function savedRoutes(p = profile()) {
  return Array.isArray(p.remembered) ? p.remembered : [];
}
function rememberRoute(app, slot, device) {
  const key = app.app_id;
  if (!key?.startsWith("exe-") || profile().rememberRoutes === false) return;
  const rows = savedRoutes().filter((x) => x.key !== key);
  if (slot) rows.push({ key, name: app.name, slot, device });
  profile().remembered = rows;
  seenRoutes.add(key);
  save();
}
async function resumeRoutes(snapshot) {
  const p = profile();
  if (p !== seenProfile) {
    seenProfile = p;
    seenRoutes.clear();
  }
  if (
    !running ||
    busy ||
    switching ||
    pendingMoves.size ||
    dragging ||
    p.rememberRoutes === false ||
    !snapshot
  )
    return;
  const live = new Set(snapshot.map((a) => a.app_id));
  for (const key of seenRoutes) if (!live.has(key)) seenRoutes.delete(key);
  for (const rule of savedRoutes(p)) {
    if (profile() !== p || busy || pendingMoves.size || !running || dragging)
      break;
    const { key, slot, name } = rule;
    if (!key?.startsWith("exe-") || seenRoutes.has(key) || !readySlot(slot))
      continue;
    const i = p.channels.findIndex((c) => c.slot === slot);
    const app = apps.find((a) => a.app_id === key && a.name === name);
    if (!app?.active || i < 0 || i === mic()) continue;
    seenRoutes.add(key);
    // Keep distinct voice/notification sessions intact.
    if (
      snapshot.some(
        (a) => a.app_id === key && a.endpoint === endpoint(slot) && a.active,
      )
    )
      continue;
    const allowed = data.profiles
      .flatMap((p) => savedRoutes(p))
      .filter((r) => r.key === key && r.name === name)
      .map((r) => r.device);
    await moveSession(app, i, allowed);
  }
}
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
function observedOutput(app) {
  return app.active ? app.endpoint : pinnedDevice(appKey(app)) || app.endpoint;
}
// One upgrade attempt for a retired device. The native policy guard checks
// both saved roles against the old IDs before allowing any change.
async function migrateRetiredOutput() {
  const prior = data.link;
  if (!prior || !running || busy || pendingMoves.size) return;
  const app = apps.find(
    (a) => appKey(a) === prior.key && /^chrome\.exe$/i.test(a.name),
  );
  if (!app) return;
  delete data.link;
  save();
  const legacy = Object.entries(data.known || {})
    .filter(([, label]) => /\bFadewire Link\b/i.test(label))
    .map(([id]) => id);
  const target = activeGraph?.slots[prior.slot];
  if (!legacy.length || !target || prior.slot === 5) return;
  try {
    await invoke("route_app", {
      appId: prior.key,
      name: app.name,
      device: target,
      legacy,
    });
  } catch {
    // A changed preference or an absent device always wins over migration.
  }
}
// A format change may give the very same strip a new MMDevice ID.
// Only repair an explicit app assignment while
// Windows still reports the exact former preference for both roles.
function beforeFormatMove(slot) {
  const previous = endpoint(slot);
  const owners = apps.filter(
    (a) =>
      a.active &&
      a.endpoint === previous &&
      (pins().get(appKey(a))?.slot === slot ||
        (profile().rememberRoutes !== false &&
          savedRoutes().some((r) => r.key === a.app_id && r.slot === slot))),
  );
  return async () => {
    const device = endpoint(slot);
    if (!device || device === previous || !owners.length) return;
    clearFeedback();
    for (const app of owners) {
      try {
        await invoke("route_app", {
          appId: appKey(app),
          name: app.name,
          device,
          legacy: [previous],
        });
        rememberRoute(app, slot, device);
      } catch {
        // Windows or the user may have picked a different output already.
        logAudio("err_routeChanged", app.name);
      }
    }
    await refreshApps();
  };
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
// Render endpoints as a localized phrase. Names may contain punctuation.
function channelForApp(name, channel) {
  return tr("channelForApp").replace(/\{([01])\}/g, (_, i) =>
    i === "0" ? channel : name,
  );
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
  const label = channelForApp(
    app.name.replace(/\.exe$/i, ""),
    "Fadewire " + slotLabel(slot),
  );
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
      app.name.replace(/\.exe$/i, "") + " " + (detail || tr(reason));
    text.title = label + " " + (detail || tr(reason));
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
    undo.title = tr("undoOutput") + " " + label + " (Ctrl+Z)";
    undo.setAttribute("aria-label", undo.title);
    undo.textContent = tr("undoAction");
  }
}
function clearFeedback() {
  feedback = null;
  clearTimeout(feedbackTimer);
  drawRouteFeedback();
}
function routeFeedback(app, slot, reason, receipt, detail = "") {
  clearFeedback();
  if (reason) logAudio(reason, app.name + (detail ? " " + detail : ""));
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
  const { ticket, app, slot, priorRule, owner } = feedback;
  clearFeedback();
  try {
    await invoke("undo_route", { ticket });
    if (owner === profile())
      rememberRoute(app, priorRule?.slot, priorRule?.device);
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
async function handoff({ app, key, source, slot, current, trace, remembered }) {
  const target = endpoint(slot);
  const step = { port: slot, stage: "request" };
  trace.attempts.push(step);
  const write = () =>
    invoke("route_app", {
      appId: key,
      name: app.name,
      device: target,
      remembered,
    });
  let receipt,
    state,
    usb,
    replaced = false;
  const restore = async () => {
    if (!current()) return false;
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
    const waits = [0, 60, 120, 240, 400, 600, 800];
    for (const delay of waits) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (!current()) return;
      const snapshot = await refreshApps();
      if (!current()) return;
      if (!snapshot) continue;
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
      if (running && !state.muted) {
        usb = (await invoke("diagnostics").catch(() => null))?.usb?.[slot];
        if (!current()) return;
        step.packets = usb?.packets;
        step.usbSignal = usb?.signal;
      }
      if (state.elsewhere && !state.signal) continue;
      if (
        state.muted ||
        usb?.muted ||
        !running ||
        !source.has_signal ||
        (state.signal && (!usb || usb.signal))
      )
        break;
    }
    if (!current()) return;
    const missingAudio =
      running &&
      source.has_signal &&
      !state?.muted &&
      !usb?.muted &&
      !state?.signal &&
      usb?.packets === false;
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
      };
    }
    step.stage = "connected";
    return { receipt, state, usb };
  } catch (error) {
    step.stage = "error";
    if (current() && receipt) await restore();
    throw error;
  }
}

// Serialize manual moves and guarded profile restores through the same
// transaction (including any guarded restore) for each executable.
const pendingMoves = new Map();
async function moveSession(app, i, remembered = null) {
  const c = profile().channels[i],
    device = endpoint(c.slot);
  if (busy || skeleton) return;
  if (running && activeGraph.slots[c.slot] !== device)
    return routeFeedback(app, c.slot, "restartTheMixerToConnectThis");
  if (!device || i === mic())
    return routeFeedback(app, c.slot, "connectTheVirtualChannelFirst");
  if (!remembered) clearFeedback();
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
    if (data.link?.key === key) {
      delete data.link;
      save();
    }
    const trace = {
      systemDefault: portNumber(devices.system_default),
      origin: portNumber(app.endpoint),
      destination: c.slot,
      attempts: [],
    };
    if (!remembered) lastMoveTrace = trace;
    const source = apps.find((a) => appKey(a) === key) || app;
    const result = await handoff({
      app,
      key,
      source,
      current,
      trace,
      remembered,
      slot: c.slot,
    });
    if (!current() || !result) return;
    const { receipt, state, usb, idle, failed, restored } = result;
    if (failed) {
      const reason = restored
        ? "routeRestored"
        : routeIssue(source, i, state, usb) || "routeUnknown";
      if (remembered) return logAudio(reason, app.name);
      return routeFeedback(app, c.slot, reason);
    }
    const priorRule = savedRoutes().find((r) => r.key === key);
    rememberRoute(app, c.slot, device);
    pins().set(key, { slot: c.slot });
    const reason = idle ? null : routeIssue(source, i, state, usb);
    if (!remembered) {
      routeFeedback(app, c.slot, reason, receipt);
      if (feedback) Object.assign(feedback, { priorRule, owner: profile() });
    }
    if (!reason) logAudio("pinSaved", channelForApp(app.name, channelBadge(c)));
  };
  job.write = (previous?.write || Promise.resolve()).catch(() => {}).then(run);
  try {
    await job.write;
  } catch (error) {
    if (remembered) logAudio("routeFailed", app.name);
    else if (current()) routeFeedback(app, c.slot, "routeFailed", null, error);
  } finally {
    if (pendingMoves.get(key) === job) {
      pendingMoves.delete(key);
      requestedOutputs.delete(key);
      renderTiles();
    }
  }
}
