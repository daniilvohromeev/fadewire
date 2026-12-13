const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const path = require("node:path");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    for (const locale of ["ru-RU", "en-US"]) {
      const page = await browser.newPage({
        locale,
        viewport: { width: 1200, height: 812 },
        reducedMotion: "reduce",
      });
      await require("./bridge.cjs")(page);
      await page.goto("file://" + path.resolve("ui/index.html"));
      await page.waitForSelector(".tile");
      await page.evaluate(async () => {
        await stop();
        insertChannel(createChannel(2));
        routes().stream = "virtual";
        syncLayout();
        await power();
        await document.fonts.ready;
      });
      for (const [w, h] of [
        [480, 400],
        [540, 480],
        [735, 580],
        [736, 580],
        [755, 610],
        [845, 730],
        [846, 720],
        [900, 714],
        [901, 714],
        [980, 700],
        [1149, 700],
        [1150, 611],
        [1200, 812],
        [1440, 840],
        [1700, 600],
      ]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(70);
        for (const open of [false, true]) {
          const state = await page.evaluate((open) => {
            if (open) selectChannel(0);
            else closeDrawer();
            const transport = document.querySelector("#transport");
            const r = transport
              .querySelector(".chat input")
              .getBoundingClientRect();
            const buttons = Array.from(transport.children)
              .map((el) => el.getBoundingClientRect())
              .filter((b) => b.width);
            const overlaps = buttons.some((x, i) =>
              buttons
                .slice(i + 1)
                .some(
                  (y) =>
                    x.right > y.left + 1 &&
                    x.left < y.right - 1 &&
                    x.top < y.bottom - 1 &&
                    x.bottom > y.top + 1,
                ),
            );
            return {
              width: r.width,
              height: r.height,
              overflow: transport.scrollWidth - transport.clientWidth,
              overlaps,
              opened: document
                .querySelector(".desk")
                .classList.contains("drawer-open"),
            };
          }, open);
          const prior =
            w <= 735
              ? w * 0.35
              : w <= 900
                ? w * 0.12
                : !open
                  ? 110
                  : w >= 1150 && h >= 611
                    ? 162
                    : Math.max(110, Math.min(w * 0.14, 240));
          if (
            state.overflow > 1 ||
            state.overlaps ||
            state.opened !== open ||
            Math.abs(state.width - prior * 1.3) > 1 ||
            state.height < 22
          )
            throw Error(JSON.stringify({ locale, w, h, open, prior, state }));
        }
      }
      await page.setViewportSize({ width: 1200, height: 812 });
      await page.evaluate(() => closeDrawer());
      const range = page.locator("#transport .chat input");
      const r = await range.boundingBox();
      await page.mouse.move(r.x + r.width / 2, r.y + 4);
      await page.mouse.down();
      await page.mouse.move(r.x + r.width - 2, r.y + 4, { steps: 10 });
      await page.mouse.up();
      assert.equal(await range.inputValue(), "100");
      await range.dblclick();
      assert.equal(await range.inputValue(), "0");
      console.log(
        locale,
        "30% extended balance, expanded hit area, drag and reset passed",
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
