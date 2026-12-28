// Public link format, private files and synthetic PCM. No network or playback.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const fs = require("node:fs");
const dir = ".impeccable/import";
fs.mkdirSync(dir, { recursive: true });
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
const sample = {
  name: "clip.wav",
  mimeType: "audio/wav",
  buffer: wav,
  lastModifiedMs: 1700000000000,
};
const url = "soundpad://sound/url/https://uwupad.me/download/42/clip.wav";
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const p = await browser.newPage({
        locale,
        viewport: { width: 1200, height: 812 },
      });
      const errors = [];
      p.on("pageerror", (err) => errors.push(err.message));
      p.on("request", (r) => {
        if (/^https?:/.test(r.url())) errors.push(r.url());
      });
      p.setDefaultTimeout(4500);
      await require("./bridge.cjs")(p);
      await p.addInitScript(
        ({ url, wav, locale }) => {
          if (locale === "en-US")
            localStorage.setItem("fadewire.theme", "light");
          const core = window.__TAURI__.core,
            invoke = core.invoke;
          window.pending = [url];
          window.received = 0;
          core.invoke = async (key, args) => {
            if (key === "take_pad_links") return pending.splice(0);
            if (key === "pad_link_settings") {
              window.openedDefaults = true;
              return;
            }
            if (key === "describe_pad_link") {
              if (!args.link.includes("uwupad.me/")) throw "link";
              const api = args.link.includes("uwupad.me/sound/");
              return {
                key: api ? "uwupad:41" : "uwupad:42",
                host: api ? "v0.uwupad.me" : "uwupad.me",
                name: "clip.wav",
                requiresKey: api,
              };
            }
            if (key === "fetch_pad_link") {
              window.received++;
              if (args.link.includes("uwupad.me/sound/")) {
                if (args.apiKey !== "sample") throw "key";
                throw "denied";
              }
              if (args.apiKey) throw Error("unexpected key");
              const name = new TextEncoder().encode("Файл.wav");
              return new Uint8Array([name.length, 0, ...name, ...wav]).buffer;
            }
            return invoke(key, args);
          };
        },
        { url, wav: [...wav], locale },
      );
      const click = (sel) => p.locator(sel).first().click();
      const shot = async (label) => {
        await p.mouse.move(2, 2);
        await p.screenshot({
          path: dir + "/" + locale + "-" + label + ".png",
          animations: "disabled",
        });
        assert.ok(
          await p
            .locator("#pad-import")
            .evaluate(
              (d) =>
                d.scrollWidth <= d.clientWidth + 1 &&
                d.getBoundingClientRect().bottom <= innerHeight,
            ),
        );
      };
      const meta = () =>
        p.evaluate(() =>
          JSON.parse(localStorage.getItem("fadewire.padLibrary")),
        );
      const open = async (type) => {
        await click("#pad-add");
        await click('[data-act="import-' + type + '"]');
      };
      const deliver = () =>
        p.evaluate((s) => {
          pending.push(s);
          handlers["pad-links"]({});
        }, url);
      await p.goto(pathToFileURL(path.resolve("ui/index.html")).href);
      await p.waitForSelector("#imp-download");
      assert.equal(await p.evaluate(() => received), 0);
      await shot("incoming");
      await p.keyboard.press("Escape");
      await p.waitForSelector("#pad-import", { state: "hidden" });
      assert.equal(await p.evaluate(() => received), 0);
      await deliver();
      await click("#pad-import[open] #imp-download");
      await click("#imp-done");
      assert.equal(
        (await meta()).clips.find((c) => c.importKey === "uwupad:42").name,
        "Файл",
      );
      await deliver();
      await p.waitForSelector("#pad-import p[role=status]");
      assert.equal(await p.locator("#imp-download").count(), 0);
      assert.equal(await p.evaluate(() => received), 1);
      await click("#imp-close");
      await click("#show-pads");
      await open("list");
      const playlist = Buffer.from(
        `<Soundlist><Sound url="C:\\Sfx\\clip.wav" title="Effect"/><Sound url="absent.wav"/><Categories><Category name="Voice"><Sound id="0"/></Category></Categories></Soundlist>`,
      );
      const source = {
        name: "SoundList.spl",
        mimeType: "application/xml",
        buffer: playlist,
      };
      await p.setInputFiles("#imp-source", {
        ...source,
        buffer: Buffer.from("<invalid"),
      });
      await p.waitForSelector("#pad-import [role=alert]:visible");
      await p.setInputFiles("#imp-source", source);
      await p.setInputFiles("#imp-files-input", [
        sample,
        { ...sample, name: "unrelated.wav" },
      ]);
      await p.waitForSelector("#imp-save");
      await shot("list");
      await click("#imp-save");
      await click("#imp-done");
      const state = await meta();
      assert.equal(state.clips.filter((c) => c.id > 0).length, 2);
      assert.equal(
        state.groups[state.clips.find((c) => c.name === "Effect").folder],
        "Voice",
      );
      assert.doesNotMatch(JSON.stringify(state), /Sfx|unrelated|absent/);
      await open("uwupad");
      await click("#imp-defaults");
      assert.ok(await p.evaluate(() => openedDefaults));
      await p.fill("#imp-url", "https://invalid.example/file.wav");
      await click("#imp-next");
      await p.waitForSelector("#pad-import [role=alert]:visible");
      await p.setViewportSize({ width: 480, height: 400 });
      await p.fill("#imp-url", "https://uwupad.me/sound/41");
      await shot("manual");
      await click("#imp-next");
      await p.waitForSelector("#imp-key");
      assert.ok(await p.isDisabled("#imp-download"));
      await shot("api");
      await p.fill("#imp-key", "sample");
      await click("#imp-download");
      await p.waitForSelector("#pad-import [role=alert]:visible");
      assert.equal(await p.inputValue("#imp-key"), "");
      await p.setInputFiles("#imp-local-file", {
        ...sample,
        name: "offline.wav",
      });
      await click("#imp-done");
      assert.equal((await meta()).clips.filter((c) => c.id > 0).length, 3);
      assert.equal(await p.evaluate(() => window.padCalls?.length || 0), 0);
      assert.deepEqual(errors, []);
      console.log(
        locale,
        "cold + warm links, consent, duplicate handling, lists, paths, key rejection, local fallback, no audio sends passed",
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
