// Exercise app grouping and observe the actual flow independently of a
// successful Windows preference write. All process and device IDs are fake.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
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
      await page.goto(await require("./local-ui.cjs")(page.context()));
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
      assert.equal(
        await page.textContent("#probe-title"),
        ru ? "Звук игры в эфире" : "Game audio on stream",
      );
      await page.mouse.move(2, 2);
      await page
        .locator("#preferences")
        .screenshot({ path: dir + "/stream-check.png" });
      await page.keyboard.press("Escape");
      await click(".tile");
      assert.equal(await page.locator("dialog[open]").count(), 0);
      await page.keyboard.press("Control+z");
      await page.waitForFunction(() => window.undoTicket === 29);
      await page.waitForSelector(".master .tile.unmanaged");
      // An old, inactive Game session is not proof of a successful switch.
      await reset();
      await page.evaluate(() => (window.ignoreRoute = true));
      await drop();
      assert.equal(
        await page.locator("[data-route-action=undoOutput]").count(),
        0,
      );
      assert.equal(await page.locator(".master .tile.unmanaged").count(), 1);
      assert.ok(
        (await page.textContent("#route-feedback")).includes(
          ru ? "прежнее назначение" : "previous Windows preference",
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
      // A delayed live session inside the verification window is recognized.
      await reset();
      await page.evaluate(() => {
        window.ignoreRoute = true;
        setTimeout(() => {
          window.sessions[0].endpoint = "game";
        }, 350);
      });
      await drop();
      assert.equal(await page.locator('[data-slot="1"] .tile').count(), 1);
      assert.ok(await page.isHidden("#notice"));
      await reset();
      await page.evaluate(() => {
        window.flows[1] = { packets: false, signal: false };
      });
      await drop();
      await page.waitForSelector("[data-route-action=reconnectCable]");
      assert.ok(
        (await page.textContent("#route-feedback")).includes(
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
        (await page.textContent("#route-feedback")).includes(
          ru ? "отключён" : "muted",
        ),
      );
      // Windows default is not necessarily Game. Return Chrome to every
      // default after explicitly pinning it to a different virtual channel.
      await reset();
      await page.evaluate(async () => {
        await stop();
        for (const slot of [2, 3, 4]) insertChannel(createChannel(slot));
        syncLayout();
        await power();
        window.flows = {};
      });
      const move = async (slot) => {
        const id = await page.evaluate((n) => endpoint(n), slot);
        // The middle of AUX sits in the bottom auto-scroll zone at 920 × 660.
        // Drop inside the assignment before the list scrolls to the mic.
        await tile.dragTo(
          page.locator('[data-slot="' + slot + '"] .assignment'),
          { targetPosition: { x: 24, y: 8 } },
        );
        await page.waitForFunction(
          (dest) => !pendingMoves.size && window.sessions[0].endpoint === dest,
          id,
        );
        assert.equal(await tile.count(), 1);
      };
      for (const slot of [1, 2, 3, 4]) {
        const dest = await page.evaluate(async (n) => {
          window.devicesFixture.system_default = endpoint(n);
          if (window.preference === null)
            for (const s of window.sessions)
              if (s.active) s.endpoint = endpoint(n);
          await refreshDevices();
          return endpoint(n);
        }, slot);
        for (const other of [1, 2, 3, 4].filter((n) => n !== slot)) {
          await move(other);
          assert.equal(
            await page.evaluate(() => window.preference),
            await page.evaluate((n) => endpoint(n), other),
          );
          await tile.click();
          assert.equal(await page.locator("dialog[open]").count(), 0);
          assert.ok(await page.isHidden("#notice"));
          assert.equal(await page.locator(".channel[data-default]").count(), 1);
          assert.equal(
            await page
              .locator(".channel[data-default]")
              .getAttribute("data-slot"),
            String(slot),
          );
          await move(slot);
          assert.equal(await page.evaluate(() => window.preference), dest);
          assert.equal(await page.evaluate(() => window.route.device), dest);
          assert.equal(await page.evaluate(() => audioLog[0]?.key), "pinSaved");
          assert.ok(await page.isHidden("#setup-hint"));
          assert.ok(await page.isHidden("#notice"));
          assert.equal(await page.locator("dialog[open]").count(), 0);
          assert.ok(await page.evaluate(() => running));
        }
      }
      // Drop while paused. Chrome later opens a fresh audio process on
      // physical speakers despite the persisted selection.
      await page.evaluate(async () => {
        devicesFixture.system_default = endpoint(1);
        await refreshDevices();
      });
      await move(2);
      await page.evaluate(async () => {
        window.sessions.forEach((s) => {
          s.active = false;
          s.has_signal = false;
        });
        await refreshApps();
      });
      await move(1);
      assert.equal(await page.evaluate(() => window.preference), "game");
      await page.evaluate(async () => {
        window.routeCalls = 0;
        window.sessions = [
          {
            ...window.sessions[0],
            pid: 333,
            endpoint: "Speakers",
            active: true,
            has_signal: true,
          },
        ];
        await refreshApps();
      });
      assert.equal(await page.evaluate(() => window.routeCalls), 0);
      assert.equal(await page.locator(".master .tile").count(), 1);
      await move(1);
      assert.equal(await page.evaluate(() => window.routeCalls), 1);
      await click("#preferences-btn");
      await click("#tab-health");
      const routeRow = page
        .locator("#route-report tbody tr")
        .filter({ hasText: "chrome.exe" })
        .first();
      await routeRow.waitFor();
      const cells = await routeRow.locator("th,td").allTextContents();
      assert.deepEqual(cells.slice(0, 2), ["chrome.exe", "Fadewire Game"]);
      assert.ok(cells[2].length > 0);
      assert.equal(await page.locator("#route-report thead th").count(), 3);
      await page.locator("#route-report").scrollIntoViewIfNeeded();
      await page
        .locator("#preferences")
        .screenshot({ path: dir + "/routes.png" });
      assert.ok(
        !(await page.evaluate(() => reportText)).includes("chrome.exe"),
      );
      await page.keyboard.press("Escape");
      // Same PID resumes on the wrong physical device after a silent gap.
      await page.evaluate(async () => {
        window.sessions[0].active = false;
        await refreshApps();
        window.sessions[0].active = true;
        window.sessions[0].endpoint = "Speakers";
        await refreshApps();
      });
      assert.equal(await page.evaluate(() => window.routeCalls), 1);
      assert.equal(await page.locator(".master .tile").count(), 1);
      await move(4);
      await tile.press("Alt+ArrowLeft");
      await page.waitForFunction(
        () => !pendingMoves.size && window.sessions[0].endpoint === endpoint(3),
      );
      await tile.press("Alt+ArrowRight");
      await page.waitForFunction(
        () => !pendingMoves.size && window.sessions[0].endpoint === endpoint(4),
      );
      assert.ok(await page.isHidden("#notice"));
      // Explicitly assigned apps do not follow a later Windows default change.
      await page.evaluate(async () => {
        devicesFixture.system_default = "Speakers";
        await refreshDevices();
      });
      assert.equal(await page.locator('[data-slot="4"] .tile').count(), 1);
      assert.ok(await page.isHidden("#setup-hint"));
      await move(1);
      assert.equal(await page.evaluate(() => window.preference), "game");
      assert.equal(
        await page.evaluate(() => devicesFixture.system_default),
        "Speakers",
      );
      // Real user sequence. Game is the default, Chrome is audible on Chat.
      // Each gesture assigns only the selected real strip.
      await page.evaluate(async () => {
        await stop();
        window.routeCalls = 0;
        devicesFixture.system_default = "game";
        window.sessions[0].endpoint = "chat";
        window.sessions.push({
          ...window.sessions[0],
          name: "Discord.exe",
          pid: 181,
          app_id: "exe-discord",
        });
        window.flows = {
          1: { packets: true, signal: true },
        };
        await power();
        await refreshApps();
      });
      const inSlot = async (slot) => {
        assert.equal(await tile.count(), 1);
        assert.equal(
          await page
            .locator('[data-slot="' + slot + '"] .tile')
            .filter({ hasText: "chrome" })
            .count(),
          1,
        );
      };
      const drag = async (slot) => {
        await tile.dragTo(
          page.locator('[data-slot="' + slot + '"] .assignment'),
          { targetPosition: { x: 24, y: 8 } },
        );
        await page.waitForFunction(() => !pendingMoves.size);
        await inSlot(slot);
      };
      // Discord opens Chat for a live call and Media for notifications.
      // Media can have a peak during a pause in the conversation.
      await page.evaluate(async () => {
        const voice = window.sessions[1];
        const media = {
          ...voice,
          pid: 182,
          endpoint: endpoint(3),
          preferred: true,
          has_signal: true,
        };
        voice.has_signal = false;
        window.sessions.push(media);
        apps = [media];
        await refreshApps();
      });
      const discord = page.locator(".tile").filter({ hasText: "Discord" });
      const discordOn = async (slot) => {
        assert.equal(await discord.count(), 1);
        assert.equal(
          await page
            .locator('[data-slot="' + slot + '"] .tile')
            .filter({ hasText: "Discord" })
            .count(),
          1,
        );
      };
      await discordOn(2);
      await page.evaluate(async () => {
        window.sessions[1].active = false;
        await refreshApps();
      });
      await discordOn(3);
      await page.evaluate(async () => {
        window.sessions[1].active = true;
        window.sessions[2].active = false;
        await refreshApps();
      });
      await discordOn(2);
      await page.evaluate(async () => {
        window.sessions.pop();
        window.sessions[1].has_signal = true;
        await refreshApps();
      });
      assert.equal(
        await page.evaluate(() => {
          const first = {
            ...window.sessions[1],
            name: "Other.exe",
            app_id: "other",
            endpoint: endpoint(3),
          };
          const assigned = { ...first, preferred: true, endpoint: endpoint(2) };
          return selectSessions([first, assigned], [first])[0].endpoint;
        }),
        "chat",
      );
      await inSlot(2);
      const starts = await page.evaluate(() => window.starts);
      await drag(1);
      assert.deepEqual(
        await page.evaluate(() => [
          window.preference,
          window.sessions[1].endpoint,
          window.routeCalls,
        ]),
        ["game", "chat", 1],
      );
      await page.keyboard.press("Control+z");
      await page.waitForFunction(() => window.sessions[0].endpoint === "chat");
      await inSlot(2);
      for (const slot of [1, 2, 3, 4, 1]) {
        await drag(slot);
        assert.equal(
          await page.evaluate(() => window.preference),
          await page.evaluate((n) => endpoint(n), slot),
        );
      }
      assert.equal(await page.evaluate(() => window.starts), starts);
      await page.evaluate(async () => {
        window.sessions[0].endpoint = "chat";
        window.ignoreRoute = true;
        window.routeCalls = 0;
        await refreshApps();
      });
      await drop();
      await inSlot(2);
      assert.deepEqual(
        await page.evaluate(() =>
          lastMoveTrace.attempts.map((x) => [x.port, x.stage, x.restored]),
        ),
        [[1, "noSession", true]],
      );
      await page.evaluate(async () => {
        for (let i = 0; i < 5; i++) {
          window.sessions[0].pid++;
          window.sessions[0].active = !!(i % 2);
          await refreshApps();
        }
        window.sessions[0].active = true;
        await refreshApps();
      });
      assert.equal(await page.evaluate(() => window.routeCalls), 1);
      await page.evaluate(() => {
        window.ignoreRoute = false;
        window.flows[1] = { packets: false, signal: false };
      });
      await tile.dragTo(target);
      await page.waitForFunction(
        () => pendingMoves.size && window.sessions[0].endpoint === "game",
      );
      await page.waitForTimeout(1050);
      await page.evaluate(
        () => (window.flows[1] = { packets: true, signal: true }),
      );
      await page.waitForFunction(() => !pendingMoves.size);
      await inSlot(1);
      await click("#preferences-btn");
      await click("#tab-health");
      await page.waitForFunction(() =>
        document
          .querySelector("#health-live")
          .textContent.includes(tr("lastTransfer")),
      );
      const report = await page.evaluate(() => JSON.parse(reportText).lastMove);
      assert.equal(report.systemDefault, 1);
      assert.deepEqual(
        report.attempts.map((step) => step.port),
        [1],
      );
      assert.doesNotMatch(
        JSON.stringify(report),
        /chrome|discord|speakers|exe-|pid/i,
      );
      await page.keyboard.press("Escape");
      // Saving 24-bit Game while a Chrome move is pending must queue the
      // switch. A four-byte 24-bit layout is remembered for the next boot.
      await page.evaluate(async () => {
        window.sessions[0].endpoint = "chat";
        window.delayRoute = true;
        window.releaseRoute = null;
        sessionStorage.setItem("test24", "wide");
        await refreshApps();
      });
      await tile.dragTo(target);
      await page.waitForFunction(
        () => window.releaseRoute && pendingMoves.size,
      );
      await click('[data-slot="1"] .cable-label');
      await page.selectOption("#channel-sheet [data-encoding]", "pcm24");
      await page.selectOption("#channel-sheet [data-rate]", "48000");
      await click("#apply-channel");
      await page.waitForFunction(() =>
        document
          .querySelector("#format-progress")
          .textContent.includes(tr("waitingForMove")),
      );
      assert.equal(await page.evaluate(() => window.retunes || 0), 0);
      await page.evaluate(() => window.releaseRoute());
      await page.waitForFunction(
        () => !busy && !pendingMoves.size && window.retunes === 1,
      );
      await inSlot(1);
      assert.deepEqual(
        await page.evaluate(() => [
          window.preference,
          savedCable(1),
          devices.formats[1].encoding,
          data.wide24[1],
          window.starts,
        ]),
        ["game", { encoding: "pcm24", rate: 48000 }, "pcm24", 48000, starts],
      );
      await page.reload();
      await page.waitForFunction(() => running && !skeleton);
      assert.deepEqual(
        await page.evaluate(() => [
          window.connectedFormats[0],
          devices.formats[1],
          playbackChecks.get(1).verified,
        ]),
        [
          { encoding: "pcm24in32", rate: 48000 },
          { encoding: "pcm24", rate: 48000 },
          true,
        ],
      );
      await page.evaluate(async () => {
        window.sessions = [
          {
            name: "chrome.exe",
            pid: 390,
            app_id: "exe-chrome",
            active: true,
            has_signal: true,
            endpoint: endpoint(2),
          },
        ];
        window.flows = { 1: { packets: true, signal: true } };
        await refreshApps();
      });
      await drag(1);
      assert.equal(await page.evaluate(() => window.routeCalls), 1);
      assert.equal(await page.evaluate(() => window.preference), "game");
      await page.evaluate(async () => {
        window.replaceEndpoint = "game-new";
        await changeCable(1, { encoding: "pcm16", rate: 48000 });
      });
      assert.deepEqual(
        await page.evaluate(() => [
          window.preference,
          window.route.legacy,
          window.routeCalls,
        ]),
        ["game-new", ["game"], 2],
      );
      await inSlot(1);
      await page.evaluate(async () => {
        window.preference = "Speakers";
        window.replaceEndpoint = "game-another";
        await changeCable(1, { encoding: "pcm24", rate: 48000 });
      });
      assert.deepEqual(
        await page.evaluate(() => [window.preference, window.routeCalls]),
        ["Speakers", 2],
      );
      assert.deepEqual(errors, []);
      console.log(
        locale,
        "Chrome helper, delayed activation, rollback, Game audio on stream, all 12 Windows default pairs, direct transfers, undo, Discord, 24-bit save during drop and restart passed",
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
