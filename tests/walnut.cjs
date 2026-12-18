const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");
const path = require("node:path"),
  fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const dir = ".impeccable/walnut";
    fs.mkdirSync(dir, { recursive: true });
    for (const locale of ["ru-RU", "en-US"]) {
      const p = await browser.newPage({
        viewport: { width: 1200, height: 812 },
        locale,
      });
      p.setDefaultTimeout(5000);
      const errors = [];
      p.on("pageerror", (error) => errors.push(String(error)));
      await require("./bridge.cjs")(p);
      await p.addInitScript(
        () =>
          localStorage.getItem("fadewire.theme") ||
          localStorage.setItem("fadewire.theme", "light"),
      );
      await p.goto(pathToFileURL(path.resolve("ui/index.html")).href);
      await p.waitForFunction(() => running && !busy && !skeleton);
      const click = (s) => p.locator(s).click();
      const snapshot = () =>
        p.evaluate(() => [window.starts, window.stops, activeGraph, mix()]);
      const snap = async (name) => {
        if (locale !== "ru-RU") return;
        await p.mouse.move(7, 7);
        await p.waitForTimeout(300);
        await p.screenshot({ path: dir + "/" + name + ".png" });
      };
      await p.evaluate(() => {
        choosePalette("mint", false);
        const invoke = window.__TAURI__.core.invoke;
        window.__TAURI__.core.invoke = async (key, args) => {
          const result = await invoke(key, args);
          if (key === "status") {
            window.askVu = args.vu;
            result.vu = window.pair || [0, 0];
          }
          return result;
        };
      });
      const initial = await snapshot();
      await click("#preferences-btn");
      await click("#tab-look");
      for (const theme of ["walnut", "light", "dark", "walnut"]) {
        await click("input[name=theme][value=" + theme + "]");
        await p.waitForTimeout(230);
        assert.equal(await p.getAttribute("html", "data-theme"), theme);
        if (theme === "light")
          assert.equal(await p.getAttribute("html", "data-palette"), "mint");
        assert.deepEqual(await snapshot(), initial);
        assert.equal(
          await p.locator(".needle").count(),
          theme === "walnut" ? 2 : 0,
        );
        const rect = await p.locator(".dialog-shade").boundingBox();
        assert.equal(rect.width, 1200);
        assert.equal(
          await p.evaluate(() => document.elementFromPoint(60, 300).className),
          "dialog-shade",
        );
        assert.equal(
          await p
            .locator(".dialog-shade")
            .evaluate((e) => getComputedStyle(e).opacity),
          "1",
        );
        await snap("preferences-" + theme);
      }
      await p.keyboard.press("Escape");
      await p.waitForFunction(() => window.askVu === true);
      await snap("personal");
      await p.evaluate(() => (window.pair = [0.13, 0.015]));
      const angles = () =>
        p.evaluate(() =>
          [...document.querySelectorAll(".needle")].map((e) =>
            parseFloat(e.style.transform.slice(7)),
          ),
        );
      await p.waitForFunction(
        () => document.querySelector(".needle").style.transform,
      );
      await p.waitForTimeout(440);
      const [l, r] = await angles();
      assert.ok(l > 16 && l < 27 && r < -35, JSON.stringify([l, r]));
      await p.evaluate(() => window.handlers["tray-hidden"]({ payload: true }));
      await p.waitForFunction(() => !window.askVu);
      await p.evaluate(() => {
        window.pair = [0, 0];
        window.handlers["tray-hidden"]({ payload: false });
      });
      await p.waitForFunction(() => window.askVu);
      await p.waitForTimeout(950);
      assert.deepEqual(await angles(), [-48, -48]);
      await click("#stream-mode");
      await p.waitForFunction(() => running && !busy && streaming());
      await p.locator("#master-level").fill("38");
      await p.waitForTimeout(220);
      assert.deepEqual(
        await p.evaluate(() => [
          mix().buses[0].levels.at(-1),
          document.querySelector(".channel .readout span").textContent,
        ]),
        [0.85, "31"],
      );
      for (const [width, height] of [
        [480, 400],
        [755, 610],
        [920, 660],
        [1149, 700],
        [1150, 611],
        [1440, 840],
      ]) {
        await p.setViewportSize({ width, height });
        await p.waitForTimeout(300);
        const fits = await p.evaluate(() => {
          const failing = [];
          for (const selector of [
            "#power",
            "#preferences-btn",
            "#master-output",
            "#master-level",
            ".channel .personal input",
            ".channel .personal .send",
            "#win-close",
          ]) {
            const e = document.querySelector(selector),
              r = e.getBoundingClientRect();
            if (
              !e.contains(
                document.elementFromPoint(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                ),
              )
            )
              failing.push(selector);
          }
          return failing;
        });
        assert.deepEqual(fits, [], locale + " " + width + " " + fits);
        await click("#preferences-btn");
        await click("#tab-look");
        await p.waitForTimeout(240);
        assert.ok(
          await p
            .locator("#pref-scroll")
            .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        );
        await p.keyboard.press("Escape");
      }
      await p.reload();
      await p.waitForSelector(".needle");
      assert.equal(await p.getAttribute("html", "data-theme"), "walnut");
      assert.deepEqual(errors, []);
      console.log(
        locale,
        "Walnut, saved palettes, live VU, tray, modal isolation, playback and resizing passed",
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
