const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("fs"),
  path = require("path"),
  { pathToFileURL } = require("node:url");
const dir = ".impeccable/overlay";
fs.mkdirSync(dir, { recursive: true });
const url = (name) => pathToFileURL(path.resolve("ui/" + name + ".html")).href;
// Read the actual screenshot pixels, not just computed border-radius.
// A body background propagated to the canvas can still leave square corners.
async function assertCorners(page, png) {
  const values = await page.evaluate(
    async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      const w = (canvas.width = image.width),
        h = (canvas.height = image.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const alpha = (x, y) => ctx.getImageData(x, y, 1, 1).data[3];
      return [
        alpha(0, 0),
        alpha(w - 1, 0),
        alpha(w - 1, h - 1),
        alpha(0, h - 1),
        alpha(w / 2, 4),
      ];
    },
    "data:image/png;base64," + png.toString("base64"),
  );
  assert.deepEqual(values.slice(0, 4), [0, 0, 0, 0]);
  assert.ok(Math.abs(values[4] - 217) <= 1, "15% transparency was lost");
}
async function dragLevel(main, panel, layout, scale, target) {
  const numeric = !scale && layout === "bar",
    vertical = layout === "console";
  const selector = '[data-slot="1"] ' + (numeric ? "output" : "input");
  const box = await panel.locator(selector).boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const previous = await panel.locator('[data-slot="1"] input').inputValue();
  const point = (value) =>
    numeric
      ? [x, y - (value - Number(previous)) * 1.5]
      : vertical
        ? [x, box.y + box.height * (1 - value / 100)]
        : [box.x + (box.width * value) / 100, y];
  await panel.mouse.move(...point(Number(previous)));
  await panel.mouse.down();
  await panel.mouse.move(...point(target), { steps: 8 });
  const during = await panel.locator('[data-slot="1"] output').innerText();
  await panel.mouse.up();
  const expected = parseInt(during, 10);
  assert.ok(
    Math.abs(expected - target) < 6,
    "Thumb did not follow drag: " + during,
  );
  await main.waitForFunction(
    (v) => Math.round(mix().buses[0].levels[0] * 100) === v,
    expected,
  );
  await panel.waitForFunction(
    (v) =>
      parseInt(
        document.querySelector('[data-slot="1"] output').textContent,
        10,
      ) === v &&
      document
        .querySelector('[data-slot="1"]')
        .style.getPropertyValue("--v") ===
        v + "%" &&
      Number(document.querySelector('[data-slot="1"] input').value) === v,
    expected,
  );
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const ctx = await browser.newContext({
        locale,
        viewport: { width: 1200, height: 812 },
      });
      const p = await ctx.newPage(),
        q = await ctx.newPage();
      const errors = [];
      for (const page of [p, q]) {
        page.setDefaultTimeout(4500);
        page.on("pageerror", (e) => {
          errors.push(e.message);
          console.error(e);
        });
      }
      await require("./bridge.cjs")(p);
      // Exercise the Tauri state path as well as the browser fallback.
      if (locale === "ru-RU") {
        await p.exposeFunction(
          "deliverMini",
          async (target, event, payload) => {
            assert.equal(target, "mini");
            assert.equal(event, "mini-state");
            await q.evaluate((payload) => window.onState({ payload }), payload);
          },
        );
        await p.addInitScript(() => {
          window.__TAURI__.event.emitTo = window.deliverMini;
        });
        await q.addInitScript(() => {
          window.__TAURI__ = {
            event: {
              listen: async (name, cb) => {
                if (name === "mini-state") window.onState = cb;
              },
            },
            core: {
              invoke: async (key, args) => {
                if (key === "overlay_corners") window.maskRadius = args.radius;
              },
            },
          };
        });
      }
      await p.addInitScript(() => {
        const invoke = window.__TAURI__.core.invoke;
        window.__TAURI__.core.invoke = async (key, args) => {
          if (key === "overlay_target") return window.fullscreenGame || null;
          if (key === "watch_overlay") {
            window.watching = args.enabled;
            return window.mockNativeWatch ?? false;
          }
          if (key === "overlay_properties") {
            window.propertyId = args.id;
            return;
          }
          if (key === "overlay_window") {
            window.panel = args.panel;
            return;
          }
          if (key === "listen_stream") {
            window.listenEnabled = args.enabled;
            return;
          }
          return invoke(key, args);
        };
      });
      await p.goto(url("index"));
      await p.waitForFunction(() => running && !busy && !skeleton);
      await p.evaluate(async () => {
        await stop();
        for (const slot of [2, 3]) insertChannel(createChannel(slot));
        syncLayout();
        render();
        await power();
        await toggleStreaming();
      });
      const click = (s) => p.locator(s).first().click();
      const shot = async (name) => {
        if (locale === "ru-RU")
          await p.screenshot({
            path: dir + "/" + name + ".png",
            animations: "disabled",
          });
      };
      await click("#preferences-btn");
      await click("#duck summary");
      await click("#duck-on");
      await p.fill('[data-duck="depth"]', "16");
      await p.waitForFunction(() => window.applied?.duck?.depth === 16);
      await p.evaluate(() => document.querySelector("#duck").scrollIntoView());
      await shot("duck");
      await click("#tab-look");
      await click("#mini-settings summary");
      await p.evaluate(() =>
        document.querySelector("#mini-settings").scrollIntoView(),
      );
      await p.fill("#mini-opacity", "15");
      await shot("settings");
      await click("#mini-key");
      await p.keyboard.press("Control+Shift+F9");
      await p.waitForFunction(() => data.overlayKey === "Ctrl+Shift+F9");
      await p.evaluate(() => handlers.shortcut({ payload: 8 + maps.length }));
      await p.waitForFunction(() => !!window.panel);
      await q.goto(url("mini"));
      await q.waitForSelector(".lane");
      await click("#tab-look");
      const fit = async () => {
        const { width, height } = await p.evaluate(() => window.panel);
        await q.setViewportSize({ width, height });
      };
      await fit();
      assert.equal(await p.evaluate(() => window.panel.automatic), false);
      // The desktop overlay must be interactive even without a game,
      // application sessions, meter activity or foreground changes.
      await p.evaluate(async () => {
        window.sessions = [];
        await refreshApps();
      });
      await dragLevel(p, q, "console", 100, 36);
      await p.evaluate(() => moveFader(0, 0, 0.82));
      await q.waitForFunction(
        () => document.querySelector('[data-slot="1"] input').value === "82",
      );
      const send = '[data-slot="1"] .send';
      await q.click(send);
      await q.waitForFunction(
        () =>
          document
            .querySelector('[data-slot="1"] .send')
            .getAttribute("aria-pressed") === "true",
      );
      await p.waitForFunction(() => !mix().buses[1].muted[0]);
      await q.click('[data-act="live"]');
      await q.fill('[data-slot="1"] input', "32");
      await p.waitForFunction(() => mix().buses[1].levels[0] === 0.32);
      await q.click('[data-act="me"]');
      await q.fill('[data-slot="1"] input', "76");
      await p.waitForFunction(() => mix().buses[0].levels[0] === 0.76);
      await q.click('[data-act="listen"]');
      await p.waitForFunction(() => window.listenEnabled && audition);
      await q.waitForFunction(() => state.audition);
      await q.click('[data-act="listen"]');
      await p.waitForFunction(() => !window.listenEnabled && !audition);
      await q.click('[data-act="duck"]');
      await p.waitForFunction(() => !mix().duck.enabled);
      await q.waitForFunction(
        () =>
          document
            .querySelector('[data-act="duck"]')
            .getAttribute("aria-pressed") === "false",
      );
      await q.click('[data-act="duck"]');
      await q.click('[data-act="mic"]');
      await p.waitForFunction(() => mix().mic_off);
      await q.waitForFunction(
        () =>
          document
            .querySelector('[data-act="mic"]')
            .getAttribute("aria-pressed") === "true",
      );
      await q.click('[data-act="mic"]');
      await q.click('[data-slot="2"] .send');
      await q.click('[data-slot="5"] .send');
      await p.waitForFunction(() => !mix().buses[1].muted[3]);
      for (const scale of [100, 0]) {
        for (const layout of ["rows", "console", "bar"]) {
          await click('[name="miniLayout"][value="' + layout + '"]');
          await click('[name="miniSize"][value="' + scale + '"]');
          await q.waitForFunction(
            ([layout, small]) =>
              state.layout === layout && state.small === small,
            [layout, !scale],
          );
          await fit();
          await q.waitForTimeout(100);
          const issues = await q.evaluate(() =>
            [
              ...document.querySelectorAll(
                "body,header,section,.tools,.lane,footer",
              ),
            ]
              .filter(
                (e) =>
                  e.scrollWidth > e.clientWidth + 1 ||
                  e.scrollHeight > e.clientHeight + 1,
              )
              .map((e) => [
                e.className || e.tagName,
                e.scrollWidth,
                e.clientWidth,
                e.scrollHeight,
                e.clientHeight,
              ]),
          );
          const alignment = await q.evaluate(() => {
            const initial = state;
            const metrics = () =>
              [...document.querySelectorAll(".lane")].map((row) => {
                const rect = (s) =>
                  row.querySelector(s).getBoundingClientRect();
                const a = rect(".send"),
                  t = rect(".toggle"),
                  i = rect(".send svg"),
                  f = rect("input"),
                  o = rect("output");
                const center = (r) => [r.x + r.width / 2, r.y + r.height / 2];
                if (
                  row.querySelector(".send").textContent.trim() ||
                  !row.querySelector(".send").title ||
                  a.width !== a.height ||
                  a.width !== t.width ||
                  o.width + 1 < row.querySelector("output").scrollWidth ||
                  center(a).some((v, j) => Math.abs(v - center(i)[j]) > 0.6)
                )
                  throw Error("Misaligned channel controls");
                return [...center(a), ...center(t), f.x, f.width, o.x, o.width];
              });
            const baseline = metrics();
            for (const v of [0, 9, 10, 99, 100]) {
              const frame = structuredClone(initial);
              frame.channels.forEach((c) => {
                c.levels = [v, v];
                c.muted[1] = !c.muted[1];
              });
              show(frame);
              if (JSON.stringify(metrics()) !== JSON.stringify(baseline))
                throw Error("Channel moved at " + v);
            }
            show(initial);
            return baseline;
          });
          if (layout === "rows")
            assert.equal(new Set(alignment.map((a) => a[0])).size, 1);
          if (layout === "console" || (layout === "bar" && scale))
            assert.equal(new Set(alignment.map((a) => a[1])).size, 1);
          if (layout === "console")
            assert.ok(
              alignment.every(
                ([sx, , tx, , x, w]) =>
                  Math.abs(sx - tx) < 0.6 && Math.abs(x + w / 2 - sx) < 0.6,
              ),
            );
          if (layout === "bar" && !scale) {
            for (const i of [2, 4]) {
              assert.equal(alignment[0][0], alignment[i][0]);
              assert.equal(alignment[0][6], alignment[i][6]);
              assert.equal(alignment[0][7], alignment[i][7]);
            }
          }
          console.log(locale, scale, layout, issues);
          const png = await q.screenshot({
            path: dir + "/" + locale + "-" + layout + scale + ".png",
            omitBackground: true,
          });
          await assertCorners(q, png);
          if (locale === "ru-RU")
            assert.equal(
              await q.evaluate(() => window.maskRadius),
              scale ? 15 : 10,
            );
          assert.deepEqual(issues, []);
          await p.evaluate(() => handlers["tray-hidden"]({ payload: true }));
          await dragLevel(p, q, layout, scale, 28);
          await p.evaluate(() => moveFader(0, 0, 0.76));
          await q.waitForFunction(
            () =>
              document.querySelector('[data-slot="1"] input').value === "76",
          );
          await p.evaluate(() => handlers["tray-hidden"]({ payload: false }));
        }
      }
      await click('[name="miniLayout"][value="console"]');
      for (const scale of [85, 125, 100]) {
        await click('[name="miniSize"][value="' + scale + '"]');
        await p.waitForFunction((v) => window.panel?.scale === v, scale);
        await fit();
      }
      for (const theme of ["light", "dark"])
        for (const palette of [
          "cobalt",
          "copper",
          "cherry",
          "lime",
          "mint",
          "classic",
        ]) {
          await p.evaluate(
            ([t, n]) => {
              setTheme(t);
              choosePalette(n);
            },
            [theme, palette],
          );
          await q.waitForFunction(
            ([t, n]) => state.theme === t && state.palette === n,
            [theme, palette],
          );
          if (locale === "ru-RU")
            await assertCorners(
              q,
              await q.screenshot({
                path: dir + "/" + theme + "-" + palette + ".png",
                omitBackground: true,
              }),
            );
        }
      await p.evaluate(() => power());
      await q.waitForFunction(() => !state.running && !state.busy);
      await dragLevel(p, q, "console", 100, 52);
      await q.click('[data-act="mic"]');
      await p.waitForFunction(() => mix().mic_off);
      await p.evaluate(() => power());
      await q.waitForFunction(() => state.running && state.mute && !state.busy);
      await q.click('[data-act="hide"]');
      await p.waitForFunction(() => !window.panel);
      // Enter a match with the main window in the tray. Native foreground
      // notifications must also follow a manually opened overlay with auto off.
      await p.evaluate(() => {
        window.mockNativeWatch = true;
        window.handlers["tray-hidden"]({ payload: true });
        handlers.shortcut({ payload: 8 + maps.length });
      });
      await p.waitForFunction(() => window.watching && !!window.panel);
      await p.evaluate(() => {
        window.matchTarget = {
          name: "League of Legends.exe",
          id: "match",
          origin: [-1920, 0],
          extent: [1920, 1080],
          properties: true,
          optimization_disabled: true,
          exclusive: true,
        };
        handlers["overlay-foreground"]({ payload: matchTarget });
      });
      await p.waitForFunction(() => window.panel?.origin?.[0] === -1920);
      assert.equal(await p.evaluate(() => window.panel.automatic), false);
      await p.evaluate(() => {
        window.matchTarget.extent = [1600, 900];
        handlers["overlay-foreground"]({
          payload: structuredClone(matchTarget),
        });
      });
      await p.waitForFunction(() => window.panel?.extent?.[0] === 1600);
      await q.click('[data-act="hide"]');
      await p.waitForFunction(() => !window.panel && !window.watching);
      await p.evaluate(() => handlers["tray-hidden"]({ payload: false }));
      await p.selectOption("#mini-position", "3");
      await p.selectOption("#mini-auto", "2");
      await p.fill("#mini-name", "LeagueClientUx.exe");
      await click("#mini-add");
      await p.evaluate(() =>
        handlers["overlay-foreground"]({ payload: window.matchTarget }),
      );
      await p.waitForFunction(() => window.panel?.automatic);
      assert.equal(
        await p.textContent("#mini-game strong"),
        "League of Legends.exe",
      );
      assert.match(await p.textContent("#mini-game p"), /отключена|disabled/);
      await q.click('[data-act="hide"]');
      await p.waitForFunction(() => !window.panel);
      await p.evaluate(() =>
        handlers["overlay-foreground"]({ payload: window.matchTarget }),
      );
      assert.equal(await p.evaluate(() => mini.visible), false);
      await p.evaluate(() => handlers["overlay-foreground"]({ payload: null }));
      await click("#mini-properties");
      assert.equal(await p.evaluate(() => window.propertyId), "match");
      await shot("game");
      await p.selectOption("#mini-auto", "0");
      await p.waitForFunction(() => !window.watching);
      await p.evaluate(() => (window.mockNativeWatch = false));
      await p.selectOption("#mini-auto", "2");
      await p.fill("#mini-name", "Demo");
      await click("#mini-add");
      await p.evaluate(
        () =>
          (window.fullscreenGame = {
            name: "other.exe",
            id: "1",
            origin: [0, 0],
          }),
      );
      await p.waitForTimeout(1000);
      assert(!(await p.evaluate(() => mini.visible)));
      await p.evaluate(() => (window.fullscreenGame.name = "Demo.exe"));
      await p.waitForFunction(() => !!window.panel);
      assert.equal(await p.evaluate(() => window.panel.automatic), true);
      await dragLevel(p, q, "console", 100, 22);
      await q.click('[data-act="hide"]');
      await p.waitForTimeout(1200);
      assert(!(await p.evaluate(() => mini.visible)));
      await p.evaluate(() => (window.fullscreenGame.id = "2"));
      await p.waitForFunction(() => !!window.panel);
      await p.evaluate(() => (window.fullscreenGame = null));
      await p.waitForFunction(() => !window.panel);
      await p.evaluate(() => handlers.shortcut({ payload: 8 + maps.length }));
      await p.waitForFunction(() => !!window.panel);
      await click("#mini-enabled");
      await p.waitForFunction(() => !window.panel);
      await p.reload();
      await p.waitForFunction(() => running && !skeleton);
      await p.evaluate(() => openSettings("look"));
      assert.equal(await p.isChecked("#mini-enabled"), false);
      assert.equal(await p.inputValue("#mini-position"), "3");
      assert.equal(await p.inputValue("#mini-opacity"), "15");
      assert.equal(await p.evaluate(() => data.overlayKey), "Ctrl+Shift+F9");
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
