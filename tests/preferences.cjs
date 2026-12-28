const assert = require("node:assert/strict");
module.exports = async function checkPreferences({ page, click, snap }) {
  const original = await page.evaluate(() => [
    running,
    window.starts,
    window.stops,
    mix().mic_off,
  ]);
  await click("#preferences-btn");
  assert.equal(await page.getAttribute("#tab-sound", "aria-selected"), "true");
  await page.locator("#tab-sound").press("ArrowRight");
  assert.ok(await page.locator("#prefs-stream").isVisible());
  await click("#tab-keys");
  await page.fill("#find-key", "несуществующая команда");
  assert.ok(await page.isVisible("#no-keys"));
  await page.fill("#find-key", "микрофон");
  assert.ok((await page.locator("#keys .key-row:visible").count()) > 0);
  await click("#tab-look");
  const validateSwitches = async () => {
    const switches = page.locator("#prefs-look input.toggle:visible");
    const sizes = await switches.evaluateAll((els) =>
      els.map((el) => [el.offsetWidth, el.offsetHeight]),
    );
    assert.deepEqual(sizes, [
      [34, 20],
      [34, 20],
      [34, 20],
    ]);
  };
  await validateSwitches();
  await page.check("#reduce-motion");
  await page.check("#prefer-rows");
  await validateSwitches();
  assert.ok(
    await page.evaluate(() =>
      document.querySelector(".desk").classList.contains("rows"),
    ),
  );
  await page.uncheck("#prefer-rows");
  await page.uncheck("#reduce-motion");
  for (const pct of ["90", "110", "125", "150", "100"]) {
    await page.selectOption("#ui-scale", pct);
    await page.waitForFunction((v) => window.appliedZoom === Number(v), pct);
  }
  await page.selectOption("#locale", "en");
  await page.waitForFunction(
    () => document.documentElement.lang === "en" && window.englishTray,
  );
  assert.equal(await page.textContent("#tab-sound"), "Audio");
  assert.equal(
    await page.evaluate(() => localizedError("fw.err_missingChannel|Chat")),
    "Channel Chat is offline. Check USB/IP.",
  );
  assert.equal(await page.evaluate(() => localNumber(44.1)), "44.1");
  assert.equal(
    await page.textContent('[data-slot="1"] .stripname span'),
    "Game",
  );
  await snap("appearance-en");
  assert.deepEqual(
    await page.locator("#prefs-look .layout-value").allInnerTexts(),
    ["Console", "Tiles", "Side panel"],
  );
  assert.ok(
    await page
      .locator("#pref-scroll")
      .evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
    "Appearance fits without scrolling at desktop size",
  );
  for (const [width, height] of [
    [1200, 812],
    [760, 610],
    [480, 400],
  ]) {
    await page.setViewportSize({ width, height });
    await click("#tab-sound");
    await page.waitForTimeout(140);
    assert.ok(
      await page.evaluate(() => {
        const d = document
          .querySelector("#preferences")
          .getBoundingClientRect();
        const panel = document.querySelector("#pref-scroll");
        return (
          [
            "#monitor",
            "#mic-source",
            "#backup",
            "#apply-devices",
            ".pref-head button",
          ].every((q) => {
            const el = document.querySelector(q),
              r = el.getBoundingClientRect();
            return (
              r.height >= 24 &&
              r.bottom <= d.bottom &&
              r.right <= d.right &&
              r.left >= d.left &&
              el.contains(
                document.elementFromPoint(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                ),
              )
            );
          }) && panel.scrollWidth <= panel.clientWidth + 1
        );
      }),
      "Visible device fields at " + width,
    );
    if (width === 480) await snap("settings-small-en");
    for (const tab of ["stream", "keys", "look", "app", "health"]) {
      await click("#tab-" + tab);
      if (tab === "look") await validateSwitches();
      assert.ok(
        await page
          .locator("#pref-scroll")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        "width " + width + " " + tab,
      );
    }
  }
  await page.keyboard.press("Escape");
  await click(".channel .cable-label");
  assert.equal(await page.textContent("#channel-sheet h2"), "Channel settings");
  assert.ok(
    await page.evaluate(() => {
      const el = document.querySelector("#apply-channel"),
        r = el.getBoundingClientRect();
      return (
        r.bottom <= innerHeight &&
        el.contains(
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
        )
      );
    }),
  );
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1200, height: 812 });
  await click("#preferences-btn");
  await click("#tab-look");
  await page.selectOption("#locale", "auto");
  await page.waitForFunction(
    () => document.documentElement.lang === "ru" && !window.englishTray,
  );
  assert.equal(await page.evaluate(() => localNumber(44.1)), "44,1");
  await page.keyboard.press("Escape");
  assert.deepEqual(
    await page.evaluate(() => [
      running,
      window.starts,
      window.stops,
      mix().mic_off,
    ]),
    original,
  );
  await page.waitForFunction(
    () => !document.querySelector(".desk").getAnimations().length,
  );
  await page.mouse.move(2, 2);
};
