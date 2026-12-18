"use strict";

// Only personal playback destinations belong to the master. Use live targets
// during failover, and saved assignments while the engine is stopped.
function personalOutputs() {
  return availableOutputs().filter((id) => id !== routes().stream);
}

function outputIcon(id) {
  return devices.output_kinds?.[id] || "headphones";
}

function channelOutputIcon(i) {
  if (i === mic()) return "mic";
  const list = running ? activeGraph.targets[i] : profile().channels[i].targets;
  return outputIcon(list[0] || routes().monitor);
}

function outputAssignments() {
  const main = running ? activeGraph.monitor : routes().monitor;
  const targets = profile()
    .channels.slice(0, mic())
    .map((c, i) => {
      if (running) return activeGraph.targets[i];
      return c.targets.length ? c.targets : main ? [main] : [];
    });
  const ids = [...new Set(targets.flat())];
  const mixed = ids.length > 1;
  return {
    targets,
    mixed,
    single: ids.length === 1 ? ids[0] : "",
    separate: targets.map(
      (list) => mixed && (list.length !== 1 || list[0] !== main),
    ),
    label: mixed
      ? outputCount(ids.length)
      : display(ids[0]) || tr("chooseOutput"),
  };
}

function outputCount(n) {
  const form = new Intl.PluralRules(localeTag()).select(n);
  const unit =
    form === "one"
      ? tr("outputOne")
      : form === "few"
        ? tr("outputFew")
        : tr("outputMany");
  return n + " " + unit;
}

function channelSourceButton(i, state) {
  const targets = state.targets[i] || [];
  const separate = state.separate[i];
  const title = esc(
    targets.length ? targets.map(display).join(" · ") : hardwareSummary(i),
  );
  const label =
    (i === mic() ? tr("input") : tr("outputName")) +
    " · " +
    names[i] +
    " · " +
    title +
    (separate ? " · " + tr("outputSeparate") : "");
  return `<button type="button" aria-haspopup="menu" aria-expanded="false" class="source${separate ? " separate" : ""}" aria-label="${label}" title="${title}">
    ${icon(channelOutputIcon(i), 14)}<span>${esc(targets.length ? display(targets[0]) : hardwareSummary(i))}</span>
    ${targets.length > 1 ? `<b>+${targets.length - 1}</b>` : ""}
    ${separate ? `<small>${tr("outputSeparate")}</small>` : ""}
    ${icon("down", 13)}</button>`;
}

function masterOutputButton(state) {
  const title = esc(tr("outputForAll") + " · " + state.label);
  return `<button type="button" id="master-output" class="${state.mixed ? "mixed" : ""}"
    aria-haspopup="menu" aria-expanded="false" aria-label="${title}" title="${title}"
    ${busy || skeleton ? "disabled" : ""}>
    ${icon(state.mixed ? "split" : outputIcon(state.single), 15)}
    <span>${esc(state.label)}</span>${icon("down", 13)}</button>`;
}

async function setMasterOutput(id) {
  if (busy || skeleton) return;
  if (!personalOutputs().includes(id)) throw Error(tr("selectAnOutput"));
  const p = profile();
  const playback = p.channels.slice(0, mic());
  // Even the current main output is actionable if any strip has an override.
  if (
    p.routes.monitor === id &&
    playback.every((c) => !c.targets.length) &&
    !awaitingDevice
  )
    return;
  await switchAudio(
    () => {
      p.routes.monitor = id;
      p.priority = p.priority.filter((key) => key !== id);
      for (const c of playback) c.targets = [];
      chooseRoutes();
    },
    { reconnect: awaitingDevice && missingPorts().length > 0 },
  );
}

// Device choices never change the virtual slots or the shortcut map.
async function setChannelDevice(i, ids) {
  if (busy || skeleton) return;
  const input = i === mic();
  const c = profile().channels[i];
  const selected = ids[0] || "";
  const available = input ? devices.inputs : personalOutputs();
  if (ids.some((id) => !available.includes(id)))
    throw Error(tr("disconnected"));
  const unchanged = input
    ? routes().microphone === selected
    : c.targets.length === ids.length &&
      c.targets.every((id) => ids.includes(id));
  if (unchanged) return;
  // Pinning the active main device (or releasing that pin) only changes
  // what the strip will do next time the main device changes.
  if (!input && running && !awaitingDevice) {
    const current = activeGraph.targets[i];
    const next = ids.length ? ids : [activeGraph.monitor];
    if (
      current.length === next.length &&
      current.every((id) => next.includes(id))
    ) {
      c.targets = ids;
      save();
      render();
      return;
    }
  }
  await switchAudio(
    () => {
      if (input) {
        routes().microphone = selected;
        if (!selected) routes().echo = false;
        data.micInitialized = true;
      } else c.targets = ids;
      chooseRoutes();
    },
    { reconnect: awaitingDevice && missingPorts().length > 0 },
  );
}

let outputAnchor = null;
function closeOutputMenu() {
  $("#output-menu")?.remove();
  outputAnchor?.setAttribute("aria-expanded", "false");
  outputAnchor = null;
}

function placeOutputMenu(menu, anchor) {
  const rect = anchor.getBoundingClientRect();
  const above = rect.top - $("#titlebar").getBoundingClientRect().bottom - 12;
  const below = innerHeight - rect.bottom - 12;
  menu.style.maxHeight = "";
  menu.classList.toggle("compact", Math.max(above, below) < 260);
  const up = menu.offsetHeight > below && above > below;
  menu.style.maxHeight = Math.max(0, up ? above : below) + "px";
  menu.style.left =
    clamp(rect.left, 6, innerWidth - menu.offsetWidth - 6) + "px";
  menu.style.top =
    (up ? rect.top - 6 - menu.offsetHeight : rect.bottom + 6) + "px";
}

