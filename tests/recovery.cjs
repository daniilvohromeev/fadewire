// Device faults and recovery run in an isolated WebView fixture.
const assert = require("node:assert/strict");
const path = require("node:path");
module.exports = async function checkRecovery({ browser, dir, theme }) {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 812 },
    locale: "en-US",
  });
  try {
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.setDefaultTimeout(4500);
    await require("./bridge.cjs")(page);
    await page.addInitScript(
      (theme) => localStorage.setItem("fadewire.theme", theme),
      theme,
    );
    await page.goto(await require("./local-ui.cjs")(page.context()));
    const click = (sel) => page.locator(sel).first().click();
    await page.waitForFunction(
      () => running && !busy && window.handlers.shortcut,
    );
    assert.equal(await page.getAttribute("html", "lang"), "en");
    assert.equal(
      await page.textContent('[data-slot="1"] .stripname span'),
      "Game",
    );
    await click("footer .end");
    await click("#preferences-btn");
    await page.selectOption("#backup", "Speakers");
    await click("#apply-devices");
    await page.waitForFunction(
      () => !busy && running && profile().priority[0] === "Speakers",
    );
    await page.evaluate(() => {
      window.exactAudio = true;
    });
    await click("#tab-health");
    await page.waitForFunction(() =>
      document.querySelector("#health-live").textContent.includes("Game.exe"),
    );
    await page.waitForTimeout(1150);
    await page.screenshot({ path: path.join(dir, "health-en.png") });
    const gamePath = page.locator("#health-live .health-route").first();
    assert.deepEqual(await gamePath.locator("dt").allTextContents(), [
      "Input",
      "Channel",
      "Output",
    ]);
    assert.match(
      await gamePath.locator("dd").last().innerText(),
      /Studio Headphones/,
    );
    assert.equal(
      await page.locator(".signal-heading small").innerText(),
      "DSP 48 kHz",
    );
    assert.doesNotMatch(await page.innerText("#health-live"), /[·•]/);
    const report = JSON.parse(await page.evaluate(() => reportText));
    assert.equal(report.windowsMixInput, true);
    assert.equal(report.windowsMixOutputs, 1);
    assert.match(
      await page.textContent("#health-live"),
      /Outputs using Windows mix format/,
    );
    assert.equal(
      await page.evaluate(() =>
        localizedError("fw.err_startOutput|USB|WASAPI 0x88890008"),
      ),
      "Could not start output “USB”. WASAPI 0x88890008",
    );
    assert.equal(report.elapsedMs, 75000);
    assert.equal(report.micTiming.late, 1);
    assert.deepEqual(report.micProcessing, {
      gateDb: null,
      denoise: false,
      echoRequested: false,
    });
    const micQueue = report.outputs.find((o) => o.destination === "mic")
      .queues[0];
    assert.deepEqual(
      [micQueue.slot, micQueue.drops, micQueue.extra_frames],
      [5, 1, 480],
    );
    await click("#health-queues summary");
    const queueTable = page.locator("#queue-report table");
    assert.match(await queueTable.textContent(), /Fadewire Mic/);
    assert.deepEqual(await queueTable.locator("thead th").allTextContents(), [
      "Channel",
      "Output",
      "Drops",
      "Short",
      "Restarts",
    ]);
    assert.ok(
      await queueTable
        .locator("tbody tr")
        .evaluateAll((rows) =>
          rows.every(
            (r) =>
              r.cells.length === 5 &&
              r.cells[0].textContent &&
              r.cells[1].textContent,
          ),
        ),
    );
    await queueTable.scrollIntoViewIfNeeded();
    assert.equal(
      await queueTable.evaluate(
        (el) => el.scrollWidth <= el.parentElement.clientWidth + 1,
      ),
      true,
    );
    await page.screenshot({ path: path.join(dir, "health-queues.png") });
    assert.equal(report.shortages, 2);
    assert.equal(report.restarts, 1);
    assert.equal(report.drops, 4);
    assert.ok(report.cpuOneCore > 0 && report.workingSetMiB === 42);
    assert.doesNotMatch(
      JSON.stringify(report),
      /Studio|Webcam|\.exe|Headphones|http:/i,
    );
    await click("#recover");
    await page.waitForFunction(() => running && !busy && audioLog.length);
    assert.ok(await page.evaluate(() => window.started.mix.mic_off));
    await page.keyboard.press("Escape");
    // A preferred output disappears. Keep the saved choice intact on backup.
    await page.evaluate(() => {
      devicesFixture.outputs.shift();
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(
      () => !busy && running && backupActive === "Speakers",
    );
    assert.deepEqual(
      await page.evaluate(() => [routes().monitor, activeGraph.targets[0][0]]),
      ["Studio Headphones", "Speakers"],
    );
    await page.evaluate(() => {
      devicesFixture.outputs.unshift("Studio Headphones");
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(
      () =>
        !busy &&
        running &&
        !backupActive &&
        activeGraph.monitor === "Studio Headphones",
    );
    // Do not auto-select the webcam. Preserve manual mute when the original returns.
    await page.evaluate(() => {
      devicesFixture.inputs.shift();
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(
      () => !busy && running && activeGraph.microphone === "",
    );
    assert.equal(
      await page.evaluate(() => routes().microphone),
      "In · USB Microphone",
    );
    await page.evaluate(() => {
      devicesFixture.inputs.unshift("In · USB Microphone");
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(
      () =>
        !busy && running && activeGraph.microphone === "In · USB Microphone",
    );
    assert.ok(await page.evaluate(() => window.started.mix.mic_off));
    await page.evaluate(() => {
      delete devicesFixture.sockets[1];
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(
      () => !busy && running && window.repair?.includes(1),
    );
    assert.deepEqual(await page.evaluate(() => window.repair), [1]);
    await page.evaluate(() => {
      devicesFixture.outputs = [];
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(() => !busy && !running && awaitingDevice);
    await page.evaluate(() => {
      devicesFixture.outputs = ["Studio Headphones"];
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(() => !busy && running && !awaitingDevice);
    await page.evaluate(() => {
      devicesFixture.outputs = [];
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(() => !busy && !running && awaitingDevice);
    await click("#cancel-retry");
    await page.evaluate(() => {
      devicesFixture.outputs = ["Studio Headphones"];
      window.handlers["endpoints-changed"]();
    });
    await page.waitForTimeout(1450);
    assert.equal(await page.evaluate(() => running || awaitingDevice), false);
    await click("#power");
    await page.waitForFunction(() => running && !busy);
    await page.evaluate(() => {
      window.audioError = true;
    });
    await page.waitForFunction(() => busy);
    await page.evaluate(() => (window.audioError = false));
    await page.waitForFunction(() => !busy && running);
    assert.ok(
      await page.evaluate(() => audioLog.some((x) => x.key === "graphLost")),
    );
    await click("#power");
    await page.waitForFunction(() => !busy && !running);
    await click("#preferences-btn");
    await click("#tab-health");
    await click("#recover");
    await page.waitForFunction(
      () => !busy && audioLog[0]?.key === "devicesReady",
    );
    assert.equal(await page.evaluate(() => running), false);
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      profile().name = "Мой пресет";
      delete profile().stockName;
      profile().channels[0].name = "Игра 1";
      delete profile().channels[0].stockName;
      save();
    });
    await click("#preferences-btn");
    await click("#tab-look");
    await page.selectOption("#locale", "ru");
    await page.reload();
    await page.waitForFunction(() => !busy && running);
    assert.deepEqual(
      await page.evaluate(() => [
        document.documentElement.lang,
        profile().name,
        profile().channels[0].name,
        mix().mic_off,
      ]),
      ["ru", "Мой пресет", "Игра 1", true],
    );
    assert.deepEqual(errors, []);
    console.log("Recovery and privacy checks passed");
  } finally {
    await page.close();
  }
};
