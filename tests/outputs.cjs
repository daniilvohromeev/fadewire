// Exercise the real mixer and profile transitions through the isolated Tauri bridge.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const ru = locale === "ru-RU";
      const dir = ".impeccable/output-review";
      fs.mkdirSync(dir, { recursive: true });
      const p = await browser.newPage({
        locale,
        viewport: { width: 1180, height: 678 },
      });
      p.setDefaultTimeout(4500);
      const errors = [];
      p.on("pageerror", (e) => errors.push(e.message));
      await require("./bridge.cjs")(p);
      await p.goto(pathToFileURL(path.resolve("ui/index.html")).href);
      const click = (s) => p.locator(s).click();
      const ready = () =>
        p.waitForFunction(() => !busy && running && !skeleton);
      const snap = async (name) => {
        if (!ru) return;
        await p.mouse.move(1, 1);
        await p.waitForTimeout(180);
        await p.screenshot({ path: dir + "/" + name + ".png" });
      };
      const master = "#master-output",
        options = "#output-menu button";
      await ready();
      const startCount = await p.evaluate(() => window.starts);
      await click(master);
      await p.keyboard.press("Enter");
      assert.equal(await p.evaluate(() => window.starts), startCount);
      await p.evaluate(async () => {
        await stop();
        devicesFixture.labels["Studio Headphones"] = "Arctis Nova 7";
        devicesFixture.labels.Speakers = "Edifier R1280";
        devicesFixture.labels["Auxiliary DAC"] = "USB DAC";
        window.sessions = [
          ["CS2", "game"],
          ["Discord", "chat"],
          ["Spotify", "mix3"],
          ["Chrome", "mix3"],
          ["Telegram", "Speakers"],
        ].map(([n, endpoint], i) => ({
          name: n + ".exe",
          pid: 23 + i,
          app_id: n.toLowerCase(),
          endpoint,
          active: true,
        }));
        insertChannel(createChannel(2));
        insertChannel(createChannel(3));
        if (language() === "ru") profile().channels[1].name = "Общение";
        profile().channels[1].targets = ["Speakers"];
        routes().stream = "virtual";
        mix().buses[0].levels = [0.82, 0.7, 0.53, 0.85];
        mix().buses[1].levels = [0.57, 0.7, 0.32, 0.78];
        mix().buses[1].muted = [false, true, false, false];
        channel = 0;
        syncLayout();
        await power();
        await refreshApps();
      });
      await ready();
      const summary = () => p.locator(master + " span").innerText();
      const two = ru ? "2 выхода" : "2 outputs";
      assert.equal(await summary(), two);
      assert.equal(
        await p.locator(".source.separate span").innerText(),
        "Edifier R1280",
      );
      assert.equal(
        await p.locator('[data-slot="5"] .source.separate').count(),
        0,
      );
      for (const theme of ["dark", "light"]) {
        for (const palette of await p.evaluate(() => Object.keys(palettes()))) {
          await p.evaluate(
            ([t, p]) => {
              setTheme(t);
              choosePalette(p);
            },
            [theme, palette],
          );
          if (palette === "cobalt") await snap(theme);
          await click(master);
          assert.deepEqual(
            await p.locator("#output-menu small").allTextContents(),
            ru
              ? ["Игра · Медиа", "Общение", "Не используется"]
              : ["Game · Media", "Chat", "Not in use"],
          );
          assert.equal(
            await p.locator("#output-menu [aria-checked=true]").count(),
            0,
          );
          const fits = await p.evaluate(() =>
            [
              ...document.querySelectorAll(
                "#master-output span,.source.separate span,#output-menu button",
              ),
            ].every((el) => el.clientWidth >= el.scrollWidth),
          );
          assert.ok(fits, locale + " " + theme + " " + palette);
          if (palette === "cobalt" || palette === "lime")
            await snap(theme + "-" + palette + "-menu");
          await p.keyboard.press("Escape");
          assert.equal(
            await p.evaluate(() => document.activeElement.id),
            "master-output",
          );
        }
      }
      await p.evaluate(() => {
        setTheme("dark");
        choosePalette("cobalt");
      });
      await p.setViewportSize({ width: 480, height: 400 });
      await p.waitForSelector(".desk.rows");
      await snap("compact");
      assert.ok(
        await p
          .locator(master + " span")
          .evaluate((el) => el.clientWidth >= el.scrollWidth),
      );
      await click(master);
      assert.ok(
        await p
          .locator("#output-menu")
          .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
      );
      await p.keyboard.press("End");
      await p.keyboard.press("Escape");
      await p.setViewportSize({ width: 1180, height: 678 });
      await p.waitForSelector(".desk:not(.rows)");
      const snapshot = () =>
        p.evaluate(() => [
          activeGraph.microphone,
          activeGraph.stream,
          mix(),
          window.connections,
          window.slots,
        ]);
      const before = await snapshot();
      await p.evaluate(() => (window.failNextStart = true));
      await click(master);
      await p.locator(options).last().click();
      await ready();
      assert.equal(await summary(), two);
      assert.deepEqual(await p.evaluate(() => activeGraph.targets), [
        ["Studio Headphones"],
        ["Speakers"],
        ["Studio Headphones"],
        [],
      ]);
      assert.deepEqual(await snapshot(), before);
      await click("#notice");
      // Selecting the existing main output must clear the override too.
      await click(master);
      await p.keyboard.press("Enter");
      await ready();
      assert.equal(await summary(), "Arctis Nova 7");
      assert.equal(await p.locator(".source.separate").count(), 0);
      assert.deepEqual(await snapshot(), before);
      await snap("unified");
      await click(master);
      await p.keyboard.press("ArrowDown");
      await p.keyboard.press("Enter");
      await ready();
      assert.deepEqual(await p.evaluate(() => activeGraph.targets), [
        ["Speakers"],
        ["Speakers"],
        ["Speakers"],
        [],
      ]);
      assert.deepEqual(await snapshot(), before);
      assert.equal(
        await p.evaluate(
          () =>
            JSON.parse(localStorage.getItem("fadewire.v3")).profiles[0].routes
              .monitor,
        ),
        "Speakers",
      );
      await click('[data-slot="1"] .source');
      await p.locator(".target").first().check();
      await p.locator(".target").last().check();
      await click("#apply-channel");
      await ready();
      assert.equal(await summary(), ru ? "3 выхода" : "3 outputs");
      assert.equal(await p.locator(".source.separate b").innerText(), "+1");
      await click("#power");
      await p.waitForFunction(() => !running && !busy);
      await p.evaluate(() => profile().exclude.push("Auxiliary DAC"));
      await click(master);
      assert.equal(await p.locator(options).count(), 2);
      await p.locator(options).first().click();
      await p.waitForFunction(() => !busy);
      assert.deepEqual(
        await p.evaluate(() => [
          running,
          routes().monitor,
          profile().channels.map((c) => c.targets),
        ]),
        [false, "Studio Headphones", [[], [], [], []]],
      );
      assert.deepEqual(errors, []);
      console.log(
        locale,
        "Output selection and rollback passed for six palettes in both themes",
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
