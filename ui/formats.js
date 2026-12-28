"use strict";

// The format belongs to a Windows endpoint, independent of imported profiles.
function cableEncodings() {
  return {
    pcm8: tr("value8Bit"),
    pcm16: tr("value16Bit"),
    pcm24: tr("value24Bit"),
    pcm32: tr("value32Bit"),
    float32: "32 float",
  };
}
const cableRates = [
  8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000,
  176400, 192000,
];
const defaultCable = { encoding: "pcm16", rate: 48000 };
function allowedRates(encoding) {
  // Stereo, one millisecond per full-speed packet. Both 24-bit layouts
  // must fit so the compatibility retry can keep the requested rate.
  const bytes = { pcm8: 1, pcm16: 2, pcm24: 4, pcm32: 4, float32: 4 }[encoding];
  return cableRates.filter(
    (rate) => Math.ceil(rate / 1000) * 2 * bytes <= 1023,
  );
}
// A driver verdict applies to exactly one terminal, encoding and rate.
// This is local device state, so it is never part of profile exports.
function rejectedFor(slot) {
  const values = data.rejectedFormats?.[slot];
  return new Set(Array.isArray(values) ? values : []);
}
function rememberRejection(slot, format) {
  const blocked = rejectedFor(slot);
  const key = format.encoding + "/" + format.rate;
  if (blocked.has(key)) return;
  blocked.add(key);
  data.rejectedFormats ??= {};
  data.rejectedFormats[slot] = [...blocked];
  save();
}
function selectableRates(slot, encoding) {
  const blocked = rejectedFor(slot);
  return allowedRates(encoding).filter(
    (rate) => !blocked.has(encoding + "/" + rate),
  );
}
function savedCable(slot) {
  const f = data.cables?.[slot];
  return f &&
    Object.hasOwn(cableEncodings(), f.encoding) &&
    allowedRates(f.encoding).includes(f.rate)
    ? f
    : defaultCable;
}
function sameCable(a, b) {
  return a?.encoding === b.encoding && a.rate === b.rate;
}
// Format fields keep their own units in the desk, inspector and settings.
function formatParts(f) {
  return [
    cableEncodings()[f.encoding],
    localNumber(f.rate / 1000) + " " + tr("khz"),
  ];
}
function cableParts(slot) {
  if (!native) return [tr("preview")];
  if (formatJob?.slot === slot) return formatParts(formatJob.format);
  const f = devices.formats?.[slot];
  return readySlot(slot) && f ? formatParts(f) : [tr("disconnected")];
}
function cableText(slot) {
  return cableParts(slot).join(" ");
}
function formatMarkup(parts) {
  return `<span class="format-values">${parts.map((value) => `<span>${esc(value)}</span>`).join(" ")}</span>`;
}
function cableMarkup(slot) {
  return formatMarkup(cableParts(slot));
}
function formatConflict(slot, inventory = devices) {
  const win = inventory.windows_formats?.[slot],
    wire = inventory.formats?.[slot];
  return !!(
    win &&
    wire &&
    (win.channels !== 2 ||
      wire.rate !== win.rate ||
      wire.encoding !== (win.float ? "float" : "pcm") + win.bits)
  );
}
function windowsFormatLabel(slot) {
  const win = devices.windows_formats?.[slot];
  if (!win) return "—";
  return (
    (win.float ? "Float " : "PCM ") +
    win.bits +
    " " +
    localNumber(win.rate / 1000) +
    " " +
    tr("khz")
  );
}
let formatJob = null,
  lastFormatCheck = null;
