const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  fs = require("node:fs");
const { pathToFileURL } = require("node:url");
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const p = await b.newPage({
        locale,
        viewport: { width: 1440, height: 880 },
      });
      const errors = [];
      p.setDefaultTimeout(4500);
      p.on("pageerror", (e) => {
        errors.push(e.message);
        console.error(e.message);
      });
      const dir = ".impeccable/soundboard";
      fs.mkdirSync(dir, { recursive: true });
      const shot = async (n) => {
        if (locale === "ru-RU") {
          await p.mouse.move(2, 2);
          await p.waitForTimeout(360);
          await p.screenshot({ path: dir + "/" + n + ".png" });
        }
      };
      await require("./bridge.cjs")(p);
      await p.goto(pathToFileURL(path.resolve("ui/index.html")).href);
      await p.waitForFunction(() => running && !busy && !skeleton);
      const click = (sel) => p.locator(sel).first().click(),
        act = (a) => click('[data-act="' + a + '"]');
      const mask = async (n) =>
        p.waitForFunction((n) => window.padMask === n, n);
      await p.evaluate(async () => {
        await stop();
        devicesFixture.labels["Studio Headphones"] = "Arctis Nova 7";
        devicesFixture.labels.Speakers = "Edifier R1280";
        window.sessions = [
          ["CS2", "game", 90],
          ["Steam", "game", 25],
          ["Discord", "chat", 85],
          ["Spotify", "mix3", 65],
          ["Chrome", "mix3", 42],
          ["Telegram", "Speakers", 100],
        ].map(([n, endpoint, volume], i) => ({
          name: n + ".exe",
          pid: 23 + i,
          app_id: n.toLowerCase(),
          endpoint,
          volume,
          active: true,
        }));
        insertChannel(createChannel(2));
        insertChannel(createChannel(3));
        profile().channels[1].targets = ["Speakers"];
        routes().stream = "virtual";
        mix().buses[1].muted = [false, true, false, false];
        channel = 0;
        syncLayout();
        await power();
        await refreshApps();
      });
      const settings = async (layout) => {
        await click("#preferences-btn");
        await click("#tab-look");
        await click("#sd-settings summary");
        assert.equal(await p.locator(".sd-setting .app-sample").count(), 3);
        await click('input[name=sound-layout][value="' + layout + '"]');
        assert.equal(
          await p.innerText("#sd-settings .layout-value"),
          await p.locator("#sd-settings label:has(:checked) span").innerText(),
        );
        await shot("settings-" + layout);
        await p.keyboard.press("Escape");
        await click("#show-pads");
        await p.waitForSelector("#pad-close");
      };
      for (const [i, layout] of ["side", "library", "deck"].entries()) {
        await settings(layout);
        assert.equal(await p.getAttribute("#sd", "data-kind"), String(i + 1));
        if (i === 0) {
          await p.evaluate(() => (mix().mic_off = true));
          await act("mode-2");
          await act("sound--1");
          assert.equal(await p.evaluate(() => window.padCalls?.length || 0), 0);
          await act("mode-0");
          await act("sound--1");
          await mask(1);
          await act("stop");
          await mask(0);
          await p.evaluate(() => (mix().mic_off = false));
          await act("sound--1");
          await mask(1);
          await act("stop");
          await mask(0);
          await act("new");
          await p.fill(".sd-menu input", "FX");
          await p.locator(".sd-menu input").press("Enter");
          await act("cat-all");
          await act("move--1");
          await click('.sd-menu [data-act="group-1"]');
          await act("star--1");
          await act("star--2");
          await act("mode-1");
          await act("sound--1");
          await mask(3);
          await act("transport");
          assert.equal(await p.evaluate(() => padControl.paused), true);
          await act("transport");
          assert.equal(await p.evaluate(() => padControl.paused), false);
          await act("stream");
          await act("sound--2");
          await mask(7);
          await act("chat");
          await act("sound--1");
          await mask(5);
          await act("mode-2");
          await act("sound--1");
          await mask(4);
          await act("cat-fav");
          await act("listen");
          await mask(1);
          const id = await p.evaluate(() => {
            window.padPlaying = false;
            return padId;
          });
          await p.waitForFunction((n) => window.padId > n, id);
          await mask(1);
          await act("stop");
          await act("cat-all");
          await act("chat");
          await act("stream");
          await act("mode-1");
          await act("sound--2");
          await mask(3);
        }
        if (i === 1) {
          await act("group-1");
          assert.equal(await p.locator(".sd-row").count(), 1);
          await act("cat-all");
          await act("row--1-2");
          await mask(2);
          await act("row--1-1");
          await mask(3);
          await act("row--1-0");
          await mask(1);
        }
        if (i === 2) {
          await act("bus-1");
          await act("bus-0");
          await act("sound--1");
          await mask(2);
        }
        await shot(layout);
        for (const [width, height] of [
          [1200, 812],
          [920, 660],
          [480, 400],
          [1440, 880],
        ]) {
          await p.setViewportSize({ width, height });
          await p.waitForTimeout(390);
          const bounds = await p.evaluate(() =>
            [
              ...document.querySelectorAll(
                "#sd,.sd-head,.sd-listhead,.sd-gains,.sd-player,.sd-library,.sd-deck,.sd-trigger",
              ),
            ]
              .filter((el) => el.scrollWidth > el.clientWidth + 2)
              .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
          );
          assert.deepEqual(
            bounds,
            [],
            locale + " " + layout + " " + width + " " + JSON.stringify(bounds),
          );
          assert.ok(
            await p.locator("#sd").evaluate((el) => {
              const r = el.getBoundingClientRect();
              return r.top < innerHeight && r.bottom > 0;
            }),
          );
          if (width === 480 || width === 1200) await shot(layout + width);
          if (width === 1200 && layout === "side") {
            assert.ok(
              await p
                .locator("#sd .sd-content")
                .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
              "All nine pads fit above the player",
            );
            const visible = () =>
              p.locator(".bank").evaluate((bank) => {
                const { right } = bank.getBoundingClientRect();
                const master = bank
                  .querySelector(".master")
                  .getBoundingClientRect();
                const channels = [...bank.querySelectorAll(".channel")].map(
                  (el) => el.getBoundingClientRect(),
                );
                return [
                  Math.abs(master.left - bank.getBoundingClientRect().left) < 2,
                  channels
                    .filter(
                      (r) => r.right > master.right + 1 && r.left < right - 2,
                    )
                    .map(
                      (r) => r.left >= master.right - 1 && r.right <= right + 1,
                    ),
                  channels.at(-1).right <= right + 1,
                ];
              });
            assert.deepEqual(await visible(), [
              true,
              [true, true, true],
              false,
            ]);
            await click("#jump-channel");
            assert.deepEqual(await visible(), [true, [true, true, true], true]);
            await click("#jump-channel");
            assert.deepEqual(await visible(), [
              true,
              [true, true, true],
              false,
            ]);
          }
        }
        await act("stop");
        await mask(0);
        await click("#pad-close");
        await p.waitForSelector("#sd", { state: "detached" });
      }
      await p.reload();
      await p.waitForFunction(() => running && !busy);
      await click("#show-pads");
      await act("cat-fav");
      assert.equal(await p.getAttribute("#sd", "data-kind"), "3");
      assert.equal(await p.locator(".sd-pad").count(), 2);
      await p.fill(".sd-search input", locale === "ru-RU" ? "Старт" : "Start");
      assert.equal(await p.locator(".sd-pad").count(), 1);
      assert.deepEqual(errors, []);
      console.log(locale, "soundboard passed");
      await p.close();
    }
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
