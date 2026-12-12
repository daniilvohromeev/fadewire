"use strict";

// Audio profiles never change the update policy. Only the Rust updater can
// choose a download, verify it and launch a setup program.
const updates = (() => {
  const key = "fadewire.updates.v1";
  const config = { mode: "auto", previews: true, hours: 24, checked: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved && ["auto", "notify", "manual"].includes(saved.mode)) {
      config.mode = saved.mode;
      if (typeof saved.previews === "boolean") config.previews = saved.previews;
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
  const hints = {
    auto: "Проверяем GitHub и скачиваем подписанную версию в фоне. Установка — при выборе «Выйти» в трее. Закрытие окна не прерывает звук.",
    notify:
      "Проверяем GitHub в фоне. Вы сами решаете, когда скачать и установить обновление.",
    manual: "Запросы к GitHub выполняются только по вашей команде.",
  };
  const store = () => {
    try {
      localStorage.setItem(
        key,
        JSON.stringify({ ...config, needsCheck: !!status.version }),
      );
    } catch {
      notify("Не удалось сохранить настройки обновлений.");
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
        ? "Доступна версия " + status.version
        : "Настройки";
    const box = $("#updates");
    if (!box) return;
    const current = box.querySelector(".current-version");
    current.textContent = updates.version;
    $("#update-mode").value = config.mode;
    $("#update-channel").value = config.previews ? "preview" : "stable";
    $("#update-hours").value = config.hours;
    $("#update-hours").closest("label").hidden = config.mode === "manual";
    $("#update-hint").textContent = hints[config.mode];
    for (const el of box.querySelectorAll("select,button"))
      el.disabled = !!phase || !native;
    $("#check-update").textContent =
      phase === "check" ? "Проверяем…" : "Проверить сейчас";
    const action = $("#update-action");
    action.hidden = !status.version;
    action.textContent = status.ready
      ? "Установить и перезапустить"
      : phase === "download"
        ? "Загрузка…"
        : "Скачать";
    const note = $("#update-status");
    note.classList.toggle("update-error", !!error);
    const report =
      phase === "check"
        ? "Ищем новые версии…"
        : phase === "download"
          ? "Загрузка и проверка подписи…"
          : phase === "install"
            ? "Запускаем установщик…"
            : error ||
              (status.ready
                ? `Версия ${status.version} проверена. ${config.mode === "auto" ? "Установится при выходе." : ""} Перезапуск остановит звук.`
                : status.version
                  ? "Доступна версия " + status.version
                  : config.checked
                    ? "Проверено " +
                      new Date(config.checked).toLocaleString("ru-RU", {
                        dateStyle: "short",
                        timeStyle: "short",
                      }) +
                      " · Новых подписанных версий нет."
                    : "Источник — GitHub Releases · daniilvohromeev/fadewire");
    note.textContent = native
      ? report
      : "Проверка доступна в приложении Windows.";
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
      if (!state?.current) throw Error("Проверка обновлений недоступна");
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
            (status.ready ? " · Обновление готово" : " · Доступно обновление"),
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
    box.innerHTML = `<summary>Обновления <span class="current-version"></span></summary>
  <label class="field">Режим<select id="update-mode">
  <option value="auto">Устанавливать при выходе</option><option value="notify">Только уведомлять</option><option value="manual">Вручную</option></select></label>
  <label class="field">Канал<select id="update-channel">
  <option value="preview">Стабильные и предварительные</option><option value="stable">Только стабильные</option></select></label>
  <label class="field">Проверять<select id="update-hours"><option value="6">Каждые 6 часов</option><option value="24">Раз в день</option><option value="168">Раз в неделю</option></select></label>
  <p id="update-hint" class="hint"></p>
  <div class="update-actions"><button id="check-update">Проверить сейчас</button><button class="primary" id="update-action" hidden>Скачать</button></div>
  <div id="update-status" role="status"></div>`;
    box.onchange = () => {
      const next = {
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
