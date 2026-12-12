"use strict";
let dragging = null,
  tileMenu = false,
  sessionsBusy = false,
  skeleton = true;
const disabledState = () => (busy ? "disabled" : "");
function hardwareSummary(i) {
  if (i === mic() && running && routes().microphone && !activeGraph.microphone)
    return tr("micMissing");
  if (i === mic())
    return display(routes().microphone) || tr("chooseMicrophone");
  const list = running ? activeGraph.targets[i] : profile().channels[i].targets;
  if (running && !list.length)
    return activeGraph.stream ? tr("streamOnly") : tr("noOutput");
  if (!list.length)
    return display(backupActive || routes().monitor) || tr("chooseOutput");
  return display(list[0]) + (list.length > 1 ? "  +" + (list.length - 1) : "");
}
function channelBadge(c) {
  return "Fadewire " + slotLabel(c.slot);
}
function channelTools() {
  return `<div class="desk-actions">
     <button id="show-pads" title="${tr("soundboard")}" aria-pressed="${padsOpen}">${icon("pads")}<span>${tr("sounds")}</span></button>
     <button id="add-channel" title="${tr("addMix")}" ${disabledState()}>${icon("plus", 16)}<span>${tr("mix")}</span></button>
   </div>`;
}
function lane(i, side) {
  const main = i === master(),
    input = i === mic(),
    name = main ? tr("master") : names[i];
  const target = side ? tr("live") : input ? tr("chat") : tr("me");
  const mixName = side
    ? tr("audienceMix")
    : input
      ? tr("micToChat")
      : tr("personalMix");
  const label = side
    ? "Fadewire Stream"
    : input
      ? "Fadewire Mic"
      : tr("headphonesAndSpeakers");
  const glyph = icon(side ? "stream" : input ? "mic" : "headphones", 15);
  const control = main
    ? `<span class="master-label">${glyph}${target}</span>`
    : `<button type="button" class="send ${side ? "to-stream" : "cut"}" aria-label="${name} · ${mixName}">${glyph}</button>
    ${input ? "" : `<button class="solo" aria-label="${tr("solo")} ${name} · ${label}" title="${tr("keepOnlyTheSelectedChannels")} ${label}">S</button>`}`;
  return `<div class="lane ${side ? "broadcast" : "personal"}" data-bus="${side}">
   <div class="readout"><span></span><small>%</small></div>
   <div class="fader"><div class="rail"><i></i></div>
   <input ${main ? `id="${side ? "stream-master-level" : "master-level"}"` : ""} type="range" min="0" max="100" aria-label="${name} ${tr("volume")} ${label}">
   ${
     main
       ? ""
       : `<div class="scale" aria-hidden="true">${[0, 6, 12, 24, 36, 48].map((d) => `<i style="top:${(d / 48) * 100}%">${d ? "−" + d : 0}</i>`).join("")}</div>
   <div class="meter" title="${tr("peakLevel")} ${label}${tr("dbfs")}">${[0, 1].map((k) => `<b><i data-bus="${side}" data-peak="${i * 2 + k}"></i></b>`).join("")}</div>`
   }</div>
   <div class="lane-actions">${control}</div>
  </div>`;
}
function lanes(i) {
  return `<div class="console-body">${lane(i, 0)}${streaming() ? lane(i, 1) : ""}
  ${streaming() && i !== master() ? `<button class="link" aria-label="${tr("linkLevels")} ${names[i]}" aria-pressed="${profile().linked[i]}" title="${tr("changeBothLevelsTogether")}">${icon("link", 14)}</button>` : ""}</div>`;
}
function masterStrip() {
  return `<section class="strip master" aria-label="${tr("master")}" title="${tr("controlsChannelLevelsExceptTheMicrophone")}">
    <div class="striphead"><label for="master-level">${icon("mixer", 19)}${tr("master")}</label></div>
    ${lanes(master())}
    <div class="assignment outside" hidden>
      <div class="bus-title" title="${tr("masterVolumeDoesNotAffectThese")}"><i></i>${tr("outsideMix")}<span class="outside-count"></span></div>
      <div class="tiles" aria-label="${tr("appsOutsideTheMixer")}"></div>
    </div>
  </section>`;
}
// The drawer lives outside the replaceable bank. Re-enumerating devices
// should not replay its entrance or interrupt an EQ gesture.
let channelOpen = false;
// Match the room required by the three standard strips, master and inspector.
const narrowDrawer = matchMedia("(max-width: 1149px), (max-height: 610px)");
function drawerActive() {
  return channelOpen || padsOpen;
}
function syncDrawer() {
  const open = drawerActive(),
    compact = narrowDrawer.matches;
  $(".desk").classList.toggle("rows", compact || preferRows);
  $(".desk").classList.toggle("drawer-open", open);
  $(".drawer-slot").inert = !open;
  $(".drawer-slot").setAttribute("aria-hidden", !open);
  $(".drawer-shade").hidden = !(open && compact);
  if ($(".bank")) $(".bank").inert = skeleton || busy || (open && compact);
  $$(".channel").forEach((el, i) => {
    const selected = channelOpen && !padsOpen && i === channel;
    el.classList.toggle("selected", selected);
    el.querySelector(".stripname").setAttribute("aria-expanded", selected);
  });
  $("#show-pads")?.setAttribute("aria-pressed", padsOpen);
}
function drawPanel() {
  syncDrawer();
  if (!drawerActive()) return;
  const panel = $(".editor");
  panel.classList.toggle("soundboard", padsOpen);
  if (padsOpen) drawPads();
  else editor();
}
function ensureStripVisible() {
  if (!channelOpen || padsOpen || narrowDrawer.matches) return;
  if (preferRows) {
    $$(".channel")[channel]?.scrollIntoView({ block: "nearest" });
    return;
  }
  const strip = $$(".channel")[channel],
    bank = $(".bank");
  if (!strip || !bank) return;
  const bounds = bank.getBoundingClientRect(),
    selected = strip.getBoundingClientRect();
  if (selected.right > bounds.right)
    bank.scrollLeft += Math.ceil(selected.right - bounds.right) + 1;
  else if (selected.left < bounds.left)
    bank.scrollLeft -= Math.ceil(bounds.left - selected.left) + 1;
}
function drawerFocus() {
  $(".editor").scrollTop = 0;
  requestAnimationFrame(ensureStripVisible);
  if (narrowDrawer.matches)
    (padsOpen ? $("#pad-close") : $("#panel-close"))?.focus({
      preventScroll: true,
    });
}
function selectChannel(i) {
  if (channelOpen && !padsOpen && i === channel) return closeDrawer();
  padsOpen = false;
  channelOpen = true;
  channel = i;
  drawPanel();
  drawerFocus();
}
function closeDrawer() {
  const wasPads = padsOpen;
  padsOpen = false;
  channelOpen = false;
  syncDrawer();
  const back = wasPads ? $("#show-pads") : $$(".stripname")[channel];
  back?.focus({ preventScroll: true });
}
function togglePads() {
  if (padsOpen && !channelOpen) return closeDrawer();
  padsOpen = !padsOpen;
  drawPanel();
  drawerFocus();
}
function bindTools() {
  $("#add-channel").onclick = () => openChannel(-1);
  $("#show-pads").onclick = togglePads;
  $(".drawer-shade").onclick = closeDrawer;
  $(".drawer-slot").ontransitionend = (e) => {
    if (e.propertyName === "flex-basis") ensureStripVisible();
  };
}
narrowDrawer.addEventListener("change", () => {
  clearDrag();
  syncDrawer();
  if (
    drawerActive() &&
    narrowDrawer.matches &&
    !$(".editor").contains(document.activeElement) &&
    !$("dialog[open]")
  )
    (padsOpen ? $("#pad-close") : $("#panel-close"))?.focus({
      preventScroll: true,
    });
  requestAnimationFrame(ensureStripVisible);
});
document.addEventListener("keydown", (event) => {
  if (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    !(CSS.supports("selector(select:open)") && $("select:open")) &&
    drawerActive() &&
    !$("dialog[open]") &&
    !dragging
  ) {
    event.preventDefault();
    closeDrawer();
  }
});
function bank() {
  clearDrag();
  const x = $(".bank")?.scrollLeft || 0;
  const y = $(".programs")?.scrollTop || 0;
  $(".desk").style.setProperty("--count", names.length);
  $(".desk").classList.toggle("streaming", streaming());
  $("main > .bank, main > .boot").outerHTML =
    `<section class="bank" aria-label="${tr("channelsName")}" data-count="${names.length}">${masterStrip()}
 <div class="programs">
  <div class="row-captions" aria-hidden="true">
    <span>${tr("channelAndApps")}</span>
    <span>${streaming() ? tr("volumeName") : tr("personalMix")}</span>
  </div>
 ${names
   .map((n, i) => {
     const c = profile().channels[i],
       label = esc(hardwareSummary(i));
     return `<section class="strip channel ${i === channel ? "selected" : ""}" data-slot="${c.slot}" data-index="${i}" style="--accent:${swatch(c.color)}">
   <div class="striphead">
     <button class="stripname" aria-controls="inspector" aria-expanded="false" title="${tr("eqAndProcessing")} ${n}">${icon(c.symbol, 20)}<span>${n}</span></button>
     <button class="configure" aria-label="${tr("settings")} ${n}" title="${tr("nameAppearanceAndAudioFormat")}">${icon("dots", 18)}</button>
   </div>
   <div class="channel-info"><button class="source" aria-label="${i === mic() ? tr("input") : tr("outputName")} · ${n}" title="${label}">${icon(i === mic() ? "mic" : "headphones", 14)}<span>${label}</span>${icon("down", 13)}</button>
   <button class="cable-label" title="${tr("changeFormat")} ${channelBadge(c)}" aria-label="${tr("format")} ${n}">${esc(cableText(c.slot))}</button></div>
   ${lanes(i)}
   <div class="assignment">
     <div class="bus-title"><i class="${readySlot(c.slot) ? "present" : ""}"></i>${channelBadge(c)}</div>
     ${i === mic() ? `<button class="mic-path" title="${tr("echoCancellationAndTestRecording")}">${icon("mic", 15)}${tr("echoAndVoiceTest")}</button>` : `<div class="tiles" aria-label="${tr("apps")} ${n}"></div>`}
   </div></section>`;
   })
   .join("")}</div></section>`;
  watchChannelOverflow();
  $(".bank").scrollLeft = x;
  $(".programs").scrollTop = y;
  $(".bank").inert = busy;
  bindTools();
  $$(".channel").forEach((el, i) => {
    const q = (s) => el.querySelector(s);
    q(".stripname").onclick = (e) => {
      selectChannel(i);
      if (!e.detail && channelOpen)
        $("#panel-close").focus({ preventScroll: true });
    };
    q(".source").onclick = () => openDevices(i);
    q(".configure").onclick = () => openChannel(i);
    q(".cable-label").onclick = () => openChannel(i, true);
    if (i === mic())
      q(".mic-path").onclick = () => {
        openSettings();
        $("#voice").open = true;
        $("#voice").scrollIntoView({ block: "nearest" });
        $("#voice summary").focus({ preventScroll: true });
      };

    if (q(".link"))
      q(".link").onclick = (e) => {
        profile().linked[i] = !profile().linked[i];
        e.currentTarget.setAttribute("aria-pressed", profile().linked[i]);
        save();
      };
  });
  cacheMixerControls();
  $$(".lane").forEach((el) => {
    const i = stripIndex(el),
      side = Number(el.dataset.bus);
    const input = el.querySelector("input");
    input.oninput = () => {
      moveFader(side, i, input.value / 100);
    };
    input.ondblclick = () => {
      input.value = 100;
      input.oninput();
    };
    if (i === master()) return;
    el.querySelector(".send").onclick = () => {
      toggleSend(side, i);
      states();
      update();
    };
    if (i === mic()) return;
    el.querySelector(".solo").onclick = () => {
      const b = mix().buses[side];
      if (b.muted[i] && !b.solo[i]) return;
      b.solo[i] = !b.solo[i];
      states();
      update();
    };
  });
  showLevels();
  renderTiles();
  if (
    channelOpen &&
    !padsOpen &&
    $(".editor").contains(document.activeElement) &&
    $(".editor").dataset.slot === String(profile().channels[channel].slot)
  )
    syncDrawer();
  else drawPanel();
}
function stripIndex(el) {
  const index = el.closest(".strip").dataset.index;
  return index === undefined ? master() : Number(index);
}
let lanesByBus = [[], []],
  meters = [];
