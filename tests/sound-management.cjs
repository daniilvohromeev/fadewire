const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const fs = require("node:fs");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const p = await browser.newPage({
        locale,
        viewport: { width: 1440, height: 880 },
      });
      p.setDefaultTimeout(4800);
      const failures = [];
      p.on("pageerror", (e) => {
        failures.push(e.message);
        console.error(e.message);
      });
      await require("./bridge.cjs")(p);
      await p.goto(await require("./local-ui.cjs")(p.context()));
      const ready = () =>
        p.waitForFunction(() => running && !busy && !skeleton);
      await ready();
      const click = (s) => p.locator(s).first().click();
      const act = (a) => click('[data-act="' + a + '"]');
      const open = async () => {
        await click("#show-pads");
        await p.waitForSelector("#pad-close");
      };
      const meta = () =>
        p.evaluate(() =>
          JSON.parse(localStorage.getItem("fadewire.padLibrary")),
        );
      const folder = async (id) =>
        (await meta()).clips.find((c) => c.id === id)?.folder;
      const calls = () => p.evaluate(() => window.padCalls?.length || 0);
      const menu = async (id) => {
        await act("move-" + id);
        await click('.sd-menu [data-act="delete"]');
      };
      const remove = async (id) => {
        await menu(id);
        assert.ok((await meta()).clips.some((c) => c.id === id));
        await click('.sd-menu [data-act="delete"]');
        await p.waitForFunction(
          (id) =>
            !JSON.parse(localStorage.getItem("fadewire.padLibrary")).clips.some(
              (c) => c.id === id,
            ),
          id,
        );
      };
      const dir = ".impeccable/sound-management";
      fs.mkdirSync(dir, { recursive: true });
      const shot = async (n) => {
        if (locale === "ru-RU") {
          await p.waitForTimeout(170);
          await p.screenshot({ path: dir + "/" + n + ".png" });
        }
      };
      await open();
      for (const name of ["Игры", "Эфир", "Реакции"]) {
        await act("folders");
        await act("new");
        await p.fill(".sd-menu input", name);
        await p.locator(".sd-menu input").press("Enter");
      }
      await act("cat-all");
      await act("star--1");
      const drag = async (layout, id, to, cancel = false) => {
        const before = await calls();
        const from = await folder(id);
        const source = p.locator(
          '[data-id="' +
            id +
            '"] ' +
            (layout === "library" ? ".sd-name" : ".sd-trigger"),
        );
        await source.scrollIntoViewIfNeeded();
        const rect = await source.boundingBox();
        const x = rect.x + rect.width / 2,
          y = rect.y + rect.height / 2;
        await p.mouse.move(x, y);
        await p.mouse.down();
        await p.mouse.move(x + 12, y - 8, { steps: 3 });
        await p.waitForSelector(".sd-ghost");
        const dest = p.locator(
          "#sd " +
            (layout === "library" ? ".sd-side" : ".sd-droptray") +
            ' [data-act="group-' +
            to +
            '"]',
        );
        const end = await dest.boundingBox();
        await p.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {
          steps: 8,
        });
        await p.waitForSelector(".sd-hover");
        if (cancel) {
          await p.keyboard.press("Escape");
          await p.mouse.move(x, y);
        } else if (id === -1) await shot(layout);
        await p.mouse.up();
        assert.equal(
          await p.locator(".sd-ghost,.sd-lifted,.sd-droptray").count(),
          0,
        );
        assert.equal(await folder(id), cancel ? from : to);
        assert.equal(await calls(), before);
      };
      await drag("side", -1, 1, true);
      await drag("side", -1, 1);
      await act("folders");
      await click('.sd-menu [data-act="group-1"]');
      await drag("side", -1, 2);
      assert.equal(await p.locator(".sd-pad").count(), 0);
      await act("cat-all");
      await menu(-2);
      await p.keyboard.press("Escape");
      assert.equal(await folder(-2), 0);
      await act("sound--2");
      await p.waitForFunction(() => padPlaying);
      await remove(-2);
      assert.equal(await p.evaluate(() => padPlaying), false);
      await p.reload();
      await ready();
      await open();
      assert.equal(await p.locator('[data-id="-2"]').count(), 0);
      assert.equal(await folder(-1), 2);
      assert.ok((await meta()).clips.find((c) => c.id === -1).star);
      for (const [layout, to] of [
        ["library", 3],
        ["deck", 0],
      ]) {
        await click("#pad-close");
        await click("#preferences-btn");
        await click("#tab-look");
        await click("#sd-settings summary");
        await click('input[name=sound-layout][value="' + layout + '"]');
        await p.keyboard.press("Escape");
        await open();
        await p.waitForTimeout(300);
        await drag(layout, -1, to);
      }
      // A regular click still triggers audio after a cancelled drag.
      await act("sound--1");
      await p.waitForFunction(() => padPlaying);
      await act("stop");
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
      wav.writeUInt32LE(9600, 40);
      await click("#pad-add");
      const chooser = p.waitForEvent("filechooser");
      await act("import-files");
      await (
        await chooser
      ).setFiles({
        name: "local.wav",
        mimeType: "audio/wav",
        buffer: wav,
      });
      await p.waitForSelector('[data-id="1"]');
      await drag("deck", 1, 3);
      await act("cat-all");
      const pager = p.locator(".sd-pager select");
      assert.equal(await pager.inputValue(), "0");
      await pager.selectOption("1");
      assert.equal(await pager.inputValue(), "1");
      assert.ok(await pager.evaluate((el) => el === document.activeElement));
      await remove(1);
      await p.reload();
      await ready();
      await open();
      assert.ok(!(await meta()).clips.some((c) => c.id > 0));
      for (const c of (await meta()).clips) await remove(c.id);
      assert.equal(await p.locator("[data-id]").count(), 0);
      await p.reload();
      await ready();
      await open();
      assert.equal(await p.locator("[data-id]").count(), 0);
      await shot("empty");
      await act("restore");
      await p.waitForFunction(
        () =>
          JSON.parse(localStorage.getItem("fadewire.padLibrary")).clips
            .length === 9,
      );
      await remove(-1);
      await click("#pad-close");
      await click("#preferences-btn");
      await click("#tab-look");
      await click("#sd-settings summary");
      await click("#sd-restore");
      await p.keyboard.press("Escape");
      await open();
      assert.equal((await meta()).clips.length, 9);
      // Even at minimum size, holding a clip near the edge scrolls to later folders.
      await p.evaluate(() => {
        const data = JSON.parse(localStorage.getItem("fadewire.padLibrary"));
        data.groups.push(
          ...Array.from({ length: 25 }, (_, i) => "Folder " + i),
        );
        localStorage.setItem("fadewire.padLibrary", JSON.stringify(data));
        localStorage.setItem("fadewire.soundboardLayout", "side");
      });
      await p.setViewportSize({ width: 480, height: 400 });
      await p.reload();
      await ready();
      await open();
      await p.waitForTimeout(420);
      const first = await p.locator('[data-sound="-1"]').boundingBox();
      await p.mouse.move(first.x + 22, first.y + 28);
      await p.mouse.down();
      await p.mouse.move(first.x + 36, first.y + 20, { steps: 3 });
      const tray = p.locator(".sd-droptray > div");
      await tray.waitFor();
      const bounds = await tray.boundingBox();
      await p.mouse.move(bounds.x + 35, bounds.y + bounds.height - 4);
      await p.waitForFunction(
        () => document.querySelector(".sd-droptray > div").scrollTop > 65,
      );
      await p.mouse.move(bounds.x + 35, bounds.y + 55);
      await p.mouse.move(3, 3);
      await p.mouse.up();
      assert.equal(await folder(-1), 0);
      assert.equal(await calls(), 0);
      await click("#pad-close");
      const report = await p.evaluate(
        async (bytes) => {
          const file = Object.assign(
            new File([new Uint8Array(bytes)], "remote.wav"),
            {
              displayName: "Welcome",
              folderName: "Remote",
              importKey: "uwupad:1234",
            },
          );
          const bad = new File(["not an audio stream"], "invalid.wav");
          const { count, errors, skipped } = await soundboard.importFiles([
            file,
            file,
            bad,
          ]);
          return [
            count,
            errors.length,
            skipped,
            await soundboard.hasImportKey(file.importKey),
          ];
        },
        [...wav],
      );
      assert.deepEqual(report, [1, 1, 1, true]);
      assert.equal(await calls(), 0);
      await p.reload();
      await ready();
      assert.equal(
        await p.evaluate(() => soundboard.hasImportKey("uwupad:1234")),
        true,
      );
      const bank = await meta();
      const entry = bank.clips.find((item) => item.importKey === "uwupad:1234");
      assert.equal(entry.name, "Welcome");
      assert.equal(bank.groups[entry.folder], "Remote");
      assert.equal(await calls(), 0);
      assert.deepEqual(failures, []);
      console.log(
        locale,
        "folder drag, cancellation, built-in & imported deletion, empty library and restore passed",
      );
      await p.close();
    }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
