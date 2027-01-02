// Real mixer DOM and command boundary, isolated from Windows and the network.
const assert = require("node:assert/strict");
async function checkSignal(browser, theme = "dark") {
  const page = await browser.newPage({
    locale: "ru-RU",
    viewport: { width: 1200, height: 812 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  try {
    await require("./bridge.cjs")(page);
    await page.addInitScript(
      (value) => localStorage.setItem("fadewire.theme", value),
      theme,
    );
    await page.goto(await require("./local-ui.cjs")(page.context()));
    await page.waitForSelector(".tile");
    await page.evaluate(async () => {
      await stop();
      insertChannel(createChannel(2));
      channel = 0;
      routes().stream = "virtual";
      syncLayout();
      strip().bands = bands("immersion");
      await power();
      const invoke = window.__TAURI__.core.invoke;
      window.signalFixture = { queries: [], peak: 0.8, bins: 0.48 };
      window.__TAURI__.core.invoke = async (key, args) => {
        const s = await invoke(key, args);
        if (key !== "status") return s;
        const f = window.signalFixture;
        f.queries.push(args.spectrumSlot);
        s.peaks[0][0] = f.peak;
        if (s.spectrum) s.spectrum.bins.fill(f.bins);
        return s;
      };
      window.spectrumPixels = () => {
        const c = document.querySelector(".graph canvas");
        if (!c || !c.width || !c.height) return 0;
        const p = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let total = 0;
        for (let i = 3; i < p.length; i += 4) if (p[i]) total++;
        return total;
      };
    });
    const click = async (selector) => page.locator(selector).first().click();
    const openSlot = (slot) => click(`[data-slot="${slot}"] .stripname`);
    const request = (id) =>
      page.waitForFunction(
        (slot) => window.signalFixture.queries.at(-1) === slot,
        id,
      );
    await request(null);
    assert.equal(await page.locator(".meter").count(), 8);
    assert.equal(await page.locator(".meter em").count(), 16);
    await page.waitForFunction(
      () =>
        parseFloat(
          document
            .querySelector(".master .meter i")
            .style.getPropertyValue("--peak"),
        ) > 0,
    );
    await openSlot(1);
    await request(1);
    await page.waitForFunction(() => window.spectrumPixels() > 0);
    assert.equal(await page.locator(".graph button.dot").count(), 10);
    const initial = await page.getAttribute("#curve", "d");
    await page.evaluate(() => (window.signalFixture.peak = 0.025));
    await page.waitForFunction(
      () =>
        getComputedStyle(
          document.querySelector('[data-slot="1"] .personal .meter em'),
        ).opacity === "1",
    );
    await page.evaluate(() => (window.signalFixture.bins = 0));
    await page.waitForFunction(() => window.spectrumPixels() === 0);
    assert.equal(await page.getAttribute("#curve", "d"), initial);
    await page.evaluate(() => (window.signalFixture.bins = 0.4));
    await openSlot(2);
    await request(2);
    await openSlot(5);
    await request(5);
    await page.waitForFunction(() => window.spectrumPixels() > 0);
    await click("footer .end");
    await request(null);
    await page.waitForFunction(() => window.spectrumPixels() === 0);
    await click("footer .end");
    await request(5);
    await page.waitForFunction(() => window.spectrumPixels() > 0);
    await click("#preferences-btn");
    await request(null);
    await page.keyboard.press("Escape");
    await request(5);
    await page.evaluate(() =>
      window.handlers["tray-hidden"]({ payload: true }),
    );
    await request(null);
    await page.evaluate(() =>
      window.handlers["tray-hidden"]({ payload: false }),
    );
    await request(5);
    await openSlot(1);
    await page.waitForFunction(
      () => document.querySelector(".drawer-slot").getAnimations().length === 0,
    );
    await click("#show-pads");
    await request(null);
    await page.waitForSelector("#sd .sd-trigger");
    await page.waitForFunction(
      () => document.querySelector(".drawer-slot").getAnimations().length === 0,
    );
    // A 418 px soundboard hands the slot back to a 330 px inspector.
    // Never temporarily lose Mic to a two-column overflow layout.
    const positions = await page.evaluate(async () => {
      document.querySelector("#show-pads").click();
      const rows = [];
      for (let i = 0; i < 32; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const bank = document.querySelector(".bank"),
          mic = document.querySelector('[data-slot="5"]');
        const p = document.querySelector(".editor");
        rows.push([
          mic.getBoundingClientRect().right,
          bank.getBoundingClientRect().right,
          getComputedStyle(p).opacity,
        ]);
      }
      return rows;
    });
    assert.ok(
      positions.every(([x, r, o]) => x <= r + 1 && x > r - 4 && o === "1"),
      JSON.stringify(positions),
    );
    await request(1);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.selectOption("#preset", "speech");
    assert.notEqual(await page.getAttribute("#curve", "d"), initial);
    assert.equal(await page.locator("#travelling-stripe").isVisible(), false);
    await page.setViewportSize({ width: 480, height: 400 });
    await page.waitForFunction(() => document.querySelector(".desk.rows"));
    assert.ok(
      await page.evaluate(() => {
        const r = document.querySelector("#reset").getBoundingClientRect();
        const p = document.querySelector("#preset").getBoundingClientRect();
        return p.top >= r.bottom - 1;
      }),
    );
    await page.keyboard.press("Escape");
    await request(null);
    await page.waitForFunction(() => !document.querySelector(".bank").inert);
    await page.click("#power");
    await page.waitForFunction(() => !running && !busy);
    assert.ok(
      await page
        .locator(".meter i")
        .evaluateAll((nodes) =>
          nodes.every((x) => !parseFloat(x.style.getPropertyValue("--peak"))),
        ),
    );
    assert.deepEqual(errors, []);
    console.log(
      "Live spectrum, signal isolation, paired meters, reduced motion and inspector transitions passed",
    );
  } finally {
    await page.close();
  }
}
module.exports = checkSignal;
if (require.main === module) {
  (async () => {
    const browser = await require("playwright").chromium.launch({
      executablePath: process.env.CHROME,
    });
    try {
      await checkSignal(browser);
    } finally {
      await browser.close();
    }
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
