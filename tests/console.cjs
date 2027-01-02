// Browser-only contract tests. No devices, sessions or system settings are touched.
const theme = process.env.THEME === "light" ? "light" : "dark";
const dir = ".impeccable/review" + (theme === "light" ? "-light" : "");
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
      locale: "ru-RU",
    });
    page.on("pageerror", (e) => {
      console.error(e);
      errors.push(String(e));
    });
    await require("./bridge.cjs")(page);
    // Optionally run Tauri's actual injected drag handler against a mock IPC bridge.
    if (process.env.TAURI_DRAG_SCRIPT) {
      const drag = require("node:fs").readFileSync(
        process.env.TAURI_DRAG_SCRIPT,
        "utf8",
      );
      await page.addInitScript({
        content: drag.replace("__TEMPLATE_os_name__", '"windows"'),
      });
    }
    if (process.env.TAURI_SNAP_SCRIPT) {
      const script = require("node:fs")
        .readFileSync(process.env.TAURI_SNAP_SCRIPT, "utf8")
        .replaceAll("__SNAP_BUTTON_ID__", '"win-maximize"')
        .replaceAll("__SNAP_DISPLAY__", "false")
        .replaceAll("__SNAP_DEBUG_COLOR__", '"transparent"')
        .replace(/__SNAP_PADDING_[A-Z]+__/g, "0");
      await page.addInitScript({ content: script });
    }
    if (theme === "light")
      await page.addInitScript(() => {
        if (localStorage.getItem("fadewire.theme") === null)
          localStorage.setItem("fadewire.theme", "light");
      });
    const checkTheme = async (expected) => {
      await page.waitForFunction(
        (value) => document.documentElement.dataset.theme === value,
        expected,
      );
      assert.equal(
        await page.evaluate(() => document.documentElement.dataset.theme),
        expected,
      );
      assert.equal(
        await page.evaluate(
          () => getComputedStyle(document.documentElement).colorScheme,
        ),
        expected,
      );
    };
    await page.goto(await require("./local-ui.cjs")(page.context()));
    page.setDefaultTimeout(2500);
    const click = (s) => page.locator(s).first().click(),
      snap = async (name) => {
        await page.screenshot({
          path: path.join(dir, name + ".png"),
          fullPage: true,
          animations: "disabled",
        });
        console.log(
          name,
          await page.evaluate(() => [
            document.body.scrollWidth,
            document.body.scrollHeight,
          ]),
        );
      };
    await page.waitForSelector(".boot");
    await checkTheme(theme);
    await snap("boot");
    assert.equal(await page.locator(".boot .channel").count(), 2);
    assert.ok(await page.locator(".bank").evaluate((el) => el.inert));
    await page.waitForSelector(".tile");
    const installed = "v" + require("../tauri.conf.json").version;
    await page.waitForSelector("footer .app-version:not(:empty)");
    assert.equal(await page.textContent("footer .app-version"), installed);
    assert.deepEqual(
      await page.evaluate(() => [
        running,
        window.starts,
        window.connections,
        window.started.routes.monitor,
      ]),
      [true, 1, 1, "Studio Headphones"],
    );
    await snap("empty");
    await page.evaluate(() => {
      window.delayLevels = true;
      for (let i = 1; i <= 82; i++) moveFader(0, 0, i / 100);
    });
    await page.waitForFunction(() => !!window.finishLevels);
    await page.evaluate(() => window.finishLevels());
    await page.waitForFunction(() => !posting);
    assert.deepEqual(
      await page.evaluate(() => [window.levelCalls, window.lastLevels]),
      [2, [[0, 0, 1, 0.82]]],
    );
    await require("./preferences.cjs")({ page, click, snap });
    assert.equal(
      await page.textContent('[data-slot="1"] .cable-label'),
      "16 бит 48 кГц",
    );
    assert.equal(
      await page
        .locator("#profile")
        .evaluate((el) => getComputedStyle(el).appearance),
      "base-select",
    );
    await click("#profile");
    await page.waitForSelector("#profile:open");
    await page.keyboard.press("Escape");
    await click("#power");
    await page.waitForFunction(() => !busy && !running);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      // Exercise device setup with playback stopped on subsequent reloads.
      sessionStorage.setItem("login", "tray");
    });
    await page.waitForTimeout(500);
    assert.deepEqual(await page.evaluate(() => [running, window.starts]), [
      false,
      1,
    ]);
    assert.equal(await page.locator(".channel").count(), 2);
    assert.equal(await page.locator(".bank > .master:first-child").count(), 1);
    assert.equal(await page.locator(".master #master-output").count(), 1);
    assert.equal(
      await page
        .locator(".master button:not(.tile, #master-output),nav,#driver")
        .count(),
      0,
    );
    assert.deepEqual(await page.evaluate(() => window.slots), [1, 5]);
    const masterFader = page.locator("#master-level");
    const levels = () =>
      page.evaluate(() => current().levels.map((v) => Math.round(v * 100)));
    const external = page.locator(".master .tile.unmanaged");
    assert.deepEqual(await external.allTextContents(), ["Spotify"]);
    assert.equal(await page.locator(".channel .unmanaged").count(), 0);
    await masterFader.fill("50");
    assert.deepEqual(await levels(), [41, 85]);
    assert.deepEqual(
      await page
        .locator(".channel .fader input")
        .evaluateAll((els) => els.map((el) => el.value)),
      ["41", "85"],
    );
    await masterFader.fill("0");
    assert.deepEqual(await levels(), [0, 85]);
    await masterFader.fill("100");
    assert.deepEqual(await levels(), [82, 85]);
    assert.equal(await page.locator("#master-level").count(), 1);
    assert.equal(await page.locator('[data-slot="1"] .tile').count(), 4);
    await page.evaluate(() => document.activeElement.blur());
    assert.deepEqual(await external.allTextContents(), ["Spotify"]);
    assert.equal(await page.evaluate(() => window.route), undefined);
    const width = async () =>
      page
        .locator(".channel")
        .first()
        .evaluate((s) => s.clientWidth);
    const initialWidth = await width();
    assert.equal(await page.locator('[data-slot="5"] .solo').count(), 0);
    const drawer = page.locator("#inspector");
    const waitOpen = async () =>
      page.waitForFunction(
        () =>
          document.querySelector(".desk").classList.contains("drawer-open") &&
          getComputedStyle(document.querySelector("#inspector")).opacity ===
            "1" &&
          !document.querySelector(".drawer-slot").getAnimations().length,
      );
    const waitClosed = async () =>
      page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector("#inspector")).visibility ===
            "hidden" &&
          !document.querySelector(".drawer-slot").getAnimations().length,
      );
    assert.ok(!(await drawer.isVisible()));
    assert.equal(await page.locator(".master-note").count(), 0);
    assert.ok(initialWidth >= 213 && initialWidth <= 330);
    assert.ok(
      Math.abs((await page.locator(".bank").boundingBox()).x - 158) < 2,
      JSON.stringify(await page.locator(".bank").boundingBox()),
    );
    await click(".stripname");
    await waitOpen();
    assert.ok(await drawer.isVisible());
    await click('[data-slot="5"] .stripname');
    assert.equal(await drawer.locator("h2").textContent(), "Микрофон");
    await click("#drawer-device");
    await page.waitForSelector("#output-menu");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.keyboard.press("Escape");
    assert.ok(await drawer.isVisible());
    await page.keyboard.press("Escape");
    await waitClosed();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await click(".stripname");
    assert.equal(
      await page.evaluate(
        () => document.querySelector(".drawer-slot").getAnimations().length,
      ),
      0,
    );
    await click("#panel-close");
    await waitClosed();
    await click("#show-pads");
    await click("#pad-close");
    await waitClosed();
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(async () => {
      const first = document.querySelector(".stripname");
      first.click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      document.querySelector("#panel-close").click();
      first.click();
    });
    await waitOpen();
    assert.equal(await drawer.locator("h2").textContent(), "Игра");
    await click("#panel-close");
    await waitClosed();
    await click("#preferences-btn");
    await click("#tab-look");
    const alt = theme === "light" ? "dark" : "light";
    await page.locator("input[name=theme][value=" + alt + "]").check();
    await page.waitForFunction(
      (value) => localStorage.getItem("fadewire.theme") === value,
      alt,
    );
    await page.reload();
    await checkTheme(alt);
    await page.waitForSelector(".tile");
    await click("#preferences-btn");
    await click("#tab-look");
    await click("input[name=theme][value=" + theme + "]");
    await page.keyboard.press("Escape");
    await checkTheme(theme);
    await click('[data-slot="1"] .configure');
    assert.equal(await page.locator("#channel-sheet .target").count(), 0);
    assert.ok(await page.locator("#mix-name").isVisible());
    await page.keyboard.press("Escape");
    await click(".mic-path");
    assert.ok(await page.locator("#voice[open] #record").isVisible());
    await page.keyboard.press("Escape");
    assert.equal(
      await page.locator("#titlebar").getAttribute("data-tauri-drag-region"),
      "deep",
    );
    await click("#win-minimize");
    await click("#win-maximize");
    assert.equal(
      await page.locator("#win-maximize").getAttribute("aria-label"),
      "Восстановить",
    );
    await page.locator("#win-maximize").press("Enter");
    await page.evaluate(() => {
      window.maximized = true;
      window.resizeCaption();
    });
    await page.waitForSelector("#titlebar.maximized");
    assert.equal(
      await page.evaluate(
        () => document.elementFromPoint(innerWidth - 1, 1)?.id,
      ),
      "win-close",
    );
    await page.evaluate(() => {
      window.maximized = false;
      window.resizeCaption();
    });
    await page.waitForSelector("#titlebar:not(.maximized)");
    await click("#win-menu");
    await page.locator(".drag-space").click({ button: "right" });
    await page.keyboard.press("Alt+Space");
    await click("#win-close");
    assert.deepEqual(await page.evaluate(() => window.captionLog), [
      "minimize",
      "toggle",
      "toggle",
      "menu",
      "cursor-menu",
      "menu",
      "hide_window",
    ]);
    if (process.env.TAURI_DRAG_SCRIPT) {
      await page.locator(".drag-space").dblclick();
      assert.deepEqual(await page.evaluate(() => window.captionLog.slice(-2)), [
        "plugin:window|start_dragging",
        "plugin:window|internal_toggle_maximize",
      ]);
      assert.equal(await page.evaluate(() => window.captionLog.length), 9);
      await page.locator(".brand").dblclick({ position: { x: 54, y: 14 } });
      assert.deepEqual(await page.evaluate(() => window.captionLog.slice(-2)), [
        "plugin:window|start_dragging",
        "plugin:window|internal_toggle_maximize",
      ]);
    }
    await click('[data-slot="1"] .source');
    await click("#multiple-outputs");
    const checks = page.locator('#output-menu [role="menuitemcheckbox"]');
    assert.equal(await checks.count(), 3);
    assert.equal(await checks.first().getAttribute("aria-checked"), "true");
    await checks.nth(1).click();
    await click("#apply-outputs");
    await click('[data-slot="5"] .source');
    assert.deepEqual(
      await page.locator("#output-menu button span").allTextContents(),
      ["Выключен", "USB Microphone", "Webcam"],
    );
    await click('#output-menu [aria-checked="true"]');
    await page.evaluate(() => (window.rejectFormat = "pcm32"));
    await click("#add-channel");
    await page.selectOption("#channel-sheet [data-encoding]", "pcm32");
    await click("#apply-channel");
    await page.waitForFunction(() => !busy && !running);
    assert.deepEqual(await page.evaluate(() => window.slots), [1, 5]);
    assert.equal(await page.locator(".channel").count(), 2);
    await page.evaluate(() => (window.rejectFormat = ""));
    await click("#notice");
    await click("#add-channel");
    await page.fill("#mix-name", "Общение");
    await click('[data-symbol="chat"]');
    await click("#apply-channel");
    await page.waitForSelector('[data-slot="2"]');
    assert.equal(await page.locator(".channel").count(), 3);
    // A drop is always direct. Do not start a deliberately stopped graph.
    await external.dragTo(page.locator('[data-slot="1"] .assignment'));
    await page.waitForFunction(
      () => !pendingMoves.size && window.route?.pid === 79,
    );
    assert.ok(
      await page.evaluate(
        () => !running && !document.querySelector("dialog[open]"),
      ),
    );
    assert.ok(await page.isHidden("#notice"));
    await click('[data-route-action="undoOutput"]');
    await page.waitForSelector(".master .tile.unmanaged");
    await click("#power");
    await page.waitForFunction(() => running && !busy);
    // Before the native call finishes, show the tile at the drop point once.
    await page.evaluate(() => (window.delayRoute = true));
    await page
      .locator('[data-slot="1"] .tile')
      .first()
      .dragTo(page.locator('[data-slot="2"] .assignment'));
    await page.waitForSelector('[data-slot="2"] .tile.pending');
    assert.equal(
      await page.locator(".tile").filter({ hasText: "Discord" }).count(),
      1,
    );
    assert.equal(
      await page.evaluate(() => window.sessions[0].endpoint),
      "game",
    );
    await page.evaluate(() => window.releaseRoute());
    await page.waitForSelector('[data-slot="2"] .tile:not(.pending)');
    assert.equal(await page.evaluate(() => window.route.device), "chat");
    assert.equal(await page.evaluate(() => window.route.pid), 23);
    await page.evaluate(() => (window.failRoute = true));
    await page
      .locator('[data-slot="2"] .tile')
      .first()
      .dragTo(page.locator('[data-slot="1"] .assignment'));
    assert.equal(await page.locator('[data-slot="2"] .tile').count(), 1);
    await page.evaluate(() => (window.failRoute = false));
    assert.ok(await page.isHidden("#notice"));
    const discord = page.locator(".tile").filter({ hasText: "Discord" });
    const onlyOn = async (selector) => {
      assert.equal(await discord.count(), 1);
      assert.equal(
        await page
          .locator(selector + " .tile")
          .filter({ hasText: "Discord" })
          .count(),
        1,
      );
    };
    const game = '[data-slot="1"]',
      chat = '[data-slot="2"]';
    // Multiple sessions, helper PIDs and Windows enumeration order must not create copies.
    await page.evaluate(async () => {
      const current = window.sessions[0];
      window.sessions.push(
        { ...current, endpoint: "game" },
        { ...current, pid: 300, endpoint: "game" },
      );
      await refreshApps();
    });
    await onlyOn(chat);
    await page.evaluate(async () => {
      window.sessions.reverse();
      for (const row of window.sessions)
        if (row.app_id === "discord") row.active = false;
      await refreshApps();
    });
    await onlyOn(chat);
    await page.evaluate(async () => {
      window.sessions.reverse();
      const current = window.sessions[0];
      window.sessions.push({
        ...current,
        pid: 400,
        active: true,
        endpoint: "Speakers",
      });
      await refreshApps();
    });
    await onlyOn(".master");
    await page.evaluate(async () => {
      window.sessions[0].active = true;
      window.sessions[0].has_signal = true;
      await refreshApps();
    });
    await onlyOn(chat);
    await page.evaluate(async () => {
      window.sessions.splice(5);
      window.sessions[0].has_signal = false;
      await refreshApps();
    });
    // Taking an app into the mix uses the same verified move as other tiles.
    await external.dragTo(page.locator(game + " .assignment"));
    await page.waitForFunction(() => window.route?.pid === 79);
    await page.waitForSelector(".master .outside", { state: "hidden" });
    assert.equal(
      await page
        .locator(game + " .tile")
        .filter({ hasText: "Spotify" })
        .count(),
      1,
    );
    await page.evaluate(async () => {
      window.sessions.find((a) => a.pid === 79).endpoint = "Speakers";
      await refreshApps();
    });
    await external.click();
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await external.dragTo(page.locator(chat + " .assignment"));
    await page.waitForFunction(
      () => window.route?.pid === 79 && window.route.device === "chat",
    );
    await page.waitForSelector(".master .outside", { state: "hidden" });
    assert.equal(
      await page
        .locator(chat + " .tile")
        .filter({ hasText: "Spotify" })
        .count(),
      1,
    );
    await page.evaluate(async () => {
      window.sessions.find((a) => a.pid === 79).endpoint = "Speakers";
      await refreshApps();
    });
    await page.evaluate(() => (window.failRoute = true));
    await external.dragTo(page.locator(chat + " .assignment"));
    await page.waitForSelector("#route-feedback[data-error]");
    assert.deepEqual(await external.allTextContents(), ["Spotify"]);
    await page.evaluate(() => (window.failRoute = false));
    assert.ok(await page.isHidden("#notice"));
    await page.waitForFunction(
      () => !document.querySelector(".desk").getAnimations().length,
    );
    const threeWidth = await width();
    assert.ok(threeWidth > 213 && threeWidth < initialWidth);
    assert.ok(
      Math.abs((await page.locator(".bank").boundingBox()).x - 104.5) < 2,
      JSON.stringify(await page.locator(".bank").boundingBox()),
    );
    const geometry = () =>
      page
        .locator(".assignment")
        .evaluateAll((rows) =>
          rows.map((r) => [r.clientWidth, r.clientHeight, r.offsetTop]),
        );
    const normalTiles = await geometry();
    await page.evaluate(async () => {
      const rows = window.sessions;
      window.sessions = [
        ...rows,
        ...Array.from({ length: 12 }, (_, k) => ({
          pid: k + 700,
          app_id: "outside" + k,
          name: "Applications with very long titles " + k + ".exe",
          endpoint: "Speakers",
          active: true,
        })),
      ];
      await refreshApps();
    });
    assert.equal(await external.count(), 13);
    assert.equal(await page.locator(".outside-count").textContent(), "13");
    assert.ok(
      await page
        .locator(".outside .tiles")
        .evaluate((el) => el.scrollHeight > el.clientHeight),
    );
    const dividers = await page
      .locator(".assignment")
      .evaluateAll((rows) => rows.map((el) => el.getBoundingClientRect().top));
    assert.ok(Math.max(...dividers) - Math.min(...dividers) < 1);
    assert.deepEqual(await geometry(), normalTiles);
    await snap("outside");
    await page.evaluate(async () => {
      window.sessions.splice(5);
      await refreshApps();
    });
    // A fast second drop must win even if the first write has not returned yet.
    await page.evaluate(() => {
      window.delayRoute = true;
      window.releaseRoute = null;
    });
    await discord.dragTo(page.locator(game + " .assignment"));
    await page.waitForFunction(() => !!window.releaseRoute);
    await discord.dragTo(page.locator(chat + " .assignment"));
    await onlyOn(chat);
    await page.evaluate(() => window.releaseRoute());
    await page.waitForFunction(() => !pendingMoves.size);
    await onlyOn(chat);
    assert.equal(
      await page.evaluate(() => window.sessions[0].endpoint),
      "chat",
    );
    assert.equal(await page.locator(".drag-ghost,.receiving").count(), 0);
    const startPoint = await discord.boundingBox(),
      endPoint = await page.locator(game + " .assignment").boundingBox();
    await page.mouse.move(startPoint.x + 8, startPoint.y + 8);
    await page.mouse.down();
    await page.mouse.move(endPoint.x + 50, endPoint.y + 40, { steps: 5 });
    await page.waitForSelector(".drag-ghost");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await page.locator(".drag-ghost,.receiving").count(), 0);
    await onlyOn(chat);
    assert.equal(await page.evaluate(() => window.route.device), "chat");
    await page.evaluate(() => (window.ignoreRoute = true));
    await discord.dragTo(page.locator(game + " .assignment"));
    await page.waitForSelector(game + " .tile.pending");
    await page.waitForFunction(() => pendingMoves.size === 0, null, {
      timeout: 4200,
    });
    await onlyOn(chat);
    assert.ok(
      (await page.locator("#route-feedback").textContent()).includes(
        "прежнее назначение",
      ),
    );
    assert.ok(await page.isHidden("#notice"));
    await page.evaluate(() => (window.ignoreRoute = false));
    await click("#power");
    await page.waitForFunction(() => !running && !busy);
    // A Windows endpoint notification refreshes the hardware list without
    // opening a dialog or mutating the saved multi-output selection.
    await page.evaluate(() => {
      window.devicesFixture.outputs.push("USB Speakers");
      window.handlers["endpoints-changed"]();
    });
    await page.waitForFunction(() => devices.outputs.includes("USB Speakers"));
    await click('[data-slot="1"] .source');
    await click("#multiple-outputs");
    assert.equal(await checks.count(), 4);
    assert.equal(
      await page.locator('#output-menu [aria-checked="true"]').count(),
      2,
    );
    await page.keyboard.press("Escape");

    await click("#preferences-btn");
    await page.waitForSelector("#startup-mode:enabled", { state: "attached" });
    assert.equal(await page.inputValue("#startup-mode"), "off");
    await page.evaluate(() => {
      document
        .querySelectorAll("#preferences details")
        .forEach((d) => (d.open = false));
    });
    await checkTheme(theme);
    assert.ok(await page.isChecked("input[name=theme][value=" + theme + "]"));
    assert.equal(await page.locator("input[name=palette]").count(), 6);
    await snap("settings");
    assert.ok(
      await page
        .locator(".device-tools")
        .evaluate(
          (tools) =>
            tools.getBoundingClientRect().bottom + 8 <=
            document.querySelector("#pref-scroll").getBoundingClientRect()
              .bottom,
        ),
      "Audio actions fit above the footer when details are collapsed",
    );
    assert.deepEqual(
      await page.evaluate(() => [
        display("In · USB Microphone"),
        display("In · New Mic"),
        display("Studio · 2"),
        display(OBS),
        OBS,
      ]),
      ["USB Microphone", "New Mic", "Studio · 2", "OBS WAV", "OBS · Fadewire"],
    );
    await click("#tab-app");
    await click("#updates summary");
    assert.equal(await page.inputValue("#update-mode"), "auto");
    assert.equal(await page.inputValue("#update-channel"), "preview");
    assert.equal(await page.inputValue("#update-hours"), "24");
    await page.selectOption("#update-hours", "6");
    await page.selectOption("#update-mode", "manual");
    assert.equal(await page.locator("#update-hours").isVisible(), false);
    assert.ok(await page.evaluate(() => !window.updaterPolicy.automatic));
    await page.evaluate(() => (window.badManifest = true));
    await click("#check-update");
    assert.match(await page.textContent("#update-status"), /Подпись/);
    assert.ok(!(await page.locator("#update-action").isVisible()));
    await page.evaluate(() => (window.badManifest = false));
    await page.selectOption("#update-channel", "stable");
    await click("#check-update");
    assert.match(
      await page.textContent("#update-status"),
      /Новых подписанных версий нет/,
    );
    await page.selectOption("#update-mode", "notify");
    await page.selectOption("#update-channel", "preview");
    await click("#check-update");
    assert.equal(await page.evaluate(() => window.downloads || 0), 0);
    assert.ok(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("fadewire.updates.v1")).channelChosen,
      ),
    );
    assert.equal(await page.textContent("#update-action"), "Скачать");
    await click("#update-action");
    assert.equal(await page.evaluate(() => window.downloads), 1);
    assert.ok(await page.locator("#preferences-btn.update-available").count());
    assert.ok(await page.evaluate(() => !window.restarted));
    await page.selectOption("#update-channel", "stable");
    assert.equal(await page.locator("#update-action").isVisible(), false);
    await page.selectOption("#update-mode", "auto");
    await page.selectOption("#update-channel", "preview");
    await click("#check-update");
    assert.equal(await page.evaluate(() => window.downloads), 2);
    assert.ok(
      await page.evaluate(
        () => window.updaterPolicy.automatic && !window.restarted,
      ),
    );
    await page
      .locator("#updates")
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await snap("updates");
    await click("#update-action");
    assert.ok(await page.evaluate(() => window.restarted));
    await page.selectOption("#update-channel", "stable");
    await page.selectOption("#update-mode", "manual");
    await click("#updates summary");
    await click("#tab-look");
    await click("#pair-themes");
    await click("[value=copper]");
    await click("input[name=theme][value=" + alt + "]");
    assert.ok(await page.isChecked("[value=cobalt]"));
    await click("[value=cherry]");
    assert.equal(
      await page.evaluate(
        () => JSON.parse(localStorage.getItem("fadewire.palettes")).linked,
      ),
      false,
    );
    await click("input[name=theme][value=" + theme + "]");
    assert.ok(await page.isChecked("[value=copper]"));
    await click("#pair-themes");
    await click("[value=cobalt]");
    await click("#tab-app");
    await page.selectOption("#startup-mode", "tray");
    assert.equal(
      await page.evaluate(() => sessionStorage.getItem("startup")),
      "tray",
    );
    await page.evaluate(() => (window.startupDenied = true));
    await page.selectOption("#startup-mode", "audio");
    await page.waitForFunction(
      () => document.querySelector("#startup-mode").value === "tray",
    );
    await page.evaluate(() => (window.startupDenied = false));
    await page.selectOption("#startup-mode", "audio");
    assert.ok(
      (await page.locator("#login-hint").textContent()).includes("микрофон"),
    );
    await page.selectOption("#startup-mode", "off");
    await click("#win-minimize");
    assert.equal(
      await page.evaluate(() => window.captionLog.at(-1)),
      "minimize",
    );
    await page.waitForSelector("#preferences[open]");

    assert.equal(await page.locator("[data-keymap]").count(), 33);
    await click("#tab-keys");
    const bindKey = async (index, key) => {
      await click('[data-keymap="' + index + '"]');
      await page.keyboard.press(key);
      await page.waitForFunction(() => !rebinding);
    };
    await bindKey(0, "Control+Alt+m");
    assert.equal(await page.evaluate(() => window.registered[0]), "Ctrl+Alt+M");
    await bindKey(1, "Control+Alt+m");
    assert.match(
      await page.locator("#key-status").textContent(),
      /Уже назначено/,
    );
    await page.keyboard.press("Escape");
    assert.ok(await page.locator("#preferences").isVisible());
    await bindKey(1, "F8");
    assert.equal(await page.evaluate(() => data.keys[1]), "F8");
    await bindKey(1, "Control+F10");
    assert.equal(await page.evaluate(() => window.registered[1]), "F8");
    await bindKey(1, "Delete");
    await click('[data-unbind="0"]');
    await page.waitForFunction(() => !rebinding);
    assert.equal(
      await page.evaluate(() => window.registered[0] + window.registered[1]),
      "",
    );
    await bindKey(2, "Shift+F9");
    await page.locator('[data-keymap="3"]').click();
    await page.evaluate(() =>
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Ф",
          code: "KeyA",
          ctrlKey: true,
          cancelable: true,
        }),
      ),
    );
    await page.waitForFunction(
      () => window.registered[3] === "Ctrl+A" && !rebinding,
    );
    await page.locator('[data-unbind="3"]').click();
    await page.waitForFunction(() => !rebinding);
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 840, height: 640 });
    await page.waitForSelector(".desk.rows");
    assert.equal(await page.locator(".channel .lane").count(), 3);
    await snap("rows-personal");
    await page.setViewportSize({ width: 1200, height: 812 });
    await page.waitForSelector(".desk:not(.rows)");
    await page.waitForTimeout(300);
    await click("#stream-mode");
    await page.waitForFunction(() => window.slots.includes(6) && !busy);
    assert.equal(await page.locator(".channel .broadcast input").count(), 3);
    assert.equal(
      await page.locator(".channel .to-stream[aria-pressed=true]").count(),
      0,
    );
    assert.equal(await width(), threeWidth);
    await click("#notice");
    await click(game + " .to-stream");
    await click('[data-slot="5"] .to-stream');
    await page.locator(game + " .broadcast input").fill("57");
    await page.locator('[data-slot="5"] .broadcast input').fill("73");
    assert.deepEqual(await page.evaluate(() => mix().buses[1].muted), [
      false,
      true,
      false,
    ]);
    assert.deepEqual(
      await page.evaluate(() => mix().buses[0].levels),
      [0.82, 0.7, 0.85],
    );
    const streamMaster = page.locator("#stream-master-level");
    await streamMaster.fill("0");
    assert.deepEqual(
      await page.evaluate(() => mix().buses[1].levels),
      [0, 0, 0.73],
    );
    await page.locator('[data-slot="5"] .broadcast input').fill("78");
    assert.equal(await streamMaster.inputValue(), "0");
    await streamMaster.fill("100");
    assert.deepEqual(
      await page.evaluate(() => mix().buses[1].levels),
      [0.57, 0.7, 0.78],
    );
    await click("#power");
    await page.waitForFunction(() => window.started?.routes?.channels && !busy);
    const chooseCable = async (slot, encoding, rate) => {
      await click('[data-slot="' + slot + '"] .cable-label');
      const selector = "#channel-sheet [data-encoding]";
      await page.selectOption(selector, encoding);
      if (encoding === "pcm24") {
        assert.equal(
          await page
            .locator('#channel-sheet [data-rate] option[value="192000"]')
            .count(),
          0,
        );
      }
      await page.selectOption("#channel-sheet [data-rate]", rate);
      if (slot === 1 && encoding === "pcm24") await snap("channel-format");
      await click("#apply-channel");
      await page.waitForFunction(() => !busy && running);
    };
    const graphBeforeFormat = await page.evaluate(() => {
      window.delayFormat = true;
      return [window.starts, window.stops];
    });
    await click(game + " .cable-label");
    await page.selectOption("#channel-sheet [data-encoding]", "pcm24");
    await snap("channel-format");
    await click("#apply-channel");
    await page.waitForFunction(() => window.finishFormat && busy && running);
    await page.waitForSelector("#format-progress:not([hidden])");
    assert.match(await page.textContent("#format-progress"), /24 бита 48 кГц/);
    assert.equal(
      await page.locator(game + ' .cable-label[aria-busy="true"]').count(),
      1,
    );
    assert.equal(
      await page.evaluate(() => document.querySelector(".bank").inert),
      false,
    );
    await page.waitForTimeout(1100);
    await snap("format-progress");
    await page.evaluate(() =>
      window.handlers["format-rollback"]({ payload: 1 }),
    );
    assert.match(
      await page.textContent("#format-progress"),
      /Восстанавливаем прежний формат/,
    );
    await page.evaluate(() => {
      window.delayFormat = false;
      window.finishFormat();
    });
    await page.waitForFunction(() => !busy && running);
    assert.ok(await page.isHidden("#format-progress"));

    // The Windows property can still say 48 kHz while a newly attached
    // PCM16 port already receives valid 16 kHz USB audio.
    await page.evaluate(() => {
      devicesFixture.windows_formats = {
        1: { rate: 48000, channels: 2, bits: 16, container: 16, float: false },
      };
      window.confirmation = "playback";
    });
    await chooseCable(1, "pcm16", "16000");
    assert.equal(
      await page.textContent(game + " .cable-label"),
      "16 бит 16 кГц",
    );
    assert.equal(await page.evaluate(() => savedCable(1).rate), 16000);
    assert.equal(await page.evaluate(() => formatConflict(1)), true);
    assert.equal(
      await page.evaluate(() => lastFormatCheck.confirmation),
      "playback",
    );
    assert.ok(await page.isHidden("#format-progress"));
    const retunesBefore = await page.evaluate(() => window.retunes);
    await chooseCable(1, "pcm16", "16000");
    assert.equal(await page.evaluate(() => window.retunes), retunesBefore);
    await page.evaluate(() => {
      devicesFixture.windows_formats = {};
      window.confirmation = "configured";
    });
    await chooseCable(1, "pcm16", "48000");
    await chooseCable(1, "pcm16", "16000");
    assert.equal(await page.evaluate(() => savedCable(1).rate), 16000);
    await chooseCable(1, "pcm24", "48000");
    await page.evaluate(() => {
      devicesFixture.windows_formats = {
        1: { rate: 48000, channels: 2, bits: 24, container: 32, float: false },
        2: { rate: 48000, channels: 2, bits: 24, container: 24, float: false },
      };
      window.confirmation = "windows";
      window.flows = {
        1: { packets: false, signal: false },
        2: { packets: false, signal: false },
      };
    });
    await chooseCable(2, "pcm24", "48000");
    assert.equal(await page.evaluate(() => savedCable(2).encoding), "pcm24");
    assert.equal(
      await page.evaluate(() => lastFormatCheck.confirmation),
      "windows",
    );
    assert.ok(await page.isHidden("#format-progress"));
    await page.evaluate(() => {
      devicesFixture.windows_formats[2] = {
        rate: 48000,
        channels: 2,
        bits: 16,
        container: 16,
        float: false,
      };
    });
    await chooseCable(2, "pcm16", "48000");
    await page.evaluate(() => {
      window.rejectFormat = "pcm24";
      window.formatError = "fw.err_formatPolicy|0x88890008";
    });
    await chooseCable(2, "pcm24", "48000");
    assert.equal(await page.evaluate(() => savedCable(2).encoding), "pcm16");
    assert.equal(
      await page.evaluate(() => lastFormatCheck.windowsError),
      "0x88890008",
    );
    assert.match(
      await page.textContent("#notice"),
      /^Возвращён прежний формат.*0x88890008/,
    );
    await click("#notice");
    await page.evaluate(() => {
      window.rejectFormat = "";
      window.formatError = null;
      window.flows = {};
      devicesFixture.windows_formats = {};
    });
    // Game starts on 24-bit PCM, Chat on 16. A 32-bit integer device
    // must keep its actual format across a save, and rejection must roll back.
    for (const [slot, prior, bits] of [
      [1, "pcm24", 24],
      [2, "pcm16", 16],
    ]) {
      await page.evaluate((id) => {
        devicesFixture.windows_formats[id] = {
          rate: 48000,
          channels: 2,
          bits: 32,
          container: 32,
          float: false,
        };
        window.confirmation = "windows";
      }, slot);
      await chooseCable(slot, "pcm32", "48000");
      assert.deepEqual(
        await page.evaluate(
          (id) => [
            savedCable(id),
            formatConflict(id),
            lastFormatCheck.windowsFormat.float,
          ],
          slot,
        ),
        [{ encoding: "pcm32", rate: 48000 }, false, false],
      );
      assert.match(
        await page.textContent('[data-slot="' + slot + '"] .cable-label'),
        /32 бита 48 кГц/,
      );
      await page.evaluate(
        ([id, bits]) => {
          devicesFixture.windows_formats[id] = {
            rate: 48000,
            channels: 2,
            bits,
            container: bits === 24 ? 32 : 16,
            float: false,
          };
        },
        [slot, bits],
      );
      await chooseCable(slot, prior, "48000");
      assert.equal(
        await page.evaluate((id) => savedCable(id).encoding, slot),
        prior,
      );
    }
    await page.evaluate(() => {
      window.rejectFormat = "pcm32";
      window.formatError = "fw.err_formatUnsupported";
    });
    await chooseCable(1, "pcm32", "48000");
    assert.equal(await page.evaluate(() => savedCable(1).encoding), "pcm24");
    assert.match(await page.textContent("#notice"), /Драйвер отклонил/);
    await click("#notice");
    await page.evaluate(() => {
      window.rejectFormat = "";
      window.formatError = null;
      devicesFixture.windows_formats = {};
    });
    // A definitive driver rejection belongs to one exact slot and pair.
    assert.deepEqual(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("fadewire.v3")).rejectedFormats[1],
      ),
      ["pcm32/48000"],
    );
    const ratesInSheet = () =>
      page
        .locator("#channel-sheet [data-rate] option")
        .evaluateAll((options) => options.map((o) => o.value));
    await click(game + " .cable-label");
    await page.selectOption("#channel-sheet [data-encoding]", "pcm32");
    assert.ok(!(await ratesInSheet()).includes("48000"));
    assert.ok((await ratesInSheet()).includes("96000"));
    assert.equal(await page.inputValue("#channel-sheet [data-rate]"), "");
    assert.ok(await page.isDisabled("#apply-channel"));
    await snap("format-filtered");
    await page.selectOption("#channel-sheet [data-rate]", "44100");
    assert.ok(await page.isEnabled("#apply-channel"));
    await page.selectOption("#channel-sheet [data-encoding]", "float32");
    assert.ok((await ratesInSheet()).includes("48000"));
    await page.keyboard.press("Escape");
    await click(chat + " .cable-label");
    await page.selectOption("#channel-sheet [data-encoding]", "pcm32");
    assert.ok((await ratesInSheet()).includes("48000"));
    assert.ok(await page.isHidden("#channel-sheet [data-reset-formats]"));
    await page.keyboard.press("Escape");
    await click(game + " .cable-label");
    await page.selectOption("#channel-sheet [data-encoding]", "pcm32");
    const callsBeforeReset = await page.evaluate(() => window.retunes);
    await click("#channel-sheet [data-reset-formats]");
    assert.ok((await ratesInSheet()).includes("48000"));
    assert.equal(await page.evaluate(() => window.retunes), callsBeforeReset);
    assert.deepEqual(
      await page.evaluate(
        () =>
          JSON.parse(localStorage.getItem("fadewire.v3")).rejectedFormats[1] ||
          [],
      ),
      [],
    );
    await page.keyboard.press("Escape");
    // All rates denied removes the encoding, without affecting other slots.
    await page.evaluate(() => {
      data.rejectedFormats[1] = allowedRates("pcm32").map(
        (hz) => "pcm32/" + hz,
      );
    });
    await click(game + " .cable-label");
    assert.equal(
      await page
        .locator('#channel-sheet [data-encoding] option[value="pcm32"]')
        .count(),
      0,
    );
    await click("#channel-sheet [data-reset-formats]");
    assert.equal(
      await page
        .locator('#channel-sheet [data-encoding] option[value="pcm32"]')
        .count(),
      1,
    );
    await page.keyboard.press("Escape");
    const beforeMic = await page.evaluate(() => {
      window.wideCapture = true;
      return [activeGraph.microphone, devices.formats[6], mix().mic_off];
    });
    for (const encoding of ["pcm24", "pcm32", "pcm24", "pcm16"]) {
      await chooseCable(5, encoding, "48000");
      assert.deepEqual(
        await page.evaluate(() => [
          savedCable(5),
          devices.formats[5],
          activeGraph.microphone,
          devices.formats[6],
          mix().mic_off,
        ]),
        [{ encoding, rate: 48000 }, { encoding, rate: 48000 }, ...beforeMic],
      );
    }
    assert.equal(
      await page.evaluate(
        () => wireFormat(5, { encoding: "pcm24", rate: 48000 }).encoding,
      ),
      "pcm24in32",
    );
    await page.evaluate(() => {
      window.rejectFormat = "pcm32";
      window.formatError = "fw.err_formatUnsupported";
    });
    await chooseCable(5, "pcm32", "48000");
    assert.ok(
      await page.evaluate(
        () =>
          !selectableRates(5, "pcm32").includes(48000) &&
          selectableRates(6, "pcm32").includes(48000),
      ),
    );
    await click("#notice");
    await page.evaluate(() => {
      window.rejectFormat = "";
      window.formatError = null;
    });
    await chooseCable(5, "pcm16", "44100");
    assert.equal(
      await page.textContent(game + " .cable-label"),
      "24 бита 48 кГц",
    );
    assert.equal(
      await page.textContent(chat + " .cable-label"),
      "16 бит 48 кГц",
    );
    assert.equal(
      await page.textContent('[data-slot="5"] .cable-label'),
      "16 бит 44,1 кГц",
    );
    await page.evaluate(() => (window.rejectFormat = "float32"));
    await chooseCable(1, "float32", "96000");
    assert.match(
      await page.textContent("#notice"),
      /Возвращён прежний формат.*Windows не освободила/,
    );
    assert.equal(
      await page.evaluate(() => lastFormatCheck.failure),
      "err_releaseTimeout",
    );
    assert.ok(
      await page.evaluate(() => selectableRates(1, "float32").includes(96000)),
    );
    assert.ok(
      await page.evaluate(() => selectableRates(2, "pcm24").includes(48000)),
    );
    await click("#notice");
    assert.equal(
      await page.textContent(game + " .cable-label"),
      "24 бита 48 кГц",
    );
    assert.ok(await page.isHidden("#format-progress"));
    assert.deepEqual(
      await page.evaluate(() => [window.starts, window.stops]),
      graphBeforeFormat,
    );
    await page.evaluate(() => (window.rejectFormat = ""));
    await click("#preferences-btn");
    await click("#tab-stream");
    await click("#stream-format summary");
    const chooseStream = async (encoding, rate) => {
      if (
        !(await page.evaluate(
          () => document.querySelector("#stream-format").open,
        ))
      )
        await click("#stream-format summary");
      await page.selectOption("#stream-format [data-encoding]", encoding);
      await page.selectOption("#stream-format [data-rate]", String(rate));
      await click("#apply-stream-format");
      await page.waitForFunction(
        () => !busy && running && !document.querySelector("#preferences").inert,
      );
    };
    for (const [enc, rate] of [
      ["pcm24", 48000],
      ["pcm32", 48000],
      ["pcm24", 48000],
      ["pcm16", 48000],
      ["pcm16", 44100],
    ]) {
      await chooseStream(enc, rate);
      assert.deepEqual(
        await page.evaluate(() => [
          savedCable(6),
          devices.formats[6],
          devices.formats[5],
          window.starts,
          window.stops,
        ]),
        [
          { encoding: enc, rate },
          { encoding: enc, rate },
          { encoding: "pcm16", rate: 44100 },
          ...graphBeforeFormat,
        ],
      );
    }
    await page.evaluate(() => {
      window.rejectFormat = "pcm32";
      window.formatError = "fw.err_formatUnsupported";
    });
    await chooseStream("pcm32", 48000);
    assert.ok(
      await page.evaluate(
        () =>
          !selectableRates(6, "pcm32").includes(48000) &&
          selectableRates(6, "pcm32").includes(96000),
      ),
    );
    assert.equal(await page.evaluate(() => savedCable(6).rate), 44100);
    await page.evaluate(() => {
      window.rejectFormat = "";
      window.formatError = null;
    });
    if (
      !(await page.evaluate(
        () => document.querySelector("#stream-format").open,
      ))
    )
      await click("#stream-format summary");
    await page.selectOption("#stream-format [data-encoding]", "pcm32");
    await page.selectOption("#stream-format [data-rate]", "96000");
    await click("#apply-stream-format");
    await page.waitForFunction(
      () => !busy && running && devices.formats[6].rate === 96000,
    );
    assert.match(
      await page.textContent("#stream-format summary"),
      /32 бита 96 кГц/,
    );
    await page.keyboard.press("Escape");
    assert.deepEqual(
      await page.evaluate(() => window.started.routes.channels[0].targets),
      ["Studio Headphones", "Speakers"],
    );

    assert.ok(
      await page.evaluate(
        () =>
          !("mic_mode" in started.routes) &&
          started.routes.channels.every((c) => !("copies" in c)),
      ),
    );
    await masterFader.fill("50");
    await page.waitForFunction(
      () => window.applied?.buses[0].levels[0] === 0.41,
    );
    assert.deepEqual(
      await page.evaluate(() => applied.buses[0].levels),
      [0.41, 0.35, 0.85],
    );
    await masterFader.fill("100");
    assert.equal(
      await page.evaluate(() => window.started.routes.microphone),
      "In · USB Microphone",
    );
    await page.waitForFunction(
      () => window.applied.buses[0].levels[0] === 0.82,
    );
    assert.deepEqual(
      await page.evaluate(() => applied.buses[1].levels),
      [0.57, 0.7, 0.78],
    );
    await click("#stream-mode");
    await page.waitForFunction(
      () => !busy && running && !window.slots.includes(6),
    );
    assert.equal(await page.locator(".broadcast").count(), 0);
    const stops = await page.evaluate(() => window.stops);
    await page.evaluate(() => (window.rejectStream = true));
    await click("#stream-mode");
    await page.waitForFunction(
      () => !busy && running && !window.slots.includes(6),
    );
    assert.equal(await page.evaluate(() => routes().stream), "");
    assert.equal(await page.evaluate(() => window.stops), stops);
    assert.equal(await page.evaluate(() => window.started.routes.stream), "");
    await click("#notice");
    await page.evaluate(() => (window.rejectStream = false));
    await click("#stream-mode");
    await page.waitForFunction(
      () => !busy && running && window.slots.includes(6),
    );
    assert.equal(
      await page.evaluate(() => window.started.routes.stream),
      "virtual",
    );
    assert.deepEqual(
      await page.evaluate(() => window.started.mix.buses[1].muted),
      [false, true, false],
    );
    await click('[data-slot="5"] .link');
    await masterFader.fill("0");
    await streamMaster.fill("0");
    assert.deepEqual(
      await page.evaluate(() => mix().buses.map((b) => b.levels.at(-1))),
      [0.85, 0.78],
    );
    await masterFader.fill("100");
    await streamMaster.fill("100");
    await click('[data-slot="5"] .link');
    await page.evaluate(() =>
      window.handlers["midi-cc"]({ payload: [data.cc[master()], 0] }),
    );
    assert.deepEqual(
      await page.evaluate(() => mix().buses.map((b) => b.levels.at(-1))),
      [0.85, 0.78],
    );
    await masterFader.fill("100");
    await click(".stripname");
    await page.selectOption("#preset", "immersion");
    await waitOpen();
    await page.mouse.move(8, 8);
    await snap("desktop");
    assert.equal(await page.locator(".editor select.picker").count(), 3);
    const checkFormats = async () => {
      const pairs = page.locator(".channel .format-values:visible");
      assert.equal(await pairs.count(), 3);
      assert.ok(
        await pairs.evaluateAll((formats) =>
          formats.every((el) => {
            const [depth, rate] = Array.from(el.children, (x) =>
              x.getBoundingClientRect(),
            );
            const bounds = el.closest("button").getBoundingClientRect();
            return (
              rate &&
              rate.left - depth.right >= 4 &&
              Math.abs(rate.top - depth.top) <= 1 &&
              depth.left >= bounds.left - 1 &&
              rate.right <= bounds.right + 1
            );
          }),
        ),
        "Each format fits its button with a gap between units",
      );
    };
    await checkFormats();
    assert.doesNotMatch(await page.innerText(".desk"), /[·•]/);
    // Convert resolved color-mix() results to sRGB pixels in Chromium.
    const contrast = async () =>
      page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        const luma = (color) => {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(
            ctx.getImageData(0, 0, 1, 1).data,
            (x) => {
              const v = x / 255;
              return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            },
          );
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const checks = [];
        function measure(label, a, b, minimum = 4.5) {
          const x = luma(a),
            y = luma(b);
          checks.push({
            label,
            ratio: (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05),
            minimum,
          });
        }
        const root = getComputedStyle(document.documentElement);
        const token = (name) => root.getPropertyValue("--" + name).trim();
        for (const [text, fill] of [
          ["text", "panel"],
          ["quiet", "bg"],
          ["quiet", "raised"],
          ["on-primary", "brand"],
          ["red", "danger-bg"],
          ["hint", "hint-bg"],
          ["outside-text", "outside-fill"],
          ["mode-on", "mode-on-bg"],
        ]) {
          measure(text + "/" + fill, token(text), token(fill));
        }
        const strip = document.querySelector(".channel.selected");
        const original = strip.style.getPropertyValue("--accent");
        const color = (selector) =>
          getComputedStyle(strip.querySelector(selector)).backgroundColor;
        const probe = document.createElement("span");
        strip.append(probe);
        probe.style.backgroundColor =
          "color-mix(in srgb,var(--accent) 10%,var(--panel))";
        for (const [index, id] of palette.entries()) {
          strip.style.setProperty("--accent", swatch(id));
          const active = strip.querySelector(".send");
          const accent = color(".rail i");
          measure("fader " + index, accent, token("track"), 3);
          measure("meter " + index, accent, token("meter"), 3);
          measure(
            "channel " + index,
            accent,
            getComputedStyle(probe).backgroundColor,
          );
          measure(
            "send " + index,
            getComputedStyle(active).color,
            getComputedStyle(active).backgroundColor,
          );
        }
        strip.style.setProperty("--accent", original);
        probe.remove();
        return checks;
      });
    const ribbonColors = new Set();
    const checkRibbon = async () => {
      await page.waitForFunction(
        () => window.ribbonUrl === document.querySelector("#win-menu img").src,
      );
      return page.evaluate(() => {
        const pixels = window.ribbonPixels;
        if (
          !(pixels instanceof Uint8Array) ||
          pixels.length !== 64 * 64 * 4 ||
          pixels[3] !== 0 ||
          document.querySelector('link[rel="icon"]').href !== window.ribbonUrl
        )
          throw Error("Invalid ribbon pixels or stale icon");
        const start = (64 * 13 + 36) * 4;
        if (pixels[start + 3] !== 255) throw Error("Empty ribbon");
        return pixels.slice(start, start + 3).join();
      });
    };
    const allChecks = [];
    for (const id of [
      "cobalt",
      "copper",
      "cherry",
      "lime",
      "mint",
      "classic",
    ]) {
      await page.evaluate((id) => choosePalette(id), id);
      await page.waitForTimeout(175);
      ribbonColors.add(await checkRibbon());
      const checks = await contrast();
      console.log(
        "Contrast",
        theme,
        id,
        checks.filter((x) => x.ratio < x.minimum),
      );
      allChecks.push(...checks);
      if (id !== "cobalt") await snap("focus-" + id);
    }
    await page.evaluate(() => choosePalette("cobalt"));
    await page.waitForTimeout(190);
    assert.equal(ribbonColors.size, 6);
    const cobalt = await checkRibbon();
    const violations = allChecks.filter((x) => x.ratio < x.minimum);
    console.log(
      "Contrast pairs",
      allChecks.length,
      "minimum text",
      Math.min(
        ...allChecks.filter((x) => x.minimum === 4.5).map((x) => x.ratio),
      ).toFixed(2),
    );
    assert.deepEqual(violations, []);
    // A live theme change should repaint in place, keeping devices, sound
    // and saved channel colors intact.
    const snapshot = () =>
      page.evaluate(() => ({
        stops: window.stops,
        profile: JSON.stringify(profile()),
        route: JSON.stringify(activeGraph),
        curve: document.querySelector("#curve").getAttribute("d"),
      }));
    const colors = () =>
      page.evaluate(() =>
        [
          ".channel .rail i",
          ".editor #curve",
          ".graph path",
          ".tile",
          ".bank",
          "#titlebar",
        ].map((selector) => {
          const style = getComputedStyle(document.querySelector(selector));
          return [style.backgroundColor, style.color, style.stroke].join("/");
        }),
      );
    const former = await snapshot(),
      original = await colors();
    const inverse = theme === "light" ? "dark" : "light";
    await click("#preferences-btn");
    await click("#tab-look");
    await click("input[name=theme][value=" + inverse + "]");
    await checkTheme(inverse);
    assert.notEqual(await checkRibbon(), cobalt);
    assert.equal(
      await page.evaluate(() => localStorage.getItem("fadewire.theme")),
      inverse,
    );
    assert.deepEqual(await snapshot(), former);
    assert.ok(await page.evaluate(() => running));
    await page.waitForTimeout(190);
    const changed = await colors();
    assert.ok(changed.every((v, i) => v !== original[i]));
    await page.keyboard.press(theme === "light" ? "ArrowLeft" : "ArrowRight");
    await checkTheme(theme);
    assert.deepEqual(await snapshot(), former);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(190);
    assert.deepEqual(await colors(), original);
    for (const [width, height] of [
      [1440, 900],
      [1101, 740],
      [981, 675],
      [876, 720],
      [760, 810],
      [660, 745],
      [626, 500],
      [550, 800],
      [480, 800],
      [480, 400],
    ]) {
      await page.setViewportSize({ width, height });
      if (process.env.TAURI_SNAP_SCRIPT) {
        await page.waitForFunction(() => {
          const r = document
            .querySelector("#win-maximize")
            .getBoundingClientRect();
          return ["x", "y", "width", "height"].every(
            (k) => window.overlayRect?.[k] === Math.round(r[k]),
          );
        });
      }
      await page.waitForFunction(
        ([w, h]) =>
          document.querySelector(".desk").classList.contains("rows") ===
          (w < 1150 || h <= 610),
        [width, height],
      );
      const inspectorBounds = await drawer.evaluate((el) => {
        const area = el.querySelector("#effects");
        return {
          overflow: el.scrollHeight - el.clientHeight,
          effects: area.clientHeight,
          reachable: area.scrollHeight > 0,
        };
      });
      assert.ok(
        inspectorBounds.overflow <= 1 &&
          inspectorBounds.effects >= 28 &&
          inspectorBounds.reachable,
        JSON.stringify({ width, height, inspectorBounds }),
      );
      const issues = await page.evaluate(() => {
        const result = [];
        const bounds = (selector) =>
          document.querySelector(selector).getBoundingClientRect();
        if (
          bounds("#titlebar").height !== (innerHeight <= 610 ? 36 : 40) ||
          bounds(".drag-space").width < 24 ||
          bounds("#win-menu").width !== 26 ||
          bounds("#win-menu img").width !== 24 ||
          !document.querySelector("#win-menu img").naturalWidth ||
          bounds(".wordmark").width > 78 ||
          bounds(".wordmark").width < 60
        )
          result.push("caption sizing");
        for (const label of document.querySelectorAll(
          ".channel .cable-label",
        )) {
          const area = label.closest(".channel-info").getBoundingClientRect(),
            r = label.getBoundingClientRect();
          if (
            !r.width ||
            r.right > area.right + 1 ||
            r.bottom > area.bottom + 1
          )
            result.push(["format", r.width, r.bottom - area.bottom]);
        }
        for (const send of document.querySelectorAll(".channel .send")) {
          const r = send.getBoundingClientRect();
          const direction = send.classList.contains("to-stream")
            ? "Микс для зрителей"
            : send.closest('[data-slot="5"]')
              ? "Микрофон в чат"
              : "Личный микс";
          if (
            send.textContent.trim() ||
            !send.querySelector("svg:only-child") ||
            !send.getAttribute("aria-label")?.includes(direction) ||
            !send.title.includes(direction) ||
            r.width < 24 ||
            r.width > 32 ||
            r.height < 24
          )
            result.push([direction, r.width, r.height]);
        }
        for (const reset of document.querySelectorAll(".eqhead .plain")) {
          const r = reset.getBoundingClientRect();
          const parent = reset.parentElement.getBoundingClientRect();
          if (
            reset.scrollWidth > reset.clientWidth + 1 ||
            r.right > parent.right + 1 ||
            (reset.nextElementSibling &&
              r.right + 4 >
                reset.nextElementSibling.getBoundingClientRect().left)
          )
            result.push([reset.id, "label clearance"]);
        }
        for (const el of document.querySelectorAll(
          "header,.workspace,.strip,.editor,.eqtop,.caption-buttons,footer",
        )) {
          if (el.scrollWidth > el.clientWidth + 1)
            result.push([
              el.className || el.tagName,
              el.scrollWidth - el.clientWidth,
            ]);
        }
        for (const el of document.querySelectorAll(
          ".caption-buttons button,#win-menu,#profile,#manage,#preferences-btn",
        )) {
          const r = el.getBoundingClientRect();
          if (
            r.width < 24 ||
            r.height < 24 ||
            r.bottom >
              document.querySelector("header").getBoundingClientRect().bottom ||
            r.right > innerWidth ||
            !el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            )
          )
            result.push(el.id || el.tagName);
        }
        return result;
      });
      assert.deepEqual(
        issues,
        [],
        "window geometry " + width + " " + JSON.stringify(issues),
      );
      if (width === 760 || (width === 480 && height === 800))
        await snap("snap-" + width);
    }
    await page.setViewportSize({ width: 1200, height: 812 });
    await page.waitForFunction(() => !document.querySelector(".bank").inert);
    await page.evaluate(() =>
      Promise.all(
        document
          .querySelector(".desk")
          .getAnimations({ subtree: true })
          .filter(
            (x) =>
              x.transitionProperty === "max-width" ||
              x.transitionProperty === "flex-basis",
          )
          .map((x) => x.finished.catch(() => {})),
      ),
    );
    const track = page.locator(".channel .fader input").first();
    const rect = await track.boundingBox();
    assert.equal(rect.width, 47);
    await page.mouse.click(
      rect.x + rect.width / 2,
      rect.y + rect.height * 0.52,
    );
    assert.ok(Math.abs(+(await track.inputValue()) - 48) < 3);
    await track.fill("82");
    await page.setViewportSize({ width: 920, height: 660 });
    await page.waitForFunction(() => document.querySelector(".bank").inert);
    await snap("compact");
    await page.mouse.click(100, 270);
    await waitClosed();
    assert.ok(
      await page.evaluate(() => !document.querySelector(".bank").inert),
    );
    for (const [w, h] of [
      [1150, 610],
      [1149, 720],
      [1100, 720],
      [920, 660],
      [760, 810],
      [756, 680],
      [755, 680],
      [680, 680],
      [480, 800],
      [480, 400],
      [1184, 580],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForSelector(".desk.rows");
      await page.waitForTimeout(90);
      assert.ok(
        await page
          .locator(".bank")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      );
      const orientation = await page.evaluate(() => [
        getComputedStyle(document.querySelector(".channel input")).writingMode,
        getComputedStyle(document.querySelector("#master-level")).writingMode,
      ]);
      assert.deepEqual(orientation, ["horizontal-tb", "vertical-lr"]);
      assert.ok(
        await page.locator(".bank .channel").evaluateAll((channels) =>
          channels.every((el) => {
            const top = el
              .querySelector(".personal input")
              .getBoundingClientRect();
            const bottom = el
              .querySelector(".broadcast input")
              .getBoundingClientRect();
            return (
              top.bottom <= bottom.top &&
              top.left === bottom.left &&
              top.width === bottom.width
            );
          }),
        ),
        "stacked mixes at " + w + "x" + h,
      );
      assert.equal(await page.textContent("footer .app-version"), installed);
      assert.ok(
        await page.locator("footer .app-version").evaluate((el) => {
          const v = el.getBoundingClientRect();
          const mic = document
            .querySelector("footer .end")
            .getBoundingClientRect();
          return (
            v.width > 0 &&
            v.right <= innerWidth &&
            v.bottom <= innerHeight &&
            mic.right <= v.left
          );
        }),
        "footer at " + w + "x" + h,
      );
      const input = page.locator(game + " .personal input");
      const r = await input.boundingBox();
      assert.ok(r.width >= 72 && r.height >= 26, JSON.stringify([w, h, r]));
      await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
      assert.ok(Math.abs(+(await input.inputValue()) - 50) <= 1);
      assert.equal(
        await page.locator(game + " .broadcast input").inputValue(),
        "57",
      );
      await input.fill("82");
      assert.ok(
        await page
          .locator(game + " .rail i")
          .first()
          .evaluate(
            (i) =>
              Math.abs(i.offsetWidth / i.parentElement.clientWidth - 0.82) <
              0.025,
          ),
      );
      await page.mouse.move(4, 4);
      if (w === 480) {
        await checkFormats();
        assert.ok(
          await page
            .locator(game + " .tiles .vol")
            .first()
            .evaluate(
              (el) =>
                Math.abs(
                  el.getBoundingClientRect().width -
                    el.parentElement.clientWidth,
                ) <= 1,
            ),
          "Narrow rows show one complete tile across",
        );
      }
      if (w === 920 || w === 480 || w === 1184)
        await snap("rows-" + w + "-" + h);
    }
    await page.setViewportSize({ width: 920, height: 660 });
    await page.waitForTimeout(150);
    await discord.dragTo(page.locator(game + " .assignment"));
    await page.waitForFunction(() => pendingMoves.size === 0);
    await onlyOn(game);
    await discord.dragTo(page.locator(chat + " .assignment"));
    await page.waitForFunction(() => pendingMoves.size === 0);
    await onlyOn(chat);
    await click(game + " .to-stream");
    await page.waitForFunction(() => applied.buses[1].muted[0]);
    assert.deepEqual(
      await page.evaluate(() => applied.buses.map((b) => b.muted[0])),
      [false, true],
    );
    await click(game + " .to-stream");
    await click(game + " .cut");
    assert.deepEqual(
      await page.evaluate(() => applied.buses.map((b) => b.muted[0])),
      [true, false],
    );
    await click(game + " .cut");
    assert.equal(await page.locator('[data-slot="5"] .solo').count(), 0);
    await click(game + " .personal .solo");
    assert.equal(
      await page.locator('[data-slot="5"] .personal.silent').count(),
      0,
    );
    assert.equal(
      await page.locator('[data-slot="2"] .personal.silent').count(),
      1,
    );
    await click(game + " .personal .solo");
    await click(game + " .broadcast .solo");
    assert.equal(
      await page.locator('[data-slot="5"] .broadcast.silent').count(),
      0,
    );
    assert.deepEqual(
      await page.evaluate(() => applied.buses.map((b) => b.solo[0])),
      [false, true],
    );
    await click(game + " .broadcast .solo");
    await page.evaluate(() => {
      shortcut(1);
      shortcut(2);
    });
    assert.deepEqual(
      await page.evaluate(() => mix().buses.map((b) => b.levels.at(-1))),
      [0.85, 0.78],
    );
    await page.evaluate(() => {
      shortcut(1);
      shortcut(2);
    });
    await click(game + " .stripname");
    await waitOpen();
    const box = await page.locator(".dot").nth(3).boundingBox();
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x + 12, box.y - 12, { steps: 4 });
    await page.mouse.up();
    assert.notEqual(await page.locator("[data-key=db]").inputValue(), "-1");
    await page.selectOption("#kind", "high_pass");
    assert.ok(await page.locator("[data-key=db]").isDisabled());
    await page.selectOption("#kind", "low_shelf");
    assert.ok(await page.locator("[data-key=db]").isEnabled());
    await click("#panel-close");
    await waitClosed();
    await click(".link");
    const handle = page.locator(".channel .fader input").first();
    const before = await page.evaluate(() => mix().buses[1].levels[0]);
    await handle.press("ArrowDown");
    assert.ok(
      Math.abs(
        (await page.evaluate(() => mix().buses[1].levels[0])) - before + 0.01,
      ) < 1e-6,
    );
    await page.evaluate(() => window.handlers["midi-cc"]({ payload: [0, 64] }));
    assert.equal(await handle.inputValue(), "50");
    await page.setViewportSize({ width: 1200, height: 850 });
    await click(game + " .stripname");
    await waitOpen();
    await click("#show-pads");
    await click('[data-sound="-1"]');
    await page.waitForFunction(() => window.padBytes > 10000);
    await click("#pad-stop");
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
    wav.writeUInt32LE(wav.length - 44, 40);
    for (let i = 0; i < 4800; i++)
      wav.writeInt16LE(Math.round(1000 * Math.sin(i / 15)), 44 + i * 2);
    await page
      .locator("#pad-file")
      .setInputFiles({ name: "test.wav", mimeType: "audio/wav", buffer: wav });
    await click('[data-sound="1"]');
    await page.waitForFunction(() => window.padBytes === 19200);
    await page.setViewportSize({ width: 1200, height: 850 });
    await snap("pads");
    const soundPages = page.locator(".sd-pager");
    assert.equal(await soundPages.locator("button").count(), 2);
    assert.equal(await soundPages.locator("[aria-current]").innerText(), "2");
    await click('.sd-pager [data-act="page-0"]');
    assert.ok(await page.isVisible('[data-sound="-1"]'));
    await page.keyboard.press("PageDown");
    assert.ok(await page.isVisible('[data-sound="1"]'));
    assert.equal(await soundPages.locator(":focus").innerText(), "2");
    await page.keyboard.press("PageUp");
    assert.ok(await page.isVisible('[data-sound="-1"]'));
    await click('.sd-pager [data-act="page-1"]');
    assert.equal(await page.evaluate(() => window.padBytes), 19200);
    for (const width of [1200, 1150]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok(
        await page
          .locator(".bank")
          .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        "Three channels fit beside the soundboard at " + width,
      );
    }
    await page.setViewportSize({ width: 1200, height: 850 });
    await click("#pad-stop");
    assert.equal(await page.evaluate(() => window.padBytes), 0);
    await click("#pad-close");
    await click("#fx");
    // Disarm input synchronously while the closing clip is still visible.
    assert.equal(await page.getAttribute("#fx", "aria-expanded"), "false");
    assert.ok(
      await page.locator("#effects").evaluate((el) => el.inert || el.hidden),
    );
    await page.locator("#effects").waitFor({ state: "hidden", timeout: 1000 });
    assert.ok(!(await page.locator("#effects").isVisible()));
    await click("#fx");
    assert.equal(await page.getAttribute("#fx", "aria-expanded"), "true");
    assert.equal(
      await page.locator("#effects").evaluate((el) => el.inert || el.hidden),
      false,
    );
    const beforeFx = await page.evaluate(() => window.stops);
    await page.locator("#effects [data-noise]").check();
    const spaceHandle = page.locator("#effects [data-space]");
    const spaceBounds = await spaceHandle.boundingBox();
    await page.mouse.move(
      spaceBounds.x + 5,
      spaceBounds.y + spaceBounds.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      spaceBounds.x + spaceBounds.width * 0.7,
      spaceBounds.y + spaceBounds.height / 2,
      { steps: 8 },
    );
    await page.mouse.up();
    assert.ok(
      await page.evaluate(() => window.processing.channels[0].spatial > 0.6),
    );
    await spaceHandle.fill("65");
    await page.locator("#effects [data-angle]").fill("60");
    await page.waitForFunction(() => processing.channels[0].angle === 60);
    assert.ok(
      await page.evaluate(
        () =>
          processing.channels[0].denoise &&
          processing.channels[0].spatial === 0.65,
      ),
    );
    const graphY = (await page.locator(".graph").boundingBox()).y;
    await page.locator("#effects [data-effect=trim]").fill("3");
    await page
      .locator("#effects")
      .evaluate((el) => (el.scrollTop = el.scrollHeight));
    assert.ok(
      await page.locator("#effects").evaluate((el) => el.scrollTop > 0),
    );
    assert.ok(
      await drawer.evaluate(
        (el) => !el.scrollTop && el.scrollHeight <= el.clientHeight + 1,
      ),
    );
    assert.equal((await page.locator(".graph").boundingBox()).y, graphY);
    assert.equal(await page.evaluate(() => window.stops), beforeFx);
    assert.equal(await page.evaluate(() => strip().trim), 3);
    await click("#reset-fx");
    assert.equal(await page.evaluate(() => strip().trim), 0);
    const finalEffect = page.locator("#effects input").last();
    await finalEffect.press("ArrowRight");
    assert.equal(await page.evaluate(() => strip().crossfeed), 0.01);
    await click("#reset-fx");
    assert.equal(await page.evaluate(() => strip().crossfeed), 0);
    await page.locator("#effects").evaluate((el) => (el.scrollTop = 0));
    await click("#preferences-btn");
    await click("#tab-stream");
    await page.locator("#stream-balance").fill("32");
    assert.equal(await page.evaluate(() => applied.buses[1].balance), 0.32);
    await page.locator("#stream-balance").fill("0");
    await page.keyboard.press("Escape");
    await page.locator("#effects [data-space]").first().fill("44");
    await page.waitForFunction(() => processing.channels[0].spatial === 0.44);
    await page.locator("#effects [data-space]").first().fill("0");
    await click("#preferences-btn");
    await click("#voice summary");
    await page.locator("#echo").check();
    await page.locator("#delay").fill("81");
    await page.waitForFunction(
      () => processing.echo && processing.echo_delay === 81,
    );
    await page.locator("#echo").uncheck();
    await page.keyboard.press("Escape");
    await click('[data-slot="5"] .stripname');
    await page.locator("#effects [data-noise]").check();
    await page.waitForFunction(() => processing.channels.at(-1).denoise);
    await page.locator("#effects [data-noise]").uncheck();
    await click(game + " .stripname");
    assert.equal(await page.evaluate(() => window.stops), beforeFx);
    await drawer.evaluate((el) => (el.scrollTop = 0));
    await snap("fx");
    await click(game + " .stripname");
    await waitClosed();
    await click("#preferences-btn");
    await page.selectOption("#monitor", "Speakers");
    await page.selectOption("#mic-source", "In · Webcam");
    assert.equal(
      await page.evaluate(() => routes().monitor),
      "Studio Headphones",
    );
    await click("#apply-devices");
    await page.waitForFunction(
      () => !busy && running && routes().monitor === "Speakers",
    );
    assert.equal(
      await page.evaluate(() => window.started.routes.microphone),
      "In · Webcam",
    );
    await page.evaluate(() => (window.failNextStart = true));
    await page.selectOption("#monitor", "Studio Headphones");
    await click("#apply-devices");
    await page.waitForFunction(() => !busy && running && !window.failNextStart);
    assert.deepEqual(
      await page.evaluate(() => [
        routes().monitor,
        window.started.routes.monitor,
      ]),
      ["Speakers", "Speakers"],
    );
    assert.match(await page.textContent("#settings-note"), /Возвращены/);
    await page.selectOption("#monitor", "Studio Headphones");
    await page.selectOption("#mic-source", "In · USB Microphone");
    await click("#apply-devices");
    await page.waitForFunction(
      () => !busy && running && routes().monitor === "Studio Headphones",
    );
    await page.keyboard.press("Escape");
    await click("#manage");
    await snap("profiles");
    assert.equal(
      await page.locator(".workspace").evaluate((el) => el.inert),
      true,
    );
    await click("#win-minimize");
    assert.equal(
      await page.evaluate(() => window.captionLog.at(-1)),
      "minimize",
    );
    await page.keyboard.press("Escape");
    assert.ok(!(await page.locator("dialog").first().isVisible()));
    await click("#manage");
    await page.fill("#name", "Студия");
    await click("#copy");
    await page.waitForFunction(() => data.index === 1 && !busy && running);
    await click("#manage");
    await page.evaluate(
      () => (document.querySelector("#delete").textContent = "Delete"),
    );
    await click("#delete");
    assert.equal(await page.evaluate(() => data.profiles.length), 2);
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      window.failNextStart = true;
      mix().mic_off = true;
    });
    await page.selectOption("#profile", "0");
    await page.waitForFunction(() => !busy && !window.failNextStart);
    assert.deepEqual(
      await page.evaluate(() => [data.index, running, mix().mic_off]),
      [1, true, true],
    );
    await page.selectOption("#profile", "0");
    await page.waitForFunction(() => data.index === 0 && running && !busy);
    assert.equal(await page.evaluate(() => started.mix.mic_off), true);
    await page.selectOption("#profile", "1");
    await page.waitForFunction(() => data.index === 1 && running && !busy);
    await click("footer .end");
    await page.waitForTimeout(230);
    await page.reload();
    await page.waitForSelector(".strip");
    await checkTheme(theme);
    await page.waitForFunction(() => window.updaterPolicy !== undefined);
    assert.deepEqual(await page.evaluate(() => window.updaterPolicy), {
      automatic: false,
      previews: false,
    });
    assert.equal(
      await page.evaluate(
        () => JSON.parse(localStorage.getItem("fadewire.updates.v1")).hours,
      ),
      6,
    );

    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.palette),
      "cobalt",
    );
    assert.equal(await page.locator("#profile").inputValue(), "1");
    assert.equal(
      await page.textContent(game + " .cable-label"),
      "24 бита 48 кГц",
    );
    await click("#profile");
    await page.waitForSelector("#profile:open");
    await snap("profile-picker");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#profile").inputValue(), "1");
    assert.equal(await page.evaluate(() => data.keys[2]), "Shift+F9");
    await click("footer .end");
    assert.ok(
      await page
        .locator("footer .end")
        .textContent()
        .then((x) => x.includes("Включить")),
    );

    await click("#preferences-btn");
    assert.deepEqual(
      await page.evaluate(() => mix().buses.map((b) => b.levels.at(-1))),
      [0.85, 0.78],
    );
    assert.deepEqual(await page.evaluate(() => mix().buses[1].muted), [
      false,
      true,
      false,
    ]);
    await click("#tab-stream");
    await page.selectOption("#stream", "OBS · Fadewire");
    await click("#apply-devices");
    await page.waitForFunction(() => !busy && routes().stream === OBS);
    await page.waitForFunction(() => window.slots.includes(6));
    assert.equal(await page.locator("#url").count(), 0);
    await page.keyboard.press("Escape");
    await click(game + " .stripname");
    await waitOpen();
    await page.locator("#effects [data-space]").first().press("ArrowRight");
    await page.keyboard.press("Escape");
    await click("#power");
    await page.waitForFunction(() => !busy);
    assert.equal(
      await page.evaluate(() => window.started.routes.channels[0].spatial),
      0.01,
    );
    assert.ok(
      await page.evaluate(
        () => window.slots.includes(6) && window.started.routes.stream === OBS,
      ),
    );
    await click("#preferences-btn");
    await click("#tab-stream");
    assert.equal(
      await page.inputValue("#url"),
      "http://127.0.0.1:49731/test.wav",
    );
    await page.keyboard.press("Escape");
    await click("#power");
    await page.evaluate(() => {
      window.activeApp = "Trigger.exe";
      data.profiles[0].trigger = "Trigger.exe";
      return autoCheck();
    });
    assert.equal(await page.locator("#profile").inputValue(), "0");
    await page.evaluate(() => {
      window.activeApp = "";
      return autoCheck();
    });
    assert.equal(await page.locator("#profile").inputValue(), "1");
    assert.equal(
      await page.evaluate(() => {
        const p = {
          name: "Old",
          routes: {
            inputs: ["", "", "", "", "In · USB"],
            overrides: fill(5, ""),
            monitor: "Headphones",
            stream: "",
          },
          mix: {
            mic_off: false,
            strips: Array.from({ length: 5 }, stripDefaults),
            buses: [0, 1].map(() => ({
              levels: fill(6, 0.5),
              solo: fill(5, false),
              muted: fill(6, false),
              balance: 0,
            })),
          },
        };
        for (const strip of p.mix.strips)
          for (const b of strip.bands) delete b.shape;
        return validProfile(migrate(p));
      }),
      true,
    );
    await page.evaluate(() => {
      window.activeApp = "";
      data.profiles[0].trigger = "";
    });
    for (let i = 0; i < 8; i++) {
      await click("#add-channel");
      await click("#apply-channel");
      await page.waitForFunction((n) => master() === n && !busy, 4 + i);
    }
    assert.equal(await page.locator(".channel").count(), 11);
    assert.equal(await page.locator(".channel .broadcast").count(), 11);
    assert.equal(await page.evaluate(() => mix().buses[1].muted[9]), true);
    assert.ok((await width()) >= 213);
    assert.ok(
      await page
        .locator(".bank")
        .evaluate((el) => el.scrollWidth > el.clientWidth),
    );
    assert.equal(
      await page.evaluate(
        () => new Set(profile().channels.map((c) => c.slot)).size,
      ),
      11,
    );
    assert.ok(await page.evaluate(() => validProfile(profile())));
    await page.locator(".strip .configure").nth(9).click();
    await click("#remove-mix");
    await click("#remove-mix");
    assert.equal(await page.locator(".channel").count(), 10);
    assert.equal(await page.evaluate(() => profile().channels.at(-1).slot), 5);
    await page.setViewportSize({ width: 480, height: 480 });
    await page.waitForSelector(".desk.rows");
    assert.ok(
      await page
        .locator(".programs")
        .evaluate((el) => el.scrollHeight > el.clientHeight),
    );
    await page.evaluate(() => {
      save();
    });
    await page.reload();
    await page.waitForSelector(".boot");
    assert.equal(await page.locator(".boot .channel").count(), 10);
    await snap("rows-boot");
    await page.waitForSelector(".tile");
    await page.waitForFunction(() => !skeleton);

    await page.evaluate(() => {
      window.unavailable = true;
      window.started = null;
      devicesFixture.sockets = {};
    });
    await click("#power");
    await page.waitForFunction(() => !busy);
    assert.equal(await page.evaluate(() => running || !!window.started), false);
    assert.ok(await page.locator("#setup-hint").isVisible());
    assert.ok(
      await page.evaluate(() => {
        const p = defaults();
        p.version = 2;
        p.routes.mic_mode = "original";
        p.channels[0].copies = ["Game.exe"];
        for (const b of p.mix.buses) {
          delete b.base;
          delete b.scale;
          b.levels.push(0.5);
          b.muted.push(false);
        }
        const migrated = migrate(p);
        return (
          validProfile(migrated) &&
          migrated.mix.buses[0].levels[0] === 0.41 &&
          !("copies" in migrated.channels[0]) &&
          !("mic_mode" in migrated.routes)
        );
      }),
    );
    await page.evaluate(() => {
      for (const b of mix().buses) b.solo[mic()] = true;
      syncLayout();
    });
    assert.ok(
      await page.evaluate(() => mix().buses.every((b) => !b.solo[mic()])),
    );
    await page.evaluate(() => {
      mix().mic_off = true;
      save();
    });
    for (const mode of ["tray", "audio", "off"]) {
      await page.evaluate(
        (mode) => sessionStorage.setItem("login", mode),
        mode,
      );
      await page.reload();
      await page.waitForFunction(() => !!window.handlers.shortcut && !busy);
      assert.equal(await page.evaluate(() => running), mode !== "tray");
      if (mode !== "tray")
        assert.equal(
          await page.evaluate(() => window.started.mix.mic_off),
          true,
        );
      await click("#win-close");
      assert.equal(
        await page.evaluate(() => window.captionLog.at(-1)),
        "hide_window",
      );
      assert.equal(await page.evaluate(() => running), mode !== "tray");
    }
    await page.evaluate(() => sessionStorage.setItem("audioFailure", "once"));
    await page.reload();
    await page.waitForFunction(() => !!window.handlers.shortcut);
    assert.deepEqual(
      await page.evaluate(() => [running, window.connections, window.starts]),
      [true, 2, 1],
    );
    await page.evaluate(() => {
      sessionStorage.setItem("audioFailure", "persistent");
      sessionStorage.setItem("login", "audio");
    });
    await page.reload();
    await page.waitForFunction(() => !!window.handlers.shortcut);
    assert.deepEqual(
      await page.evaluate(() => [
        running,
        window.connections,
        !!window.starts,
        window.captionLog.includes("show_window"),
      ]),
      [false, 2, false, true],
    );
    await page.evaluate(() => sessionStorage.removeItem("audioFailure"));
    await click("#power");
    await page.waitForFunction(() => running && !busy);
    await page.evaluate(() => {
      profile().name = "Профильсдлиннымназваниембезпробела";
      render();
    });
    const profileText = page.locator("#profile selectedcontent");
    assert.ok(
      await profileText.evaluate(
        (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth,
      ),
    );
    assert.ok(
      await page
        .locator("#titlebar")
        .evaluate((el) => el.clientWidth >= el.scrollWidth),
    );
    await click("#profile");
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => data.index === 0);
    assert.deepEqual(errors, []);
    await require("./recovery.cjs")({ browser, dir, theme });
    await require("./signal.cjs")(browser, theme);
    console.log("UI checks passed");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
