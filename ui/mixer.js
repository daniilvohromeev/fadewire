"use strict";
let dragging = null,
  tileMenu = false,
  sessionsBusy = false,
  skeleton = true;
const disabledState = () => (busy ? "disabled" : "");
function hardwareSummary(i) {
  if (i === mic()) return display(routes().microphone) || "Выбрать микрофон";
  const list = running ? activeGraph.targets[i] : profile().channels[i].targets;
  if (running && !list.length)
    return activeGraph.stream ? "Только стрим" : "Нет выхода";
  if (!list.length)
    return display(backupActive || routes().monitor) || "Выбрать выход";
  return display(list[0]) + (list.length > 1 ? "  +" + (list.length - 1) : "");
}
function channelBadge(c) {
  return "Fadewire " + slotLabel(c.slot);
}
function channelTools() {
  return `<div class="desk-actions">
     <button id="show-pads" title="Звуковая панель" aria-pressed="${padsOpen}">${icon("pads")}<span>Звуки</span></button>
     <button id="add-channel" title="Добавить микс" ${disabledState()}>${icon("plus", 16)}<span>Микс</span></button>
   </div>`;
}
function lane(i, side) {
  const main = i === master(),
    input = i === mic(),
    name = main ? "Мастер без микрофона" : names[i];
  const target = side ? "Эфир" : input ? "Чат" : "Мне";
  const label = side
    ? "Fadewire Stream"
    : input
      ? "Fadewire Mic"
      : "Наушники и колонки";
  const glyph = icon(side ? "stream" : input ? "mic" : "headphones", 15);
  const control = main
    ? `<span class="master-label">${glyph}${target}</span>`
    : `<button type="button" class="send ${side ? "to-stream" : "cut"}" aria-label="${name} · ${label}" title="Включить или отключить · ${label}">${glyph}<span>${target}</span></button>
    <button class="solo" aria-label="Соло · ${name} · ${label}" title="Оставить только выбранные каналы · ${label}">S</button>`;
  return `<div class="lane ${side ? "broadcast" : "personal"}" data-bus="${side}">
   <div class="readout"><span></span><small>%</small></div>
   <div class="fader"><div class="rail"><i></i></div>
   <input ${main ? `id="${side ? "stream-master-level" : "master-level"}"` : ""} type="range" min="0" max="100" aria-label="${name} · громкость · ${label}">
   ${
     main
       ? ""
       : `<div class="scale" aria-hidden="true">${[0, 6, 12, 24, 36, 48].map((d) => `<i style="top:${(d / 48) * 100}%">${d ? "−" + d : 0}</i>`).join("")}</div>
   <div class="meter" title="Пиковый уровень · ${label}, дБFS">${[0, 1].map((k) => `<b><i data-bus="${side}" data-peak="${i * 2 + k}"></i></b>`).join("")}</div>`
   }</div>
   <div class="lane-actions">${control}</div>
  </div>`;
}
function lanes(i) {
  return `<div class="console-body">${lane(i, 0)}${streaming() ? lane(i, 1) : ""}
  ${streaming() && i !== master() ? `<button class="link" aria-label="Связать уровни · ${names[i]}" aria-pressed="${profile().linked[i]}" title="Менять оба уровня вместе">${icon("link", 14)}</button>` : ""}</div>`;
}
function masterStrip() {
  return `<section class="strip master" aria-label="Мастер" title="Регулирует уровни каналов, кроме микрофона">
    <div class="striphead"><label for="master-level">${icon("mixer", 19)}Мастер</label></div>
    <div class="master-note">Без микрофона</div>
    ${lanes(master())}
    <div class="assignment outside" hidden>
      <div class="bus-title" title="Громкость этих приложений не зависит от мастера"><i></i>Вне микса<span class="outside-count"></span></div>
      <div class="tiles" aria-label="Приложения вне микшера"></div>
    </div>
  </section>`;
}
function bindTools() {
  $("#add-channel").onclick = () => openChannel(-1);
  $("#show-pads").onclick = () => {
    padsOpen = !padsOpen;
    $("#show-pads").setAttribute("aria-pressed", padsOpen);
    drawPanel();
  };
}
function drawPanel() {
  if (padsOpen) drawPads();
  else editor();
}
function bank() {
  const x = $(".bank")?.scrollLeft || 0;
  $(".desk").style.setProperty("--count", names.length);
  $(".desk").classList.toggle("streaming", streaming());
  $("main").innerHTML =
    `<section class="bank" aria-label="Каналы" data-count="${names.length}">${masterStrip()}
 ${names
   .map((n, i) => {
     const c = profile().channels[i],
       label = esc(hardwareSummary(i));
     return `<section class="strip channel ${i === channel ? "selected" : ""}" data-slot="${c.slot}" data-index="${i}" style="--accent:${c.color}">
   <div class="striphead">
     <button class="stripname" title="Эквалайзер и обработка · ${n}">${icon(c.symbol, 20)}<span>${n}</span></button>
     <button class="configure" aria-label="Оформление · ${n}" title="Название, значок и цвет">${icon("dots", 18)}</button>
   </div>
   <button class="source" aria-label="${i === mic() ? "Вход" : "Выход"} · ${n}" title="${label}">${icon(i === mic() ? "mic" : "headphones", 14)}<span>${label}</span>${icon("down", 13)}</button>
   ${lanes(i)}
   <div class="assignment">
     <div class="bus-title"><i class="${readySlot(c.slot) ? "present" : ""}"></i>${channelBadge(c)}</div>
     ${i === mic() ? `<button class="mic-path" title="Эхоподавление и тестовая запись">${icon("mic", 15)}Обработка голоса</button>` : `<div class="tiles" aria-label="Приложения · ${n}"></div>`}
   </div></section>`;
   })
   .join("")}</section><section class="editor"></section>`;
  $(".bank").scrollLeft = x;
  $(".bank").inert = busy;
  bindTools();
  $$(".channel").forEach((el, i) => {
    const q = (s) => el.querySelector(s);
    q(".stripname").onclick = () => selectChannel(i);
    q(".source").onclick = () => openDevices(i);
    q(".configure").onclick = () => openChannel(i);
    if (i === mic())
      q(".mic-path").onclick = () => {
        openSettings();
        $("#voice").open = true;
        $("#voice").scrollIntoView({ block: "nearest" });
        $("#voice summary").focus({ preventScroll: true });
      };
    else dropZone(el, i);
    if (q(".link"))
      q(".link").onclick = (e) => {
        profile().linked[i] = !profile().linked[i];
        e.currentTarget.setAttribute("aria-pressed", profile().linked[i]);
        save();
      };
  });
  $$(".lane").forEach((el) => {
    const i = stripIndex(el),
      side = Number(el.dataset.bus);
    const input = el.querySelector("input");
    input.oninput = () => {
      setLevel(side, i, input.value / 100);
      showLevels();
      update();
    };
    input.ondblclick = () => {
      input.value = 100;
      input.oninput();
    };
    if (i === master()) return;
    el.querySelector(".send").onclick = () => {
      toggleSend(side, i);
      states();
      update();
    };
    el.querySelector(".solo").onclick = () => {
      const b = mix().buses[side];
      if (b.muted[i] && !b.solo[i]) return;
      b.solo[i] = !b.solo[i];
      states();
      update();
    };
  });
  showLevels();
  renderTiles();
  drawPanel();
}
function stripIndex(el) {
  const index = el.closest(".strip").dataset.index;
  return index === undefined ? master() : Number(index);
}
function showLevels() {
  $$(".lane").forEach((el) => {
    const b = mix().buses[Number(el.dataset.bus)],
      i = stripIndex(el);
    const value = Math.round(100 * (i === master() ? b.scale : b.levels[i]));
    el.querySelector("input").value = value;
    el.querySelector(".readout span").textContent = value;
    el.querySelector(".rail i").style.height = value + "%";
  });
  states();
}
function toggleSend(side, i) {
  const b = mix().buses[side];
  b.muted[i] = !b.muted[i];
  if (b.muted[i]) b.solo[i] = false;
}
function states() {
  const solos = mix().buses.map((b) => b.solo.some(Boolean));
  $$(".channel .lane").forEach((el) => {
    const side = Number(el.dataset.bus),
      b = mix().buses[side],
      i = stripIndex(el);
    const quiet = (mix().mic_off && i === mic()) || (solos[side] && !b.solo[i]);
    el.classList.toggle("silent", b.muted[i] || quiet);
    const send = el.querySelector(".send"),
      solo = el.querySelector(".solo");
    send.setAttribute("aria-pressed", !b.muted[i]);
    solo.setAttribute("aria-pressed", b.solo[i]);
    solo.disabled = b.muted[i] && !b.solo[i];
    if (quiet)
      send.title =
        i === mic() && mix().mic_off
          ? "Микрофон отключён для всех выходов"
          : "Другой канал в режиме соло";
    else
      send.title =
        (b.muted[i] ? "Включить · " : "Отключить · ") +
        send.getAttribute("aria-label");
  });
}
// A Windows session belongs to an endpoint. A tile belongs to an application.
// Keep raw sessions for safety checks, but choose only one representative for UI.
let sessionSnapshot = [];
const requestedOutputs = new Map();
const appKey = (app) => app.app_id || app.name.toLowerCase();
function selectSessions(snapshot, previous) {
  const prior = new Map(previous.map((a) => [appKey(a), a.endpoint]));
  const winners = new Map();
  for (const app of snapshot) {
    if (!app.pid || !app.endpoint || !app.name) continue;
    const key = appKey(app);
    // Compare the signal and activity first. A move can break a tie only
    // after Windows reports a session on the requested device.
    const rank =
      (app.active ? (app.has_signal ? 2 : 1) : 0) * 8 +
      (requestedOutputs.get(key) === app.endpoint ? 4 : 0) +
      (prior.get(key) === app.endpoint ? 2 : 0) +
      (devices.system_default === app.endpoint ? 1 : 0);
    const best = winners.get(key);
    if (
      !best ||
      rank > best.rank ||
      (rank === best.rank &&
        (app.endpoint < best.app.endpoint ||
          (app.endpoint === best.app.endpoint && app.pid < best.app.pid)))
    ) {
      winners.set(key, { rank, app });
    }
  }
  for (const [key, dest] of requestedOutputs) {
    const winner = winners.get(key)?.app;
    if (!winner || (winner.active && winner.endpoint === dest))
      requestedOutputs.delete(key);
  }
  return Array.from(winners.values(), ({ app }) => app);
}
function sessionTiles() {
  const byChannel = profile().channels.map(() => []);
  const outside = [];
  const outputs = new Map();
  profile().channels.forEach((c, i) => {
    const id = endpoint(c.slot);
    if (c.slot !== 5 && id) outputs.set(id, i);
  });
  for (const app of apps) {
    const index = outputs.get(app.endpoint);
    (index === undefined ? outside : byChannel[index]).push(app);
  }
  return { byChannel, outside };
}
function colorFor(name) {
  let hash = 0;
  for (const letter of name)
    hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}
