"use strict";

// IPC supplies linear stereo peaks for each bus, program sums and at most
// one 44-bin spectrum. Raw audio and the FFT stay in the native graph.
const signalView = (() => {
  const count = 44;
  const levels = new Float32Array(count),
    targets = new Float32Array(count);
  let canvas,
    ctx,
    gradient,
    ink = "",
    pixelRatio = 0,
    width = 0,
    height = 0;
  let curve,
    activeSlot,
    frame = 0,
    lastPaint = 0,
    lastUpdate = 0,
    dirty = false;
  const visible = () => running && !backgrounded() && !$("dialog[open]");
  const requestedSlot = () =>
    visible() &&
    channelOpen &&
    !padsOpen &&
    !busy &&
    !(channel === mic() && mix().mic_off)
      ? (profile().channels[channel]?.slot ?? null)
      : null;
  function request() {
    if (!frame && visible()) frame = requestAnimationFrame(paint);
  }
  function invalidate() {
    dirty = true;
    request();
  }
  function clearSpectrum() {
    levels.fill(0);
    targets.fill(0);
    activeSlot = null;
    if (ctx) ctx.clearRect(0, 0, width, height);
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = lastPaint = lastUpdate = 0;
    clearSpectrum();
    for (const entry of meters) {
      entry.current = entry.target = entry.peak = entry.until = 0;
      entry.last = 0;
      entry.meter.style.setProperty("--peak", "0");
      entry.hold.style.opacity = "0";
      entry.shown = false;
      entry.meter.classList.remove("hot");
    }
  }
  // Draw only a visible, current canvas. Ignore a delayed reply for
  // a previous slot even if a different strip occupies the same index.
  function receive(status, slot) {
    if (!visible()) return;
    const time = performance.now(),
      reduced = mixerMotion.reduced();
    if (reduced && time - lastUpdate < 110 && lastUpdate && slot === activeSlot)
      return;
    lastUpdate = time;
    const value = status.spectrum;
    if (
      slot !== null &&
      slot === requestedSlot() &&
      value?.slot === slot &&
      value.bins?.length === count
    ) {
      if (activeSlot !== slot) clearSpectrum();
      activeSlot = slot;
      for (let j = 0; j < count; j++) {
        const v = value.bins[j];
        targets[j] = Number.isFinite(v) ? clamp(v, 0, 1) : 0;
      }
    } else if (activeSlot !== null && slot === requestedSlot()) {
      clearSpectrum();
    }
    for (const entry of meters) {
      if (entry.strip.hasAttribute("data-offscreen")) continue;
      const { meter, side, index, lane, master } = entry;
      const bus = master ? status.master_peaks : status.peaks;
      const raw = lane.classList.contains("silent")
        ? 0
        : bus?.[side]?.[index] || 0;
      const gain = Number.isFinite(raw) ? raw : 0;
      // Preserve the console's -48..0 dBFS scale on both orientations.
      entry.target =
        gain < 0.003981 ? 0 : clamp(1 + (20 * Math.log10(gain)) / 48, 0, 1);
      if (entry.target >= entry.peak) {
        entry.peak = entry.target;
        entry.until = time + 255;
      }
      if (entry.hot !== gain >= 1) {
        entry.hot = gain >= 1;
        meter.classList.toggle("hot", entry.hot);
      }
    }
    request();
  }
  function paint(time) {
    frame = 0;
    if (!visible()) return;
    const dt = lastPaint ? clamp(time - lastPaint, 1, 80) : 50;
    lastPaint = time;
    const immediate = mixerMotion.reduced();
    const expired = time - lastUpdate > 300;
    let pending = false;
    const decay = Math.exp(-dt / 210);
    for (const entry of meters) {
      const { meter, hold, strip, lane } = entry;
      if (strip.hasAttribute("data-offscreen")) continue;
      const silent = lane.classList.contains("silent");
      if (expired || silent) entry.target = 0;
      let amount =
        immediate || silent
          ? entry.target
          : Math.max(entry.target, entry.current * decay);
      if (amount < 0.002) amount = 0;
      entry.current = amount;
      if (immediate || silent) entry.peak = amount;
      else if (time > entry.until)
        entry.peak = Math.max(amount, entry.peak - dt * 0.00081);
      const shown = entry.peak > amount + 0.017 && amount > 0;
      if (entry.shown !== shown) {
        hold.style.opacity = shown ? "1" : "0";
        entry.shown = shown;
      }
      if (shown && entry.shownPeak !== entry.peak) {
        hold.style.setProperty("--crest", (entry.peak * 100).toFixed(2) + "%");
        entry.shownPeak = entry.peak;
      }
      const percent = Math.round(amount * 1000) / 10;
      if (entry.last !== percent) {
        meter.style.setProperty("--peak", String(percent / 100));
        entry.last = percent;
      }
      pending ||= amount > entry.target || shown;
    }
    if (
      activeSlot !== null &&
      activeSlot === requestedSlot() &&
      canvas?.isConnected
    ) {
      let changed = dirty;
      for (let j = 0; j < count; j++) {
        const target = expired ? 0 : targets[j],
          old = levels[j];
        const factor = immediate
          ? 1
          : 1 - Math.exp(-dt / (target > old ? 22 : 142));
        const v = old + (target - old) * factor;
        levels[j] = Math.abs(v - target) < 0.002 ? target : v;
        changed ||= levels[j] !== old;
        pending ||= Math.abs(levels[j] - target) >= 0.002;
      }
      if (changed) paintSpectrum();
    } else if (activeSlot !== null) clearSpectrum();
    if (!immediate && pending) request();
  }
  function paintSpectrum() {
    if (!canvas?.isConnected) return;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const dpi = clamp(devicePixelRatio, 1.25, 3);
    const color = getComputedStyle(canvas).color;
    if (
      !gradient ||
      width !== w ||
      height !== h ||
      pixelRatio !== dpi ||
      ink !== color
    ) {
      width = w;
      height = h;
      pixelRatio = dpi;
      ink = color;
      const pw = Math.round(w * dpi),
        ph = Math.round(h * dpi);
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      ctx.setTransform(pw / w, 0, 0, ph / h, 0, 0);
      const rgb = mixerMotion.rgb(ink),
        light = document.documentElement.dataset.theme === "light";
      gradient = ctx.createLinearGradient(0, h, 0, 0);
      for (const [p, a] of [
        [0, light ? 0.06 : 0.07],
        [0.22, light ? 0.31 : 0.34],
        [0.61, light ? 0.69 : 0.81],
        [1, 0.95],
      ]) {
        gradient.addColorStop(p, `rgba(${rgb.join(",")},${a})`);
      }
    }
    ctx.clearRect(0, 0, w, h);
    const gap = w / count,
      bar = Math.max(1.35, gap * 0.57);
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const high = levels[i] * h * 0.68;
      if (high < 0.7) continue;
      ctx.roundRect(
        i * gap + (gap - bar) * 0.5,
        h - high,
        bar,
        high,
        Math.min(bar * 0.5, high * 0.5),
      );
    }
    ctx.fillStyle = gradient;
    ctx.fill();
    dirty = false;
  }
  function fitEffects(el) {
    const h = el.clientHeight;
    if (!h) return;
    const total = el.childElementCount;
    const rows = Math.max(
      1,
      Math.min(total, Math.floor(h / 26), Math.round(h / (h < 138 ? 28 : 31))),
    );
    const row =
      h >= total * 31 ? 31 : Math.floor(((h - 0.12) * 64) / rows) / 64;
    el.style.setProperty("--effect-height", row + "px");
  }
  const bounds = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (!entry.target.isConnected) continue;
      if (entry.target.id === "effects") fitEffects(entry.target);
      else invalidate();
    }
  });
  function mount(el) {
    bounds.disconnect();
    if (activeSlot !== requestedSlot()) clearSpectrum();
    const effects = $("#effects");
    if (effects) {
      fitEffects(effects);
      bounds.observe(effects);
    }
    canvas = el;
    ctx = el.getContext("2d");
    gradient = null;
    bounds.observe(el);
    if (activeSlot !== null) paintSpectrum();
    invalidate();
  }
  function detach() {
    bounds.disconnect();
    // Let an outgoing drawer carry its last frame through the exit.
    ctx = canvas = gradient = curve = null;
    clearSpectrum();
    mixerMotion.cancel("eq");
  }
  // Interpolate the actual parametric response and place each handle
  // on that same curve. The parameter inputs always show the true values.
  function responseChange(s, amp) {
    const chart = $(".editor .graph"),
      line = $("#curve"),
      fill = $("#area"),
      dots = $$(".dot");
    if (!line) return;
    const scope = chart.querySelector("canvas");
    if (scope !== canvas) mount(scope);
    const accent = mixerMotion.rgb(
      getComputedStyle(chart).getPropertyValue("--accent"),
    );
    const steps = 400;
    const coords = steps + 1;
    const dest = [];
    for (let j = 0; j <= steps; j++)
      dest.push(clamp(120 - amp(20 * 1000 ** (j / steps)) * 10, -180, 435));
    for (const b of s.bands) dest.push(pos(b.hz));
    dest.push(...accent);
    chart.classList.toggle("off", !s.eq);
    dots.forEach((dot, j) => {
      const b = s.bands[j];
      dot.classList.toggle("active", j === band);
      dot.title = b.hz + " " + tr("hz") + " " + db(b.db) + " " + tr("db");
      dot.setAttribute(
        "aria-label",
        tr("band") + " " + (j + 1) + ", " + dot.title,
      );
    });
    function apply(values, end) {
      if (!line.isConnected) {
        mixerMotion.cancel("eq");
        return;
      }
      curve = values.slice();
      const tone = values.slice(-3).map((v) => Math.round(clamp(v, 0, 255)));
      if (end) chart.style.removeProperty("--trace");
      else chart.style.setProperty("--trace", `rgb(${tone})`);
      let d = "M0 " + values[0].toFixed(2);
      for (let j = 1; j <= steps; j++)
        d += "L" + (j * 1000) / steps + " " + values[j].toFixed(2);
      line.setAttribute("d", d);
      fill.setAttribute("d", d + "L1000 240H0Z");
      dots.forEach((dot, j) => {
        const x = clamp(values[coords + j], 0, 1),
          h = x * steps,
          n = Math.min(steps - 1, Math.floor(h));
        const y = mixerMotion.step(values[n], values[n + 1], h - n);
        dot.style.left = x * 100 + "%";
        dot.style.top = clamp(y / 2.4, 0, 100) + "%";
      });
      invalidate();
    }
    const direct =
      dots.some((d) => d.hasAttribute("data-grip")) || mixerMotion.low();
    if (
      !curve ||
      direct ||
      curve.every((v, i) => Math.abs(v - dest[i]) < 0.00001)
    ) {
      mixerMotion.cancel("eq");
      apply(dest, true);
    } else mixerMotion.move("eq", curve, dest, apply, 23, 0.91);
  }
  function init() {
    new MutationObserver(invalidate).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-palette", "class"],
    });
    window.addEventListener("resize", invalidate);
    document.addEventListener(
      "pointerdown",
      (e) => {
        const dot = e.target.closest(".dot");
        if (dot) dot.dataset.grip = "true";
      },
      true,
    );
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"])
      document.addEventListener(
        ev,
        (e) => {
          e.target.closest?.(".dot")?.removeAttribute("data-grip");
        },
        true,
      );
  }
  return {
    receive,
    stop,
    init,
    detach,
    requestedSlot,
    response: responseChange,
  };
})();
