// Exercise app grouping and observe the actual flow independently of a
// successful Windows preference write. All process and device IDs are fake.
const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const path = require("node:path"),
  fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const ru = locale === "ru-RU",
        dir = ".impeccable/" + (ru ? "review" : "review-light");
      fs.mkdirSync(dir, { recursive: true });
      const page = await browser.newPage({
        locale,
        viewport: { width: 920, height: 660 },
      });
      page.setDefaultTimeout(5800);
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await require("./bridge.cjs")(page);
      if (!ru)
        await page.addInitScript(() =>
          localStorage.setItem("fadewire.theme", "light"),
        );
      await page.goto(pathToFileURL(path.resolve("ui/index.html")).href);
      await page.waitForSelector(".tile");
      await page.evaluate(async () => {
        window.sessions = [
          {
            pid: 100,
            app_id: "exe-chrome",
            name: "chrome.exe",
            endpoint: "Speakers",
            active: true,
            has_signal: true,
          },
          {
            pid: 101,
            app_id: "exe-chrome",
            name: "chrome.exe",
            endpoint: "Speakers",
            active: true,
            has_signal: false,
          },
          {
            pid: 102,
            app_id: "exe-chrome",
            name: "chrome.exe",
            endpoint: "game",
            active: false,
            has_signal: false,
          },
        ];
        await refreshApps();
        window.flows = {
          1: { packets: true, signal: true },
          6: { packets: false, signal: false },
        };
      });
      const click = (sel) => page.locator(sel).first().click();
      await click("#stream-mode");
      await page.waitForFunction(() => streaming() && !busy);
      await click("#notice");
      const tile = page.locator(".tile").filter({ hasText: "chrome" });
      const target = page.locator('[data-slot="1"] .assignment');
      const drop = async () => {
        await tile.dragTo(target);
        await page.waitForFunction(() => !pendingMoves.size);
      };
      const reset = async () =>
        page.evaluate(async () => {
          window.sessions[0].endpoint = "Speakers";
          window.sessions[1].endpoint = "Speakers";
          window.sessions[0].has_signal = true;
          window.sessions[0].active = true;
          window.sessions[2].active = false;
          window.ignoreRoute = false;
          document.querySelector("#notice").hidden = true;
          await refreshApps();
        });
      await drop();
      assert.equal(await tile.count(), 1);
      assert.equal(await page.locator('[data-slot="1"] .tile').count(), 1);
      assert.deepEqual(
        await page.evaluate(() => window.sessions.map((a) => a.endpoint)),
        ["game", "game", "game"],
      );
      assert.equal(await page.evaluate(() => window.route.appId), "exe-chrome");
      await click(".stream-status");
      await page.waitForSelector("#flow-game.signal");
      assert.equal(
        await page.textContent("#flow-stream"),
        ru ? "Нет захвата" : "No capture client",
      );
      assert.equal(
        await page.getAttribute("#game-send", "aria-checked"),
        "false",
      );
      const prior = await page.evaluate(() => JSON.stringify(mix().buses[0]));
      await click("#game-send");
      await page.waitForFunction(() => !window.applied.buses[1].muted[0]);
      assert.equal(
        await page.evaluate(() => JSON.stringify(mix().buses[0])),
        prior,
      );
      assert.equal(
        await page.evaluate(() => mix().buses[1].muted.at(-1)),
        true,
      );
      await page.evaluate(() => {
        window.flows[6].packets = true;
        watchDiagnostics();
      });
      await page.waitForFunction(
        () =>
          document.querySelector("#flow-stream").textContent ===
          tr("silentAudio"),
      );
      await page.evaluate(() => {
        window.gameToStream = true;
        window.flows[6].signal = true;
        watchDiagnostics();
      });
      await page.waitForSelector("#flow-stream.signal");
      await page.waitForSelector("#flow-send.signal");
      await page.waitForSelector("#flow-monitor.signal");
      await page.mouse.move(2, 2);
      await page
        .locator("#preferences")
        .screenshot({ path: dir + "/stream-check.png" });
      await page.keyboard.press("Escape");
      await click(".tile");
      await click("#undo-output");
      await page.waitForFunction(() => window.undoTicket === 29 && !tileMenu);
      await page.waitForSelector(".master .tile.unmanaged");
      // An old, inactive Game session is not proof of a successful switch.
      await reset();
      await page.evaluate(() => (window.ignoreRoute = true));
      await drop();
      await page.waitForSelector("[data-route-action=undoOutput]");
      assert.equal(await page.locator(".master .tile.unmanaged").count(), 1);
      assert.ok(
        (await page.textContent("#notice")).includes(
          ru ? "прежний выход" : "old output",
        ),
      );
      await click("[data-route-action=windowsMixer]");
      assert.ok(await page.evaluate(() => window.volumeSettings));
      // Chrome reopens the audio service with a new PID during the first write.
      await reset();
      await page.evaluate(() => {
        window.delayRoute = true;
        window.routeCalls = 0;
        window.releaseRoute = null;
        window.ignoreRoute = true;
      });
      await tile.dragTo(target);
      await page.waitForFunction(() => window.releaseRoute);
      await page.evaluate(async () => {
        window.sessions[0] = { ...window.sessions[0], pid: 191 };
        window.releaseRoute();
        await Promise.resolve();
        window.ignoreRoute = false;
      });
      await page.waitForFunction(() => pendingMoves.size === 0);
      assert.equal(await page.evaluate(() => window.routeCalls), 2);
      assert.equal(await page.locator('[data-slot="1"] .tile').count(), 1);
      // A late activation beyond alpha 23's 1.7 seconds must be recognized.
      await reset();
      await page.evaluate(() => {
        window.ignoreRoute = true;
        setTimeout(() => {
          window.sessions[0].endpoint = "game";
        }, 2150);
      });
      await drop();
      assert.equal(await page.locator('[data-slot="1"] .tile').count(), 1);
      assert.ok(await page.isHidden("#notice"));
      await reset();
      await page.evaluate(() => {
        window.flows[1] = { packets: false, signal: false };
      });
      await drop();
      await page.waitForSelector("[data-route-action=health]");
      assert.ok(
        (await page.textContent("#notice")).includes(
          ru ? "нет сигнала" : "no signal",
        ),
      );
      await click("[data-route-action=reconnectCable]");
      await page.waitForFunction(
        () => !busy && running && window.repair?.length === 1,
      );
      assert.deepEqual(await page.evaluate(() => window.repair), [1]);
      await reset();
      await drop();
      await click("[data-route-action=undoOutput]");
      await page.waitForSelector(".master .tile.unmanaged");
      await reset();
      await page.evaluate(() => {
        window.flows[1] = { packets: true, signal: false, muted: true };
      });
      await drop();
      await page.waitForSelector("[data-route-action=windowsMixer]");
      assert.ok(
        (await page.textContent("#notice")).includes(ru ? "отключён" : "muted"),
      );
      assert.deepEqual(errors, []);
      console.log(
        locale,
        "Chrome helper, delayed activation, rollback and Game → Stream passed",
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