const visibility = new IntersectionObserver((entries) => {
  for (const entry of entries)
    entry.target.toggleAttribute("data-offscreen", !entry.isIntersecting);
});
function cacheMixerControls() {
  lanesByBus = [[], []];
  meters = [];
  visibility.disconnect();
  for (const el of $$(".lane")) {
    const side = Number(el.dataset.bus),
      i = stripIndex(el);
    lanesByBus[side][i] = {
      input: el.querySelector("input"),
      label: el.querySelector(".readout span"),
      rail: el.querySelector(".rail i"),
    };
    const channel = el.closest(".channel");
    if (!channel) continue;
    visibility.observe(channel);
    for (const meter of el.querySelectorAll(".meter i")) {
      meters.push({
        meter,
        channel,
        side,
        index: Number(meter.dataset.peak),
        lane: el,
        last: -1,
      });
    }
  }
}
function drawMeters(peaks) {
  for (const item of meters) {
    const { meter, channel, side, index, lane } = item;
    if (
      channel.hasAttribute("data-offscreen") ||
      lane.classList.contains("silent")
    )
      continue;
    const i = side * names.length * 2 + index,
      x = peaks[side]?.[index] || 0;
    fade[i] = Math.max(x, (fade[i] || 0) * 0.72);
    const value =
      fade[i] < 0.00398
        ? 0
        : Math.round(
            clamp(100 + (20 * Math.log10(fade[i]) * 100) / 48, 0, 100) * 10,
          ) / 10;
    if (value !== item.last) {
      meter.style.setProperty("--peak", value + "%");
      item.last = value;
    }
    if (item.hot !== x >= 1) {
      item.hot = x >= 1;
      meter.classList.toggle("hot", item.hot);
    }
  }
}
function paintLevel(side, i) {
  const el = lanesByBus[side][i];
  if (!el) return;
  const b = mix().buses[side],
    value = Math.round(100 * (i === master() ? b.scale : b.levels[i]));
  if (el.value === value) return;
  el.value = value;
  el.input.value = value;
  el.label.textContent = value;
  el.rail.style.setProperty("--level", value + "%");
}
function showLevels() {
  for (const side of [0, 1])
    lanesByBus[side].forEach((_, i) => paintLevel(side, i));
  states();
}
function moveFader(side, i, value) {
  setLevel(side, i, value);
  const changes = [];
  function change(bus, index) {
    paintLevel(bus, index);
    changes.push([
      bus,
      index,
      profile().channels[index].slot,
      mix().buses[bus].levels[index],
    ]);
  }
  paintLevel(side, master());
  if (i === master()) {
    for (let n = 0; n < mic(); n++) change(side, n);
  } else {
    change(side, i);
    if (streaming() && profile().linked[i]) {
      paintLevel(1 - side, master());
      change(1 - side, i);
    }
  }
  update(changes);
}
function toggleSend(side, i) {
  const b = mix().buses[side];
  b.muted[i] = !b.muted[i];
  if (b.muted[i]) b.solo[i] = false;
}
function states() {
  const solos = mix().buses.map((b) => b.solo.slice(0, mic()).some(Boolean));
  $$(".channel .lane").forEach((el) => {
    const side = Number(el.dataset.bus),
      b = mix().buses[side],
      i = stripIndex(el);
    const quiet =
      (mix().mic_off && i === mic()) ||
      (i !== mic() && solos[side] && !b.solo[i]);
    el.classList.toggle("silent", b.muted[i] || quiet);
    const send = el.querySelector(".send"),
      solo = el.querySelector(".solo");
    send.setAttribute("aria-pressed", !b.muted[i]);
    if (solo) {
      solo.setAttribute("aria-pressed", b.solo[i]);
      solo.disabled = b.muted[i] && !b.solo[i];
    }
    send.title =
      (b.muted[i] ? `${tr("enable")} ` : `${tr("disable")} `) +
      send.getAttribute("aria-label");
    if (quiet)
      send.title +=
        i === mic()
          ? `\n${tr("microphoneMutedOnAllOutputs")}`
          : `\n${tr("anotherChannelIsSoloed")}`;
  });
}
// A Windows session belongs to an endpoint. A tile belongs to an application.
// Keep raw sessions for safety checks, but choose only one representative for UI.
let sessionSnapshot = [];
const requestedOutputs = new Map();
const appKey = (app) => app.app_id || app.name.toLowerCase();
function selectSessions(snapshot, previous) {
  const prior = new Map(previous.map((a) => [appKey(a), a.endpoint]));
  const winners = new Map();
  for (const app of snapshot) {
    if (!app.pid || !app.endpoint || !app.name) continue;
    const key = appKey(app);
    // Compare the signal and activity first. A move can break a tie only
    // after Windows reports a session on the requested device.
    const rank =
      (app.active ? (app.has_signal ? 2 : 1) : 0) * 8 +
      (requestedOutputs.get(key) === app.endpoint ? 4 : 0) +
      (prior.get(key) === app.endpoint ? 2 : 0) +
      (devices.system_default === app.endpoint ? 1 : 0);
    const best = winners.get(key);
    if (
      !best ||
      rank > best.rank ||
      (rank === best.rank &&
        (app.endpoint < best.app.endpoint ||
          (app.endpoint === best.app.endpoint && app.pid < best.app.pid)))
    ) {
      winners.set(key, { rank, app });
    }
  }
  for (const [key, dest] of requestedOutputs) {
    const winner = winners.get(key)?.app;
    if (!winner || (winner.active && winner.endpoint === dest))
      requestedOutputs.delete(key);
  }
  return Array.from(winners.values(), ({ app }) => app);
}
function sessionTiles() {
  const byChannel = profile().channels.map(() => []);
  const outside = [];
  const outputs = new Map();
  profile().channels.forEach((c, i) => {
    const id = endpoint(c.slot);
    if (c.slot !== 5 && id) outputs.set(id, i);
  });
  for (const [key, job] of pendingMoves) {
    const index = outputs.get(job.device);
    if (index !== undefined)
      byChannel[index].push({ ...job.app, pending: true });
  }
  for (const app of apps) {
    const job = pendingMoves.get(appKey(app));
    if (job && outputs.has(job.device)) continue;
    const index = outputs.get(app.endpoint);
    (index === undefined ? outside : byChannel[index]).push(app);
  }
  return { byChannel, outside };
}
function colorFor(name) {
  let hash = 0;
  for (const letter of name)
    hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) >>> 0;
  return swatch(palette[hash % palette.length]);
}
function renderTiles() {
  if (dragging || tileMenu || !$(".bank")) return;
  const { byChannel, outside } = sessionTiles();
  $(".outside").hidden = outside.length === 0;
  $$(".tiles").forEach((box) => {
    const strip = box.closest(".strip");
    const external = strip.classList.contains("master");
    const i = external ? -1 : Number(strip.dataset.index);
    const c = profile().channels[i];
    const list = external ? outside : byChannel[i];
    const signature = JSON.stringify([
      list.map((a) => [
        appKey(a),
        a.pid,
        a.name,
        a.endpoint,
        a.active,
        a.pending,
      ]),
      !external && readySlot(c.slot),
      devices.system_default,
    ]);
    if (box.dataset.signature === signature) return;
    box.dataset.signature = signature;
    if (external)
      $(".outside-count").textContent = list.length > 1 ? list.length : "";
    const text = external
      ? ""
      : !readySlot(c.slot)
        ? tr("connectChannel")
        : i === 0 && devices.system_default !== endpoint(c.slot)
          ? tr("selectGameInWindows")
          : tr("dropAnAppHere");
    box.innerHTML =
      list
        .map((app, k) => {
          const name = esc(app.name.replace(/\.exe$/i, ""));
          const scope = external ? ` ${tr("outsideMixer")}` : "";
          const tip = app.pending
            ? tr("changingWindowsOutput")
            : external
              ? tr("windowsControlsTheVolumeDragTo")
              : tr("dragOrClickToChooseA");
          return `<button type="button" class="tile ${app.pending ? "pending" : external ? "unmanaged" : app.active ? "" : "idle"}" aria-busy="${!!app.pending}" data-tile="${k}" style="--tint:${colorFor(app.name)}" aria-label="${tr("move")} ${name}${scope}" title="${name} · PID ${app.pid} · ${tip}">${icon("grip", 13)}<span>${name}</span></button>`;
        })
        .join("") ||
      (text ? `<button class="empty-tile">${text}</button>` : "");
    const empty = box.querySelector(".empty-tile");
    if (empty)
      empty.onclick = () => {
        if (!readySlot(c.slot)) {
          openSettings();
        } else if (i === 0) invoke("sound_settings").catch(notify);
        else notify(tr("dropAnAppTileHere"));
      };
    box.querySelectorAll(".tile").forEach((target, k) => {
      bindTile(target, list[k], i);
    });
  });
}
// Pointer capture keeps motion local to the webview and avoids starting an OS
// file drag. The real tile stays in place until the pointer is released.
function bindTile(target, app, i) {
  let suppressClick = false;
  target.onclick = (e) => {
    if (suppressClick && e.detail !== 0) return;
    chooseDestination(app, i);
  };
  target.onpointerdown = (e) => {
    if (!e.isPrimary || e.button !== 0 || dragging) return;
    suppressClick = false;
    target.setPointerCapture(e.pointerId);
    dragging = {
      target,
      app,
      index: i,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
    };
  };
  target.onpointermove = (e) => {
    const d = dragging;
    if (!d || d.id !== e.pointerId || d.target !== target) return;
    d.x = e.clientX;
    d.y = e.clientY;
    if (!d.ghost) {
      if (Math.hypot(d.x - d.startX, d.y - d.startY) < 4) return;
      suppressClick = true;
      const rect = target.getBoundingClientRect();
      d.dx = d.startX - rect.left;
      d.dy = d.startY - rect.top;
      d.ghost = target.cloneNode(true);
      d.ghost.classList.add("drag-ghost");
      d.ghost.setAttribute("aria-hidden", "true");
      d.ghost.tabIndex = -1;
      d.ghost.style.width = rect.width + "px";
      document.body.append(d.ghost);
      target.classList.add("moving");
      d.verticalScroll = narrowDrawer.matches || preferRows;
      d.bank = d.verticalScroll ? $(".programs") : target.closest(".bank");
      d.bounds = d.bank.getBoundingClientRect();
    }
    dragFrame(d);
  };
  target.onpointerup = (e) => {
    const d = dragging;
    if (!d || d.id !== e.pointerId || d.target !== target) return;
    const dest = d.ghost && dropTarget(e.clientX, e.clientY, d.index);
    clearDrag();
    if (dest) moveSession(app, Number(dest.dataset.index));
  };
  target.onlostpointercapture = target.onpointercancel = (e) => {
    if (dragging?.target === target && dragging.id === e.pointerId) clearDrag();
  };
}
function dropTarget(x, y, from) {
  const el = document.elementFromPoint(x, y)?.closest(".channel");
  if (!el) return null;
  const i = Number(el.dataset.index);
  return i !== from && i !== mic() && readySlot(profile().channels[i].slot)
    ? el
    : null;
}
function dragFrame(d) {
  cancelAnimationFrame(d.frame);
  const { x, y, bounds: r, bank } = d;
  const dest = dropTarget(x, y, d.index);
  if (dest !== d.over) {
    d.over?.classList.remove("receiving");
    dest?.classList.add("receiving");
    d.over = dest;
  }
  d.ghost.style.transform = `translate3d(${x - d.dx}px,${y - d.dy}px,0)`;
  const vertical = d.verticalScroll;
  if (vertical ? x < r.left || x > r.right : y < r.top || y > r.bottom) return;
  const pos = vertical ? y : x,
    start = vertical ? r.top + 36 : r.left,
    end = vertical ? r.bottom : r.right;
  const axis = vertical ? "scrollTop" : "scrollLeft";
  const scroll = pos < start + 32 ? -12 : pos > end - 32 ? 12 : 0;
  const limit = vertical
    ? bank.scrollHeight - bank.clientHeight
    : bank.scrollWidth - bank.clientWidth;
  if (scroll && (scroll < 0 ? bank[axis] > 0 : bank[axis] < limit)) {
    bank[axis] += scroll;
    d.frame = requestAnimationFrame(() => {
      if (dragging === d) dragFrame(d);
    });
  }
}
function clearDrag() {
  const d = dragging;
  if (!d) return;
  dragging = null;
  cancelAnimationFrame(d.frame);
  d.ghost?.remove();
  d.target.classList.remove("moving");
  d.over?.classList.remove("receiving");
  if (d.target.hasPointerCapture(d.id)) d.target.releasePointerCapture(d.id);
  if (d.ghost) renderTiles();
}
window.addEventListener("blur", clearDrag);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") clearDrag();
});