function renderTiles() {
  if (dragging || tileMenu || !$(".bank")) return;
  const { byChannel, outside } = sessionTiles();
  $(".outside").hidden = outside.length === 0;
  $$(".tiles").forEach((box) => {
    const strip = box.closest(".strip");
    const external = strip.classList.contains("master");
    const i = external ? -1 : Number(strip.dataset.index);
    const c = profile().channels[i];
    const list = external ? outside : byChannel[i];
    const signature = JSON.stringify([
      list.map((a) => [appKey(a), a.pid, a.name, a.endpoint, a.active]),
      !external && readySlot(c.slot),
      devices.system_default,
    ]);
    if (box.dataset.signature === signature) return;
    box.dataset.signature = signature;
    if (external)
      $(".outside-count").textContent = list.length > 1 ? list.length : "";
    const text = external
      ? ""
      : !readySlot(c.slot)
        ? "Подключить канал"
        : i === 0 && devices.system_default !== endpoint(c.slot)
          ? "Выбрать Game в Windows"
          : "Перетащите приложение";
    box.innerHTML =
      list
        .map((app, k) => {
          const name = esc(app.name.replace(/\.exe$/i, ""));
          const scope = external ? " · Вне микшера" : "";
          const tip = external
            ? "Громкость задаёт Windows. Перетащите в канал или нажмите для выбора."
            : "Перетащите или нажмите для выбора микса";
          return `<button type="button" class="tile ${external ? "unmanaged" : app.active ? "" : "idle"}" draggable="true" data-tile="${k}" style="--tint:${colorFor(app.name)}" aria-label="Переместить ${name}${scope}" title="${name} · PID ${app.pid} · ${tip}">${icon("grip", 13)}<span>${name}</span></button>`;
        })
        .join("") ||
      (text ? `<button class="empty-tile">${text}</button>` : "");
    const empty = box.querySelector(".empty-tile");
    if (empty)
      empty.onclick = () => {
        if (!readySlot(c.slot)) {
          openSettings();
        } else if (i === 0) invoke("sound_settings").catch(notify);
        else notify("Перетащите сюда плитку приложения.");
      };
    box.querySelectorAll(".tile").forEach((target, k) => {
      const app = list[k];
      target.onclick = () => chooseDestination(app, i);
      target.ondragstart = (e) => {
        dragging = { app, index: i };
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", app.name);
        target.classList.add("moving");
      };
      target.ondragend = clearDrag;
    });
  });
}
function clearDrag() {
  dragging = null;
  $$(".moving,.receiving").forEach((el) =>
    el.classList.remove("moving", "receiving"),
  );
  renderTiles();
}
function dropZone(el, i) {
  el.ondragover = (e) => {
    if (!dragging || dragging.index === i) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    el.classList.add("receiving");
    const desk = $(".bank"),
      r = desk.getBoundingClientRect();
    if (e.clientX < r.left + 35) desk.scrollLeft -= 22;
    if (e.clientX > r.right - 35) desk.scrollLeft += 22;
  };
  el.ondragleave = (e) => {
    if (!el.contains(e.relatedTarget)) el.classList.remove("receiving");
  };
  el.ondrop = (e) => {
    if (!dragging) return;
    e.preventDefault();
    const { app, index } = dragging;
    clearDrag();
    if (i !== index) moveSession(app, i);
  };
}
async function moveSession(app, i) {
  const c = profile().channels[i],
    device = endpoint(c.slot);
  if (running && activeGraph.slots[c.slot] !== device)
    return notify("Перезапустите микшер, чтобы подключить этот вход.");
  if (!device || !readySlot(c.slot))
    return notify(
      "Сначала подключите виртуальное устройство " + slotLabel(c.slot),
    );
  try {
    await invoke("route_app", { pid: app.pid, name: app.name, device });
    requestedOutputs.set(appKey(app), device);
    await refreshApps();
    if (!apps.some((x) => appKey(x) === appKey(app) && x.endpoint === device))
      notify(
        "Windows сохранила выход. Плитка переместится после переключения аудиосеанса.",
      );
  } catch (e) {
    notify(e);
  }
}
function chooseDestination(app, i) {
  const dialog = $("#channel-sheet");
  tileMenu = true;
  dialog.innerHTML = `<form method="dialog"><h2>Куда переместить ${esc(app.name)}?</h2><button aria-label="Закрыть">${icon("close")}</button></form>
 <div class="moves">${names
   .slice(0, -1)
   .map(
     (n, j) =>
       `<button data-dest="${j}" ${j === i || !readySlot(profile().channels[j].slot) ? "disabled" : ""}>${icon(symbols[j])}${n}</button>`,
   )
   .join("")}</div>`;
  dialog.onclose = () => {
    tileMenu = false;
    renderTiles();
  };
  $$("[data-dest]").forEach(
    (b) =>
      (b.onclick = () => {
        dialog.close();
        moveSession(app, +b.dataset.dest);
      }),
  );
  dialog.show();
}
async function applyTopology(change) {
  if (busy) return;
  const live = running;
  busy = true;
  try {
    if (live) await stop();
    change();
    syncLayout();
    save();
    if (native) await connectVirtual();
    if (native) await invoke("shortcuts", { keys: data.keys }).catch(notify);
  } finally {
    busy = false;
    render();
  }
  if (live) await power();
}
function openDevices(i) {
  if (busy) return;
  const dialog = $("#channel-sheet"),
    c = profile().channels[i],
    isMic = i === mic();
  dialog.innerHTML = `<form method="dialog"><h2>${isMic ? "Вход микрофона" : "Выходы · " + names[i]}</h2><button aria-label="Закрыть">${icon("close")}</button></form>
  ${
    isMic
      ? `<label class="field">Микрофон<select id="sheet-mic-source">${selectHtml(devices.inputs, routes().microphone, "Выключен")}</select></label>
 <p>В голосовом чате выберите Fadewire Mic. Прослушивание в наушниках выключено.</p>`
      : `<fieldset><legend>Наушники и колонки</legend>
 <div class="target-list">${
   availableOutputs()
     .map(
       (id) =>
         `<label><input type="checkbox" class="target" value="${esc(id)}" ${c.targets.includes(id) ? "checked" : ""}>${esc(display(id))}</label>`,
     )
     .join("") || "Нет подключённых устройств"
 }</div></fieldset>
 <p>Если ничего не отмечено, используется основной выход. В Windows — Fadewire ${slotLabel(c.slot)}.</p>`
  }
<div class="actions"><button id="apply-channel" class="primary">Применить</button></div>`;
  dialog.onclose = null;
  $("#apply-channel").onclick = async () => {
    const targets = $$(".target:checked").map((el) => el.value);
    const input = dialog.querySelector("#sheet-mic-source")?.value;
    dialog.close();
    try {
      if (
        (isMic && routes().microphone === input) ||
        (!isMic && JSON.stringify(targets) === JSON.stringify(c.targets))
      )
        return;
      await applyTopology(() => {
        if (isMic) {
          routes().microphone = input;
          data.micInitialized = true;
        } else c.targets = targets;
      });
    } catch (e) {
      notify(e);
    }
  };
  dialog.show();
}
function openChannel(i) {
  if (busy) return;
  const dialog = $("#channel-sheet"),
    adding = i < 0;
  const c = adding
    ? createChannel(newSlot())
    : structuredClone(profile().channels[i]);
  const isMic = c.slot === 5;
  let selectedIcon = c.symbol,
    selectedColor = c.color;
  dialog.innerHTML = `<form method="dialog"><h2>${adding ? "Новый микс" : "Оформление канала"}</h2><button aria-label="Закрыть">${icon("close")}</button></form>
 <label class="field">Название<input id="mix-name" value="${esc(c.name)}" maxlength="28"></label>
 <div class="swatches">${choices.map((key, j) => `<button data-symbol="${key}" aria-label="${["Игра", "Чат", "Музыка", "Звук", "Наушники", "Эфир", "Приложения", "Динамик", "Микрофон"][j]}">${icon(key, 20)}</button>`).join("")}</div>
 <div class="swatches">${palette.map((color, j) => `<button data-paint="${color}" aria-label="Цвет ${j + 1}" style="--paint:${color}"></button>`).join("")}</div>
 <div class="actions">${i > 0 && !isMic ? '<button id="remove-mix" class="danger">Удалить</button>' : ""}<button id="apply-channel" class="primary">${adding ? "Добавить микс" : "Сохранить"}</button></div><div role="alert" id="sheet-error"></div>`;
  const preview = () => {
    dialog.style.setProperty("--accent", selectedColor);
    $$("[data-symbol]").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.symbol === selectedIcon),
    );
    $$("[data-paint]").forEach((b) =>
      b.setAttribute("aria-pressed", b.dataset.paint === selectedColor),
    );
  };
  $$("[data-symbol]").forEach(
    (b) =>
      (b.onclick = () => {
        selectedIcon = b.dataset.symbol;
        preview();
      }),
  );
  $$("[data-paint]").forEach(
    (b) =>
      (b.onclick = () => {
        selectedColor = b.dataset.paint;
        preview();
      }),
  );
  preview();
  $("#apply-channel").onclick = async () => {
    c.name = $("#mix-name").value.trim();
    if (
      !c.name ||
      profile().channels.some(
        (x, j) => j !== i && x.name.toLowerCase() === c.name.toLowerCase(),
      )
    ) {
      $("#sheet-error").textContent = "Укажите уникальное название";
      return;
    }
    c.color = selectedColor;
    c.symbol = selectedIcon;
    dialog.close();
    try {
      if (adding) await applyTopology(() => insertChannel(c));
      else {
        profile().channels[i] = c;
        syncLayout();
        save();
        render();
      }
      $(".strip.selected")?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    } catch (e) {
      notify(e);
    }
  };
  if ($("#remove-mix"))
    $("#remove-mix").onclick = (e) => {
      if (!e.target.dataset.ok) {
        e.target.dataset.ok = "1";
        e.target.textContent = "Подтвердить";
        return;
      }
      if (sessionTiles().byChannel[i].length) {
        $("#sheet-error").textContent =
          "Сначала перенесите приложения в другой микс";
        return;
      }
      if (
        sessionSnapshot.some((a) => a.active && a.endpoint === endpoint(c.slot))
      ) {
        $("#sheet-error").textContent =
          "Windows всё ещё использует этот выход. Переключите его в приложении перед удалением.";
        return;
      }
      dialog.close();
      applyTopology(() => eraseChannel(i)).catch(notify);
    };
  dialog.onclose = () => {
    dialog.style.removeProperty("--accent");
  };
  dialog.show();
  $("#mix-name").select();
}
