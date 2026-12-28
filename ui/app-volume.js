"use strict";

const appVolume = (() => {
  const layouts = ["tiles", "rows", "popup"];
  let layout = preference("appLayout", layouts, "tiles");
  document.documentElement.dataset.apps = layout;
  const titles = () => [tr("appTiles"), tr("appRows"), tr("appPopup")];
  const hints = () => [tr("appTileHint"), tr("appRowHint"), tr("appPopupHint")];

  // Same silhouettes as the real controls, without live audio or sample app names.
  function miniature(type) {
    const move =
      '<path d="M0 0h.2M3 0h.2M0 3h.2M3 3h.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>';
    const rect = (x, y, w, h, cls = "ink", r = 2) =>
      `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/>`;
    const knob = (x, y) => `<circle cx="${x}" cy="${y}" r="3" class="tone"/>`;
    const rail = (x, y, w, f) =>
      rect(x, y, w, 2, "base") + rect(x, y, w * f, 2, "tone");
    let art = "";
    if (type === "tiles") {
      for (const [x, y, f] of [
        [1, 1, 0.75],
        [64, 1, 0.43],
        [1, 27, 0.56],
        [64, 27, 0.84],
      ]) {
        art +=
          rect(x, y, 59, 23, "surface", 4) +
          `<g transform="translate(${x + 6} ${y + 7})">${move}</g>` +
          rect(x + 13, y + 7, 22, 4) +
          rect(x + 42, y + 7, 11, 4, "tone") +
          rail(x + 6, y + 16, 47, f);
      }
    } else if (type === "rows") {
      for (const [y, f] of [
        [1, 0.8],
        [18, 0.45],
        [35, 0.64],
      ]) {
        art +=
          rect(1, y, 122, 15, "surface", 4) +
          `<g transform="translate(7 ${y + 6})">${move}</g>` +
          rect(15, y + 6, 30, 4) +
          rail(52, y + 7, 43, f) +
          knob(52 + 43 * f, y + 8) +
          rect(103, y + 6, 13, 4, "tone");
      }
    } else {
      art =
        rect(1, 35, 57, 15, "surface", 4) +
        rect(7, 41, 26, 4) +
        rect(39, 41, 13, 4, "tone") +
        rect(62, 35, 61, 15, "selection", 4) +
        rect(69, 41, 28, 4) +
        rect(104, 41, 12, 4, "tone") +
        rect(30, 1, 93, 27, "float", 5) +
        '<path d="M86 27l5 5 5-5" class="float"/>' +
        rect(38, 7, 30, 4) +
        rect(101, 7, 14, 4, "tone") +
        rail(38, 18, 77, 0.61) +
        knob(85, 19);
    }
    return `<svg aria-hidden="true" class="app-sample" viewBox="0 0 124 51">${art}</svg>`;
  }
  function settings() {
    return `<details id="app-settings" class="app-layout"><summary id="app-layout-label"><span id="app-layout-title">${tr("appLayout")}</span> <span class="layout-value">${titles()[layouts.indexOf(layout)]}</span></summary>
      <div class="app-options" role="radiogroup" aria-labelledby="app-layout-title" aria-describedby="app-layout-hint">${layouts
        .map(
          (type, i) => `<label>
      <input type="radio" name="app-layout" value="${type}" ${layout === type ? "checked" : ""}>
      ${miniature(type)}<span>${titles()[i]}</span></label>`,
        )
        .join("")}</div>
      <p class="hint" id="app-layout-hint" aria-live="polite">${hints()[layouts.indexOf(layout)]}</p></details>`;
  }
  function bindSettings() {
    for (const input of $$('input[name="app-layout"]'))
      input.onchange = () => {
        if (!input.checked) return;
        layout = input.value;
        storePreference("appLayout", layout);
        document.documentElement.dataset.apps = layout;
        $("#app-settings .layout-value").textContent =
          titles()[layouts.indexOf(layout)];
        $("#app-layout-hint").textContent = hints()[layouts.indexOf(layout)];
        close();
        renderTiles();
      };
  }

  const pending = new Map();
  let refreshTimer;
  let panel = null;
  const controls = new WeakMap();
  const idOf = (app) => JSON.stringify([app.endpoint, appKey(app)]);
  const eligible = (app, i) =>
    i >= 0 &&
    !app.pending &&
    !app.app_id?.startsWith("pid-") &&
    app.endpoint === endpoint(profile().channels[i].slot) &&
    Number.isFinite(app.volume);
  function range(name) {
    return `<input class="amplitude" type="range" min="0" max="100" step="1" aria-label="${tr("appLevel")} ${name}">`;
  }
  const speaker = '<button type="button" class="speaker"></button>';
  function wrap(tile, name, app, i) {
    if (!eligible(app, i)) return tile;
    const pct = '<button type="button" class="percent"></button>';
    return `<div class="vol">${tile}${layout === "rows" ? range(name) + '<span class="percent"></span>' + speaker : layout === "tiles" ? pct + range(name) : pct}</div>`;
  }
  function paint(node, state, name) {
    const { volume, muted } = state;
    const stamp = volume + ":" + muted;
    if (node.dataset.level === stamp) return;
    node.dataset.level = stamp;
    node.classList.toggle("muted", muted);
    node.style.setProperty("--value", volume + "%");
    const slider = node.querySelector(".amplitude"),
      sound = node.querySelector(".speaker"),
      pct = node.querySelector(".percent");
    if (slider) slider.value = volume;
    const label = (muted ? tr("appUnmute") : tr("appMute")) + " " + name;
    if (sound) {
      sound.innerHTML = icon(muted || !volume ? "mute" : "master", 15);
      sound.title = label;
      sound.setAttribute("aria-label", label);
    }
    if (pct) {
      pct.innerHTML =
        muted && !sound ? icon("mute", 14) : volume + "<small>%</small>";
      if (pct.tagName === "BUTTON") {
        pct.title = layout === "popup" ? tr("appLevel") + " " + name : label;
        pct.setAttribute("aria-label", pct.title + " " + volume + "%");
      }
    }
  }
  function sync(node, app) {
    if (!node || !controls.has(node)) return;
    const c = controls.get(node);
    c.app = app;
    c.state = pending.get(c.key)?.state ?? app;
    paint(node, c.state, c.name);
    if (panel?.owner === node) paint(panel.el, c.state, c.name);
  }

  // At most one Windows write in flight per app/endpoint. Intermediate
  // wheel and drag events collapse into the latest requested values.
  async function flush(job) {
    const { app, key } = job;
    const patch = job.patch;
    job.patch = null;
    try {
      await invoke("set_app_volume", {
        appId: appKey(app),
        endpoint: app.endpoint,
        ...patch,
      });
      job.success = true;
    } catch (error) {
      job.success = false;
      job.patch = null;
      notify(error);
    }
    if (job.patch) {
      setTimeout(() => flush(job), 45);
      return;
    }
    pending.delete(key);
    for (const a of apps)
      if (idOf(a) === key && job.success) {
        a.volume = job.state.volume;
        a.muted = job.state.muted;
      }
    // A drag can send many updates. Re-read all sessions once it settles.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refreshApps(), 170);
  }
  function edit(node, volume) {
    const c = controls.get(node);
    if (
      !c ||
      busy ||
      dragging ||
      pendingMoves.has(appKey(c.app)) ||
      !node.isConnected
    )
      return;
    const { app, key } = c;
    const patch =
      volume == null
        ? { muted: !c.state.muted }
        : { volume: clamp(Math.round(volume), 0, 100), muted: false };
    let job = pending.get(key);
    if (!job) {
      job = { app, key, state: c.state };
      pending.set(key, job);
      setTimeout(() => flush(job), 35);
    }
    job.state = { ...job.state, ...patch };
    job.patch = { ...job.patch, ...patch };
    sync(node, app);
  }
  function bindControls(el, node) {
    const slider = el.querySelector(".amplitude");
    if (slider) {
      slider.oninput = () => edit(node, slider.valueAsNumber);
      slider.ondblclick = () => edit(node, 100);
    }
    const mute = el.querySelector(".speaker");
    if (mute) mute.onclick = () => edit(node);
    el.addEventListener(
      "wheel",
      (e) => {
        if (!e.deltaY || e.ctrlKey || e.shiftKey || dragging) return;
        e.preventDefault();
        edit(node, controls.get(node).state.volume - 2 * Math.sign(e.deltaY));
      },
      { passive: false },
    );
  }
  function close(focus = false) {
    if (!panel) return;
    const { el, owner } = panel;
    panel = null;
    el.remove();
    owner.classList.remove("open");
    if (focus) owner.querySelector(".tile").focus({ preventScroll: true });
  }
  function open(node, keyboard = false) {
    if (panel?.owner === node) return close();
    close();
    const c = controls.get(node);
    if (!c || !node.isConnected || busy || dragging) return;
    const el = document.createElement("div");
    el.className = "level-panel";
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", tr("appLevel") + " " + c.name);
    el.innerHTML =
      speaker +
      "<span>" +
      esc(c.name) +
      '</span><strong class="percent"></strong><button type="button" class="x" aria-label="' +
      tr("close") +
      '">' +
      icon("close", 14) +
      "</button>" +
      range(esc(c.name));
    const r = node.getBoundingClientRect();
    el.style.setProperty(
      "--accent",
      getComputedStyle(node).getPropertyValue("--accent"),
    );
    panel = { el, owner: node };
    document.body.append(el);
    node.classList.add("open");
    paint(el, c.state, c.name);
    bindControls(el, node);
    el.querySelector(".x").onclick = () => close(true);
    const x = clamp(
      r.left + r.width / 2 - el.offsetWidth / 2,
      8,
      innerWidth - el.offsetWidth - 8,
    );
    el.style.left = x + "px";
    el.style.top = r.top - el.offsetHeight - 10 + "px";
    el.style.setProperty(
      "--tip",
      clamp(r.left + r.width / 2 - x - 5, 10, el.offsetWidth - 20) + "px",
    );
    if (keyboard) el.querySelector("input").focus({ preventScroll: true });
  }
  function bind(tile, app) {
    const node = tile.closest(".vol");
    if (!node) return;
    const c = { app, name: tile.textContent.trim(), key: idOf(app) };
    tile.title = c.name;
    controls.set(node, c);
    bindControls(node, node);
    sync(node, app);
    if (layout === "tiles")
      node.querySelector(".percent").onclick = () => edit(node);
    if (layout === "popup") {
      node.querySelector(".percent").onclick = (e) => open(node, !e.detail);
      tile.onclick = (e) => {
        if (!e.detail) open(node, true);
      };
    }
  }
  function tileClick(tile) {
    if (layout === "popup" && tile.closest(".vol")) open(tile.closest(".vol"));
  }
  function dismiss(e) {
    if (
      panel &&
      !panel.el.contains(e.target) &&
      !panel.owner.contains(e.target)
    )
      close();
  }
  document.addEventListener("pointerdown", dismiss, true);
  document.addEventListener("focusin", dismiss);
  document.addEventListener(
    "keydown",
    (e) => {
      if (panel && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
    },
    true,
  );
  document.addEventListener(
    "scroll",
    (e) => {
      if (panel && e.target.contains(panel.owner)) close();
    },
    true,
  );
  window.addEventListener("resize", () => close());
  window.addEventListener("blur", () => close());
  return {
    settings,
    bindSettings,
    wrap,
    bind,
    close,
    sync,
    tileClick,
    eligible,
    get layout() {
      return layout;
    },
  };
})();
