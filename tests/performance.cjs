const fs = require("node:fs"),
  path = require("node:path");
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const setup = async (page) => {
  await require("./bridge.cjs")(page);
  await page.addInitScript(() =>
    localStorage.setItem(
      "fadewire.updates.v1",
      JSON.stringify({ mode: "manual" }),
    ),
  );
  await page.goto("file://" + path.resolve("ui/index.html"));
  await page.waitForSelector(".tile");
  await page.evaluate(async () => {
    await stop();
    insertChannel(createChannel(2));
    profile().channels[1].name = "Общение";
    channel = 0;
    routes().stream = "virtual";
    syncLayout();
    window.sessions[0].endpoint = "chat";
    mix().buses[1].muted = [false, true, false];
    mix().buses[1].levels = [0.57, 0.7, 0.78];
    mix().buses[1].base = [0.57, 0.7, 0.78];
    strip().bands = bands("immersion");
    await refreshApps();
    await power();
    await document.fonts.ready;
  });
  await page.waitForTimeout(300);
};
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const p = await b.newPage({ viewport: { width: 1200, height: 812 } });
    p.on("pageerror", (e) => console.error(e));
    p.setDefaultTimeout(3000);
    await setup(p);

    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Performance.enable");
    const metrics = async () =>
      Object.fromEntries(
        (await cdp.send("Performance.getMetrics")).metrics.map((a) => [
          a.name,
          a.value,
        ]),
      );
    const report = { idle: [], interaction: [], browser: b.version() };
    await p.evaluate(() => {
      const original = window.__TAURI__.core.invoke;
      window.counters = {};
      window.__TAURI__.core.invoke = async (name, args) => {
        const response = await original(name, args);
        window.counters[name] = (window.counters[name] || 0) + 1;
        if (name === "status" && args.meters)
          response.peaks = Array.from({ length: 2 }, (_, s) =>
            Array.from(
              { length: names.length * 2 },
              (_, i) =>
                0.12 + 0.11 * Math.sin(window.counters.status * 0.45 + i + s),
            ),
          );
        if (name === "apply" || name === "levels")
          window.counters.bytes =
            (window.counters.bytes || 0) +
            new TextEncoder().encode(JSON.stringify(args)).length;
        return response;
      };
      const prop = CSSStyleDeclaration.prototype.setProperty;
      CSSStyleDeclaration.prototype.setProperty = function (name, ...args) {
        if (name === "--peak")
          window.counters.peaks = (window.counters.peaks || 0) + 1;
        if (name === "--level")
          window.counters.levelWrites = (window.counters.levelWrites || 0) + 1;
        return prop.call(this, name, ...args);
      };
    });
    const measure = async (label, ms = 3800) => {
      await p.waitForTimeout(620);
      await p.evaluate(() => {
        window.counters = {};
      });
      const start = await metrics();
      await p.waitForTimeout(ms);
      const end = await metrics();
      const row = await p.evaluate(() => ({
        channels: names.length,
        hidden: document.hidden,
        ...window.counters,
      }));
      for (const k of [
        "Timestamp",
        "TaskDuration",
        "ScriptDuration",
        "LayoutDuration",
        "RecalcStyleDuration",
        "LayoutCount",
        "RecalcStyleCount",
      ])
        row[k] = +(end[k] - start[k]).toFixed(5);
      row.taskms = +((row.TaskDuration / row.Timestamp) * 1000).toFixed(2);
      row.label = label;
      report.idle.push(row);
      console.log(JSON.stringify(row));
    };
    const fader = async () => {
      const data = await p.evaluate(async () => {
        window.counters = {};
        const f = document.querySelector(".channel .personal input");
        let samples = [];
        for (let i = 0; i < 100; i++) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          f.value = String(i);
          const t = performance.now();
          f.dispatchEvent(new Event("input", { bubbles: true }));
          samples.push(performance.now() - t);
        }
        await new Promise((resolve) => setTimeout(resolve, 70));
        samples.sort((a, b) => a - b);
        return {
          channels: names.length,
          ...window.counters,
          median: samples[49],
          p95: samples[94],
        };
      });
      report.interaction.push(data);
      console.log(JSON.stringify(data));
    };
    await measure("mixer");
    await fader();
    await p.click("#preferences-btn");
    await measure("modal");
    await p.keyboard.press("Escape");
    await p.evaluate(async () => {
      await stop();
      while (profile().channels.length < 10)
        insertChannel(createChannel(newSlot()));
      syncLayout();
      await power();
      await refreshApps();
    });
    await measure("ten");
    await fader();
    await p.evaluate(() => {
      Object.defineProperty(document, "hidden", {
        value: true,
        configurable: true,
      });
    });
    await measure("hidden flag");
    await p.evaluate(() => {
      delete document.hidden;
      window.handlers["tray-hidden"]({ payload: true });
    });
    await measure("tray event", 1800);
    await p.evaluate(() => {
      window.handlers["tray-hidden"]({ payload: false });
      Object.defineProperty(document, "hidden", {
        value: true,
        configurable: true,
      });
    });
    await p.evaluate(() => {
      data.profiles[0].trigger = "no-match.exe";
    });
    await measure("hidden + trigger", 7600);
    await p.evaluate(() => {
      data.profiles[0].trigger = "";
      delete document.hidden;
    });
    await p.click("#power");
    await p.waitForFunction(() => !running && !busy);
    await measure("stopped");
    for (const row of report.interaction) {
      assert.ok(
        row.levelWrites === 100 &&
          row.levels === 100 &&
          row.bytes < 6000 &&
          !row.apply,
        JSON.stringify(row),
      );
    }
    for (const row of report.idle.filter(
      (x) => x.hidden || x.label === "modal" || x.label === "tray event",
    ))
      assert.ok(!row.peaks, JSON.stringify(row));
    assert.ok(
      report.idle.find((x) => x.label === "hidden + trigger").apps >= 1,
    );
    if (process.env.PERF_OUTPUT)
      fs.writeFileSync(
        process.env.PERF_OUTPUT,
        JSON.stringify(report, null, 2),
      );
  } finally {
    await b.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
