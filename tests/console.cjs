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
        ],
      };
      window.__TAURI__ = {
        core: {
          invoke: async (key, args) => {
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
        event: { listen: async () => {} },
      };
    });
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
    await click("#power");
    await click("#notice");
    await page.selectOption("[data-route=stream]", { index: 2 });
    for (let i = 0; i < 5; i++)
      await page.selectOption('[data-route=inputs][data-index="' + i + '"]', {
        index: i + 1,
      });
    await snap("routes");
    await click("#power");
    await page.selectOption("#preset", "Погружение");
    await page.waitForTimeout(300);
    await snap("desktop");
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
    await click("#fx");
    await snap("fx");
    await click("nav button:nth-child(3)");
    await snap("apps");
    await click("nav button:nth-child(4)");
    await snap("keys");
    await click("#manage");
    await snap("profiles");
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
    assert.deepEqual(errors, []);
    console.log("UI checks passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