// Show the destination immediately. Serialize only the OS writes for each
// application, so a quick second drag always wins over a late first response.
const pendingMoves = new Map();
async function moveSession(app, i) {
  const c = profile().channels[i],
    device = endpoint(c.slot);
  if (running && activeGraph.slots[c.slot] !== device)
    return notify(tr("restartTheMixerToConnectThis"));
  if (!device || i === mic())
    return notify(tr("connectTheVirtualChannelFirst"));
  const key = appKey(app);
  const previous = pendingMoves.get(key);
  const job = { app, device };
  pendingMoves.set(key, job);
  requestedOutputs.delete(key);
  renderTiles();
  const currentJob = () => pendingMoves.get(key) === job;
  job.write = (previous?.write || Promise.resolve())
    .catch(() => {})
    .then(() => {
      if (currentJob())
        return invoke("route_app", { pid: app.pid, name: app.name, device });
    });
  try {
    await job.write;
    if (!currentJob()) return;
    requestedOutputs.set(key, device);
    for (const delay of [0, 60, 120, 240, 480, 800]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (!currentJob()) return;
      await refreshApps();
      if (!currentJob()) return;
      if (apps.some((a) => appKey(a) === key && a.endpoint === device)) return;
    }
    notify(tr("theAppIsStillUsingIts"));
  } catch (e) {
    if (currentJob()) notify(e);
  } finally {
    if (currentJob()) {
      pendingMoves.delete(key);
      requestedOutputs.delete(key);
      renderTiles();
    }
  }
}
function chooseDestination(app, i) {
  const dialog = $("#channel-sheet");
  tileMenu = true;
  dialog.innerHTML = `<form method="dialog"><h2>${tr("whereShouldWeMove")} ${esc(app.name)}?</h2><button aria-label="${tr("close")}">${icon("close")}</button></form>
 <div class="moves">${names
   .slice(0, -1)
   .map(
     (n, j) =>
       `<button data-dest="${j}" ${j === i || !readySlot(profile().channels[j].slot) ? "disabled" : ""}>${icon(symbols[j])}${n}</button>`,
   )
   .join("")}</div>`;
  dialog.onclose = () => {
    tileMenu = false;
    renderTiles();
  };
  $$("[data-dest]").forEach(
    (b) =>
      (b.onclick = () => {
        tileMenu = false;
        dialog.close();
        moveSession(app, +b.dataset.dest);
      }),
  );
  dialog.show();
}
async function applyTopology(change) {
  await switchAudio(change);
  if (native) await invoke("shortcuts", { keys: data.keys }).catch(notify);
}
function openDevices(i) {
  if (busy) return;
  const dialog = $("#channel-sheet"),
    c = profile().channels[i],
    isMic = i === mic();
  dialog.innerHTML = `<form method="dialog"><h2>${isMic ? tr("microphoneInput") : `${tr("outputs")} ` + names[i]}</h2><button aria-label="${tr("close")}">${icon("close")}</button></form>
  ${
    isMic
      ? `<label class="field">${tr("microphone")}<select id="sheet-mic-source">${selectHtml(devices.inputs, routes().microphone, tr("deviceOff"))}</select></label>
 <p>${tr("selectFadewireMicInVoiceChat")}</p>`
      : `<fieldset><legend>${tr("headphonesAndSpeakers")}</legend>
 <div class="target-list">${
   availableOutputs()
     .map(
       (id) =>
         `<label><input type="checkbox" class="target" value="${esc(id)}" ${c.targets.includes(id) ? "checked" : ""}>${esc(display(id))}</label>`,
     )
     .join("") || tr("noDevicesConnected")
 }</div></fieldset>
 <p>${tr("leaveAllUncheckedToUseThe")} ${slotLabel(c.slot)}.</p>`
  }
<div class="actions"><button id="apply-channel" class="primary">${tr("apply")}</button></div>`;
  dialog.onclose = null;
  $("#apply-channel").onclick = async () => {
    const targets = $$(".target:checked").map((el) => el.value);
    const input = dialog.querySelector("#sheet-mic-source")?.value;
    dialog.close();
    try {
      if (
        (isMic && routes().microphone === input) ||
        (!isMic && JSON.stringify(targets) === JSON.stringify(c.targets))
      )
        return;
      await applyTopology(() => {
        if (isMic) {
          routes().microphone = input;
          if (!input) routes().echo = false;
          data.micInitialized = true;
        } else c.targets = targets;
      });
    } catch (e) {
      notify(e);
    }
  };
  dialog.show();
}
function refreshFormatLabels() {
  for (const badge of $$(".channel .cable-label")) {
    badge.textContent = cableText(+badge.closest(".channel").dataset.slot);
  }
  const drawer = $("#drawer-format");
  if (drawer) drawer.textContent = cableText(+$(".editor").dataset.slot);
}
function openChannel(i, focusFormat = false) {
  if (busy) return;
  const dialog = $("#channel-sheet"),
    adding = i < 0;
  const c = adding
    ? createChannel(newSlot())
    : structuredClone(profile().channels[i]);
  const isMic = c.slot === 5;
  let selectedIcon = c.symbol,
    selectedColor = c.color;
  dialog.innerHTML = `<form method="dialog"><h2>${adding ? tr("newMix") : tr("channelSettings")}</h2><button aria-label="${tr("close")}">${icon("close")}</button></form>
 <label class="field">${tr("name")}<input id="mix-name" value="${esc(c.name)}" maxlength="28"></label>
 <div class="swatches">${choices.map((key, j) => `<button data-symbol="${key}" aria-label="${[tr("game"), tr("chat"), tr("music"), tr("audio"), tr("headphones"), tr("live"), tr("appsName"), tr("speaker"), tr("microphone")][j]}">${icon(key, 20)}</button>`).join("")}</div>
 <div class="swatches">${palette.map((color, j) => `<button data-paint="${color}" aria-label="${tr("color")} ${j + 1}" style="--paint:${swatch(color)}"></button>`).join("")}</div>
 ${formatFields(c.slot)}
 <div class="actions">${i > 0 && !isMic ? `<button id="remove-mix" class="danger">${tr("delete")}</button>` : ""}<button id="apply-channel" class="primary">${adding ? tr("addMix") : tr("save")}</button></div><div role="alert" id="sheet-error"></div>`;
  const readFormat = bindFormat(dialog);
  const preview = () => {
    dialog.style.setProperty("--accent", swatch(selectedColor));
    $$("[data-symbol]").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.symbol === selectedIcon),
    );
    $$("[data-paint]").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.paint === selectedColor),
    );
  };
  $$("[data-symbol]").forEach(
    (b) =>
      (b.onclick = () => {
        selectedIcon = b.dataset.symbol;
        preview();
      }),
  );
  $$("[data-paint]").forEach(
    (b) =>
      (b.onclick = () => {
        selectedColor = b.dataset.paint;
        preview();
      }),
  );
  preview();
  $("#apply-channel").onclick = async () => {
    if (c.name !== $("#mix-name").value.trim()) delete c.stockName;
    c.name = $("#mix-name").value.trim();
    if (
      !c.name ||
      profile().channels.some(
        (x, j) => j !== i && x.name.toLowerCase() === c.name.toLowerCase(),
      )
    ) {
      $("#sheet-error").textContent = tr("chooseAUniqueName");
      return;
    }
    c.color = selectedColor;
    c.symbol = selectedIcon;
    const format = readFormat();
    dialog.close();
    try {
      if (adding) await changeCable(c.slot, format, c);
      else {
        await changeCable(c.slot, format);
        profile().channels[i] = c;
        syncLayout();
        save();
        render();
      }
      $$(".channel")[channel]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    } catch (e) {
      notify(e);
    }
  };
  if ($("#remove-mix"))
    $("#remove-mix").onclick = (e) => {
      if (!e.target.dataset.ok) {
        e.target.dataset.ok = "1";
        e.target.textContent = tr("confirm");
        return;
      }
      if (sessionTiles().byChannel[i].length) {
        $("#sheet-error").textContent = tr("moveAppsToAnotherMixFirst");
        return;
      }
      if (
        sessionSnapshot.some((a) => a.active && a.endpoint === endpoint(c.slot))
      ) {
        $("#sheet-error").textContent = tr("windowsStillUsesThisOutputSwitch");
        return;
      }
      dialog.close();
      applyTopology(() => eraseChannel(i)).catch(notify);
    };
  dialog.onclose = () => {
    dialog.style.removeProperty("--accent");
  };
  dialog.show();
  if (focusFormat) dialog.querySelector("[data-encoding]").focus();
  else $("#mix-name").select();
}

