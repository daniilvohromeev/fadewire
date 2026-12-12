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
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript(() => {
      const devices = {
        default_output: "Studio Headphones",
        outputs: ["Studio Headphones", "Stream Mix", "Auxiliary DAC"],
        inputs: [
          "Loop · Game Audio",
          "Loop · Discord",
          "Loop · Music",
          "Loop · Browser",
          "In · USB Microphone",
          "App · Discord.exe",
          "App · Meet.exe",
        ],
      };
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
            if (key === "route_app") window.route = args;
            if (key === "midi_ports") return ["Desk"];
            if (key === "obs_url") return "http://127.0.0.1:49731/test.wav";
            if (key === "start") window.started = structuredClone(args);
            if (key === "apps" && window.activeApp)
              return [{ name: window.activeApp, active: true }];
            if (key === "devices") return devices;
            if (key === "apps")
              return [
                { pid: 23, name: "Discord.exe", volume: 0.52, muted: false },
              ];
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
    await click("#power");
    await click("#notice");
    await page.selectOption("[data-route=stream]", { index: 2 });
    for (let i = 0; i < 5; i++)
      await page.selectOption('[data-route=inputs][data-index="' + i + '"]', {
        index: i + 1,
      });
    await snap("routes");
    const captionTop = (await page.locator("#win-close").boundingBox()).y;
    await page
      .locator(".workspace")
      .evaluate((el) => (el.scrollTop = el.scrollHeight));
    assert.ok(
      await page.locator(".workspace").evaluate((el) => el.scrollTop > 0),
    );
    assert.equal(
      (await page.locator("#win-close").boundingBox()).y,
      captionTop,
    );
    await page.locator(".workspace").evaluate((el) => (el.scrollTop = 0));
    await click("#power");
    await page.selectOption("#preset", "Погружение");
    await page.waitForTimeout(300);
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
          "header,.workspace,.bank,.strip,.editor,.eqtop,.caption-buttons,footer",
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
    await click("#fx");
    await snap("fx");
    await click("nav button:nth-child(3)");
    await snap("apps");
    await page.selectOption(".approle select", "Auxiliary DAC");
    assert.equal(
      await page.evaluate(() => window.route.device),
      "Auxiliary DAC",
    );
    await click("nav button:nth-child(4)");
    assert.equal(await page.locator("[data-keymap]").count(), 44);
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
    assert.ok(!(await page.locator("dialog").isVisible()));
    await click("#manage");
    await page.fill("#name", "Студия");
    await click("#copy");
    await page.waitForTimeout(200);
    await page.reload();
    assert.equal(await page.locator("#profile").inputValue(), "1");
    await click("footer .end");
    assert.ok(
      await page
        .locator("footer .end")
        .textContent()
        .then((x) => x.includes("Включить")),
    );
    await click("nav button:nth-child(2)");
    await page.selectOption(
      '[data-route=inputs][data-index="1"]',
      "App · Discord.exe",
    );
    await page.selectOption("[data-route=stream]", "OBS · Fadewire");
    assert.equal(
      await page.locator("#url").inputValue(),
      "http://127.0.0.1:49731/test.wav",
    );
    await click("#driver summary");
    await page.waitForSelector("#driver-install");
    assert.ok(await page.locator("#driver-install").isDisabled());
    await click("#group summary");
    await page.selectOption('[data-add="1"]', "App · Meet.exe");
    await click("#order summary");
    await page.locator("[data-role]").first().selectOption({ index: 1 });
    await click("#space summary");
    await page.locator("[data-space]").first().press("ArrowRight");
    await click("#power");
    const graph = await page.evaluate(() => window.started.routes);
    assert.deepEqual(graph.extra[1], ["App · Meet.exe"]);
    assert.equal(graph.spatial[0], 0.01);
    assert.equal(graph.stream, "OBS · Fadewire");
    await click("#power");
    await page.evaluate(() => {
      window.activeApp = "Discord.exe";
      data.profiles[0].trigger = "Discord.exe";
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
        const p = defaults();
        for (const s of p.mix.strips) for (const b of s.bands) delete b.shape;
        return validProfile(migrate(p));
      }),
      true,
    );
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
    assert.deepEqual(errors, []);
    console.log("UI checks passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
