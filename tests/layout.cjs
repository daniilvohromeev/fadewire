const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { pathToFileURL } = require("node:url");
// CSS pixels + emulated display densities. The native Snap overlay and Windows
// desktop scaling still need verification on a Windows session.
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"])
      for (const density of [1, 1.25, 1.5, 2]) {
        const page = await browser.newPage({
          locale,
          deviceScaleFactor: density,
          viewport: { width: 480, height: 400 },
        });
        page.setDefaultTimeout(4000);
        const failures = [];
        page.on("pageerror", (e) => failures.push(e.message));
        await require("./bridge.cjs")(page);
        await page.goto(pathToFileURL(path.resolve("ui/index.html")).href);
        await page.waitForSelector(".tile");
        await page.evaluate(async () => {
          await stop();
          while (profile().channels.length < 10)
            insertChannel(createChannel(newSlot()));
          profile().name = "Long profile name ".repeat(2).trim().slice(0, 32);
          profile().channels[0].name = "A".repeat(28);
          routes().stream = "virtual";
          syncLayout();
          await power();
          await document.fonts.ready;
        });
        await page.waitForSelector("#jump-channel:visible");
        await page.click("#jump-channel");
        await page.waitForFunction(() =>
          document.activeElement?.closest('[data-slot="5"]'),
        );
        for (const [width, height] of [
          [480, 400],
          [755, 610],
          [1149, 700],
          [1150, 611],
          [1440, 840],
        ]) {
          await page.setViewportSize({ width, height });
          await page.waitForTimeout(300);
          await page.click("#preferences-btn");
          const bad = await page.evaluate(() => {
            const bad = [];
            const q = (selector) => document.querySelector(selector);
            const popup = q("#preferences"),
              inspect = q("#pref-scroll");
            if (!["ru", "en"].includes(document.documentElement.lang))
              bad.push("language");
            for (const selector of [
              "#monitor",
              "#mic-source",
              "#backup",
              "#apply-devices",
              ".pref-head button",
            ]) {
              const el = q(selector),
                r = el.getBoundingClientRect();
              if (
                !el.contains(
                  document.elementFromPoint(
                    r.left + r.width / 2,
                    r.top + r.height / 2,
                  ),
                )
              )
                bad.push(selector);
            }
            for (const tab of q(".pref-tabs").children) {
              tab.click();
              if (inspect.scrollWidth > inspect.clientWidth + 1)
                bad.push(tab.id);
              const area = q("#" + tab.getAttribute("aria-controls"));
              if (
                !area.checkVisibility() ||
                tab.getAttribute("aria-selected") !== "true"
              )
                bad.push("tab");
            }
            if (
              popup.scrollWidth > popup.clientWidth + 1 ||
              popup.scrollHeight > popup.clientHeight + 1
            )
              bad.push("shell");
            return bad;
          });
          assert.deepEqual(
            bad,
            [],
            JSON.stringify({ locale, width, height, density, bad }),
          );
          await page.keyboard.press("Escape");
        }
        await page.setViewportSize({ width: 480, height: 400 });
        await page.click("#preferences-btn");
        const stress = await page.evaluate(() => {
          const bad = [];
          const walk = document.createTreeWalker(
            document.querySelector("#preferences"),
            NodeFilter.SHOW_TEXT,
          );
          for (let node = walk.nextNode(); node; node = walk.nextNode()) {
            const word = node.textContent.trim();
            if (
              word.length >= 4 &&
              !node.parentElement.closest("option,selectedcontent")
            )
              node.textContent =
                word + " " + word.slice(0, Math.ceil(word.length * 0.35));
          }
          for (const tab of document.querySelectorAll(".pref-tabs button")) {
            tab.click();
            const body = document.querySelector("#pref-scroll"),
              d = document.querySelector("#preferences");
            if (
              body.scrollWidth > body.clientWidth + 1 ||
              d.scrollWidth > d.clientWidth + 1
            )
              bad.push(tab.id);
          }
          return bad;
        });
        assert.deepEqual(
          stress,
          [],
          locale + " 35% text expansion " + JSON.stringify(stress),
        );
        assert.deepEqual(failures, []);
        console.log(locale, density, "OK");
        await page.close();
      }
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
