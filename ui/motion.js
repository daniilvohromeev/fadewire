"use strict";
/* Preserve the native Fadewire motion vocabulary. A single moving top
   border travels to the active channel. Geometry re-targets with velocity.
   Measurements and input data themselves are never spring-smoothed. */
const mixerMotion = (() => {
  const desktopRoot = document.documentElement;
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  const reduced = () =>
    media.matches || desktopRoot.classList.contains("reduce-motion");
  const jobs = new Map(),
    ease = "cubic-bezier(.23,1,.32,1)";
  const step = (v, w, a) => v + (w - v) * a;
  const smooth = (t) => clamp(t, 0, 1) ** 2 * (3 - 2 * clamp(t, 0, 1));
  const rgb = (v) => {
    v = v.trim();
    if (/^#[\da-f]{3}$/i.test(v))
      return v
        .slice(1)
        .split("")
        .map((n) => parseInt(n + n, 16));
    if (/^#[\da-f]{6}/i.test(v))
      return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
    const parts = (v.match(/\d+(?:\.\d+)?/g) || []).slice(0, 3).map(Number);
    return parts.length === 3 ? parts : [115, 170, 255];
  };
  const clock = () => performance.now();
  let raf = 0;
  function queue() {
    if (!raf) raf = requestAnimationFrame(advance);
  }
  let direct = false,
    lastStrip = null,
    lastSlot = null,
    priorPane = "",
    suspended = true;
  const customAnimations = new Set();
  const low = () => reduced() || direct || suspended || document.hidden;
  function cancel(key, finish = false) {
    const item = jobs.get(key);
    if (!item) return;
    jobs.delete(key);
    if (finish) {
      item.apply(item.goal, true);
      item.done?.();
    }
  }
  function move(key, start, goal, apply, rate = 24, damping = 0.92, done) {
    if (low()) {
      cancel(key);
      apply(goal, true);
      done?.();
      return;
    }
    const previous = jobs.get(key);
    const item = {
      goal: [...goal],
      v: previous?.v || Array(goal.length).fill(0),
      x: previous?.x || [...start],
      start: clock(),
      last: previous?.last ?? clock(),
      w: rate,
      z: damping,
      apply,
      done,
    };
    item.tolerance = Math.max(
      0.0007,
      Math.min(
        0.1,
        Math.max(...item.goal.map((x, j) => Math.abs(x - item.x[j]))) * 0.00057,
      ),
    );
    jobs.set(key, item);
    apply(item.x, false);
    queue();
  }
  function advance(t) {
    raf = 0;
    if (compactUntil !== -1 && (t >= compactUntil || reduced()))
      releaseWidths();
    for (const [key, item] of jobs) {
      const { w, z, x, v, goal } = item,
        dt = clamp((t - item.last) / 1000, 0, 0.25);
      item.last = t;
      const c = z * w,
        f = w * Math.sqrt(1 - z * z),
        E = Math.exp(-c * dt),
        U = Math.cos(f * dt),
        D = f ? Math.sin(f * dt) / f : dt;
      let err = 0;
      for (let i = 0; i < x.length; i++) {
        const displacement = x[i] - goal[i],
          before = v[i];
        x[i] = goal[i] + E * ((U + c * D) * displacement + D * before);
        v[i] = E * ((U - c * D) * before - w * w * D * displacement);
        err = Math.max(err, Math.abs(x[i] - goal[i]) + Math.abs(v[i] / w));
      }
      const finish = reduced() || err < item.tolerance || t - item.start >= 610;
      if (finish) {
        jobs.delete(key);
        item.apply(goal, true);
        item.done?.();
      } else item.apply(x, false);
    }
    if (jobs.size || compactUntil !== -1) queue();
  }
  function animate(el, frames, duration = 167, delay = 0, kind = "") {
    if (!el || low()) return;
    if (kind)
      for (const anim of el.getAnimations())
        if (anim.id === kind) anim.cancel();
    const a = el.animate(frames, {
      duration,
      easing: ease,
      delay,
      fill: "backwards",
      id: kind,
    });
    customAnimations.add(a);
    a.oncancel = a.onfinish = () => customAnimations.delete(a);
  }
  const marker = document.createElement("div");
  marker.id = "travelling-stripe";
  marker.setAttribute("aria-hidden", "true");
  marker.hidden = true;
  document.body.append(marker);
  function clearMark() {
    marker.hidden = true;
    desktopRoot.removeAttribute("data-mark-travel");
  }
  function focus() {
    const selected = $(".channel.selected");
    const slot = selected?.dataset.slot;
    const rows = $(".desk").classList.contains("rows");
    if (
      !selected ||
      !lastStrip?.isConnected ||
      !lastSlot ||
      slot === lastSlot ||
      low() ||
      rows
    ) {
      if (!selected || !lastStrip?.isConnected || rows || low()) {
        cancel("selection");
        clearMark();
      }
      lastStrip = selected;
      lastSlot = slot;
      return;
    }
    const a = lastStrip.getBoundingClientRect(),
      b = selected.getBoundingClientRect();
    const parent = $(".bank").getBoundingClientRect();
    const edge = $(".strip.master").getBoundingClientRect().right;
    const before = getComputedStyle(lastStrip).getPropertyValue("--accent"),
      after = getComputedStyle(selected).getPropertyValue("--accent");
    const from = rgb(before),
      to = rgb(after);
    lastStrip = selected;
    lastSlot = slot;
    if (
      !a.width ||
      !b.width ||
      b.left < Math.max(parent.left, edge) - 1 ||
      b.right > parent.right + 1
    ) {
      cancel("selection");
      clearMark();
      return;
    }
    marker.hidden = false;
    desktopRoot.dataset.markTravel = "true";
    move(
      "selection",
      [a.left + 1, a.width - 1, ...from],
      [b.left + 1, b.width - 1, ...to],
      ([x, w, r, g, blue]) => {
        marker.style.cssText = `top:${b.top}px;left:0;width:${w}px;transform:translate3d(${x}px,0,0);background:rgb(${r},${g},${blue})`;
      },
      26,
      0.9,
      clearMark,
    );
  }
  let compactUntil = -1;
  function releaseWidths() {
    if (compactUntil === -1) return;
    compactUntil = -1;
    const bank = $(".bank");
    if (!bank) return;
    bank.removeAttribute("data-room-return");
    if (bank.isConnected) fitColumns(bank);
  }
  function beforePanelRemoval() {
    if (
      !low() &&
      !narrowDrawer.matches &&
      desktopRoot.dataset.board === "1" &&
      !preferRows
    ) {
      const bank = $(".bank");
      bank.setAttribute("data-room-return", "true");
      // Hold the 184 px minimum through the resize. Releasing it while
      // the inspector is still wide drops the last strip for one frame.
      compactUntil = clock() + 370;
      queue();
    }
  }
  function panel() {
    const type = padsOpen
      ? soundboard.layout === "side"
        ? "pads"
        : ""
      : channelOpen
        ? "equalizer"
        : "";
    const old = priorPane;
    priorPane = type;
    const holder = $(".drawer-slot");
    if (old === "pads" && type !== "pads") beforePanelRemoval();
    if (type === "pads" && compactUntil !== -1) {
      const bank = $(".bank");
      if (bank) bank.removeAttribute("data-room-return");
      compactUntil = -1;
    }
    if (
      type &&
      old &&
      type !== old &&
      !low() &&
      $(".desk").classList.contains("drawer-open")
    ) {
      if (!narrowDrawer.matches) holder.dataset.exchange = "true";
      // The shared backing remains opaque. Only the entering content
      // is animated; the existing width transition moves the desk.
      queueMicrotask(() => {
        const el = type === "pads" ? $("#sd") : $(".editor .graph");
        if (el && el.isConnected)
          animate(
            el,
            [
              { opacity: 0.82, translate: "0 3px" },
              { opacity: 1, translate: "0 0" },
            ],
            162,
            0,
            "panel-swap",
          );
      });
    } else if (!type || !old) holder.removeAttribute("data-exchange");
  }
  function closing() {
    if (priorPane === "pads") beforePanelRemoval();
    priorPane = "";
    $(".drawer-slot")?.removeAttribute("data-exchange");
  }
  // The browser range always owns the level and the pointer. The
  // second handle gets light pressure only for a linked pair.
  let related;
  function releaseLinked() {
    related?.removeAttribute("data-linked");
    related = null;
  }
  function grab(event) {
    const lane = event.target.closest(".lane");
    const strip = lane?.closest(".channel");
    if (
      !strip ||
      low() ||
      !event.target.matches(".fader input") ||
      !profile().linked[+strip.dataset.index]
    )
      return;
    releaseLinked();
    related = strip.querySelector(
      lane.dataset.bus === "0" ? ".broadcast .fader" : ".personal .fader",
    );
    if (related) related.dataset.linked = "true";
  }
  /* Menus are geometrically anchored to the source selector. A retiring
    menu relinquishes focus and hit-testing on the same input frame. */
  let departing = null,
    retainedAnchor = null;
  function menu(el, anchor, open) {
    if (!el) return;
    const frame = anchor?.getBoundingClientRect();
    let origin = "50% 0%",
      shift = -5;
    if (frame) {
      const offset = clamp(
        frame.left + frame.width / 2 - parseFloat(el.style.left),
        10,
        el.offsetWidth - 10,
      );
      const above = parseFloat(el.style.top) < frame.top - 3;
      origin = offset + "px " + (above ? "100%" : "0%");
      shift = above ? 5 : -5;
    }
    const apply = ([u]) => {
      const a = clamp(u, 0, 1);
      const k = 0.947 + 0.053 * a;
      el.style.transformOrigin = origin;
      el.style.transform = `translate3d(0,${(1 - a) * shift}px,0) scale(${k})`;
      el.style.opacity = String(a);
    };
    if (open) {
      if (departing) {
        if (retainedAnchor !== anchor) cancel("menu");
        departing.remove();
        departing = null;
      }
      retainedAnchor = anchor;
      move("menu", [0], [1], apply, 29, 0.94, () => {
        if (el.isConnected) {
          el.style.removeProperty("transform");
          el.style.removeProperty("opacity");
        }
      });
    } else {
      departing = el;
      el.removeAttribute("id");
      el.classList.add("retiring-output");
      el.inert = true;
      el.setAttribute("aria-hidden", "true");
      el.style.pointerEvents = "none";
      for (const node of el.querySelectorAll("[id]"))
        node.removeAttribute("id");
      move("menu", [1], [0], apply, 36, 0.94, () => {
        el.remove();
        if (departing === el) departing = null;
      });
    }
  }
  let lastPlayer = null,
    previousWave = null;
  function playing(token) {
    const area = $("#sd .sd-progress"),
      pad = $("#sd .sd-pad.selected,#sd .sd-row.selected");
    if (!area || token === lastPlayer) return;
    lastPlayer = token;
    const wraps = Array.from(area.querySelectorAll(".sd-wave"), (n) =>
      Array.from(n.querySelectorAll("rect")),
    );
    if (!wraps[0]?.length) return;
    const samples = wraps[0].map((r) => +r.getAttribute("height"));
    const last = previousWave?.length === samples.length ? previousWave : null;
    previousWave = samples.slice();
    cancel("sound");
    if (low()) return;
    if (pad) {
      const art = pad.querySelector(".sd-wave");
      if (art)
        animate(
          art,
          [
            { scale: "1 1" },
            { scale: "1 .52", offset: 0.27 },
            { scale: "1 1" },
          ],
          214,
          0,
          "strike",
        );
    }
    const a = area.getBoundingClientRect(),
      r = pad?.getBoundingClientRect();
    const origin =
      r && a.width
        ? clamp((r.x + r.width * 0.5 - a.x) / a.width, 0.07, 0.93)
        : 0.4;
    move(
      "sound",
      [0],
      [1],
      ([p], done) => {
        if (!area.isConnected) {
          cancel("sound");
          return;
        }
        for (let j = 0; j < samples.length; j++) {
          const u = j / (samples.length - 1);
          const t = done ? 1 : smooth((p - 0.28 * Math.abs(u - origin)) / 0.69);
          const h =
            step(last ? last[j] : 1, samples[j], t) *
            (1 - 0.24 * Math.sin(t * Math.PI));
          previousWave[j] = h;
          for (const group of wraps) {
            group[j].setAttribute("height", h.toFixed(2));
            group[j].setAttribute("y", ((30 - h) / 2).toFixed(2));
          }
        }
      },
      25,
      0.93,
    );
  }
  function prefs(key, prior) {
    const next = $("#prefs-" + key),
      owner = $("#preferences");
    if (!next || !owner?.open || !prior || key === prior || low()) return;
    animate(
      next,
      [
        { opacity: 0.52, translate: "0 3px" },
        { opacity: 1, translate: "0 0" },
      ],
      155,
      0,
      "preference",
    );
  }
  function collapse(el, open) {
    if (!el) return;
    el.hidden = false;
    el.inert = !open;
    el.style.transformOrigin = "0 0";
    move(
      "effects",
      [open ? 0 : 1],
      [open ? 1 : 0],
      ([p]) => {
        const u = clamp(p, 0, 1);
        el.style.clipPath = `inset(0 0 ${(1 - u) * 100}% 0)`;
        el.style.opacity = String(smooth((u - 0.04) / 0.96));
        el.style.transform = `translateY(${(u - 1) * 5}px)`;
      },
      open ? 25 : 34,
      0.97,
      () => {
        el.hidden = !open;
        el.inert = false;
        for (const k of ["clip-path", "opacity", "transform"])
          el.style.removeProperty(k);
      },
    );
  }
  function bindDialogs() {
    let source;
    document.addEventListener(
      "pointerdown",
      (e) => {
        source = e.target.closest("button,summary")?.getBoundingClientRect();
      },
      true,
    );
    for (const el of $$("dialog")) {
      new MutationObserver(() => {
        if (!el.open || low()) return;
        const r = el.getBoundingClientRect();
        let x = 0.5,
          y = 0.48;
        if (source && r.width && r.height) {
          x = clamp((source.x + source.width / 2 - r.x) / r.width, 0.1, 0.9);
          y = clamp((source.y + source.height / 2 - r.y) / r.height, 0.1, 0.9);
        }
        el.style.transformOrigin = x * 100 + "% " + y * 100 + "%";
        animate(
          el,
          [
            { opacity: 0.12, scale: ".964" },
            { opacity: 1, scale: "1" },
          ],
          200,
          0,
          "dialog",
        );
      }).observe(el, { attributes: true, attributeFilter: ["open"] });
    }
  }
  function clear() {
    for (const key of [...jobs.keys()]) cancel(key, true);
    for (const a of customAnimations) a.cancel();
    releaseLinked();
    clearMark();
  }
  function preferred() {
    if (reduced()) {
      clear();
      releaseWidths();
    }
  }
  media.addEventListener?.("change", preferred);
  new MutationObserver(preferred).observe(desktopRoot, {
    attributes: true,
    attributeFilter: ["class"],
  });
  document.addEventListener(
    "keydown",
    (ev) => {
      if (ev.isTrusted) direct = true;
      queueMicrotask(() => (direct = false));
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      direct = false;
      grab(e);
    },
    true,
  );
  for (const name of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(name, releaseLinked);
  const stopMarker = () => {
    cancel("selection");
    clearMark();
  };
  addEventListener("resize", stopMarker);
  document.addEventListener(
    "scroll",
    (e) => {
      if (e.target instanceof Element && e.target.matches(".bank,.workspace"))
        stopMarker();
    },
    true,
  );
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      clear();
      releaseWidths();
    }
  });
  return {
    step,
    rgb,
    move,
    cancel,
    focus,
    panel,
    low,
    reduced,
    clear,
    menu,
    playing,
    prefs,
    collapse,
    closing,
    init() {
      suspended = false;
      bindDialogs();
      const holder = $(".drawer-slot");
      holder.addEventListener("transitionend", (ev) => {
        if (ev.target === holder && ev.propertyName === "flex-basis")
          holder.removeAttribute("data-exchange");
      });
      holder.addEventListener("transitioncancel", () => {
        if (!drawerActive() || reduced())
          holder.removeAttribute("data-exchange");
      });
      window.addEventListener("resize", () =>
        holder.removeAttribute("data-exchange"),
      );
    },
  };
})();
