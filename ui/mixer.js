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
  if (c.slot === 5) {
    if (!routes().microphone) return "Нет микрофона";
    const mode = running ? activeGraph.mic_path : routes().mic_mode;
    if (mode === "original")
      return running ? "Физический вход · APO" : "Выбран режим APO";
    return (mode === "virtual" && running) ||
      (mode !== "stream_only" && readySlot(5))
      ? "Fadewire Mic"
      : "Только микс";
  }
  if (running && activeGraph.missing.includes(c.slot))
    return "Вход не подключён";
  if (copySource(c)) return "Копии программ";
  return "Fadewire " + slotLabel(c.slot);
}
function channelTools() {
  const b = current(),
    v = Math.round(b.levels[master()] * 100);
  return `<div class="master-line">
    <div class="master-gain">
      <button id="master-cut" aria-pressed="${b.muted[master()]}" title="Отключить микс">${icon(b.muted[master()] ? "mute" : "master", 18)}</button>
      <label for="master-level">Мастер</label>
      <input id="master-level" type="range" min="0" max="100" value="${v}"><output id="master-value">${v}%</output>
    </div>
    <div class="desk-actions">
      <button id="show-pads" title="Звуковая панель" aria-pressed="${padsOpen}">${icon("pads")}<span>Звуки</span></button>
      <button id="add-channel" ${disabledState()}>${icon("plus", 16)}<span>Добавить микс</span></button>
    </div>
  </div>`;
}
function bindTools() {
  const x = $("#master-level");
  x.oninput = () => {
    setLevel(bus, master(), x.value / 100);
    showLevels();
    update();
  };
  $("#master-cut").onclick = () => {
    const b = current();
    b.muted[master()] = !b.muted[master()];
    showLevels();
    update();
  };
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
function drawMaster() {
  if (!$("#master-level")) return;
  const v = Math.round(current().levels[master()] * 100),
    muted = current().muted[master()];
  $("#master-level").value = v;
  $("#master-value").textContent = v + "%";
  $("#master-level").style.setProperty("--level", v + "%");
  $("#master-cut").setAttribute("aria-pressed", muted);
  $("#master-cut").innerHTML = icon(muted ? "mute" : "master", 18);
}
function bank() {
  const b = current();
  $("main").innerHTML =
    channelTools() +
    `<section class="bank" aria-label="Каналы" data-count="${names.length}" style="--count:${names.length}">
 ${names
   .map((n, i) => {
     const c = profile().channels[i],
       badge = channelBadge(c),
       available = running
         ? i === mic()
           ? activeGraph.mic_path !== "none"
           : !!activeGraph.slots[c.slot]
         : i === mic()
           ? !!routes().microphone
           : readySlot(c.slot);
     const v = Math.round(b.levels[i] * 100);
     const label = esc(hardwareSummary(i));
     return `<section class="strip ${i === channel ? "selected" : ""}" data-slot="${c.slot}" data-index="${i}" style="--accent:${c.color}">
    <div class="striphead">
     <button class="stripname" title="Настроить звук · ${n}">${icon(c.symbol, 20)}<span>${n}</span></button>
     <button class="configure" aria-label="Настроить микс · ${n}" title="Название, значок и устройства">${icon("dots", 18)}</button>
    </div>
    <button class="source" title="${label}">${icon(i === mic() ? "mic" : "headphones", 14)}<span>${label}</span>${icon("down", 13)}</button>
    <div class="console-body">
      <div class="fader"><div class="rail"><i style="height:${v}%"></i></div>
        <input type="range" min="0" max="100" value="${v}" aria-label="Громкость · ${n}">
        <div class="scale" aria-hidden="true">${[0, 6, 12, 24, 36, 48].map((d) => `<i style="top:${(d / 48) * 100}%">${d ? "−" + d : 0}</i>`).join("")}</div>
        <div class="meter" title="Пиковый уровень, дБFS"><b><i></i></b><b><i></i></b></div>
      </div>
      <div class="control-stack">
        <div class="readout"><span>${v}</span><small>%</small></div>
        <div class="buttons"><button class="cut" aria-label="Отключить · ${n}" title="Отключить звук · ${n}">${icon("mute", 16)}</button>
         <button class="solo" aria-label="Соло · ${n}" title="Соло · ${n}">S</button>
         <button class="link" aria-label="Связать уровни · ${n}" aria-pressed="${profile().linked[i]}" title="Менять громкость в обоих миксах">${icon("link", 15)}</button>
        </div>
      </div>
    </div>
    <div class="assignment">
      <div class="bus-title"><i class="${available ? "present" : ""}"></i>${badge}</div>
      ${i === mic() ? `<button class="mic-path" title="Настроить микрофон">${icon("mic", 15)}${routes().microphone ? "Обработка голоса" : "Настроить вход"}</button>` : `<div class="tiles" aria-label="Приложения · ${n}"></div>`}
    </div>
   </section>`;
   })
   .join("")}</section>
 <section class="editor"></section>`;
  bindTools();
  $$(".strip").forEach((el, i) => {
    const q = (s) => el.querySelector(s),
      input = q("input");
    q(".stripname").onclick = () => selectChannel(i);
    q(".source").onclick = q(".configure").onclick = () => openChannel(i);
    if (i === mic()) q(".mic-path").onclick = () => openChannel(i);
    else dropZone(el, i);
    input.oninput = () => {
      setLevel(bus, i, input.value / 100);
      showLevels();
      update();
    };
    input.ondblclick = () => {
      input.value = 100;
      input.oninput();
    };
    q(".link").onclick = (e) => {
      profile().linked[i] = !profile().linked[i];
      e.currentTarget.setAttribute("aria-pressed", profile().linked[i]);
      save();
    };
    for (const [button, key] of [
      [".solo", "solo"],
      [".cut", "muted"],
    ]) {
      q(button).onclick = () => {
        b[key][i] = !b[key][i];
        states();
        update();
      };
    }
  });
  drawMaster();
  states();
  renderTiles();
  drawPanel();
}
function states() {
  const b = current();
  $$(".strip").forEach((el, i) => {
    el.classList.toggle(
      "mute",
      b.muted[i] ||
        (mix().mic_off && i === mic()) ||
        (b.solo.some(Boolean) && !b.solo[i]),
    );
    el.querySelector(".cut").setAttribute("aria-pressed", b.muted[i]);
    el.querySelector(".solo").setAttribute("aria-pressed", b.solo[i]);
  });
}
function copySource(c) {
  return running
    ? activeGraph.copies.includes(c.slot)
    : !readySlot(c.slot) && c.copies.length > 0;
}
function sessionTiles() {
  const byChannel = profile().channels.map(() => []);
  const seen = new Set();
  const activePids = new Set(apps.filter((a) => a.active).map((a) => a.pid));
  const active = [...apps].sort((a, b) => Number(b.active) - Number(a.active));
  for (const app of active) {
    const key = app.pid + "@" + app.endpoint;
    if (!app.pid || seen.has(key) || (!app.active && activePids.has(app.pid)))
      continue;
    const index = profile().channels.findIndex(
      (c) =>
        c.slot !== 5 &&
        pair(c.slot)?.render &&
        pair(c.slot).render === app.endpoint,
    );
    if (index < 0) continue;
    byChannel[index].push(app);
    seen.add(key);
  }
  // Driver-free copies are explicit opt-ins. Never present them as a
  // Windows session or change the Windows policy when moving a copy.
  profile().channels.forEach((c, i) => {
    if (i === mic() || !copySource(c)) return;
    for (const key of c.copies) {
      const name = key.slice(6);
      const live = active.find((a) => a.name === name);
      byChannel[i].push({ name, active: !!live?.active, copy: true });
    }
  });
  return byChannel;
}
function colorFor(name) {
  let hash = 0;
  for (const letter of name)
    hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}
function renderTiles() {
  if (page !== 0 || dragging || tileMenu) return;
  const lists = sessionTiles();
  $$(".tiles").forEach((box, i) => {
    const c = profile().channels[i],
      list = lists[i];
    const signature = JSON.stringify([
      list,
      readySlot(c.slot),
      devices.system_default,
    ]);
    if (box.dataset.signature === signature) return;
    box.dataset.signature = signature;
    const text = !readySlot(c.slot)
      ? "Проверить драйвер"
      : i === 0 && devices.system_default !== pair(c.slot).render
        ? "Выбрать Game в Windows"
        : "Перетащите приложение";
    box.innerHTML =
      list
        .map((app, k) => {
          const name = esc(app.name.replace(/\.exe$/i, ""));
          return `<button type="button" class="tile ${app.active ? "" : "idle"}" draggable="true" data-tile="${k}" style="--tint:${colorFor(app.name)}" aria-label="Переместить ${name}" title="${name} · ${app.copy ? "Копия" : "PID " + app.pid} · Перетащите или нажмите для выбора микса">${icon("grip", 13)}<span>${name}${app.copy ? " · копия" : ""}</span></button>`;
        })
        .join("") || `<button class="empty-tile">${text}</button>`;
    const empty = box.querySelector(".empty-tile");
    if (empty)
      empty.onclick = () => {
        if (!readySlot(c.slot)) {
          go(1);
          openDriver();
        } else if (i === 0) invoke("sound_settings").catch(notify);
        else
          notify(
            "Перетащите плитку из другого микса или назначьте программу в разделе «Приложения».",
          );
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
    device = pair(c.slot)?.render;
  if (app.copy) {
    if (readySlot(c.slot))
      return notify(
        "Для переключения с копии на устройство назначьте программе выход Windows.",
      );
    const key = "App · " + app.name;
    return applyTopology(() => {
      for (const src of profile().channels)
        src.copies = src.copies.filter((x) => x !== key);
      c.copies.push(key);
      mix().buses[0].muted[i] = true;
    }).catch(notify);
  }
  if (running && activeGraph.slots[c.slot] !== device)
    return notify("Перезапустите микшер, чтобы подключить этот вход.");
  if (!device || !readySlot(c.slot))
    return notify(
      "Сначала подключите виртуальное устройство " + slotLabel(c.slot),
    );
  try {
    await invoke("route_app", { pid: app.pid, name: app.name, device });
    await refreshApps();
    if (
      !apps.some((x) => x.pid === app.pid && x.endpoint === device && x.active)
    )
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
       `<button data-dest="${j}" ${j === i || !!app.copy === readySlot(profile().channels[j].slot) ? "disabled" : ""}>${icon(symbols[j])}${n}</button>`,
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
  dialog.showModal();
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
    if (native) await invoke("shortcuts", { keys: data.keys }).catch(notify);
  } finally {
    busy = false;
    render();
  }
  if (live) await power();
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
  dialog.innerHTML = `<form method="dialog"><h2>${adding ? "Новый микс" : isMic ? "Микрофон" : "Настройки микса"}</h2><button aria-label="Закрыть">${icon("close")}</button></form>
 <label class="field">Название<input id="mix-name" value="${esc(c.name)}" maxlength="28"></label>
 <div class="swatches">${choices.map((key, j) => `<button data-symbol="${key}" aria-label="${["Игра", "Чат", "Музыка", "Звук", "Наушники", "Эфир", "Приложения", "Динамик", "Микрофон"][j]}">${icon(key, 20)}</button>`).join("")}</div>
 <div class="swatches">${palette.map((color, j) => `<button data-paint="${color}" aria-label="Цвет ${j + 1}" style="--paint:${color}"></button>`).join("")}</div>
 ${isMic ? `<label class="field">Физический микрофон<select id="mic-source">${selectHtml(devices.inputs, routes().microphone, "Не выбран")}</select></label>${modeControl()}` : ""}
 <fieldset><legend>${isMic ? "Слушать себя на устройствах" : "Устройства воспроизведения"}</legend>
 <div class="target-list">${
   availableOutputs()
     .map(
       (id) =>
         `<label><input type="checkbox" class="target" value="${esc(id)}" ${c.targets.includes(id) ? "checked" : ""}>${esc(display(id))}</label>`,
     )
     .join("") || "Нет подключённых устройств"
 }</div></fieldset>
 <p>${isMic ? "Оставьте список пустым, чтобы не слышать себя." : "Если ничего не отмечено, используется основной выход."} В Windows — Fadewire ${slotLabel(c.slot)}.</p>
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
    c.targets = $$(".target:checked").map((el) => el.value);
    const input = $("#mic-source")?.value,
      mode = $("#mic-mode")?.value;
    dialog.close();
    try {
      await applyTopology(() => {
        if (adding) insertChannel(c);
        else profile().channels[i] = c;
        if (isMic) {
          routes().microphone = input;
          data.micInitialized = true;
          routes().mic_mode = mode;
          if (mode === "original") routes().echo = false;
        }
      });
      if (adding && !readySlot(c.slot)) {
        driverStatus = await invoke("driver_info");
        if (driverStatus?.verified) await provision([c.slot]);
        else
          notify(
            "Микс сохранён. Для устройства Windows требуется подписанный драйвер Fadewire.",
          );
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
      if (sessionTiles()[i].length) {
        $("#sheet-error").textContent =
          "Сначала перенесите приложения в другой микс";
        return;
      }
      dialog.close();
      applyTopology(() => eraseChannel(i)).catch(notify);
    };
  if (isMic) {
    const select = $("#mic-mode");
    const warning = document.createElement("p");
    select.after(warning);
    select.onchange = () => {
      warning.textContent =
        select.value === "original"
          ? "Для обработки в исходном устройстве требуется активный Fadewire APO. Выберите моно или стерео 48 кГц. Эхоподавление микшера отключится."
          : select.value === "auto" && !readySlot(5)
            ? "До установки драйвера голос доступен только в миксе, OBS и записи."
            : "";
      warning.hidden = !warning.textContent;
    };
    select.onchange();
  }
  dialog.onclose = () => {
    dialog.style.removeProperty("--accent");
  };
  dialog.showModal();
  $("#mix-name").select();
}
