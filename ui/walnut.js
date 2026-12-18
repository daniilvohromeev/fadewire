"use strict";

// Artwork is local to the instrument. The scale and pivot share a fixed
// coordinate system, so resizing the desk can't move the needle off its axis.
const walnut = (() => {
  const active = () => document.documentElement.dataset.theme === "walnut";
  const short = matchMedia("(max-height: 540px)");
  const visible = () => active() && !short.matches;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const digits = [
    "abcdef",
    "bc",
    "abged",
    "abgcd",
    "fgbc",
    "afgcd",
    "afgecd",
    "abc",
    "abcdefg",
    "abcdfg",
  ];
  const bars = {
    a: "M1 1L2 0H10L11 1L10 2H2Z",
    b: "M11 1.4L12 2.4V9L11 10L10 9V2.4Z",
    c: "M11 10.6L12 11.6V18.6L11 19.6L10 18.6V11.6Z",
    d: "M1 20L2 19H10L11 20L10 21H2Z",
    e: "M1 10.6L2 11.6V18.6L1 19.6L0 18.6V11.6Z",
    f: "M1 1.4L2 2.4V9L1 10L0 9V2.4Z",
    g: "M1 10.5L2 9.5H10L11 10.5L10 11.5H2Z",
  };
  const display = digits.map(
    (segments) =>
      `<svg aria-hidden="true" viewBox="0 0 12 21"><path fill="currentColor" d="${[...segments].map((s) => bars[s]).join("")}"/></svg>`,
  );
  function number(el, value) {
    if (el) el.innerHTML = [...String(value)].map((d) => display[d]).join("");
  }

  function gauge(side) {
    // -18 dBFS RMS corresponds to the printed zero. Linear rectifier scale.
    const graduations = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3]
      .map((db) => {
        const a = -48 + 68 * 10 ** (db / 20);
        const mark = [-20, -10, -5, -3, 0, 3].includes(db);
        return `<g transform="rotate(${a} 80 114)" fill="${db >= 0 ? "#a3220b" : "#301907"}">
        <rect x="79" width="1.7" y="${mark ? 25 : 28}" height="${mark ? 9 : 6}"/>
        ${mark ? `<text x="80" y="21" font-size="10">${db > 0 ? "+" : ""}${db}</text>` : ""}</g>`;
      })
      .join("");
    return `<div class="vu-face"><svg viewBox="0 0 160 92" preserveAspectRatio="none" aria-hidden="true">
      <g text-anchor="middle" font-family="Arial,sans-serif" font-weight="bold">
      <path d="M20 60A80 80 0 0 1 107.36 38.82" fill="none" stroke="#38210c" stroke-width="1.8"/>
      <path d="M107.36 38.82A80 80 0 0 1 139.45 60.47" fill="none" stroke="#b62911" stroke-width="4"/>
      ${graduations}
      <text x="80" y="76" font-size="19" fill="#341d0b">VU</text><text x="18" y="80" font-size="10" fill="#6c3b14">${side}</text>
      </g>
      <g class="needle"><path d="M80 114L80 26" stroke="#612d1280" stroke-width="3" transform="translate(2 2)"/><path d="M78 114L79.3 24H80.7L82 114Z" fill="#35140c"/></g>
    </svg></div>`;
  }
  const gauges = `<div class="vu-pair" role="img" aria-label="VU · L / R · 0 VU = −18 dBFS"><i></i>${gauge("L")}${gauge("R")}<i></i></div>`;
  let needles = [],
    frame = 0,
    last = 0;
  const motion = [0, 1].map(() => ({ pos: -48, velocity: 0, target: -48 }));
  function reset() {
    cancelAnimationFrame(frame);
    frame = last = 0;
    needles = active()
      ? Array.from(document.querySelectorAll(".vu-pair .needle"))
      : [];
    for (const n of motion) {
      n.pos = n.target = -48;
      n.velocity = 0;
    }
  }
  function draw(time) {
    frame = 0;
    if (
      !needles.length ||
      backgrounded() ||
      !running ||
      !visible() ||
      $("dialog[open]")
    )
      return;
    const instant =
      reduced.matches ||
      document.documentElement.classList.contains("reduce-motion");
    const elapsed = Math.min(0.06, Math.max(0, (time - last) / 1000));
    const steps = Math.max(1, Math.ceil(elapsed * 120)),
      dt = elapsed / steps;
    last = time;
    let moving = false;
    for (const [i, n] of motion.entries()) {
      // Damped movement, slower return spring. Small substeps are stable at low FPS.
      const speed = n.target > n.pos ? 24 : 15;
      for (let j = 0; j < steps; j++) {
        n.velocity +=
          ((n.target - n.pos) * speed * speed - 1.6 * speed * n.velocity) * dt;
        n.pos += n.velocity * dt;
      }
      if (
        instant ||
        (Math.abs(n.pos - n.target) < 0.06 && Math.abs(n.velocity) < 0.7)
      ) {
        n.velocity = 0;
        n.pos = n.target;
      } else moving = true;
      needles[i].style.transform =
        `rotate(${Math.max(-48, Math.min(n.pos, 49)).toFixed(2)}deg)`;
    }
    if (moving) frame = requestAnimationFrame(draw);
  }
  function sample(pair) {
    if (!needles.length || !visible()) return;
    let changed = false;
    for (const [i, n] of motion.entries()) {
      const target =
        -48 + Math.min(96, Math.max(0, pair?.[i] || 0) * 68 * 10 ** (18 / 20));
      if (
        Math.abs(target - n.target) > 0.05 ||
        n.target !== n.pos ||
        (target === -48 && n.target !== target)
      ) {
        changed = true;
        n.target = target;
      }
    }
    if (changed && !frame) {
      last = performance.now();
      frame = requestAnimationFrame(draw);
    }
  }
  return { active, visible, number, gauges, reset, sample };
})();
