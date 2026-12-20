"use strict";

// KeyboardEvent.code is physical: the same key works in RU and EN layouts.
// Only capture a keystroke while a user has explicitly armed a visible button.
let listening = null,
  rebinding = false;
function shortcutRow(action, i) {
  return `<div class="row key-row"><span>${action}</span>
 <button type="button" aria-label="${tr("assign")} ${action}" data-keymap="${i}"></button>
 <button type="button" data-unbind="${i}" aria-label="${tr("clearShortcut")} ${action}" title="${tr("clearBinding")}">${icon("close", 14)}</button></div>`;
}
function prettyKey(key) {
  return (key || "")
    .replace(/\bSuper\b/gi, "Win")
    .replace(/\bKey([A-Z])\b/g, "$1")
    .replace(/\bDigit(\d)/g, "$1")
    .replaceAll("+", " + ");
}
function keyIdentity(key) {
  return key
    .toLowerCase()
    .split("+")
    .map((k) =>
      k
        .replace(/^(control|cmdorctrl)$/, "ctrl")
        .replace(/^key([a-z])$/, "$1")
        .replace(/^digit(\d)$/, "$1"),
    )
    .sort()
    .join("+");
}
function showKeys() {
  for (const field of $$("[data-keymap]")) {
    const key = data.keys[+field.dataset.keymap];
    field.classList.toggle("listening", field === listening);
    field.textContent =
      field === listening
        ? tr("pressKeys")
        : prettyKey(key) || tr("assignBinding");
    field.setAttribute("aria-pressed", field === listening);
    field.nextElementSibling.disabled = !key || rebinding;
  }
}
function keyMessage(text) {
  const note = $("#key-status");
  if (note) note.textContent = text;
}
function stopCapture() {
  if (!listening) return;
  listening = null;
  showKeys();
}
async function assignKey(index, key) {
  if (rebinding) return;
  const duplicate = data.keys.findIndex(
    (v, i) => key && i !== index && v && keyIdentity(v) === keyIdentity(key),
  );
  if (duplicate !== -1) {
    keyMessage(
      `${tr("alreadyAssignedTo")} ` +
        actions[duplicate].replaceAll("&amp;", "&"),
    );
    return;
  }
  const keys = data.keys.slice();
  keys[index] = key;
  listening = null;
  rebinding = true;
  showKeys();
  try {
    await invoke("shortcuts", { keys });
    data.keys = keys;
    data.overlayKey = keys[8 + maps.length];
    mini.keyLabel();
    for (const [i, map] of maps.entries()) data.bindings[map.key] = keys[8 + i];
    save();
    footer();
    keyMessage(
      key ? `${tr("saved")} ` + prettyKey(key) : tr("shortcutCleared"),
    );
  } catch (e) {
    try {
      await invoke("shortcuts", { keys: data.keys });
      keyMessage(String(e));
    } catch {
      keyMessage(tr("windowsCouldNotRestoreShortcutsCheck"));
    }
  } finally {
    rebinding = false;
    showKeys();
  }
}
function bindKeys() {
  listening = null;
  showKeys();
  for (const field of $$("[data-keymap]")) {
    field.onclick = () => {
      if (rebinding) return;
      if (listening === field) {
        stopCapture();
        return;
      }
      keyMessage("");
      listening = field;
      field.focus({ preventScroll: true });
      showKeys();
    };
    field.onblur = () => {
      if (listening === field) stopCapture();
    };
    field.nextElementSibling.onclick = () =>
      assignKey(+field.dataset.keymap, "");
  }
}
function receiveShortcut(id) {
  // Windows may deliver an already registered combination as a global action
  // instead of a keydown. Resolve that conflict without firing its command.
  if (listening && data.keys[id]) {
    assignKey(+listening.dataset.keymap, data.keys[id]);
    return;
  }
  if (!rebinding) shortcut(id);
}
window.addEventListener("blur", stopCapture);
window.addEventListener(
  "keydown",
  (event) => {
    if (
      !listening ||
      document.activeElement !== listening ||
      !$("#preferences").open
    )
      return;
    if (
      event.code === "Tab" &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey
    ) {
      stopCapture();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    const index = +listening.dataset.keymap;
    if (event.code === "Escape") {
      stopCapture();
      keyMessage("");
      return;
    }
    const mods = [];
    if (event.ctrlKey) mods.push("Ctrl");
    if (event.altKey) mods.push("Alt");
    if (event.shiftKey) mods.push("Shift");
    if (event.metaKey) mods.push("Super");
    if (/^(Control|Alt|Shift|Meta)(Left|Right)$/.test(event.code)) {
      listening.textContent = prettyKey(mods.join("+")) + " + …";
      return;
    }
    if (!mods.length && ["Delete", "Backspace"].includes(event.code)) {
      assignKey(index, "");
      return;
    }
    if (!event.code || event.code === "Unidentified") {
      keyMessage(tr("chooseAnotherKey"));
      return;
    }
    if (
      !mods.length &&
      !/^(F([1-9]|1\d|2[0-4])|Numpad\w+|Media\w+|AudioVolume\w+|Pause|Insert|Home|End|PageUp|PageDown|ScrollLock)$/.test(
        event.code,
      )
    ) {
      keyMessage(tr("addCtrlAltShiftOrWin"));
      return;
    }
    const code = event.code
      .replace(/^Key([A-Z])$/, "$1")
      .replace(/^Digit(\d)$/, "$1");
    assignKey(index, [...mods, code].join("+"));
  },
  true,
);