function toggleOutputMenu(anchor, i = null) {
  const closing = outputAnchor === anchor;
  closeOutputMenu();
  if (closing || busy || skeleton) return;
  const main = i === null,
    input = i === mic();
  const ids = input ? devices.inputs : personalOutputs();
  if (!input && !ids.length) return notify(tr("noDevicesConnected"));
  const state = outputAssignments();
  const saved = main || input ? [] : profile().channels[i].targets;
  const monitor = running ? activeGraph.monitor : routes().monitor;
  const title = main
    ? tr("outputForAll")
    : input
      ? tr("microphoneInput")
      : tr("outputName") + " · " + profile().channels[i].name;
  const focusSelector = main
    ? "#master-output"
    : anchor.id === "drawer-device"
      ? "#drawer-device"
      : `[data-slot="${profile().channels[i].slot}"] .source`;
  const menu = document.createElement("div");
  menu.id = "output-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", title);
  document.body.append(menu);
  outputAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");

  async function commit(selection) {
    closeOutputMenu();
    try {
      if (main) await setMasterOutput(selection[0]);
      else await setChannelDevice(i, selection);
    } catch (error) {
      notify(error);
    } finally {
      $(focusSelector)?.focus({ preventScroll: true });
    }
  }

  function row(
    symbol,
    label,
    checked,
    action,
    detail = "",
    role = "menuitemradio",
  ) {
    const b = document.createElement("button");
    b.type = "button";
    b.tabIndex = -1;
    b.setAttribute("role", role);
    if (role !== "menuitem") b.setAttribute("aria-checked", checked);
    b.innerHTML = `${icon(symbol, 16)}<span>${esc(label)}${detail ? `<small>${esc(detail)}</small>` : ""}</span>${checked ? icon("check", 16) : ""}`;
    b.onclick = action;
    menu.append(b);
    return b;
  }

  // Multi-output is opt-in. Edits stay local until Apply so multiple toggles
  // open the audio graph only once, and Escape discards the whole draft.
  function multiple() {
    const draft = new Set(
      (saved.length ? saved : state.targets[i]).filter((id) =>
        ids.includes(id),
      ),
    );
    menu.innerHTML = `<div class="output-heading">${tr("multipleOutputs")}</div>`;
    for (const id of ids) {
      const b = row(
        outputIcon(id),
        display(id),
        draft.has(id),
        () => {
          if (draft.delete(id)) b.lastElementChild.remove();
          else {
            draft.add(id);
            b.insertAdjacentHTML("beforeend", icon("check", 16));
          }
          b.setAttribute("aria-checked", draft.has(id));
          apply.disabled = !draft.size;
        },
        "",
        "menuitemcheckbox",
      );
    }
    const apply = row(
      "check",
      tr("apply"),
      false,
      () => commit([...draft]),
      "",
      "menuitem",
    );
    apply.id = "apply-outputs";
    apply.disabled = !draft.size;
    reveal();
  }

  function reveal() {
    placeOutputMenu(menu, anchor);
    const first =
      menu.querySelector("[aria-checked=true]") ||
      menu.querySelector("button:not(:disabled)");
    first?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: "nearest" });
  }
  menu.innerHTML = `<div class="output-heading">${esc(title)}</div>`;
  if (input) {
    row("mute", tr("deviceOff"), !routes().microphone, () => commit([]));
  } else if (!main) {
    const follow = row(
      "mixer",
      tr("followMaster"),
      !saved.length,
      () => commit([]),
      display(monitor) || tr("noOutput"),
    );
    follow.disabled = !monitor;
  }
  for (const id of ids) {
    const checked = main
      ? state.single === id
      : input
        ? routes().microphone === id
        : saved.length === 1 && saved[0] === id;
    let detail = "";
    if (main && state.mixed) {
      detail =
        profile()
          .channels.slice(0, mic())
          .filter((_, index) => state.targets[index].includes(id))
          .map((c) => c.name)
          .join(" · ") || tr("outputUnused");
    }
    row(
      input ? "mic" : outputIcon(id),
      display(id),
      checked,
      () => commit([id]),
      detail,
    );
  }
  if (!main && !input && (ids.length > 1 || saved.length > 1)) {
    const multi = row(
      "split",
      tr("multipleOutputs"),
      saved.length > 1,
      multiple,
      "",
      "menuitem",
    );
    multi.id = "multiple-outputs";
    if (saved.length <= 1) {
      multi.classList.add("expand");
      multi.insertAdjacentHTML("beforeend", icon("down", 14));
    }
  }
  menu.onkeydown = (event) => {
    const items = [...menu.querySelectorAll("button:not(:disabled)")];
    const index = items.indexOf(document.activeElement);
    const next = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: items.length - 1,
    };
    if (event.key === "Escape" || event.key === "Tab") {
      closeOutputMenu();
      anchor.focus({ preventScroll: true });
      if (event.key === "Tab") return;
    } else if (items.length && Object.hasOwn(next, event.key)) {
      const item = items[(next[event.key] + items.length) % items.length];
      item.focus({ preventScroll: true });
      item.scrollIntoView({ block: "nearest" });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  reveal();
}

function dismissOutputMenu(event) {
  if (
    outputAnchor &&
    !outputAnchor.contains(event.target) &&
    !event.target.closest("#output-menu")
  )
    closeOutputMenu();
}
document.addEventListener("pointerdown", dismissOutputMenu, true);
document.addEventListener("focusin", dismissOutputMenu);
document.addEventListener(
  "scroll",
  (e) => {
    if (outputAnchor && e.target.contains(outputAnchor)) closeOutputMenu();
  },
  true,
);
window.addEventListener("blur", closeOutputMenu);
window.addEventListener("resize", closeOutputMenu);
