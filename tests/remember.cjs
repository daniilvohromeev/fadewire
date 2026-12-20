const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  { pathToFileURL } = require("node:url");
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const p = await browser.newPage({ locale: "ru-RU" });
    await require("./bridge.cjs")(p);
    p.setDefaultTimeout(6000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript(() => {
      window.sessions = [
        {
          pid: sessionStorage.fresh ? 999 : 222,
          app_id: "exe-test",
          name: "Player.exe",
          endpoint: "Speakers",
          active: true,
          has_signal: true,
        },
      ];
      if (sessionStorage.fresh) window.devicesFixture.sockets[1] = "game-new";
    });
    await p.goto(pathToFileURL(path.resolve("ui/index.html")).href);
    const ready = () =>
      p.waitForFunction(() => running && !busy && !skeleton && apps.length);
    await ready();
    await p.evaluate(async () => {
      await moveSession(apps[0], 0);
      sessionStorage.fresh = "yes";
    });
    assert.equal(await p.evaluate(() => savedRoutes()[0]?.slot), 1);
    await p.reload();
    await ready();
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
    await ready();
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
