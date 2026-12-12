// Browser-only contract tests. No devices, sessions or system settings are touched.
const dir = ".impeccable/review";
require("node:fs").mkdirSync(dir, { recursive: true });
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("node:path");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const errors = [];
    const page = await browser.newPage({
      viewport: { width: 1200, height: 812 },
    });
    page.on("pageerror", (e) => {
      console.error(e);
      errors.push(String(e));
    });
    await page.addInitScript(() => {
      const devices = {
        default_output: "Studio Headphones",
        default_input: "In · USB Microphone",
        system_default: "game",
        outputs: ["Studio Headphones", "Speakers", "Auxiliary DAC"],
        inputs: ["In · USB Microphone", "In · Webcam"],
        labels: {
          "In · Webcam": "Webcam",
          "In · USB Microphone": "USB Microphone",
          game: "Fadewire Game",
          chat: "Fadewire Chat",
        },
        sockets: {
          1: { render: "game", capture: "In · game" },
          2: { render: "chat", capture: "In · chat" },
          5: { render: "mic", capture: "In · mic" },
        },
      };
      window.devicesFixture = devices;
      window.sessions = ["Discord", "Music", "Browser", "Game"].map((n, i) => ({
        name: n + ".exe",
        pid: 23 + i,
        endpoint: "game",
        volume: 0.75,
        muted: false,
        active: true,
      }));
      window.handlers = {};
      window.captionLog = [];
      window.maximized = false;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" } },
        transformCallback: () => 1,
        invoke: async (cmd, args) => {
          if (cmd === "plugin:snap-layout|update_snap_bounds") {
            window.overlayRect = args;
            return;
          }
          if (cmd.startsWith("plugin:event|")) return 1;
          return window.captionLog.push(cmd);
        },
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
        unregisterListener: () => {},
      };
      const desktop = {
        isMaximized: async () => window.maximized,
        onResized: async (fn) => {
          window.resizeCaption = fn;
        },
        minimize: async () => window.captionLog.push("minimize"),
        close: async () => window.captionLog.push("close"),
        toggleMaximize: async () => {
          window.maximized = !window.maximized;
          window.captionLog.push("toggle");
        },
      };
      window.__TAURI__ = {
        window: { getCurrentWindow: () => desktop },
        core: {
          invoke: async (key, args) => {
            if (key === "system_menu")
              window.captionLog.push(args.atCursor ? "cursor-menu" : "menu");
            if (key === "driver_info")
              return {
                embedded: true,
                verified: false,
                devices: [],
                diagnostics: "Test",
              };
            if (key === "pad") window.padBytes = args.byteLength;
            if (key === "route_app") {
              if (window.failRoute) throw Error("route refused");
              window.route = args;
              window.sessions.find((a) => a.pid === args.pid).endpoint =
                args.device;
            }
            if (key === "midi_ports") return ["Desk"];
            if (key === "obs_url") return "http://127.0.0.1:49731/test.wav";
            if (key === "start") {
              window.started = structuredClone(args);
              const r = args.routes;
              const playback = r.channels.slice(0, -1);
              return {
                targets: r.channels.map((c) => [...c.targets]),
                slots: Object.fromEntries(
                  playback
                    .filter((c) => devices.sockets[c.slot])
                    .map((c) => [c.slot, devices.sockets[c.slot].render]),
                ),
                copies: playback
                  .filter((c) => !devices.sockets[c.slot] && c.copies.length)
                  .map((c) => c.slot),
                missing: playback
                  .filter((c) => !devices.sockets[c.slot] && !c.copies.length)
                  .map((c) => c.slot),
                mic_path: r.microphone ? r.mic_mode : "none",
                stream: r.stream,
              };
            }
            if (key === "apps" && window.activeApp)
              return [{ name: window.activeApp, active: true }];
            if (key === "devices") {
              await new Promise((r) => setTimeout(r, 140));
              return structuredClone(devices);
            }
            if (key === "apps") return structuredClone(window.sessions);
            if (key === "apply") window.applied = args.mix;
            if (key === "status")
              return {
                peaks: [
                  [
                    0.56, 0.43, 0.21, 0.23, 0.13, 0.09, 0.04, 0.05, 0, 0, 0.7,
                    0.62,
                  ],
                  Array(12).fill(0.12),
                ],
                drops: 0,
              };
          },
        },
        event: {
          listen: async (name, fn) => {
            window.handlers[name] = fn;
          },
        },
      };
    });
    // Optionally run Tauri's actual injected drag handler against a mock IPC bridge.
    if (process.env.TAURI_DRAG_SCRIPT) {
      const drag = require("node:fs").readFileSync(
        process.env.TAURI_DRAG_SCRIPT,
        "utf8",
      );
      await page.addInitScript({
        content: drag.replace("__TEMPLATE_os_name__", '"windows"'),
      });
    }
    if (process.env.TAURI_SNAP_SCRIPT) {
      const script = require("node:fs")
        .readFileSync(process.env.TAURI_SNAP_SCRIPT, "utf8")
        .replaceAll("__SNAP_BUTTON_ID__", '"win-maximize"')
        .replaceAll("__SNAP_DISPLAY__", "false")
        .replaceAll("__SNAP_DEBUG_COLOR__", '"transparent"')
        .replace(/__SNAP_PADDING_[A-Z]+__/g, "0");
      await page.addInitScript({ content: script });
    }
    await page.goto("file://" + path.resolve("ui/index.html"));
    page.setDefaultTimeout(2500);
    const click = (s) => page.locator(s).first().click(),
      snap = async (name) => {
        await page.screenshot({
          path: path.join(dir, name + ".png"),
          fullPage: true,
        });
        console.log(
          name,
          await page.evaluate(() => [
            document.body.scrollWidth,
            document.body.scrollHeight,
          ]),
        );
      };
    await page.waitForSelector(".boot");
    await snap("boot");
    await page.waitForSelector(".tile");
    assert.equal(await page.locator(".strip").count(), 2);
    assert.equal(await page.locator(".strip.master").count(), 0);
    assert.equal(await page.locator("#master-level").count(), 1);
    assert.equal(await page.locator('[data-slot="1"] .tile').count(), 4);
    await snap("empty");
    assert.equal(
      await page.locator("#titlebar").getAttribute("data-tauri-drag-region"),
      "deep",
    );
    await click("#win-minimize");
    await click("#win-maximize");
    assert.equal(
      await page.locator("#win-maximize").getAttribute("aria-label"),
      "Восстановить",
    );
    await page.locator("#win-maximize").press("Enter");
    await page.evaluate(() => {
      window.maximized = true;
      window.resizeCaption();
    });
    await page.waitForSelector("#titlebar.maximized");
    await page.evaluate(() => {
      window.maximized = false;
      window.resizeCaption();
    });
    await page.waitForSelector("#titlebar:not(.maximized)");
    await click("#win-menu");
    await page.locator(".drag-space").click({ button: "right" });
    await page.keyboard.press("Alt+Space");
    await click("#win-close");
    assert.deepEqual(await page.evaluate(() => window.captionLog), [
      "minimize",
      "toggle",
      "toggle",
      "menu",
      "cursor-menu",
      "menu",
      "close",
    ]);
    if (process.env.TAURI_DRAG_SCRIPT) {
      await page.locator(".drag-space").dblclick();
      assert.deepEqual(await page.evaluate(() => window.captionLog.slice(-2)), [
        "plugin:window|start_dragging",
        "plugin:window|internal_toggle_maximize",
      ]);
      await click("nav button:first-child");
      assert.equal(await page.evaluate(() => window.captionLog.length), 9);
    }
    await click('[data-slot="1"] .source');
    assert.equal(await page.locator(".target").count(), 3);
    await page.locator(".target").nth(0).check();
    await page.locator(".target").nth(1).check();
    await click("#apply-channel");
    await click('[data-slot="5"] .source');
    assert.deepEqual(
      await page.locator("#mic-source option").allTextContents(),
      ["Не выбран", "USB Microphone", "Webcam"],
    );
    await page.selectOption("#mic-mode", "original");
    await click("#apply-channel");
    assert.equal(await page.evaluate(() => requiredSlots().includes(5)), false);
    assert.equal(
      await page.evaluate(() => chooseRoutes().mic_mode),
      "original",
    );
    await click('[data-slot="5"] .source');
    await page.selectOption("#mic-mode", "auto");
    await click("#apply-channel");
    await click("#add-channel");
    await page.fill("#mix-name", "Общение");
    await click('[data-symbol="chat"]');
    await click("#apply-channel");
    assert.equal(await page.locator(".strip").count(), 3);
    await page
      .locator(".tile")
      .first()
      .dragTo(page.locator('[data-slot="2"] .assignment'));
    await page.waitForSelector('[data-slot="2"] .tile');
    assert.equal(await page.evaluate(() => window.route.device), "chat");
    assert.equal(await page.evaluate(() => window.route.pid), 23);
    await page.evaluate(() => (window.failRoute = true));
    await page
      .locator('[data-slot="2"] .tile')
      .first()
      .dragTo(page.locator('[data-slot="1"] .assignment'));
    assert.equal(await page.locator('[data-slot="2"] .tile').count(), 1);
    await page.evaluate(() => (window.failRoute = false));
    await click("#notice");
    // A stale virtual session must not mask a newly active hardware endpoint.
    await page.evaluate(async () => {
      const old = window.sessions[0];
      old.active = false;
      window.sessions.push({ ...old, active: true, endpoint: "Speakers" });
      await refreshApps();
    });
    assert.equal(await page.locator('[data-slot="2"] .tile').count(), 0);
    // One PID can legitimately play on two real, independent mix endpoints.
    await page.evaluate(async () => {
      window.sessions[0].active = true;
      window.sessions.at(-1).endpoint = "game";
      await refreshApps();
    });
    assert.equal(await page.locator('[data-slot="1"] .tile').count(), 4);
    assert.equal(await page.locator('[data-slot="2"] .tile').count(), 1);
    await page.evaluate(async () => {
      window.sessions.pop();
      await refreshApps();
    });
    // A Windows endpoint notification refreshes the hardware list without
    // opening a dialog or mutating the saved multi-output selection.
    await page.evaluate(() => {
      window.devicesFixture.outputs.push("USB Speakers");
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(() => devices.outputs.includes("USB Speakers"));
    await click('[data-slot="1"] .source');
    assert.equal(await page.locator(".target").count(), 4);
    assert.equal(await page.locator(".target:checked").count(), 2);
    await page.keyboard.press("Escape");
    await click("nav button:nth-child(2)");
    await snap("routes");
    await page.selectOption("#stream", "OBS · Fadewire");
    await click("#power");
    await page.waitForFunction(() => window.started?.routes?.channels && !busy);
    assert.deepEqual(
      await page.evaluate(() => window.started.routes.channels[0].targets),
      ["Studio Headphones", "Speakers"],
    );
    assert.equal(
      await page.evaluate(() => window.started.routes.mic_mode),
      "virtual",
    );
    assert.equal(
      await page.evaluate(() => window.started.routes.microphone),
      "In · USB Microphone",
    );
    await click(".stripname");
    await page.selectOption("#preset", "Погружение");
    await page.waitForTimeout(280);
    await page.mouse.move(8, 8);
    await snap("desktop");
    for (const [width, height] of [
      [1440, 900],
      [1101, 740],
      [981, 675],
      [876, 720],
      [760, 810],
      [660, 745],
      [626, 500],
      [550, 800],
      [480, 800],
      [480, 400],
    ]) {
      await page.setViewportSize({ width, height });
      if (process.env.TAURI_SNAP_SCRIPT) {
        await page.waitForFunction(() => {
          const r = document
            .querySelector("#win-maximize")
            .getBoundingClientRect();
          return ["x", "y", "width", "height"].every(
            (k) => window.overlayRect?.[k] === Math.round(r[k]),
          );
        });
      }
      const issues = await page.evaluate(() => {
        const result = [];
        for (const el of document.querySelectorAll(
          "header,.workspace,.strip,.editor,.eqtop,.caption-buttons,footer",
        )) {
          if (el.scrollWidth > el.clientWidth + 1)
            result.push([
              el.className || el.tagName,
              el.scrollWidth - el.clientWidth,
            ]);
        }
        for (const el of document.querySelectorAll(
          ".caption-buttons button,#win-menu,#profile,#manage,nav button",
        )) {
          const r = el.getBoundingClientRect();
          if (
            r.bottom >
              document.querySelector("header").getBoundingClientRect().bottom ||
            r.right > innerWidth ||
            !el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            )
          )
            result.push(el.id || el.tagName);
        }
        return result;
      });
      assert.deepEqual(
        issues,
        [],
        "window geometry " + width + " " + JSON.stringify(issues),
      );
      if (width === 760 || (width === 480 && height === 800))
        await snap("snap-" + width);
    }
    await page.setViewportSize({ width: 1200, height: 812 });
    const track = page.locator(".fader input").first();
    const rect = await track.boundingBox();
    assert.equal(rect.width, 47);
    await page.mouse.click(
      rect.x + rect.width / 2,
      rect.y + rect.height * 0.52,
    );
    assert.ok(Math.abs(+(await track.inputValue()) - 48) < 3);
    await track.fill("82");
    await page.setViewportSize({ width: 920, height: 660 });
    await snap("compact");
    await click(".switch button:last-child");
    await click(".cut");
    await page.waitForTimeout(60);
    assert.deepEqual(
      await page.evaluate(() => window.applied.buses.map((b) => b.muted[0])),
      [false, true],
    );
    await click(".solo");
    await click(".switch button:first-child");
    const box = await page.locator(".dot").nth(3).boundingBox();
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x + 12, box.y - 12, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await page.locator("[data-key=db]").inputValue(), "-1");
    await page.selectOption("#kind", "high_pass");
    assert.ok(await page.locator("[data-key=db]").isDisabled());
    await page.selectOption("#kind", "low_shelf");
    assert.ok(await page.locator("[data-key=db]").isEnabled());
    await click(".link");
    const handle = page.locator(".fader input").first();
    const before = await page.evaluate(() => mix().buses[1].levels[0]);
    await handle.press("ArrowDown");
    assert.ok(
      Math.abs(
        (await page.evaluate(() => mix().buses[1].levels[0])) - before + 0.01,
      ) < 1e-6,
    );
    await page.evaluate(() => window.handlers["midi-cc"]({ payload: [0, 64] }));
    assert.equal(await handle.inputValue(), "50");
    await click("#show-pads");
    await click('[data-sound="-1"]');
    await page.waitForFunction(() => window.padBytes > 10000);
    await click("#pad-stop");
    const wav = Buffer.alloc(44 + 9600);
    wav.write("RIFF");
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(48000, 24);
    wav.writeUInt32LE(96000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    for (let i = 0; i < 4800; i++)
      wav.writeInt16LE(Math.round(1000 * Math.sin(i / 15)), 44 + i * 2);
    await page
      .locator("#pad-file")
      .setInputFiles({ name: "test.wav", mimeType: "audio/wav", buffer: wav });
    await click('[data-sound="1"]');
    await page.waitForFunction(() => window.padBytes === 19200);
    await page.setViewportSize({ width: 1200, height: 850 });
    await snap("pads");
    await click("#pad-stop");
    assert.equal(await page.evaluate(() => window.padBytes), 0);
    await click("#pad-close");
    await click("#fx");
    await snap("fx");
    await click("nav button:nth-child(3)");
    await snap("apps");
    await page.locator(".approle select").first().selectOption("Auxiliary DAC");
    assert.equal(
      await page.evaluate(() => window.route.device),
      "Auxiliary DAC",
    );
    await click("nav button:nth-child(4)");
    assert.equal(await page.locator("[data-keymap]").count(), 32);
    await snap("keys");
    await click("#manage");
    await snap("profiles");
    assert.equal(
      await page.locator(".workspace").evaluate((el) => el.inert),
      true,
    );
    await click("#win-minimize");
    assert.equal(
      await page.evaluate(() => window.captionLog.at(-1)),
      "minimize",
    );
    await page.keyboard.press("Escape");
    assert.ok(!(await page.locator("dialog").first().isVisible()));
    await click("#manage");
    await page.fill("#name", "Студия");
    await click("#copy");
    await page.waitForTimeout(200);
    await page.reload();
    await page.waitForSelector(".strip");
    assert.equal(await page.locator("#profile").inputValue(), "1");
    await click("footer .end");
    assert.ok(
      await page
        .locator("footer .end")
        .textContent()
        .then((x) => x.includes("Включить")),
    );
    await click("nav button:nth-child(2)");
    await page.selectOption("#stream", "OBS · Fadewire");
    await click("#driver summary");
    await page.waitForSelector("#driver-install");
    assert.ok(await page.locator("#driver-install").isDisabled());
    await click("#space summary");
    await page.locator("[data-space]").first().press("ArrowRight");
    await click("#power");
    await page.waitForFunction(() => !busy);
    assert.equal(
      await page.evaluate(() => window.started.routes.channels[0].spatial),
      0.01,
    );
    await click("#power");
    await page.evaluate(() => {
      window.activeApp = "Trigger.exe";
      data.profiles[0].trigger = "Trigger.exe";
      return autoCheck();
    });
    assert.equal(await page.locator("#profile").inputValue(), "0");
    await page.evaluate(() => {
      window.activeApp = "";
      return autoCheck();
    });
    assert.equal(await page.locator("#profile").inputValue(), "1");
    assert.equal(
      await page.evaluate(() => {
        const p = {
          name: "Old",
          routes: {
            inputs: ["", "", "", "", "In · USB"],
            overrides: fill(5, ""),
            monitor: "Headphones",
            stream: "",
          },
          mix: {
            mic_off: false,
            strips: Array.from({ length: 5 }, stripDefaults),
            buses: [0, 1].map(() => ({
              levels: fill(6, 0.5),
              solo: fill(5, false),
              muted: fill(6, false),
              balance: 0,
            })),
          },
        };
        for (const strip of p.mix.strips)
          for (const b of strip.bands) delete b.shape;
        return validProfile(migrate(p));
      }),
      true,
    );
    await page.evaluate(() => {
      window.activeApp = "";
      data.profiles[0].trigger = "";
    });
    for (let i = 0; i < 8; i++) {
      await click("#add-channel");
      await click("#apply-channel");
      await page.waitForFunction((n) => master() === n, 4 + i);
    }
    assert.equal(await page.locator(".strip").count(), 11);
    assert.equal(
      await page.evaluate(
        () => new Set(profile().channels.map((c) => c.slot)).size,
      ),
      11,
    );
    assert.ok(await page.evaluate(() => validProfile(profile())));
    await page.locator(".strip .configure").nth(9).click();
    await click("#remove-mix");
    await click("#remove-mix");
    assert.equal(await page.locator(".strip").count(), 10);
    assert.equal(await page.evaluate(() => profile().channels.at(-1).slot), 5);
    await page.setViewportSize({ width: 480, height: 480 });
    for (let i = 1; i <= 4; i++) {
      await click("nav button:nth-child(" + i + ")");
      await page.evaluate(() => {
        const box = document.querySelector(".workspace");
        box.scrollTop = box.scrollHeight;
      });
      assert.equal((await page.locator("#titlebar").boundingBox()).y, 0);
      assert.ok(
        await page
          .locator(".workspace")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
    }
    await click("#manage");
    await page.keyboard.press("Escape");
    await click("nav button:first-child");
    await page.evaluate(() => {
      window.devicesFixture.sockets = {};
      devices.sockets = {};
      profile().channels[0].copies = ["App · Browser.exe"];
      render();
    });
    await click(".tile");
    await click('[data-dest="1"]');
    await page.waitForFunction(() =>
      profile().channels[1].copies.includes("App · Browser.exe"),
    );
    assert.equal(
      await page.evaluate(() => profile().channels[0].copies.length),
      0,
    );
    await click("#power");
    await page.waitForFunction(() => running && !busy);
    assert.equal(
      await page.evaluate(() => activeGraph.mic_path),
      "stream_only",
    );
    await page.evaluate(() => {
      window.devicesFixture.sockets[5] = { render: "mic", capture: "In · mic" };
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(() => readySlot(5));
    assert.equal(
      await page.evaluate(() => channelBadge(profile().channels.at(-1))),
      "Только микс",
    );
    await click("#power");
    await page.waitForFunction(() => !running && !busy);
    await click("#power");
    await page.waitForFunction(() => running && !busy);
    assert.equal(await page.evaluate(() => activeGraph.mic_path), "virtual");
    assert.deepEqual(errors, []);
    console.log("UI checks passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
