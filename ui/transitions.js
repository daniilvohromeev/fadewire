"use strict";

// Commit only once the new devices, shortcuts and graph are usable. The old
// profile must remain available until even a delete/import has succeeded.
let switching = false;
async function switchAudio(
  change,
  { profileChange = false, reconnect = true } = {},
) {
  if (busy || switching) throw Error(tr("waitForTheChannelsToConnect"));
  const wasLive = running,
    before = structuredClone(data),
    prior = { channel, channelOpen, padsOpen };
  const wasMuted = mix().mic_off;
  clearTimeout(saveTimer);
  busy = switching = true;
  const dialog = $("dialog[open]");
  if (dialog) dialog.inert = true;
  render();
  async function restoreGraph() {
    syncLayout();
    if (!native) return;
    if (reconnect) await connectVirtual();
    if (connectionError || !requiredSlots().every(readySlot))
      throw Error(setupStatus());
    if (profileChange) await invoke("shortcuts", { keys: data.keys });
    if (wasLive || awaitingDevice) await startGraph(chooseRoutes());
  }
  try {
    if (wasLive) await stop();
    try {
      change();
      if (profileChange) {
        channel = 0;
        channelOpen = padsOpen = false;
      }
      if (wasMuted) mix().mic_off = true;
      await restoreGraph();
    } catch (reason) {
      data = before;
      ({ channel, channelOpen, padsOpen } = prior);
      backupActive = false;
      try {
        await restoreGraph();
      } catch (recovery) {
        throw Error(`${tr("couldNotRestoreAudio")}. ` + recovery);
      }
      throw Error(`${tr("previousSettingsRestored")}. ` + reason);
    }
    if (profileChange) $("#profile-editor").close();
  } finally {
    switching = busy = false;
    if (dialog) dialog.inert = false;
    save();
    render();
    if (running) poll();
  }
}
function activate(index, edit = () => {}) {
  return switchAudio(
    () => {
      edit();
      if (!data.profiles[index]) throw Error(tr("profileNotFound"));
      data.index = index;
    },
    { profileChange: true },
  );
}
function profileError(error) {
  if ($("#profile-editor").open) $("#issue").textContent = String(error);
  else notify(error);
}
function addProfile(p) {
  return activate(data.profiles.length, () => data.profiles.push(p)).catch(
    profileError,
  );
}
