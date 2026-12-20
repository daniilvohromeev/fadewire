const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("fs"),
  path = require("path"),
  { pathToFileURL } = require("node:url");
const dir = ".impeccable/overlay";
fs.mkdirSync(dir, { recursive: true });
const url = (name) => pathToFileURL(path.resolve("ui/" + name + ".html")).href;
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
      await p.addInitScript(() => {
        const invoke = window.__TAURI__.core.invoke;
        window.__TAURI__.core.invoke = async (key, args) => {
          if (key === "overlay_target") return window.fullscreenGame || null;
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
      const send = '[data-slot="1"] .send';
      await q.click(send);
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
      await q.click('[data-act="duck"]');
      await q.click('[data-act="mic"]');
      await p.waitForFunction(() => mix().mic_off);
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
          await q.screenshot({
            path: dir + "/" + locale + "-" + layout + scale + ".png",
            omitBackground: true,
          });
          assert.deepEqual(issues, []);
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
            await q.screenshot({
              path: dir + "/" + theme + "-" + palette + ".png",
              omitBackground: true,
            });
        }
      await q.click('[data-act="hide"]');
      await p.waitForFunction(() => !window.panel);
      await p.selectOption("#mini-position", "3");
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
