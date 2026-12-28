const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("node:path");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const context = await browser.newContext({ locale: "ru-RU" });
    const origin = "http://fadewire.test";
    // Both boots share the same app storage. Serve the UI through Playwright
    // so the test has a normal origin without any external network requests.
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin !== origin ||
        !/^\/[a-z-]+\.(html|css|js)$/.test(url.pathname)
      )
        return route.abort();
      return route.fulfill({ path: path.resolve("ui", url.pathname.slice(1)) });
    });
    const errors = [];
    const ready = (page) =>
      page.waitForFunction(() => running && !busy && !skeleton && apps.length);
    const open = async (pid, game) => {
      const page = await context.newPage();
      await require("./bridge.cjs")(page, { remember: { pid, game } });
      page.setDefaultTimeout(6000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(origin + "/index.html");
      await ready(page);
      return page;
    };
    const first = await open(222, "game");
    await first.evaluate(() => moveSession(apps[0], 0));
    assert.equal(await first.evaluate(() => savedRoutes()[0]?.slot), 1);
    await first.close();

    // Windows gives the app a different PID and endpoint after a restart.
    const p = await open(999, "game-new");
    assert.equal(await p.evaluate(() => sessions[0].pid), 999);
    await p.waitForFunction(
      () => window.routeCalls === 1 && !pendingMoves.size,
    );
    assert.deepEqual(
      await p.evaluate(() => [
        window.route.pid,
        window.route.device,
        window.route.remembered,
      ]),
      [999, "game-new", ["game"]],
    );
    await p.evaluate(async () => {
      const app = sessions[0];
      app.endpoint = "Speakers";
      await resumeRoutes(await refreshApps());
      await resumeRoutes(await refreshApps());
    });
    assert.equal(await p.evaluate(() => routeCalls), 1);
    await p.evaluate(async () => {
      const a = sessions[0];
      sessions = [];
      await resumeRoutes(await refreshApps());
      sessions = [{ ...a, pid: 1000 }];
      await resumeRoutes(await refreshApps());
    });
    assert.equal(await p.evaluate(() => routeCalls), 2);
    await p.evaluate(async () => {
      await stop();
      insertChannel(createChannel(2));
      syncLayout();
      render();
      await power();
      await refreshApps();
      await moveSession(apps[0], 1);
    });
    assert.equal(await p.evaluate(() => savedRoutes()[0]?.slot), 2);
    await p.evaluate(() => undoLastOutput());
    assert.equal(await p.evaluate(() => savedRoutes()[0]?.slot), 1);
    await p.click("#preferences-btn");
    await p.click("#remember summary");
    await p.click("[data-forget]");
    assert.equal(await p.evaluate(() => savedRoutes().length), 0);
    await p.click("#remember-on");
    await p.keyboard.press("Escape");
    await p.evaluate(async () => {
      await moveSession(apps[0], 1);
    });
    assert.equal(await p.evaluate(() => savedRoutes().length), 0);
    await p.reload();
    await ready(p);
    assert.equal(await p.evaluate(() => window.routeCalls || 0), 0);
    assert.deepEqual(errors, []);
    console.log(
      "App rules: PID and endpoint replacement, single restore, new session, undo, forget and opt-out passed",
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
