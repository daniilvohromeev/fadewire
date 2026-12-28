const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const p = await browser.newPage({
        locale,
        viewport: { width: 1200, height: 812 },
      });
      const errors = [];
      p.setDefaultTimeout(4500);
      p.on("pageerror", (e) => errors.push(String(e)));
      await require("./bridge.cjs")(p);
      await p.goto(pathToFileURL(path.resolve("ui/index.html")).href);
      await p.waitForFunction(() => running && !busy && !skeleton);
      await p.evaluate(async () => {
        await stop();
        insertChannel(createChannel(2));
        syncLayout();
        channel = 0;
        routes().stream = "virtual";
        await power();
        window.sessions = [
          {
            name: "Chrome.exe",
            app_id: "chrome",
            pid: 1,
            endpoint: "game",
            active: true,
            volume: 75,
          },
          {
            name: "Chrome.exe",
            app_id: "chrome",
            pid: 2,
            endpoint: "chat",
            active: false,
            volume: 64,
          },
          {
            name: "Music.exe",
            app_id: "music",
            pid: 3,
            endpoint: "game",
            active: true,
            volume: 88,
          },
          {
            name: "Game.exe",
            app_id: "game",
            pid: 4,
            endpoint: "Speakers",
            active: true,
            volume: 62,
          },
        ];
        await refreshApps();
      });
      const click = (s) => p.locator(s).click();
      const chrome = p.locator(".vol").filter({ hasText: "Chrome" });
      const stable = () =>
        p.evaluate(() => [window.starts, window.stops, activeGraph, mix()]);
      const original = await stable();
      assert.equal(await p.locator(".master .vol").count(), 0);
      assert.equal(
        await p.locator(".master .assignment").evaluate((e) => e.offsetHeight),
        127,
      );
      const hints = new Set();
      for (const [i, mode] of ["tiles", "rows", "popup"].entries()) {
        await click("#preferences-btn");
        await click("#tab-look");
        await click("#app-layout-label");
        assert.equal(
          await p
            .locator("#app-layout-label + .app-options .app-sample")
            .count(),
          3,
        );
        assert.ok(
          await p
            .locator("#app-layout-label + .app-options")
            .evaluate((group) => {
              const rects = [...group.querySelectorAll(".app-sample")].map(
                (s) => s.getBoundingClientRect(),
              );
              return rects.every(
                (r, index) =>
                  r.width > 0 &&
                  r.height > 0 &&
                  r.top === rects[0].top &&
                  (!index || r.left > rects[index - 1].right),
              );
            }),
        );
        await p
          .locator("#app-layout-label + .app-options label")
          .nth(i)
          .click();
        assert.equal(
          await p
            .locator("#app-layout-label + .app-options :checked")
            .inputValue(),
          mode,
        );
        assert.equal(
          await p.innerText("#app-settings .layout-value"),
          await p.locator("#app-settings label:has(:checked) span").innerText(),
        );
        hints.add(await p.locator("#app-layout-hint").innerText());
        if (locale === "ru-RU" && i === 0) {
          await p.mouse.move(5, 5);
          await p.waitForTimeout(220);
          await p
            .locator("#preferences")
            .screenshot({ path: ".impeccable/app-volume/settings.png" });
        }
        assert.equal(
          await p.evaluate(
            () => localStorage.getItem("fadewire.appLayout") || "tiles",
          ),
          mode,
        );
        await p.keyboard.press("Escape");
        const level = i === 2 ? p.locator(".level-panel") : chrome;
        if (i === 2) await chrome.locator(".tile").click();
        const slider = level.locator("input");
        await slider.evaluate((e, n) => {
          for (let v = 1; v <= n; v++) {
            e.value = v;
            e.dispatchEvent(new Event("input", { bubbles: true }));
          }
        }, 50 + i);
        await p.waitForFunction((n) => window.sessions[0].volume === n, 50 + i);
        assert.deepEqual(
          await p.evaluate(() => window.sessions.slice(1).map((a) => a.volume)),
          [64, 88, 62],
        );
        const mute =
          i === 0 ? chrome.locator(".percent") : level.locator(".speaker");
        await mute.click();
        await p.waitForFunction(() => window.sessions[0].muted);
        await mute.click();
        await p.waitForFunction(() => !window.sessions[0].muted);
        await chrome.hover();
        await p.mouse.wheel(0, -95);
        await p.waitForFunction((n) => window.sessions[0].volume === n, 52 + i);
        if (i === 2) {
          await p.keyboard.press("Escape");
          assert.equal(await p.locator(".level-panel").count(), 0);
        }
        for (const [width, height] of [
          [480, 400],
          [840, 670],
          [1150, 611],
          [1200, 812],
        ]) {
          await p.setViewportSize({ width, height });
          await p.waitForTimeout(110);
          const bounds = await chrome.evaluate((el) => [
            el.offsetWidth,
            el.parentElement.clientWidth,
            el.offsetHeight,
            el.parentElement.clientHeight,
            el.scrollWidth,
          ]);
          assert.ok(
            bounds[0] <= bounds[1] + 1 &&
              bounds[2] <= bounds[3] &&
              bounds[4] <= bounds[0] + 1,
            mode + " " + width + " " + bounds,
          );
        }
        assert.deepEqual(await stable(), original);
      }
      assert.equal(hints.size, 3);
      assert.equal(await p.evaluate(() => volumeWrites.length), 12);
      await p.evaluate(async () => {
        window.sessions[0].volume = 31;
        await refreshApps();
      });
      await p.waitForFunction(
        () => document.querySelector(".vol .percent").textContent === "31%",
      );
      await p.evaluate(() => (window.rejectVolume = true));
      await chrome.hover();
      await p.mouse.wheel(0, 95);
      await p.waitForFunction(
        () => document.querySelector(".vol .percent").textContent === "29%",
      );
      await p.waitForFunction(
        () => document.querySelector(".vol .percent").textContent === "31%",
      );
      await p.evaluate(() => {
        window.rejectVolume = false;
        document.querySelector("#notice").hidden = true;
      });
      await chrome
        .locator(".tile")
        .dragTo(p.locator('[data-slot="2"] .assignment'));
      await p.waitForFunction(
        () => window.route?.device === "chat" && !pendingMoves.size,
      );
      assert.equal(await p.locator(".level-panel").count(), 0);
      await p.reload();
      await p.waitForSelector(".vol");
      assert.equal(await p.getAttribute("html", "data-apps"), "popup");
      assert.deepEqual(errors, []);
      await p.close();
      console.log(
        locale,
        "All app volume controls, session isolation, rollback, persistence and dragging passed",
      );
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