function beginFormatChange(slot, format, adding) {
  const el = $("#format-progress");
  const started = performance.now();
  const c = adding || profile().channels.find((c) => c.slot === slot);
  const title = c?.name || "Fadewire " + slotLabel(slot);
  el.style.setProperty("--accent", c ? swatch(c.color) : "var(--brand)");
  function showFormat(value) {
    el.querySelector("strong").innerHTML =
      `<span>${esc(title)}</span> ${formatMarkup(formatParts(value))}`;
  }
  showFormat(format);
  const detail = el.querySelector("div > span");
  detail.textContent = tr(adding ? "connectingChannel" : "switchingFormat");
  const time = el.querySelector("time");
  time.textContent = "";
  el.hidden = false;
  const job = { slot, format, live: running && !adding };
  formatJob = job;
  const clock = setInterval(() => {
    const elapsed = Math.floor((performance.now() - started) / 1000);
    time.textContent = elapsed + " " + tr("formatSeconds");
    if (elapsed >= 3 && !job.restoring)
      detail.textContent = tr("waitingFormat");
  }, 1000);
  job.restore = () => {
    job.restoring = true;
    job.format = savedCable(slot);
    showFormat(job.format);
    detail.textContent = tr("restoringFormat");
    refreshFormatLabels();
  };
  return {
    restoring: job.restore,
    finish() {
      clearInterval(clock);
      el.hidden = true;
      formatJob = null;
    },
  };
}
// Keep USB packing out of the user's bit-depth setting. A verified
// container is remembered locally per terminal and sampling rate.
const playbackChecks = new Map();
function wireFormat(slot, format) {
  return format.encoding === "pcm24" && data.wide24?.[slot] === format.rate
    ? { encoding: "pcm24in32", rate: format.rate }
    : format;
}
function readPlaybackChecks(next) {
  for (const [id, f] of Object.entries(next.formats || {})) {
    const slot = Number(id),
      wide = f.encoding === "pcm24in32";
    if (wide) next.formats[id] = { encoding: "pcm24", rate: f.rate };
    if (slot === 5 || slot === 6 || next.formats[id].encoding !== "pcm24") {
      playbackChecks.delete(slot);
      continue;
    }
    const verified = next.playback_checks?.[slot];
    if (verified == null) continue;
    playbackChecks.set(slot, {
      verified,
      container: wide ? 32 : 24,
      rate: f.rate,
    });
    if (verified) {
      if (wide) {
        data.wide24 ??= {};
        data.wide24[slot] = f.rate;
      } else if (data.wide24?.[slot] === f.rate) delete data.wide24[slot];
      scheduleSave();
    } else {
      logAudio("unverified24", slotLabel(slot));
      notify(slotLabel(slot) + " " + tr("unverified24"));
    }
  }
}
function captureConflict(slot) {
  return (slot === 5 || slot === 6) && formatConflict(slot);
}
function retryFormat(slot) {
  return playbackChecks.get(slot)?.verified === false;
}
function connectSlots(slots, change, repair = []) {
  const formats = slots.map((slot) =>
    wireFormat(slot, slot === change?.slot ? change.format : savedCable(slot)),
  );
  return invoke("connect_channels", { slots, formats, repair });
}
function formatFields(slot) {
  return `<div class="cable-format" data-cable="${slot}">
    <label>${tr("bitDepth")}<select class="picker" data-encoding></select></label>
    <label>${tr("sampleRate")}<select class="picker" data-rate></select></label>
    <p class="hint">${slot === 5 ? tr("micCableHint") : slot === 6 ? tr("streamCableHint") : tr("theFormatOfFadewire") + " " + slotLabel(slot) + " " + tr("appliesToAllProfilesProcessingRuns")}</p>
    ${formatConflict(slot) ? `<p class="hint">${tr("windowsFormatMismatch")}. Windows ${windowsFormatLabel(slot)}</p>` : ""}
    <div class="cable-limits"><span class="hint" data-maximum></span><button type="button" class="plain" data-reset-formats hidden></button></div>
    <p class="hint" data-reconnect hidden>${tr("audioWillPauseBrieflyWhenThe")}</p>
  </div>`;
}
function bindFormat(parent, apply) {
  const box = parent.querySelector("[data-cable]"),
    slot = Number(box.dataset.cable),
    encoding = box.querySelector("[data-encoding]"),
    rate = box.querySelector("[data-rate]"),
    reset = box.querySelector("[data-reset-formats]"),
    previous = savedCable(slot),
    submit = apply || parent.querySelector("#apply-channel");
  const read = () => ({ encoding: encoding.value, rate: Number(rate.value) });
  const changed = () => {
    const unchanged =
      sameCable(read(), previous) &&
      !retryFormat(slot) &&
      !captureConflict(slot);
    const invalid = !rate.value || !encoding.value;
    box.querySelector("[data-reconnect]").hidden = unchanged || invalid;
    submit.disabled = busy || invalid || (!!apply && unchanged);
  };
  function updateRates(wanted) {
    const rates = selectableRates(slot, encoding.value);
    const available = rates.includes(wanted);
    const hint = box.querySelector("[data-maximum]");
    hint.textContent = rates.length
      ? tr("cableMaximum").replace("{0}", String(rates.at(-1) / 1000))
      : "";
    rate.innerHTML = pickerOptions(
      (available
        ? ""
        : `<option value="" disabled hidden>${tr("chooseSampleRate")}</option>`) +
        rates
          .map(
            (v) =>
              `<option value="${v}">${v.toLocaleString(localeTag())} ${tr("unitHz")}</option>`,
          )
          .join(""),
    );
    rate.value = available ? String(wanted) : "";
    changed();
  }
  function fill(wanted) {
    const encodings = Object.entries(cableEncodings()).filter(
      ([v]) => selectableRates(slot, v).length,
    );
    encoding.innerHTML = pickerOptions(
      encodings
        .map(
          ([v, n]) =>
            `<option value="${v}">${n}${v === "float32" ? "" : " PCM"}</option>`,
        )
        .join(""),
    );
    encoding.value = encodings.some(([v]) => v === wanted.encoding)
      ? wanted.encoding
      : encodings[0]?.[0] || "";
    const count = rejectedFor(slot).size;
    reset.hidden = !count;
    reset.textContent = tr("showRejectedFormats").replace("{0}", String(count));
    updateRates(wanted.rate);
  }
  reset.onclick = () => {
    const selected = read();
    delete data.rejectedFormats[slot];
    save();
    fill({
      encoding: selected.encoding || previous.encoding,
      rate: selected.rate || previous.rate,
    });
    if (apply) markDeviceChanges();
    encoding.focus();
  };
  fill(previous);
  encoding.onchange = () => updateRates(+rate.value || previous.rate);
  rate.onchange = changed;
  return read;
}

