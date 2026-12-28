"use strict";

// Audio profiles never change the update policy. Only the Rust updater can
// choose a download, verify it and launch a setup program.
const updates = (() => {
  const key = "fadewire.updates.v1";
  const config = { mode: "auto", previews: false, hours: 24, checked: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && ["auto", "notify", "manual"].includes(saved.mode)) {
      config.mode = saved.mode;
      // Before 0.13.5 even an unattended check persisted previews=true.
      // Keep cadence and installation mode, require opt-in on stable.
      if (saved.channelChosen && typeof saved.previews === "boolean") {
        config.previews = saved.previews;
        config.channelChosen = true;
      }
      if ([6, 24, 168].includes(saved.hours)) config.hours = saved.hours;
      if (
        !saved.needsCheck &&
        Number.isFinite(saved.checked) &&
        saved.checked > 0 &&
        saved.checked <= Date.now()
      )
        config.checked = saved.checked;
    }
  } catch {}
  let status = { current: "", version: null, ready: false },
    phase = "",
    error = "",
    timer;
  function hints() {
    return {
      auto: tr("fadewireChecksGithubAndDownloadsSigned"),
      notify: tr("fadewireChecksGithubInTheBackground"),
      manual: tr("fadewireContactsGithubOnlyOnRequest"),
    };
  }
  const store = () => {
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ ...config, needsCheck: !!status.version }),
      );
    } catch {
      notify(tr("couldNotSaveUpdatePreferences"));
    }
  };
  function schedule(retry = false) {
    clearTimeout(timer);
    if (!native || config.mode === "manual") return;
    const wait = retry
      ? 3600000
      : Math.max(
          15000,
          Math.min(
            config.hours * 3600000,
            config.checked + config.hours * 3600000 - Date.now(),
          ),
        );
    timer = setTimeout(() => check(true), wait);
  }
  function draw() {
    const footerVersion = $("footer .app-version");
    if (footerVersion) footerVersion.textContent = updates.version;
    const badge = $("#preferences-btn");
    badge?.classList.toggle("update-available", !!status.version);
    if (badge)
      badge.title = status.version
        ? `${tr("availableVersion")} ` + status.version
        : tr("settingsTitle");
    const box = $("#updates");
    if (!box) return;
    const current = box.querySelector(".current-version");
    current.textContent = updates.version;
    $("#update-mode").value = config.mode;
    $("#update-channel").value = config.previews ? "preview" : "stable";
    $("#update-hours").value = config.hours;
    $("#update-hours").closest("label").hidden = config.mode === "manual";
    $("#update-hint").textContent = hints()[config.mode];
    for (const el of box.querySelectorAll("select,button"))
      el.disabled = !!phase || !native;
    $("#check-update").textContent =
      phase === "check" ? tr("checking") : tr("checkNow");
    const action = $("#update-action");
    action.hidden = !status.version;
    action.textContent = status.ready
      ? tr("installAndRestart")
      : phase === "download"
        ? tr("downloading")
        : tr("download");
    const note = $("#update-status");
    note.classList.toggle("update-error", !!error);
    const report =
      phase === "check"
        ? tr("lookingForNewVersions")
        : phase === "download"
          ? tr("downloadingAndVerifyingSignature")
          : phase === "install"
            ? tr("startingInstaller")
            : error ||
              (status.ready
                ? `${tr("version")} ${status.version} ${tr("verified")} ${config.mode === "auto" ? tr("installsOnExit") : ""} ${tr("restartingWillStopAudio")}`
                : status.version
                  ? `${tr("availableVersion")} ` + status.version
                  : config.checked
                    ? `${tr("lastChecked")} ` +
                      new Date(config.checked).toLocaleString(localeTag(), {
                        dateStyle: "short",
                        timeStyle: "short",
                      }) +
                      `. ${tr("noNewSignedVersions")}`
                    : tr("sourceGithubReleasesDaniilvohromeevFadewire"));
    note.textContent = native ? report : tr("updateChecksAreAvailableInThe");
    $("#updates summary").classList.toggle("has-update", !!status.version);
  }
  async function configure(next = config) {
    if (!native || phase) return;
    phase = "configure";
    error = "";
    clearTimeout(timer);
    try {
      const state = await invoke("update_policy", {
        previews: next.previews,
        automatic: next.mode === "auto",
      });
      if (!state?.current) throw Error(tr("updateCheckUnavailable"));
      status = state;
      if (next !== config) {
        const reset =
          config.previews !== next.previews || config.mode !== next.mode;
        Object.assign(config, next);
        if (reset) config.checked = 0;
        store();
      }
    } catch (e) {
      error = String(e);
    } finally {
      phase = "";
      draw();
      schedule(!!error);
    }
  }
  async function check(background = false) {
    if (!native || phase) return;
    phase = "check";
    error = "";
    clearTimeout(timer);
    draw();
    try {
      const latest = await invoke("check_update");
      const changed = latest.version && latest.version !== status.version;
      status = latest;
      config.checked = Date.now();
      store();
      if (status.version && !status.ready && config.mode === "auto") {
        phase = "download";
        draw();
        status = await invoke("download_update");
      }
      if (changed && background)
        notify(
          "Fadewire " +
            status.version +
            (status.ready
              ? ` ${tr("updateReady")}`
              : ` ${tr("updateAvailable")}`),
        );
    } catch (e) {
      error = String(e);
    } finally {
      phase = "";
      draw();
      schedule(!!error);
    }
  }
  async function act() {
    if (phase || !status.version || !native) return;
    error = "";
    phase = status.ready ? "install" : "download";
    draw();
    try {
      if (status.ready) {
        save();
        await invoke("install_update");
        return;
      }
      status = await invoke("download_update");
    } catch (e) {
      error = String(e);
      if (phase === "install")
        status = { current: status.current, version: null, ready: false };
    } finally {
      phase = "";
      draw();
      schedule(!!error);
    }
  }
  function mount() {
    const box = $("#updates");
    box.innerHTML = `<summary>${tr("updates")} <span class="current-version"></span></summary>
  <label class="field">${tr("mode")}<select id="update-mode">
  <option value="auto">${tr("installOnExit")}</option><option value="notify">${tr("notifyOnly")}</option><option value="manual">${tr("manual")}</option></select></label>
  <label class="field">${tr("channel")}<select id="update-channel">
  <option value="preview">${tr("stableAndPreview")}</option><option value="stable">${tr("stableOnly")}</option></select></label>
  <label class="field">${tr("check")}<select id="update-hours"><option value="6">${tr("every6Hours")}</option><option value="24">${tr("daily")}</option><option value="168">${tr("weekly")}</option></select></label>
  <p id="update-hint" class="hint"></p>
  <div class="update-actions"><button id="check-update">${tr("checkNow")}</button><button class="primary" id="update-action" hidden>${tr("download")}</button></div>
  <div id="update-status" role="status"></div>`;
    box.onchange = (event) => {
      const next = {
        channelChosen:
          event.target.id === "update-channel" || !!config.channelChosen,
        mode: $("#update-mode").value,
        previews: $("#update-channel").value === "preview",
        hours: Number($("#update-hours").value),
      };
      for (const el of box.querySelectorAll("select,button"))
        el.disabled = true;
      configure(next);
    };
    $("#check-update").onclick = () => check();
    $("#update-action").onclick = act;
    draw();
  }
  return {
    init: () => configure(),
    mount,
    get version() {
      return status.current ? "v" + status.current : "";
    },
  };
})();
