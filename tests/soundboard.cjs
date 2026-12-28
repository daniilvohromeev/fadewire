const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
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
      // Avoid covering the visible player with an unrelated update notice.
      await p.addInitScript(() =>
        localStorage.setItem(
          "fadewire.updates.v1",
          JSON.stringify({ mode: "manual" }),
        ),
      );
      const url = await require("./local-ui.cjs")(p.context());
      await p.goto(url);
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
        await p
          .locator('input[name=sound-layout][value="' + layout + '"]')
          .check();
        await p.waitForFunction(
          (value) =>
            (localStorage.getItem("fadewire.soundboardLayout") ?? "side") ===
            value,
          layout,
        );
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
        assert.equal(await p.locator(".sd-switches button").count(), 3);
        const recipients = () =>
          p
            .locator(".sd-switches button")
            .evaluateAll((items) =>
              items.map((item) => item.getAttribute("aria-pressed")),
            );
        assert.deepEqual(await recipients(), ["true", "false", "false"]);
        assert.equal(await p.locator("[data-gain=out]").count(), 0);
        await shot(layout + "-idle");
        await click("#pad-add");
        await shot(layout + "-add");
        await p.keyboard.press("Escape");
        // Keyboard shortcuts must not start a sound beneath an import prompt.
        const callsBefore = await p.evaluate(
          () => window.padCalls?.length || 0,
        );
        const kind = i === 2 ? "uwupad" : "list";
        await click("#pad-add");
        await act("import-" + kind);
        await p.waitForSelector("#pad-import[open]");
        await p.keyboard.press("1");
        await p.keyboard.press("Shift+1");
        await p.keyboard.press("Escape");
        await p.waitForSelector("#pad-import", { state: "hidden" });
        assert.equal(
          await p.evaluate(() => window.padCalls?.length || 0),
          callsBefore,
        );
        assert.equal(await p.getAttribute("#sd", "data-kind"), String(i + 1));
        if (i === 1) assert.ok(await p.isVisible("#sound-library"));
        await act("bus-0");
        assert.deepEqual(await recipients(), ["true", "false", "false"]);
        await p.waitForTimeout(100);
        if (i === 0) {
          await p.evaluate(() => (mix().mic_off = true));
          await act("bus-1");
          await act("bus-0");
          assert.equal(await p.locator("[data-gain=me]").count(), 0);
          await act("sound--1");
          assert.equal(await p.evaluate(() => window.padCalls?.length || 0), 0);
          await act("bus-0");
          await act("bus-1");
          await act("sound--1");
          await mask(1);
          await act("stop");
          await mask(0);
          await p.evaluate(() => (mix().mic_off = false));
          await act("sound--1");
          await mask(1);
          await act("stop");
          await mask(0);
          await act("folders");
          await act("new");
          await p.fill(".sd-menu input", "FX");
          await p.locator(".sd-menu input").press("Enter");
          await act("cat-all");
          await act("move--1");
          await click('.sd-menu [data-act="group-1"]');
          await act("star--1");
          await act("star--2");
          await act("bus-1");
          await act("sound--1");
          await mask(3);
          await act("transport");
          assert.equal(await p.evaluate(() => padControl.paused), true);
          await act("transport");
          assert.equal(await p.evaluate(() => padControl.paused), false);
          await act("bus-2");
          await act("sound--2");
          await mask(7);
          await act("bus-1");
          await act("sound--1");
          await mask(5);
          await act("bus-0");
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
          await act("bus-1");
          await act("sound--1");
          await mask(6);
          await act("bus-2");
          await act("bus-0");
          await act("sound--2");
          await mask(3);
        }
        if (i === 1) {
          await act("group-1");
          assert.equal(await p.locator(".sd-row").count(), 1);
          await act("cat-all");
          assert.equal(await p.locator(".sd-row .sd-send").count(), 9);
          for (const route of [2, 3, 1]) {
            if (route === 1)
              await p.locator('[data-id="-1"]').click({ button: "right" });
            else await act("move--1");
            await act("once--1-" + route);
            await mask(route);
            assert.deepEqual(await recipients(), ["true", "false", "false"]);
          }
          await act("stop");
          await act("bus-1");
          await act("sound--1");
          await mask(3);
        }
        if (i === 2) {
          await act("bus-1");
          await act("bus-0");
          await act("sound--1");
          await mask(2);
        }
        const initial = await recipients();
        await p
          .locator('[data-act="sound--2"]')
          .click({ modifiers: ["Shift"] });
        await mask(1);
        assert.deepEqual(await recipients(), initial);
        await act("stop");
        await p.keyboard.press("Shift+1");
        await mask(1);
        assert.deepEqual(await recipients(), initial);
        await act("stop");
        await p.keyboard.press("1");
        await mask(i === 2 ? 2 : 3);
        await shot(layout);
        for (const [width, height] of [
          [1200, 812],
          [920, 660],
          [480, 400],
          [1440, 880],
        ]) {
          await p.setViewportSize({ width, height });
          await p.waitForTimeout(390);
          if (width === 480) {
            if (layout === "deck") {
              const insets = await p
                .locator(".sd-tabs button")
                .evaluateAll((buttons) =>
                  buttons.map((button) => {
                    const rect = button.getBoundingClientRect();
                    const range = document.createRange();
                    range.selectNodeContents(button);
                    const content = range.getBoundingClientRect();
                    return [
                      content.left - rect.left,
                      rect.right - content.right,
                    ];
                  }),
                );
              assert.ok(
                insets.every(
                  ([l, r]) => l >= 8 && r >= 8 && Math.abs(l - r) < 2,
                ),
                JSON.stringify(insets),
              );
            }
            await click("#pad-add");
            assert.equal(
              await p.locator('.sd-menu [role="menuitem"]').count(),
              3,
            );
            await p.keyboard.press("End");
            assert.equal(
              await p.locator(".sd-menu :focus").getAttribute("data-act"),
              "import-uwupad",
            );
            const fits = await p.locator(".sd-menu").evaluate((el) => {
              const rect = el.getBoundingClientRect();
              const parent = el.parentElement.getBoundingClientRect();
              return (
                rect.left >= parent.left &&
                rect.right <= parent.right &&
                rect.top >= parent.top &&
                rect.bottom <= parent.bottom
              );
            });
            assert.ok(
              fits,
              "Import menu is fully visible at minimum window size",
            );
            await p.keyboard.press("Escape");
            assert.equal(await p.locator("#pad-add:focus").count(), 1);
            await mask(i === 2 ? 2 : 3);
          }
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
              const bar = el
                .querySelector(".sd-player")
                .getBoundingClientRect();
              const gains = el
                .querySelector(".sd-gains")
                .getBoundingClientRect();
              return (
                r.top < innerHeight &&
                r.bottom > 0 &&
                bar.bottom <= r.bottom + 1 &&
                gains.bottom <= r.bottom
              );
            }),
          );
          if (width === 480 || width === 1200) await shot(layout + width);
          if (width === 1200 && layout === "side") {
            assert.ok(
              await p
                .locator("#sd .sd-grid")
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