// A format change replaces one USB terminal. Adding a strip still
// changes the graph topology and needs the full transaction below.
async function changeCable(slot, format, newChannel = null) {
  if (
    !newChannel &&
    sameCable(savedCable(slot), format) &&
    sameCable(devices.formats?.[slot], format) &&
    !retryFormat(slot) &&
    !captureConflict(slot)
  )
    return;
  if (newChannel && !native)
    return applyTopology(() => insertChannel(newChannel));
  if (busy) throw Error(tr("waitForTheChannelsToConnect"));
  const live = running,
    previousChannel = channel;
  busy = true;
  const progress = beginFormatChange(slot, format, newChannel);
  try {
    render();
    if (pendingMoves.size) {
      const status = $("#format-progress div > span");
      status.textContent = tr("waitingForMove");
      await Promise.allSettled(
        [...pendingMoves.values()].map((job) => job.write),
      );
      status.textContent = tr("switchingFormat");
    }
    if (!newChannel && readySlot(slot) && devices.formats?.[slot]) {
      // Ignore stale device notifications from the old connection.
      inventoryRevision++;
      const restoreOutput = beforeFormatMove(slot);
      const started = performance.now();
      lastFormatCheck = {
        slot,
        requested: format,
        previous: devices.formats[slot],
        stage: "switching",
      };
      const {
        devices: next,
        restored,
        confirmation,
        failure,
      } = await invoke("retune_channel", {
        slot,
        format: wireFormat(slot, format),
      });
      const failureCode =
        typeof failure === "string"
          ? /^fw\.(err_\w+)/.exec(failure)?.[1]
          : null;
      Object.assign(lastFormatCheck, {
        stage: restored ? "restored" : "connected",
        confirmation,
        failure: failureCode || null,
        windowsError:
          typeof failure === "string"
            ? /\|(0x[0-9A-F]{8})$/.exec(failure)?.[1] || null
            : null,
        elapsedMs: Math.round(performance.now() - started),
        windowsFormat: next.windows_formats?.[slot] || null,
      });
      if (
        restored &&
        failure === "fw.err_formatUnsupported" &&
        !sameCable(format, next.formats?.[slot])
      )
        rememberRejection(slot, format);
      if (
        !restored &&
        (slot === 5 || slot === 6) &&
        format.encoding === "pcm24"
      ) {
        if (next.formats?.[slot]?.encoding === "pcm24in32") {
          data.wide24 ??= {};
          data.wide24[slot] = format.rate;
        } else if (data.wide24?.[slot] === format.rate)
          delete data.wide24[slot];
      }
      inventory(next);
      if (live) {
        activeGraph.attached[slot] = endpoint(slot);
        if (slot === 6) activeGraph.stream = endpoint(slot);
        else activeGraph.slots[slot] = endpoint(slot);
      }
      await restoreOutput();
      if (restored)
        throw Error(
          tr("previousFormatRestored") +
            ". " +
            (failureCode ? localizedError(failure) : tr("err_deviceFormat")),
        );
      if (
        !readySlot(slot) ||
        !sameCable(next.formats?.[slot], format) ||
        (formatConflict(slot, next) && confirmation !== "playback")
      )
        throw Error(tr("theDeviceDidNotConfirmThe"));
    } else {
      async function attach(next) {
        await connectVirtual({ slot, format: next });
        if (connectionError || !requiredSlots().every(readySlot))
          throw Error(setupStatus());
        if (
          next &&
          (!sameCable(devices.formats?.[slot], next) ||
            retryFormat(slot) ||
            (formatConflict(slot) && !devices.playback_checks?.[slot]))
        )
          throw Error(tr("theDeviceDidNotConfirmThe"));
        if (live) await startGraph(chooseRoutes());
      }
      if (live) await stop();
      if (newChannel) {
        insertChannel(newChannel);
        syncLayout();
      }
      try {
        await attach(format);
      } catch (error) {
        progress.restoring();
        if (newChannel) {
          eraseChannel(profile().channels.indexOf(newChannel));
          channel = previousChannel;
          syncLayout();
        }
        try {
          await attach(newChannel ? null : savedCable(slot));
        } catch (recovery) {
          throw Error(tr("couldNotRestoreTheChannel") + ". " + recovery);
        }
        throw Error(
          tr(newChannel ? "couldNotAddTheChannel" : "previousFormatRestored") +
            ". " +
            error,
        );
      }
      if (newChannel)
        await invoke("shortcuts", { keys: data.keys }).catch(notify);
      if (running) poll();
    }
    data.cables ??= {};
    data.cables[slot] = format;
    save();
  } catch (error) {
    if (lastFormatCheck?.stage === "switching")
      lastFormatCheck.stage = "failed";
    throw error;
  } finally {
    progress.finish();
    busy = false;
    render();
    if (native) scheduleDevices();
  }
}
