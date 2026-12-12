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
  return cableRates.filter(
    (rate) => rate <= 96000 || encoding === "pcm16" || encoding === "pcm8",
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
function cableText(slot) {
  const f = devices.formats?.[slot];
  if (!native) return tr("preview");
  if (!readySlot(slot) || !f) return tr("disconnected");
  return (
    cableEncodings()[f.encoding] +
    " · " +
    localNumber(f.rate / 1000) +
    ` ${tr("khz")}`
  );
}
function connectSlots(slots, change, repair = []) {
  const formats = slots.map((slot) =>
    slot === change?.slot ? change.format : savedCable(slot),
  );
  return invoke("connect_channels", { slots, formats, repair });
}
function formatFields(slot) {
  return `<div class="cable-format" data-cable="${slot}">
    <label>${tr("bitDepth")}<select class="picker" data-encoding>${pickerOptions(
      Object.entries(cableEncodings())
        .map(
          ([v, n]) =>
            `<option value="${v}">${n}${v === "float32" ? "" : " PCM"}</option>`,
        )
        .join(""),
    )}</select></label>
    <label>${tr("sampleRate")}<select class="picker" data-rate></select></label>
    <p class="hint">${tr("theFormatOfFadewire")} ${slotLabel(slot)} ${tr("appliesToAllProfilesProcessingRuns")}</p>
    <p class="hint" data-reconnect hidden>${tr("audioWillPauseBrieflyWhenThe")}</p>
  </div>`;
}
function bindFormat(parent, apply) {
  const box = parent.querySelector("[data-cable]"),
    slot = Number(box.dataset.cable),
    encoding = box.querySelector("[data-encoding]"),
    rate = box.querySelector("[data-rate]"),
    previous = savedCable(slot);
  const read = () => ({ encoding: encoding.value, rate: Number(rate.value) });
  const changed = () => {
    const unchanged = sameCable(read(), previous);
    box.querySelector("[data-reconnect]").hidden = unchanged;
    if (apply) apply.disabled = unchanged || busy;
  };
  function updateRates(wanted) {
    const rates = allowedRates(encoding.value);
    rate.innerHTML = pickerOptions(
      rates
        .map(
          (v) =>
            `<option value="${v}">${v.toLocaleString(localeTag())} ${tr("unitHz")}</option>`,
        )
        .join(""),
    );
    rate.value = rates.includes(wanted) ? wanted : 48000;
    changed();
  }
  encoding.value = previous.encoding;
  updateRates(previous.rate);
  encoding.onchange = () => updateRates(+rate.value);
  rate.onchange = changed;
  return read;
}

// Stop the graph before replacing exactly one USB port. Persist only after
// Windows reports the replacement and the previously live graph opens.
async function changeCable(slot, format, newChannel = null) {
  if (!newChannel && sameCable(savedCable(slot), format)) return;
  if (newChannel && !native)
    return applyTopology(() => insertChannel(newChannel));
  if (busy) throw Error(tr("waitForTheChannelsToConnect"));
  const live = running,
    previousChannel = channel;
  busy = true;
  render();
  async function attach(next) {
    await connectVirtual({ slot, format: next });
    if (connectionError || !requiredSlots().every(readySlot))
      throw Error(setupStatus());
    if (next && !sameCable(devices.formats?.[slot], next))
      throw Error(tr("theDeviceDidNotConfirmThe"));
    if (live) await startGraph(chooseRoutes());
  }
  try {
    if (live) await stop();
    if (newChannel) {
      insertChannel(newChannel);
      syncLayout();
    }
    try {
      await attach(format);
    } catch (error) {
      if (newChannel) {
        eraseChannel(profile().channels.indexOf(newChannel));
        channel = previousChannel;
        syncLayout();
      }
      try {
        await attach(newChannel ? null : savedCable(slot));
      } catch (recovery) {
        throw Error(`${tr("couldNotRestoreTheChannel")} ` + recovery);
      }
      throw Error(
        (newChannel
          ? `${tr("couldNotAddTheChannel")} `
          : `${tr("previousFormatRestored")} `) + error,
      );
    }
    if (newChannel)
      await invoke("shortcuts", { keys: data.keys }).catch(notify);
    data.cables ??= {};
    data.cables[slot] = format;
    save();
  } finally {
    busy = false;
    render();
    if (running) poll();
  }
}
