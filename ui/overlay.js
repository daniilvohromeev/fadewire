"use strict";

// Only the main window owns profiles, IPC audio commands and shortcut state.
// The tool window receives display data and addresses channels by stable slot.
const mini = (() => {
  let bus,
    shown = false,
    autoId = "",
    suppressed = "",
    target = null,
    lastGame = null,
    nativeWatch = false,
    watching = false,
    watchVersion = 0,
    geometry = "",
    timer,
    serial = Promise.resolve(),
    revision = 0,
    stateRevision = 0,
    direct = false;
  const cfg = {
    enabled: true,
    layout: "console",
    scale: 100,
    transparent: 5,
    corner: 1,
    auto: 0,
    apps: [],
  };
  const layouts = ["rows", "console", "bar"],
    scales = [0, 85, 100, 125];
  try {
    const c = JSON.parse(localStorage.getItem("fadewire.mini"));
    if (
      c &&
      layouts.includes(c.layout) &&
      scales.includes(c.scale) &&
      typeof c.enabled === "boolean" &&
      [0, 1, 2, 3].includes(c.corner) &&
      [0, 1, 2].includes(c.auto) &&
      Number.isInteger(c.transparent) &&
      c.transparent >= 0 &&
      c.transparent <= 65 &&
      Array.isArray(c.apps) &&
      c.apps.every((n) => typeof n === "string")
    )
      Object.assign(cfg, c);
  } catch {}
  const tiny = () => cfg.scale === 0;
  function size() {
    const n = master() + 1,
      small = tiny(),
      stream = streaming();
    const [width, height] = small
      ? {
          rows: [226, 52 + 29 * Math.min(n, 9)],
          console: [
            Math.max(210, 24 + 34 * Math.min(n, 10)),
            stream ? 204 : 176,
          ],
          bar: [217, 84 + 32 * Math.min(6, Math.ceil((n - 1) / 2))],
        }[cfg.layout]
      : {
          rows: [423, 122 + 48 * Math.min(n, 8)],
          console: [
            Math.max(431, 30 + 84 * Math.min(n, 8)),
            stream ? 382 : 346,
          ],
          bar: [Math.max(660, 36 + 168 * Math.min(n, 5)), 136],
        }[cfg.layout];
    return {
      width,
      height,
      corner: cfg.corner,
      scale: cfg.scale || 100,
      origin: target?.origin ?? null,
      // Recompute physical placement after the game changes display mode
      // even when the new resolution has the same monitor origin.
      extent: target?.extent ?? null,
      automatic: !!autoId,
    };
  }
  function keyLabel() {
    const k = $("#mini-key");
    if (k) k.textContent = prettyKey(data.overlayKey) || tr("assignBinding");
  }
  function sync() {
    if (!shown || !bus) return;
    const rect = size();
    if (JSON.stringify(rect) !== geometry) place(rect);
    const root = document.documentElement;
    const snapshot = {
      kind: "state",
      revision: ++stateRevision,
      locale: language(),
      theme: root.dataset.theme,
      palette: root.dataset.palette,
      layout: cfg.layout,
      small: tiny(),
      transparent: cfg.transparent,
      stream: streaming(),
      running,
      busy,
      duck: !!mix().duck?.enabled,
      audition,
      mute: mix().mic_off,
      channels: [
        {
          slot: 0,
          name: tr("master"),
          symbol: "mixer",
          color: "var(--master, var(--text))",
        },
        ...profile().channels.map((c) => ({
          name: c.name,
          slot: c.slot,
          color: swatch(c.color),
          symbol: c.symbol,
        })),
      ].map((c, k) => ({
        ...c,
        quiet: streaming() && k > 0 && !sendEnabled(k - 1, 1),
        levels: mix().buses.map((b) =>
          Math.round(100 * (k ? b.levels[k - 1] : b.scale)),
        ),
        muted: mix().buses.map((b) => (k ? b.muted[k - 1] : !b.scale)),
      })),
    };
    // Control feedback is addressed to the tool window even when the main
    // WebView is in the tray. Meters stay on the lossy browser channel.
    if (direct && native?.event?.emitTo) {
      native.event
        .emitTo("mini", "mini-state", snapshot)
        .catch(() => bus.postMessage(snapshot));
    } else bus.postMessage(snapshot);
  }
  function meters(status) {
    if (shown)
      bus?.postMessage({
        kind: "peaks",
        peaks: status.peaks,
        masters: status.master_peaks,
        ducking: status.ducking,
      });
  }
  function place(panel, release = false) {
    geometry = JSON.stringify(panel);
    const id = ++revision;
    serial = serial.then(async () => {
      if (id !== revision) return;
      try {
        await invoke("overlay_window", { panel, release });
        if (panel && id === revision) sync();
      } catch (e) {
        if (id === revision) {
          shown = false;
          geometry = "";
          if (target) suppressed = target.id;
          paint();
          schedule();
          notify(e);
        }
      }
    });
    return serial;
  }
  function paint() {
    if ($("#mini-show")) {
      $("#mini-show").textContent = tr(shown ? "miniHide" : "miniShow");
      $("#mini-show").disabled = !cfg.enabled;
      $("#mini-settings .layout-value").textContent = cfg.enabled
        ? tr(
            { rows: "miniRows", console: "miniConsole", bar: "miniBar" }[
              cfg.layout
            ],
          )
        : tr("off");
    }
  }
  function show(auto = false) {
    shown = true;
    autoId = auto ? target.id : "";
    suppressed = "";
    paint();
    sync();
    schedule();
  }
  function hide(release = false) {
    suppressed = target?.id || "";
    shown = false;
    autoId = "";
    paint();
    schedule();
    return place(null, release);
  }
  function matches(t) {
    if (!t || !cfg.auto) return false;
    const name = t.name.toLowerCase();
    // The launcher and the actual match are separate Windows processes.
    return (
      cfg.auto === 1 ||
      cfg.apps.includes(name) ||
      (name === "league of legends.exe" &&
        cfg.apps.some((x) =>
          [
            "leagueclient.exe",
            "leagueclientux.exe",
            "leagueclientuxrender.exe",
          ].includes(x),
        ))
    );
  }
  function status() {
    const area = $("#mini-game");
    if (!area) return;
    const g = lastGame;
    area.hidden = !g;
    if (!g) return;
    area.querySelector("strong").textContent = g.name || tr("miniUnknownGame");
    area.querySelector("button").hidden = !g.properties;
    area.querySelector("p").textContent = tr(
      g.optimization_disabled
        ? "miniDisabledFSO"
        : g.exclusive
          ? "miniExclusive"
          : "miniCompatibility",
    );
  }
  function observe(t) {
    if (!cfg.enabled || (!cfg.auto && !shown)) return;
    target = t;
    if (t) {
      lastGame = t;
      status();
    }
    if (suppressed && suppressed !== t?.id) suppressed = "";
    if (autoId && (autoId !== t?.id || !matches(t))) {
      hide();
      suppressed = "";
    }
    if (!shown && matches(t) && suppressed !== t.id) show(true);
    else if (shown && JSON.stringify(size()) !== geometry) sync();
  }
  async function toggle() {
    if (!cfg.enabled) return notify(tr("miniDisabled"));
    if (shown) return hide();
    target = await invoke("overlay_target").catch(() => null);
    if (target) {
      lastGame = target;
      status();
    }
    if (cfg.enabled) show(false);
  }
  // Old/unsupported hosts use the timer. On Windows only the native watcher
  // polls, and only while auto-show is enabled or the overlay is open.
  function fallback(id) {
    if (id !== watchVersion || !watching) return;
    timer = setTimeout(async () => {
      const next = await invoke("overlay_target").catch(() => null);
      if (id === watchVersion) observe(next);
      fallback(id);
    }, 850);
  }
  function schedule() {
    const enabled = cfg.enabled && (!!cfg.auto || shown);
    if (watching === enabled) return;
    watching = enabled;
    if (!enabled) {
      // A paused watcher will miss the exit from the current match.
      // Keep the diagnostic, but start the next watch with a fresh target.
      target = null;
      suppressed = "";
    }
    clearTimeout(timer);
    const id = ++watchVersion;
    if (!nativeWatch) return fallback(id);
    invoke("watch_overlay", { enabled })
      .then((ok) => {
        if (!ok) fallback(id);
      })
      .catch(() => fallback(id));
  }
  function change() {
    storePreference("mini", JSON.stringify(cfg));
    if (!cfg.enabled) hide(true);
    else if (autoId && !matches(target)) hide();
    else if (!shown && matches(target) && suppressed !== target.id) show(true);
    else sync();
    paint();
    schedule();
  }
  function command({ data: a }) {
    if (!shown || !a) return;
    if (a.kind === "ready") {
      direct = a.value === true;
      return sync();
    }
    if (a.kind === "hide") return hide();
    if (busy || switching || skeleton) return sync();
    if (a.kind === "listen") return toggleAudition();
    if (a.kind === "mic") return shortcut(0);
    if (a.kind === "duck") return enableDuck(!duckOptions().enabled);
    const side = a.side;
    if (side !== 0 && !(side === 1 && streaming())) return sync();
    const i =
      a.slot === 0
        ? master()
        : profile().channels.findIndex((c) => c.slot === a.slot);
    if (i < 0) return sync();
    if (a.kind === "level" && Number.isFinite(a.value))
      moveFader(side, i, a.value / 100);
    if (a.kind === "send") {
      if (i === master()) toggleBus(side);
      else toggleSend(side, i);
      showLevels();
      update();
    }
  }
  async function start() {
    bus = new BroadcastChannel("fadewire-mini");
    bus.onmessage = command;
    new MutationObserver(sync).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-palette", "lang"],
    });
    try {
      await native.event.listen("overlay-foreground", ({ payload }) =>
        observe(payload),
      );
      nativeWatch = true;
    } catch {
      /* The browser timer can still detect foreground changes. */
    }
    schedule();
  }
  function sample(type, k = 1) {
    const rect = (x, y, w, h, cls) =>
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" class="${cls}"/>`;
    if (type === "bar" && k === 0.53) {
      return `<svg class="app-sample" viewBox="0 0 124 54" aria-hidden="true">${rect(30, 8, 64, 38, "surface")}${rect(35, 12, 10, 3, "ink")}${rect(70, 12, 17, 3, "tone")}${[0, 1, 2, 3].map((i) => rect(36 + (i % 2) * 28, 22 + Math.floor(i / 2) * 10, 13, 4, "ink") + rect(52 + (i % 2) * 28, 22 + Math.floor(i / 2) * 10, 6, 4, "tone")).join("")}</svg>`;
    }
    const vertical = type === "console",
      wide = type === "bar";
    let art =
      rect(0, 0, 100, 51, "surface") +
      rect(6, 5, 21, 3, "ink") +
      rect(78, 5, 15, 3, "tone");
    [0.76, 0.44, 0.64, 0.32, 0.85].forEach((v, i) => {
      if (vertical || wide) {
        const x = 12 + i * 19;
        if (wide)
          art +=
            rect(x - 6, 16, 9, 5, "ink") +
            rect(x - 6, 28, 14, 2, "base") +
            rect(x - 6, 28, 14 * v, 2, "tone");
        else
          art +=
            rect(x, 14, 2, 24, "base") +
            rect(x, 38 - v * 24, 2, v * 24, "tone") +
            rect(x - 3, 36 - v * 24, 8, 4, "ink");
        art += rect(x - 3, 42, 8, 4, "tone");
      } else {
        const y = 13 + i * 7;
        art +=
          rect(6, y, 15, 3, "ink") +
          rect(26, y, 52, 2, "base") +
          rect(26, y, 52 * v, 2, "tone") +
          rect(85, y, 8, 4, "tone");
      }
    });
    return `<svg class="app-sample" viewBox="0 0 124 54" aria-hidden="true"><g transform="translate(62 27) scale(${k} ${wide ? k * 0.6 : k}) translate(-50 -25.5)">${art}</g></svg>`;
  }
  function cards(group, values, labels, choice) {
    return `<div class="app-options" role="radiogroup" aria-label="${tr(group)}">${values.map((v, i) => `<label><input type="radio" name="${group}" value="${v}" ${choice === v ? "checked" : ""}>${group === "miniLayout" ? sample(v) : sample(cfg.layout, [0.53, 0.7, 0.85, 1][i])}<span>${labels[i]}</span></label>`).join("")}</div>`;
  }
  function settings() {
    return `<details id="mini-settings"><summary>${tr("miniTitle")} <span class="layout-value"></span></summary>
    <div class="mini-line"><label><input type="checkbox" class="toggle" id="mini-enabled" ${cfg.enabled ? "checked" : ""}>${tr("miniEnable")}</label><button id="mini-show"></button></div>
    <div class="mini-line">${tr("miniKey")}<button id="mini-key"></button></div>
    <div class="app-layout">${tr("miniLayout")}${cards("miniLayout", layouts, [tr("miniRows"), tr("miniConsole"), tr("miniBar")], cfg.layout)}</div>
    <div class="app-layout">${tr("miniSize")}${cards("miniSize", scales, [tr("miniTiny"), "85%", "100%", "125%"], cfg.scale)}</div>
    <label class="fx-adjust">${tr("miniOpacity")}<input type="range" min="0" max="65" step="5" value="${cfg.transparent}" id="mini-opacity"><output>${cfg.transparent}%</output></label>
    <label class="field">${tr("miniPosition")}<select id="mini-position">${options([tr("miniTL"), tr("miniTR"), tr("miniBL"), tr("miniBR")], cfg.corner)}</select></label>
    <label class="field">${tr("miniAuto")}<select id="mini-auto">${options([tr("off"), tr("miniEvery"), tr("miniOnly")], cfg.auto)}</select></label>
    <div id="mini-filter"><div class="mini-line"><input id="mini-name" type="text" list="mini-names" maxlength="160" placeholder="${tr("miniApp")}" aria-label="${tr("miniApp")}"><button id="mini-add">${tr("miniAdd")}</button></div>
    <datalist id="mini-names">${(devices.programs || []).map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist><div id="mini-list"></div></div>
    <div id="mini-game" hidden>
      <div class="mini-line"><strong></strong><button id="mini-properties">${tr("miniProperties")}</button></div>
      <p class="hint"></p>
    </div>
    <p class="hint">${tr("miniNote")}</p></details>`;
  }
  function bind() {
    paint();
    keyLabel();
    $("#mini-enabled").onchange = (e) => {
      cfg.enabled = e.target.checked;
      change();
    };
    $("#mini-show").onclick = toggle;
    status();
    $("#mini-properties").onclick = async (e) => {
      const button = e.currentTarget;
      if (!lastGame?.properties) return;
      button.disabled = true;
      try {
        await invoke("overlay_properties", { id: lastGame.id });
      } catch (e) {
        notify(e);
      } finally {
        button.disabled = false;
      }
    };
    $("#mini-key").onclick = () => {
      showPage("keys");
      $("#find-key").value = "";
      $("#assigned").checked = false;
      $("#find-key").oninput();
      const b = $('[data-keymap="' + (8 + maps.length) + '"]');
      b.scrollIntoView({ block: "center" });
      b.click();
    };
    for (const input of $$('[name="miniLayout"]'))
      input.onchange = () => {
        cfg.layout = input.value;
        $$('[name="miniSize"]').forEach(
          (x, i) =>
            (x.nextElementSibling.outerHTML = sample(
              cfg.layout,
              [0.53, 0.7, 0.85, 1][i],
            )),
        );
        change();
      };
    for (const input of $$('[name="miniSize"]'))
      input.onchange = () => {
        cfg.scale = +input.value;
        change();
      };
    $("#mini-position").onchange = (e) => {
      cfg.corner = +e.target.value;
      change();
    };
    $("#mini-opacity").oninput = (e) => {
      cfg.transparent = +e.target.value;
      e.target.nextElementSibling.textContent = cfg.transparent + "%";
      change();
    };
    const list = () => {
      $("#mini-filter").hidden = cfg.auto !== 2;
      $("#mini-list").innerHTML = cfg.apps
        .map(
          (n, i) =>
            `<button data-remove="${i}" title="${tr("miniRemove")}">${esc(n)}${icon("close", 14)}</button>`,
        )
        .join("");
    };
    $("#mini-auto").onchange = (e) => {
      cfg.auto = +e.target.value;
      list();
      change();
    };
    $("#mini-list").onclick = (e) => {
      const b = e.target.closest("[data-remove]");
      if (!b) return;
      cfg.apps.splice(+b.dataset.remove, 1);
      list();
      change();
    };
    $("#mini-add").onclick = () => {
      let v = $("#mini-name").value.trim().toLowerCase().split(/[\\/]/).at(-1);
      if (!v) return;
      if (!v.endsWith(".exe")) v += ".exe";
      if (!cfg.apps.includes(v)) cfg.apps.push(v);
      $("#mini-name").value = "";
      list();
      change();
    };
    $("#mini-name").onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        $("#mini-add").click();
      }
    };
    list();
  }
  return {
    start,
    settings,
    bind,
    sync,
    toggle,
    keyLabel,
    meters,
    get visible() {
      return shown;
    },
  };
})();