let overflowFrame;
function updateOverflow() {
  if (overflowFrame) return;
  overflowFrame = requestAnimationFrame(() => {
    overflowFrame = 0;
    const link = $("#jump-channel"),
      bank = $(".bank");
    if (!link || !bank) return;
    const rows = $(".desk").classList.contains("rows"),
      container = rows ? $(".programs") : bank;
    const rect = container.getBoundingClientRect();
    let left = 0,
      right = 0;
    for (const channel of $$(".channel")) {
      const r = channel.getBoundingClientRect();
      if (
        rows
          ? r.bottom <= rect.top + $(".row-captions").offsetHeight
          : r.right <= rect.left
      )
        left++;
      if (rows ? r.top >= rect.bottom : r.left >= rect.right) right++;
    }
    link.hidden = !left && !right;
    if (link.hidden) return;
    const last = right > 0;
    link.title =
      tr(last ? "jumpMic" : "jumpFirst") +
      " · " +
      tr("hiddenChannels") +
      " " +
      (left + right);
    link.setAttribute("aria-label", link.title);
    link.textContent = last ? "+" + right : "−" + left;
    link.onclick = () => {
      const el = $$(".channel")[last ? mic() : 0];
      el.scrollIntoView({ block: "nearest", inline: "nearest" });
      el.querySelector(".stripname").focus({ preventScroll: true });
    };
  });
}
const overflowObserver = new ResizeObserver(updateOverflow);
function watchChannelOverflow() {
  overflowObserver.disconnect();
  for (const el of [$(".bank"), $(".programs")]) {
    overflowObserver.observe(el);
    el.addEventListener("scroll", updateOverflow, { passive: true });
  }
  updateOverflow();
}
