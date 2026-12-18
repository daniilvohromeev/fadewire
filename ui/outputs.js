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
  return `<button class="source${separate ? " separate" : ""}" aria-label="${label}" title="${title}">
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

function closeOutputMenu() {
  $("#output-menu")?.remove();
  $("#master-output")?.setAttribute("aria-expanded", "false");
}

function toggleOutputMenu() {
  const anchor = $("#master-output");
  if ($("#output-menu")) return closeOutputMenu();
  if (busy || skeleton) return;
  const ids = personalOutputs();
  if (!ids.length) return notify(tr("noDevicesConnected"));
  const state = outputAssignments();
  const menu = document.createElement("div");
  menu.id = "output-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", tr("outputForAll"));
  menu.innerHTML =
    `<div class="output-heading">${tr("outputForAll")}</div>` +
    ids
      .map((id) => {
        const current = state.single === id;
        const usedBy = names
          .slice(0, mic())
          .filter((_, i) => state.targets[i].includes(id));
        return `<button type="button" role="menuitemradio" aria-checked="${current}" tabindex="-1">
        ${icon(outputIcon(id), 16)}<span>${esc(display(id))}
        ${state.mixed ? `<small>${usedBy.join(" · ") || tr("outputUnused")}</small>` : ""}</span>
        ${current ? icon("check", 16) : ""}</button>`;
      })
      .join("");
  document.body.append(menu);
  anchor.setAttribute("aria-expanded", "true");
  const rect = anchor.getBoundingClientRect();
  menu.style.left =
    Math.max(6, Math.min(rect.left, innerWidth - menu.offsetWidth - 6)) + "px";
  menu.style.top = rect.bottom + 6 + "px";
  menu.style.maxHeight = innerHeight - rect.bottom - 14 + "px";
  const items = [...menu.querySelectorAll("button")];
  const focusItem = (index) =>
    items[(index + items.length) % items.length].focus({ preventScroll: true });
  items.forEach((item, index) => {
    item.onclick = async () => {
      closeOutputMenu();
      try {
        await setMasterOutput(ids[index]);
      } catch (error) {
        notify(error);
      } finally {
        $("#master-output")?.focus({ preventScroll: true });
      }
    };
  });
  menu.onkeydown = (event) => {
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
    } else if (Object.hasOwn(next, event.key)) {
      focusItem(next[event.key]);
      document.activeElement.scrollIntoView({ block: "nearest" });
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  focusItem(Math.max(0, ids.indexOf(state.single)));
  document.activeElement.scrollIntoView({ block: "nearest" });
}

function dismissOutputMenu(event) {
  if (
    $("#output-menu") &&
    !event.target.closest("#master-output, #output-menu")
  )
    closeOutputMenu();
}
document.addEventListener("pointerdown", dismissOutputMenu, true);
document.addEventListener("focusin", dismissOutputMenu);
window.addEventListener("blur", closeOutputMenu);
window.addEventListener("resize", closeOutputMenu);
