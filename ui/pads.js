"use strict";
let padsOpen = false;
const soundboard = (() => {
  const layouts = ["side", "library", "deck"];
  let layout = preference("soundboardLayout", layouts, "side");
  const previews = [
    '<rect x="76" y="1" width="47" height="49" rx="4" class="selection"/>' +
      [0, 1, 2]
        .map(
          (i) =>
            `<rect x="${3 + i * 24}" y="2" width="21" height="47" rx="3" class="surface"/><path stroke="currentColor" d="M${13 + i * 24} 10v32"/><rect x="${8 + i * 24}" y="${16 + i * 7}" width="11" height="4" rx="1" class="ink"/>`,
        )
        .join("") +
      Array.from(
        { length: 9 },
        (_, i) =>
          `<rect x="${81 + (i % 3) * 13}" y="${8 + Math.floor(i / 3) * 13}" width="10" height="9" rx="2" class="tone"/>`,
      ).join(""),
    '<rect x="4" y="1" width="116" height="49" rx="4" class="surface"/><rect x="10" y="7" width="26" height="36" rx="3" class="base"/><rect x="13" y="12" width="19" height="4" rx="1" class="tone"/>' +
      [0, 1, 2]
        .map(
          (i) =>
            `<g transform="translate(43 ${10 + i * 13})"><rect y="2" width="30" height="4" rx="2" class="ink"/><path d="M42 4h26" stroke-width="7" stroke-dasharray="6 4" class="pad-stroke"/></g>`,
        )
        .join(""),
    '<rect x="1" y="32" width="122" height="18" rx="3" class="selection"/>' +
      [0, 1, 2, 3, 4, 5]
        .map(
          (i) =>
            `<g transform="translate(${5 + i * 20} 1)"><rect width="15" height="26" rx="3" class="surface"/><path stroke="currentColor" d="M7 4v18"/><rect x="3" y="${6 + (i % 3) * 5}" width="9" height="3" rx="1" class="ink"/><rect y="36" width="14" height="9" rx="2" class="tone"/></g>`,
        )
        .join(""),
  ];
  function settings() {
    const names = [tr("sdSide"), tr("sdLibrary"), tr("sdDeck")];
    return `<details class="app-layout sd-setting" id="sd-settings"><summary><span id="sd-label">${tr("sdTitle")}</span> <span class="layout-value">${names[layouts.indexOf(layout)]}</span></summary>
 <div class="app-options" role="radiogroup" aria-labelledby="sd-label" aria-describedby="sd-hint">${layouts
   .map(
     (key, i) => `<label>
 <input type="radio" name="sound-layout" value="${key}" ${layout === key ? "checked" : ""}>
 <svg class="app-sample" viewBox="0 0 124 51" aria-hidden="true">${previews[i]}</svg><span>${names[i]}</span></label>`,
   )
   .join("")}</div>
 <p id="sd-hint" class="hint" aria-live="polite">${hint()}</p>
 ${removed.size ? `<button type="button" id="sd-restore">${tr("sdRestore")}</button>` : ""}</details>`;
  }
  function hint() {
    return [tr("sdSideHint"), tr("sdLibHint"), tr("sdDeckHint")][
      layouts.indexOf(layout)
    ];
  }
  function bindSettings() {
    const restore = $("#sd-restore");
    if (restore)
      restore.onclick = () => {
        if (restoreDefaults()) restore.remove();
      };
    for (const input of $$("input[name=sound-layout]"))
      input.onchange = () => {
        if (!input.checked) return;
        if (padsOpen) closeDrawer();
        layout = input.value;
        storePreference("soundboardLayout", layout);
        $("#sd-settings .layout-value").textContent =
          input.parentElement.querySelector("span").textContent;
        $("#sd-hint").textContent = hint();
      };
  }
  const root = document.createElement("section");
  root.id = "sd";
  const file = document.createElement("input");
  file.type = "file";
  file.accept = "audio/*";
  file.multiple = true;
  file.hidden = true;
  file.id = "pad-file";
  document.body.append(file);
  let db = [],
    groups = [],
    last = [],
    ready = null,
    view = 1,
    category = "all",
    audience = 1,
    playingMask = 1,
    query = "",
    current = -1,
    playing = false,
    paused = false,
    queue = [],
    gain = 0.48,
    remote = 0.75,
    elapsed = 0,
    page = 0,
    menu = null,
    token = 0,
    loading = false;
  const metaKey = "fadewire.padLibrary";
  // Negative IDs are shipped sounds, not records in the user's IndexedDB.
  const removedKey = "fadewire.removedPads";
  const removed = new Set();
  try {
    for (const id of JSON.parse(localStorage.getItem(removedKey) || "[]"))
      if (Number.isInteger(id) && id < 0) removed.add(id);
  } catch {}
  function restoreDefaults() {
    try {
      localStorage.removeItem(removedKey);
    } catch {
      notify(tr("couldNotSaveYourProfileCheck"));
      return false;
    }
    removed.clear();
    if (ready)
      ready.then(() => {
        for (const s of sounds())
          if (!record(s.id))
            addRecord(s.id, s.name, s.duration, peaksOf(synth(s)));
        db.sort((a, b) => (a.id < 0 && b.id < 0 ? b.id - a.id : a.id - b.id));
        if (!record(current)) current = db[0].id;
        saveBank();
        chooseCat("all");
      });
    return true;
  }
  function saveBank() {
    const clips = db.map(
      ({ id, star, folder, peaks, name, len, importKey }) => ({
        id,
        star,
        folder,
        ...(id > 0 ? { name, len, peaks, importKey } : {}),
      }),
    );
    try {
      localStorage.setItem(
        metaKey,
        JSON.stringify({ clips, groups, last, gain, remote }),
      );
      return true;
    } catch {
      notify(tr("couldNotSaveYourProfileCheck"));
      return false;
    }
  }
  function peaksOf(pcm) {
    const a = new Float32Array(pcm),
      peaks = [];
    for (let i = 0; i < 96; i++) {
      let v = 0;
      for (
        let j = Math.floor((i * a.length) / 96);
        j < ((i + 1) * a.length) / 96;
        j++
      )
        v = Math.max(v, Math.abs(a[j] || 0));
      peaks.push(Math.round(v * 1000) / 1000);
    }
    return peaks;
  }
  function addRecord(id, name, len, peaks, old) {
    db.push({
      id,
      name,
      len,
      peaks,
      tone: id < 0 ? (-id - 1) % 8 : id % 8,
      folder: groups[old?.folder] ? old.folder : 0,
      star: !!old?.star,
      importKey: old?.importKey,
    });
  }
  async function loadBank() {
    let data = {};
    try {
      data = JSON.parse(localStorage.getItem(metaKey)) || {};
    } catch {}
    const cached = new Map(
      (Array.isArray(data.clips) ? data.clips : []).map((c) => [c.id, c]),
    );
    groups = [
      "",
      ...(Array.isArray(data.groups)
        ? data.groups.slice(1).filter((x) => typeof x === "string")
        : []),
    ];
    if (Number.isFinite(data.gain)) gain = clamp(data.gain, 0, 1);
    if (Number.isFinite(data.remote)) remote = clamp(data.remote, 0, 1);
    db = [];
    for (const s of sounds())
      if (!removed.has(s.id))
        addRecord(
          s.id,
          s.name,
          s.duration,
          peaksOf(synth(s)),
          cached.get(s.id),
        );
    const ids = await padsTransaction("readonly", (s) => s.getAllKeys());
    for (const id of ids) {
      const old = cached.get(id);
      if (old?.peaks?.length && old.name && old.len)
        addRecord(id, old.name, old.len, old.peaks, old);
      else {
        const row = await padsTransaction("readonly", (s) => s.get(id));
        if (row)
          addRecord(id, row.name, row.duration, peaksOf(row.pcm), {
            ...old,
            importKey: row.importKey,
          });
      }
    }
    current = db[0]?.id ?? null;
    last = (Array.isArray(data.last) ? data.last : [])
      .filter((id) => record(id))
      .slice(0, 30);
    saveBank();
  }
  function ensureBank() {
    return (ready ??= loadBank().catch((error) => {
      ready = null;
      throw error;
    }));
  }
  function reset() {
    token++;
    playing = paused = loading = false;
    elapsed = 0;
    queue = [];
  }
  function stop(redraw = true) {
    const had = playing || loading;
    reset();
    if (had && running) invoke("pad", new Uint8Array()).catch(notify);
    if (redraw && root.isConnected) draw(true);
  }
  function adjust() {
    if (!playing) return;
    invoke("pad_control", {
      id: token,
      local: Math.round(gain * 100),
      remote: Math.round(remote * 100),
      paused,
    }).catch(notify);
  }
  function reportError(error) {
    if (root.isConnected) {
      draw(true);
      toast(String(error));
    } else notify(error);
  }
  // Same output bits as the native pad command. A preview is always local.
  const ME = 1,
    CHAT = 2,
    STREAM = 4;
  async function start(id, mask, next = []) {
    const s = record(id);
    if (!s) return;
    if (!mask || mask & ~(ME | CHAT | STREAM))
      return reportError(tr("sdSelectAtLeastOneListener"));
    stop(false);
    const serial = token;
    if (!running || busy) return reportError(tr("err_startMixer"));
    if (mask & STREAM && !streaming()) return reportError(tr("sdNeedStream"));
    if (mask & (CHAT | STREAM) && !activeGraph?.microphone)
      return reportError(tr("chooseAPhysicalMicrophoneAndStart"));
    if (mask & (CHAT | STREAM) && mix().mic_off)
      return reportError(tr("unmuteYourMicrophone"));
    loading = true;
    try {
      const pcm =
        id < 0
          ? synth(sounds().find((x) => x.id === id))
          : (await padsTransaction("readonly", (store) => store.get(id)))?.pcm;
      if (token !== serial) return;
      if (!pcm) throw Error(tr("err_invalidClip"));
      const packet = new Uint8Array(8 + pcm.byteLength);
      new DataView(packet.buffer).setUint32(0, serial, true);
      packet.set(
        [mask, Math.round(gain * 100), Math.round(remote * 100), 1],
        4,
      );
      packet.set(new Uint8Array(pcm), 8);
      await invoke("pad", packet);
      if (token !== serial) return;
      current = id;
      playingMask = mask;
      playing = true;
      queue = next;
      last = [id, ...last.filter((n) => n !== id)].slice(0, 30);
      saveBank();
    } catch (e) {
      if (token === serial) {
        loading = false;
        reportError(e);
        return;
      }
    } finally {
      if (token === serial && loading) {
        loading = false;
        if (root.isConnected) draw(true);
      }
    }
  }
  function status(s) {
    if (!playing || loading || (s.pad_id && s.pad_id !== token)) return;
    if (!s.playing) {
      const [first, ...rest] = queue;
      if (first !== undefined && s.pad_id === token && padsOpen)
        start(first, ME, rest);
      else {
        reset();
        if (root.isConnected) refreshPlayback();
      }
      return;
    }
    const clip = record(current);
    if (!clip || !Number.isFinite(s.pad_progress)) return;
    elapsed = s.pad_progress * clip.len;
    q(".sd-progress")?.style.setProperty("--pos", s.pad_progress * 100 + "%");
    const t = q(".sd-time span");
    if (t) t.textContent = time(elapsed);
  }
  function hide() {
    cancelDrag();
    if (!root.isConnected) return;
    stop(false);
    closeMenu();
    root.remove();
    root.replaceChildren();
    document.documentElement.removeAttribute("data-board");
    const modal = $("#sound-library");
    if (modal.open) modal.close();
  }
  function mount() {
    const modal = $("#sound-library");
    if (!padsOpen) {
      hide();
      return;
    }
    const first = !root.isConnected;
    view = layouts.indexOf(layout) + 1;
    const owner = view === 1 ? $(".editor") : view === 2 ? modal : $(".desk");
    if (first) {
      audience = 1;
      if (view === 1) {
        owner.style.removeProperty("--accent");
        owner.setAttribute("aria-label", tr("sdTitle"));
        owner.replaceChildren(root);
      } else if (view === 2) {
        modal.append(root);
        modal.setAttribute("aria-label", tr("sdTitle"));
        modal.show();
        modal.onclose = () => {
          if (padsOpen && view === 2 && !modal.open) closeDrawer();
        };
      } else $("footer").before(root);
      document.documentElement.dataset.board = view;
    }
    ensureBank()
      .then(() => {
        if (!padsOpen || !root.isConnected) return;
        for (const s of sounds()) {
          const item = record(s.id);
          if (item) item.name = s.name;
        }
        groups[0] = tr("sdNoFolder");
        draw(!first);
        if (first && view === 2) q("#pad-close").focus({ preventScroll: true });

        if (first && view === 1 && narrowDrawer.matches)
          q("#pad-close").focus({ preventScroll: true });
      })
      .catch((err) => notify(tr("couldNotOpenTheLibrary") + ". " + err));
  }
  let soundDB = null;
  function sounds() {
    return [
      { id: -1, name: tr("chime"), notes: [659, 988, 1318], duration: 0.65 },
      {
        id: -2,
        name: tr("padStart"),
        notes: [440, 554, 659, 880],
        duration: 0.72,
      },
      { id: -3, name: tr("pause"), notes: [698, 523, 392], duration: 0.62 },
      { id: -4, name: tr("signal"), notes: [932, 932], duration: 0.38 },
      {
        id: -5,
        name: tr("sdFanfare"),
        notes: [392, 523, 659, 784, 1046, 784, 1046],
        duration: 2.8,
      },
      { id: -6, name: tr("sdCoin"), notes: [988, 1318, 1976], duration: 0.7 },
      {
        id: -7,
        name: tr("sdVictory"),
        notes: [523, 659, 784, 1046, 1318],
        duration: 1.9,
      },
      {
        id: -8,
        name: tr("sdEcho"),
        notes: [784, 659, 523, 392, 330, 262],
        duration: 2.4,
      },
      {
        id: -9,
        name: tr("sdLaser"),
        notes: [1420, 1090, 776, 510, 330],
        duration: 1.1,
      },
    ];
  }
  function synth(clip) {
    const out = new Float32Array(Math.round(clip.duration * 48000));
    const step = Math.floor(out.length / clip.notes.length);
    for (let i = 0; i < out.length; i++) {
      const t = (i % step) / 48000,
        n = clip.notes[Math.floor(i / step)];
      if (!n) break;
      const env =
        Math.min(1, t * 180, (step - (i % step)) / 700) * Math.exp(-10 * t);
      out[i] =
        env *
        0.5 *
        (Math.sin(t * n * 2 * Math.PI) + 0.12 * Math.sin(t * n * 4 * Math.PI));
    }
    return out.buffer;
  }
  function sampleBank() {
    return (soundDB ??= new Promise((resolve, reject) => {
      const req = indexedDB.open("fadewire-sounds", 1);
      req.onupgradeneeded = () =>
        req.result.createObjectStore("pads", {
          keyPath: "id",
          autoIncrement: true,
        });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
  }
  async function padsTransaction(mode, fn) {
    const db = await sampleBank();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("pads", mode);
      const req = fn(tx.objectStore("pads"));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = () => reject(tx.error);
    });
  }
  async function importPad(file, importKey) {
    if (!file || file.size > 32 * 1024 * 1024)
      throw Error(tr("maximumFileSizeIs32Mb"));
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const clip = await ctx.decodeAudioData(await file.arrayBuffer());
    if (!clip.length || clip.duration > 60)
      throw Error(tr("maximumDurationIs60Seconds"));
    const mono = new Float32Array(clip.length);
    for (let c = 0; c < clip.numberOfChannels; c++) {
      const input = clip.getChannelData(c);
      for (let i = 0; i < mono.length; i++)
        mono[i] += input[i] / clip.numberOfChannels;
    }
    const name =
      file.displayName?.trim() ||
      file.name.replace(/\.[^.]+$/, "") ||
      file.name;
    const id = await padsTransaction("readwrite", (s) =>
      s.add({ name, duration: clip.duration, pcm: mono.buffer, importKey }),
    );
    return { id, name, duration: clip.duration, peaks: peaksOf(mono.buffer) };
  }
  const keys = {
    pauseBars: "M6 5h4v14H6zM14 5h4v14h-4z",
    star: "M12 2.8l2.86 5.79 6.4.94-4.63 4.5 1.09 6.38L12 17.4l-5.72 3 1.09-6.37-4.63-4.5 6.4-.94Z",
    folder:
      "M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18",
    recent: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18ZM12 7v5l4 2",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6",
    send: "M9 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1M16 4a3.6 3.6 0 0 1 0 7m2 3a5 5 0 0 1 4 5v1",
    both: "M3 15v-3a9 9 0 0 1 18 0v3M3 12h4v8H5a2 2 0 0 1-2-2ZM21 12h-4v8h2a2 2 0 0 0 2-2ZM10 14h4m-2-2v4",
    stop: "M5 5h14v14H5Z",
    create:
      "M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7ZM9 13h6m-3-3v6",

    trash: "M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7",
  };
  function ic(k, n = 16, filled = false) {
    return keys[k]
      ? `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${keys[k]}"/></svg>`
      : icon(k, n);
  }
  const categories = ["all", "fav", "recent"],
    labels = () => [tr("sdAll"), tr("sdFavorites"), tr("sdRecent")],
    glyphs = ["pads", "star", "recent"];
  const HTML = (a, b, c = "", d = "") =>
    `<button type="button" class="${c}" data-act="${a}" ${d}>${b}</button>`;
  const tag = (a, b, c, d) =>
    HTML(a, ic(b, 16), c, `title="${d}" aria-label="${d}"`);
  const q = (s) => root.querySelector(s);
  const sec = (n) => time(n) + " " + tr("s");
  const record = (id) => db.find((x) => x.id === id);
  const total = () => db.filter((x) => x.star).length;
  const folderName = () =>
    Number.isInteger(category) ? groups[category] : tr("sdFolders");
  const list = () =>
    (category === "recent"
      ? last.map(record).filter(Boolean)
      : db.filter((x) =>
          category === "fav"
            ? x.star
            : category === "all" || category === x.folder,
        )
    ).filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()));
  function wave(s, n = 40) {
    const bars = Array.from({ length: n }, (_, i) => {
      const t = i / n;
      const f = Number(s.peaks[Math.floor(t * s.peaks.length)]) || 0;
      const h = Math.min(28, Math.max(2, Math.round(28 * f)));
      return `<rect x="${i * 4}" y="${(30 - h) / 2}" rx="1.15" width="2.55" height="${h}"/>`;
    }).join("");
    return `<svg aria-hidden="true" class="sd-wave" viewBox="0 0 ${n * 4} 30" preserveAspectRatio="none" fill="currentColor">${bars}</svg>`;
  }
  function star(s) {
    return HTML(
      "star-" + s.id,
      ic("star", 16, s.star),
      "sd-star" + (s.star ? " gold" : ""),
      `aria-pressed="${s.star}" title="${s.star ? tr("sdRemoveFromFavorites") : tr("sdAddToFavorites")}"`,
    );
  }
  function tabs() {
    return `<div class="sd-tabs">${categories.map((x, i) => HTML("cat-" + x, labels()[i] + (i === 1 && total() ? " <b>" + total() + "</b>" : ""), category === x ? "picked" : "", `aria-pressed="${category === x}"`)).join("")}</div>`;
  }
  function search() {
    return `<label class="sd-search">${ic("search", 16)}<input placeholder="${tr("sdFindASound")}" aria-label="${tr("sdFindASound")}" value="${esc(query)}" maxlength="100"/>${query ? tag("clear", "close", "tiny", tr("sdClear")) : "<kbd>/</kbd>"}</label>`;
  }
  const folder = () =>
    HTML(
      "folders",
      ic("folder") + `<span>${esc(folderName())}</span>` + ic("down", 13),
      Number.isInteger(category) ? "sd-folder picked" : "sd-folder",
    );
  const logo = () => `<h2>${tr("sdTitle")}</h2>`;
  const add = () =>
    HTML(
      "import",
      tr("sdAdd") + ic("down", 13),
      "sd-add",
      'aria-haspopup="menu" aria-expanded="false"',
    );
  const close = () => tag("close", "close", "tiny", tr("sdCloseSoundboard"));
  const listen = () =>
    !list().length
      ? ""
      : HTML(
          "listen",
          ic("headphones", 16) + tr("sdListenToAll"),
          "listen",
          `title="${tr("sdPrivateHint")}"`,
        );
  function target(mask) {
    return tr(
      {
        [ME]: "sdOnlyMe",
        [CHAT]: "sdOnlyChat",
        [STREAM]: "sdOnlyStream",
        [ME | CHAT]: "sdMeChat",
        [ME | STREAM]: "sdMeStream",
        [CHAT | STREAM]: "sdChatStream",
        [ME | CHAT | STREAM]: "sdEveryone",
      }[mask],
    );
  }
  function time(n) {
    return localNumber(n, 1);
  }
  function gainBar(local) {
    const v = Math.round((local ? gain : remote) * 100);
    return `<label class="sd-gain">${ic(local ? "headphones" : "send", 15)}${view === 3 ? "" : local ? tr("forMe") : tr("sdOthers")}<input type="range" min="0" max="100" aria-label="${local ? tr("forMe") : tr("sdOthers")}" data-gain="${local ? "me" : "out"}" value="${v}" style="--v:${v}%"/><output>${v}%</output></label>`;
  }
  function busSwitches() {
    if (!db.length) return "";
    const buttons = ["sdMe", "sdChat", "sdStream"].map((key, index) => {
      const selected = !!(audience & (1 << index));
      return HTML(
        "bus-" + index,
        ic(selected ? "check" : ["headphones", "chat", "stream"][index], 16) +
          tr(key),
        selected ? "lit" : "",
        `aria-pressed="${selected}"`,
      );
    });
    return `<div class="sd-switches" role="group" aria-label="${tr("sdWhoHearsIt")}"><span>${tr("sdWhoHearsIt")}</span>${buttons.join("")}</div>`;
  }
  function player() {
    if (!db.length) return "";
    const s = record(current) || db[0];
    const mask = playing ? playingMask : audience;
    const label = playing && !paused ? tr("sdPause") : tr("sdPlay");
    const route =
      playing && mask !== audience ? `<small>${target(mask)}</small>` : "";
    const gains = `<div class="sd-gains">${mask & ME ? gainBar(true) : ""}${mask & (CHAT | STREAM) ? gainBar(false) : ""}</div>`;
    return `<div class="sd-player ${playing ? "" : "idle"}" style="--tone:var(--pad${s.tone})">
 ${HTML("transport", ic(playing && !paused ? "pauseBars" : "play", 19, playing && !paused), "sd-start", `aria-label="${label} ${esc(s.name)}, ${target(mask)}"`)}
 <div class="sd-track"><strong title="${esc(s.name)}">${esc(s.name)}</strong>${route}</div>
 ${
   playing
     ? `<div class="sd-timeline"><div class="sd-progress">${wave(s, view === 1 ? 52 : 85)}<i>${wave(s, view === 1 ? 52 : 85)}</i></div><div class="sd-time"><span>${time(elapsed)}</span> / ${sec(s.len)}</div></div>
 ${HTML("stop", ic("stop", 12, true) + tr("sdStop") + " <kbd>Esc</kbd>", "stopall", 'id="pad-stop"')}`
     : ""
 }
 ${gains}</div>`;
  }
  function playAttrs(s, hot) {
    const action = hot ? tr("sdStop") : tr("sdPlay");
    const label = `${action} ${esc(s.name)}, ${target(hot ? playingMask : audience)}`;
    return `data-sound="${s.id}" title="${label}. ${tr("sdPreviewShortcut")}" aria-label="${label}"`;
  }
  function tile(s, i) {
    const hot = playing && s.id === current;
    return `<div class="sd-pad ${hot ? "selected" : ""}" data-id="${s.id}" style="--tone:var(--pad${s.tone})">
 ${HTML("sound-" + s.id, `<div class="sd-padtop"><kbd>${i + 1}</kbd>${hot ? ic("stop", 14, true) : ""}</div>${wave(s, view === 1 ? 30 : 37)}<span class="sd-padname">${esc(s.name)}</span><small>${sec(s.len)}</small>`, "sd-trigger", playAttrs(s, hot))}
 ${star(s)}${tag("move-" + s.id, "dots", "sd-more", tr("sdManageClip"))}</div>`;
  }
  function row(s) {
    const hot = playing && s.id === current;
    const folder =
      s.folder && category !== s.folder
        ? `<small>${esc(groups[s.folder])}</small>`
        : "";
    return `<div class="sd-row ${hot ? "selected" : ""}" data-id="${s.id}" style="--tone:var(--pad${s.tone})">
 ${HTML("sound-" + s.id, ic(hot ? "stop" : "play", 17, hot), "sd-send", playAttrs(s, hot))}
 <div class="sd-name"><span title="${esc(s.name)}">${esc(s.name)}</span>${folder}</div>
 ${wave(s, 39)}<time>${sec(s.len)}</time>${star(s)}
 ${tag("move-" + s.id, "dots", "sd-more", tr("sdManageClip"))}</div>`;
  }
  const compactLibrary = matchMedia("(max-width: 870px)");
  compactLibrary.addEventListener("change", () => {
    if (root.isConnected && view === 2) draw(true);
  });
  function sidebar() {
    if (compactLibrary.matches)
      return `<div class="sd-library-tabs">${tabs()}${folder()}</div>`;
    return `<aside class="sd-side">${categories.map((x, i) => HTML("cat-" + x, ic(glyphs[i], 17, i === 1 && category === "fav") + (i ? labels()[i] : tr("sdAllSounds")) + `<b>${[db.length, total(), last.length][i]}</b>`, category === x ? "picked" : "")).join("")}
 <div class="sd-foldtitle">${tr("sdFolders")} ${typeof category === "number" && category > 0 ? tag("manage", "dots", "tiny", tr("sdFolders")) : ""}${tag("new", "create", "tiny", tr("sdCreateFolder"))}</div>
 ${groups.map((g, i) => HTML("group-" + i, ic("folder", 16) + `<span>${esc(g)}</span><b>${db.filter((x) => x.folder === i).length}</b>`, category === i ? "picked" : "")).join("")}</aside>`;
  }
  function pageSize() {
    return view === 3
      ? Math.max(2, Math.min(8, Math.floor((root.clientWidth - 80) / 137)))
      : 9;
  }
  new ResizeObserver(() => {
    if (
      padsOpen &&
      view === 3 &&
      root.isConnected &&
      q(".sd-grid") &&
      Number(root.style.getPropertyValue("--columns")) !== pageSize()
    )
      draw(true);
  }).observe(root);
  function pageControl(count) {
    const label = tr("sdPageLabel");
    const pages = Array.from({ length: count }, (_, i) =>
      tr("sdPage")
        .replace("{0}", i + 1)
        .replace("{1}", count),
    );
    if (view === 1 && count <= 5)
      return `<nav class="sd-pager" aria-label="${label}">${pages
        .map((title, i) =>
          HTML(
            "page-" + i,
            i + 1,
            "",
            `aria-label="${label} ${title}" ${page === i ? 'aria-current="page"' : ""}`,
          ),
        )
        .join("")}</nav>`;
    return `<div class="sd-pager"><select class="picker" aria-label="${label}">${pickerOptions(options(pages, page))}</select></div>`;
  }
  function changePage(next) {
    const count = Math.ceil(list().length / pageSize());
    if (view === 2 || count < 2) return;
    page = (next + count) % count;
    draw();
    q('.sd-pager :is([aria-current="page"],select)')?.focus({
      preventScroll: true,
    });
  }
  function listBody() {
    const data = list(),
      per = pageSize();
    root.style.setProperty("--columns", per);
    const many = Math.max(1, Math.ceil(data.length / per));
    page = Math.min(page, many - 1);
    const part = view === 2 ? data : data.slice(page * per, (page + 1) * per);
    const pager = many > 1 && view !== 2 ? pageControl(many) : "";
    const body =
      part.map(view === 2 ? row : tile).join("") ||
      `<div class="sd-empty">${tr("sdEmpty")}${!db.length && removed.size ? HTML("restore", tr("sdRestore"), "listen") : ""}</div>`;
    if (view === 2)
      return `<div class="sd-table"><div class="sd-list">${body}</div></div>`;
    const grid = `<div class="sd-grid">${body}</div>`;
    if (view === 1)
      return `<div class="sd-content">${grid}</div><div class="sd-foot">${listen()}${pager}</div>`;
    return grid + pager;
  }
  function refreshPlayback() {
    const bar = q(".sd-player");
    if (bar) bar.outerHTML = player();
    const previous = q(".selected[data-id]");
    if (!previous) return;
    const s = record(Number(previous.dataset.id));
    if (s) {
      const index = [...previous.parentElement.children].indexOf(previous);
      previous.outerHTML = view === 2 ? row(s) : tile(s, index);
    }
  }
  function draw(keep = false) {
    cancelDrag();
    if (!root.isConnected) return;
    const gridScroll = q(".sd-grid")?.scrollLeft || 0;
    const wallScroll = q(".sd-grid")?.scrollTop || 0;
    const sideScroll = q(".sd-side")?.scrollLeft || 0;
    closeMenu();
    const focus = keep && q(".sd-search input") === document.activeElement;
    const focusedAction =
      keep &&
      root.contains(document.activeElement) &&
      document.activeElement.dataset.act;
    const pos = q(".sd-list")?.scrollTop || 0;
    root.dataset.kind = view;
    if (view === 1) {
      root.innerHTML = `<div class="sd-head">${logo()}${add()}${close()}</div>
 <div class="sd-tools">${search()}${folder()}</div>
 ${tabs()}${busSwitches()}
 ${listBody()}${player()}`;
    } else if (view === 2) {
      root.innerHTML = `<div class="sd-head">${logo()}${search()}${add()}${close()}</div>
 <div class="sd-main">${sidebar()}<div class="sd-library"><div class="sd-listhead">${busSwitches()}${listen()}</div>${listBody()}</div></div>${player()}`;
    } else {
      root.innerHTML = `<div class="sd-head">${logo()}${tabs()}${folder()}${search()}${add()}${close()}</div>
 <div class="sd-deck">${busSwitches()}${listen()}</div>
 <div class="sd-content">${listBody()}</div>${player()}`;
    }
    if (focus) {
      const field = q(".sd-search input");
      field.focus();
      field.setSelectionRange(query.length, query.length);
    }
    if (focusedAction)
      q(`[data-act="${focusedAction}"]`)?.focus({ preventScroll: true });
    if (keep && q(".sd-list")) q(".sd-list").scrollTop = pos;
    if (keep && q(".sd-content")) {
      q(".sd-grid").scrollLeft = gridScroll;
      q(".sd-grid").scrollTop = wallScroll;
    }
    if (q(".sd-side")) q(".sd-side").scrollLeft = sideScroll;
    q('[data-act="close"]').id = "pad-close";
    q('[data-act="import"]').id = "pad-add";
    if (!db.length) return;
    if (!record(current)) current = db[0].id;
    if (!playing) return;
    const bar = q(".sd-progress");
    mixerMotion.playing(token);
    bar.style.setProperty(
      "--pos",
      (elapsed / (record(current) || db[0]).len) * 100 + "%",
    );
  }

  function moveSound(id, index) {
    const clip = record(id);
    if (!clip || !groups[index]) return;
    if (clip.folder !== index) {
      const previous = clip.folder;
      clip.folder = index;
      if (!saveBank()) {
        clip.folder = previous;
        return;
      }
    }
    draw(true);
    toast(tr("sdFolder") + " " + groups[index]);
  }

  // Capture on the original control so a short click still plays normally.
  // After the threshold, the release belongs to the drag, even on cancellation.
  let drag = null,
    blockClick = false;
  root.addEventListener("pointerdown", (e) => {
    const source = e.target.closest("[data-id]");
    if (
      !source ||
      drag ||
      !e.isPrimary ||
      e.button !== 0 ||
      e.target.closest(".sd-star,.sd-more")
    )
      return;
    const handle = e.target.closest("button") || source;
    handle.setPointerCapture(e.pointerId);
    drag = {
      source,
      handle,
      pointer: e.pointerId,
      id: Number(source.dataset.id),
      x: e.clientX,
      y: e.clientY,
    };
  });
  document.addEventListener(
    "click",
    (e) => {
      if (!blockClick || !e.detail) return;
      blockClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    () => {
      blockClick = false;
    },
    true,
  );
  function beginDrag(d) {
    blockClick = true;
    closeMenu();
    d.source.classList.add("sd-lifted");
    root.classList.add("sd-dragging");
    d.ghost = document.createElement("div");
    d.ghost.className = "sd-ghost";
    d.ghost.setAttribute("aria-hidden", "true");
    d.ghost.innerHTML =
      ic("aux", 17) + "<span>" + esc(record(d.id).name) + "</span>";
    d.ghost.style.setProperty(
      "--tone",
      d.source.style.getPropertyValue("--tone"),
    );
    document.body.append(d.ghost);
    if (groups.length === 1) {
      toast(tr("sdNewFirst"));
      return;
    }
    if (view === 2 && !compactLibrary.matches) {
      d.rack = q(".sd-side");
      // In compact windows the folder list follows the collection tabs.
      if (d.rack.scrollWidth > d.rack.clientWidth)
        d.rack
          .querySelector('[data-act="group-0"]')
          ?.scrollIntoView({ block: "nearest", inline: "start" });
    } else {
      const tray = document.createElement("div");
      tray.className = "sd-droptray";
      tray.innerHTML = `<strong>${tr("sdDropHere")}</strong><div>${groups.map((g, i) => HTML("group-" + i, ic("folder") + `<span>${esc(g)}</span>`)).join("")}</div>`;
      root.append(tray);
      const r = root.getBoundingClientRect();
      // Keep the drop area over the toolbar and away from the original pad.
      tray.style.top = root.scrollTop + (view === 1 ? 52 : 5) + "px";
      tray.style.maxHeight =
        Math.min(r.height - 63, view === 1 ? 170 : 98) + "px";
      d.tray = tray;
      d.rack = tray.lastElementChild;
    }
    d.rack
      .querySelector(`[data-act="group-${record(d.id).folder}"]`)
      ?.classList.add("sd-origin");
  }
  function dragTarget(d) {
    const target = document
      .elementFromPoint(d.x, d.y)
      ?.closest('[data-act^="group-"]');
    return target && d.rack?.contains(target) ? target : null;
  }
  function hoverFolder(d) {
    cancelAnimationFrame(d.frame);
    if (d !== drag || !d.rack) return;
    const target = dragTarget(d);
    if (target !== d.target) {
      d.target?.classList.remove("sd-hover");
      d.target = target;
      target?.classList.add("sd-hover");
    }
    const r = d.rack.getBoundingClientRect();
    if (d.x < r.left || d.x > r.right || d.y < r.top || d.y > r.bottom) return;
    const horizontal = d.rack.scrollWidth > d.rack.clientWidth;
    const offset = horizontal ? d.x - r.left : d.y - r.top;
    const size = horizontal ? r.width : r.height;
    const speed = offset < 16 ? -6 : offset > size - 16 ? 6 : 0;
    const axis = horizontal ? "scrollLeft" : "scrollTop";
    const before = d.rack[axis];
    if (speed) d.rack[axis] += speed;
    if (before !== d.rack[axis])
      d.frame = requestAnimationFrame(() => hoverFolder(d));
  }
  root.addEventListener("pointermove", (e) => {
    const d = drag;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      beginDrag(d);
    }
    d.x = e.clientX;
    d.y = e.clientY;
    const left =
      d.x + 12 + d.ghost.offsetWidth < innerWidth
        ? d.x + 12
        : d.x - d.ghost.offsetWidth - 12;
    d.ghost.style.transform = `translate3d(${left}px,${Math.min(d.y + 10, innerHeight - 42)}px,0)`;
    hoverFolder(d);
  });
  function cancelDrag() {
    const d = drag;
    if (!d) return;
    drag = null;
    cancelAnimationFrame(d.frame);
    d.ghost?.remove();
    d.tray?.remove();
    d.target?.classList.remove("sd-hover");
    q(".sd-origin")?.classList.remove("sd-origin");
    d.source.classList.remove("sd-lifted");
    root.classList.remove("sd-dragging");
    if (d.handle.hasPointerCapture(d.pointer))
      d.handle.releasePointerCapture(d.pointer);
  }
  root.addEventListener("pointerup", (e) => {
    const d = drag;
    if (!d || d.pointer !== e.pointerId) return;
    d.x = e.clientX;
    d.y = e.clientY;
    const destination = d.ghost && dragTarget(d);
    cancelDrag();
    if (destination) moveSound(d.id, Number(destination.dataset.act.slice(6)));
  });
  for (const name of ["pointercancel", "lostpointercapture"])
    root.addEventListener(name, (e) => {
      if (drag?.pointer === e.pointerId) cancelDrag();
    });
  window.addEventListener("blur", cancelDrag);
  window.addEventListener("resize", cancelDrag);

  let opener = null;
  function closeMenu(restoreFocus = false) {
    menu?.remove();
    menu = null;
    if (opener?.hasAttribute("aria-expanded"))
      opener.setAttribute("aria-expanded", "false");
    if (restoreFocus) opener?.focus({ preventScroll: true });
    opener = null;
  }
  function chooseCat(c) {
    page = 0;
    query = "";
    category = c;
    draw();
  }
  function showMenu(button, content) {
    closeMenu();
    opener = button;
    menu = document.createElement("div");
    menu.className = "sd-menu";
    menu.innerHTML = content;
    root.append(menu);
    const r = button.getBoundingClientRect();
    function place() {
      const box = root.getBoundingClientRect();
      menu.style.maxHeight = Math.min(300, box.height - 16) + "px";
      menu.style.position = "absolute";
      menu.style.left =
        Math.max(
          6,
          Math.min(
            box.width - menu.offsetWidth - 9,
            r.right - menu.offsetWidth - box.left,
          ),
        ) + "px";
      menu.style.top =
        clamp(
          (r.bottom + menu.offsetHeight + 10 > box.bottom
            ? r.top - menu.offsetHeight - 6
            : r.bottom + 5) - box.top,
          5,
          box.height - menu.offsetHeight - 5,
        ) +
        root.scrollTop +
        "px";
    }
    place();
    return place;
  }
  function importMenu(button) {
    if (menu && opener === button) return closeMenu(true);
    showMenu(
      button,
      ["files", "list", "uwupad"]
        .map((kind, i) =>
          HTML(
            "import-" + kind,
            tr(["sdImportFiles", "sdImportList", "sdImportUwu"][i]),
            "",
            'role="menuitem"',
          ),
        )
        .join(""),
    );
    button.setAttribute("aria-expanded", "true");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-labelledby", "pad-add");
    const items = [...menu.querySelectorAll("button")];
    items.forEach((item) => (item.tabIndex = -1));
    items[0].focus({ preventScroll: true });
    menu.onkeydown = (ev) => {
      const current = items.indexOf(document.activeElement);
      const next = {
        ArrowDown: current + 1,
        ArrowUp: current - 1,
        Home: 0,
        End: items.length - 1,
      }[ev.key];
      if (ev.key === "Tab") return closeMenu(true);
      if (next === undefined) return;
      ev.preventDefault();
      items[(next + items.length) % items.length].focus({
        preventScroll: true,
      });
    };
  }
  function folderMenu(button, moveId) {
    const move = Number.isInteger(moveId);
    // Keep one-off routes available without changing the persistent switches.
    const remoteMask = audience & (CHAT | STREAM) || CHAT;
    const direct = move
      ? [ME, ME | remoteMask, remoteMask]
          .map((mask, i) =>
            HTML(
              "once-" + moveId + "-" + mask,
              ic(["headphones", "both", "send"][i]) + target(mask),
              "",
              `title="${tr("sdPlay")} ${target(mask)}"`,
            ),
          )
          .join("")
      : "";
    const place = showMenu(
      button,
      direct +
        `<b>${move ? tr("sdMoveToFolder") : tr("sdFolders")}</b>` +
        groups
          .map((g, i) =>
            HTML(
              "group-" + i,
              ic("folder") +
                `<span>${esc(g)}</span>` +
                ((move ? record(moveId)?.folder : category) === i
                  ? ic("check")
                  : ""),
            ),
          )
          .join("") +
        HTML("new", ic("create") + tr("sdNewFolder"), "make"),
    );
    function set(i) {
      if (move) {
        moveSound(moveId, i);
      } else chooseCat(i);
    }
    if (move)
      menu.insertAdjacentHTML(
        "beforeend",
        HTML("delete", ic("trash") + tr("deleteSound"), "danger"),
      );
    if (!move && Number.isInteger(category) && category > 0)
      menu.insertAdjacentHTML(
        "beforeend",
        HTML("remove", ic("trash") + tr("sdDeleteFolder"), "danger"),
      );
    place();
    menu.onclick = async (e) => {
      e.stopPropagation();
      const a = e.target.closest("button")?.dataset.act;
      if (!a) return;
      if (a.startsWith("once-")) {
        closeMenu(true);
        return trigger(moveId, Number(a.split("-").at(-1)));
      }
      if (a === "new") {
        form();
        return;
      }
      if (a === "delete" || a === "remove") {
        const item = e.target.closest("button");
        if (!item.dataset.confirm) {
          item.textContent = tr("deleteQuestion");
          item.dataset.confirm = "yes";
          return;
        }
        if (a === "delete") {
          if (loading || current === moveId || queue.includes(moveId))
            stop(false);
          item.disabled = true;
          try {
            if (moveId < 0) {
              localStorage.setItem(
                removedKey,
                JSON.stringify([...removed, moveId]),
              );
              removed.add(moveId);
            } else await padsTransaction("readwrite", (s) => s.delete(moveId));
          } catch (err) {
            reportError(err);
            return;
          }
          db = db.filter((s) => s.id !== moveId);
          last = last.filter((id) => id !== moveId);
          if (current === moveId) current = db[0]?.id ?? null;
        } else {
          const index = category;
          groups.splice(index, 1);
          for (const s of db) {
            if (s.folder === index) s.folder = 0;
            else if (s.folder > index) s.folder--;
          }
          category = "all";
        }
        saveBank();
        draw();
        return;
      }
      set(+a.split("-")[1]);
    };
    function form() {
      menu.innerHTML = `<b>${tr("sdNewFolder")}</b><input type="text" maxlength="28" placeholder="${tr("sdFolderName")}"/>${HTML("createFolder", tr("sdCreate"), "sd-add")}`;
      const field = menu.querySelector("input");
      place();
      field.focus();
      function create() {
        let title = field.value.trim();
        if (!title) return;
        if (groups.includes(title)) {
          toast(tr("sdFolderAlreadyExists"));
          return;
        }
        groups.push(title);
        saveBank();
        set(groups.length - 1);
      }
      menu.onclick = (e) => {
        e.stopPropagation();
        if (e.target.closest("button")) create();
      };
      field.onkeydown = (e) => {
        if (e.key === "Enter") create();
      };
    }
    if (button.dataset.act === "new") form();
    else menu.querySelector("button")?.focus({ preventScroll: true });
  }
  root.addEventListener("contextmenu", (e) => {
    const item = e.target.closest("[data-id]");
    if (!item || drag) return;
    e.preventDefault();
    folderMenu(item.querySelector(".sd-more"), Number(item.dataset.id));
  });
  let toastId;
  function toast(text) {
    const note = q(".sd-toast") || document.createElement("span");
    note.className = "sd-toast";
    note.setAttribute("role", "status");
    note.textContent = text;
    root.append(note);
    clearTimeout(toastId);
    toastId = setTimeout(() => note.remove(), 2200);
  }
  function trigger(id, mask) {
    if (playing && current === id && mask === playingMask) stop();
    else start(id, mask);
  }
  function playSelection(id, privateOnly) {
    // A tile displaying Stop must never begin a broadcast on this click.
    if (!privateOnly && playing && current === id) return stop();
    return trigger(id, privateOnly ? ME : audience);
  }
  root.addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button || !button.dataset.act) return;
    const [, action, v] =
      button.dataset.act.match(/^([a-z]+)(?:-(-?\d+|[a-z]+))?$/) || [];
    if (action === "restore") return restoreDefaults();
    if (action === "folders") return folderMenu(button);
    if (action === "new") return folderMenu(button);
    if (action === "move") return folderMenu(button, +v);
    if (action === "manage") return folderMenu(button);
    if (action === "group") return chooseCat(+v);
    if (action === "cat") return chooseCat(v);
    if (action === "sound") return playSelection(+v, e.shiftKey);
    if (action === "close") return togglePads();
    if (action === "transport") {
      if (!playing) return start(current, e.shiftKey ? ME : audience);
      paused = !paused;
      adjust();
      return draw(true);
    }
    if (action === "bus") {
      const next = audience ^ (1 << Number(v));
      if (!next) return toast(tr("sdSelectAtLeastOneListener"));
      stop(false);
      audience = next;
      return draw(true);
    }
    if (action === "stop") return stop();
    if (action === "listen") {
      const queue = list().map((x) => x.id);
      if (!queue.length) return toast(tr("sdChooseACollectionWithSounds"));
      return start(queue.shift(), ME, queue);
    }
    if (action === "star") {
      record(+v).star = !record(+v).star;
      saveBank();
      draw(true);
      return;
    }
    if (action === "clear") {
      query = "";
      page = 0;
      draw();
      q(".sd-search input").focus();
      return;
    }
    if (action === "import") {
      if (!v) return importMenu(button);
      closeMenu(true);
      if (v === "files") return file.click();
      if (v === "list") return window.padImport?.list();
      if (v === "uwupad") return window.padImport?.uwupad();
    }
    if (action === "page") changePage(+v);
  });
  root.addEventListener("input", (e) => {
    const a = e.target;
    if (a.matches(".sd-search input")) {
      query = a.value;
      page = 0;
      draw(true);
      return;
    }
    if (a.dataset.gain) {
      if (a.dataset.gain === "me") {
        gain = a.value / 100;
      } else remote = a.value / 100;
      adjust();
      a.style.setProperty("--v", a.value + "%");
      a.nextElementSibling.textContent = a.value + "%";
    }
  });
  root.addEventListener("change", (e) => {
    if (e.target.matches(".sd-pager select")) changePage(+e.target.value);
    if (e.target.dataset.gain) saveBank();
  });
  // External imports share the local decoder, duration cap and data store.
  // Reserve each source key while the asynchronous decoder is in flight.
  const importing = new Set();
  const knownSource = (key) =>
    !!key && (importing.has(key) || db.some((s) => s.importKey === key));
  async function hasImportKey(key) {
    await ensureBank();
    return knownSource(key);
  }
  async function importFiles(files) {
    await ensureBank();
    let folderIndex =
      root.isConnected && Number.isInteger(category) ? category : 0;
    const destination = groups[folderIndex];
    const errors = [];
    let count = 0,
      skipped = 0;
    for (const f of files) {
      const key = f.importKey;
      if (knownSource(key)) {
        skipped++;
        continue;
      }
      if (key) importing.add(key);
      try {
        if (key && (typeof key !== "string" || key.length > 160))
          throw Error(tr("err_invalidClip"));
        const folder = f.folderName?.trim().slice(0, 28) || destination;
        const item = await importPad(f, key);
        folderIndex = folder ? groups.indexOf(folder) : 0;
        if (folderIndex < 0)
          folderIndex = f.folderName ? groups.push(folder) - 1 : 0;
        addRecord(item.id, item.name, item.duration, item.peaks, {
          folder: folderIndex,
          importKey: key,
        });
        count++;
      } catch (e) {
        errors.push(f.name + " " + e.message);
      } finally {
        if (key) importing.delete(key);
      }
    }
    if (count) {
      saveBank();
      category = folderIndex;
      query = "";
      page = Math.max(0, Math.floor((list().length - 1) / pageSize()));
      draw();
      if (q(".sd-list")) q(".sd-list").scrollTop = q(".sd-list").scrollHeight;
    }
    return { count, errors, skipped };
  }
  file.onchange = async () => {
    const files = [...file.files];
    file.value = "";
    if (!files.length) return;
    try {
      const { count, errors } = await importFiles(files);
      if (errors.length) reportError(errors.at(-1));
      else if (count && root.isConnected) toast(tr("sdAdded") + " " + count);
    } catch (error) {
      reportError(error);
    }
  };
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (menu && !menu.contains(e.target) && !e.target.closest("#pad-add"))
        closeMenu();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (
        !padsOpen ||
        !root.isConnected ||
        $("dialog[open]:not(#sound-library)") ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.repeat
      )
        return;
      if (e.target.matches(".sd-pager select")) return;
      if (drag) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          cancelDrag();
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (menu) closeMenu(true);
        else if (playing || loading) stop();
        else if (query) {
          query = "";
          draw();
        } else closeDrawer();
        return;
      }
      if (e.target.matches("input,select,textarea") || menu) return;
      if (q(".sd-pager") && (e.key === "PageDown" || e.key === "PageUp")) {
        e.preventDefault();
        changePage(page + (e.key === "PageDown" ? 1 : -1));
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        q(".sd-search input").focus();
        return;
      }
      const key =
        e.shiftKey && /^Digit[1-9]$/.test(e.code) ? e.code.slice(-1) : e.key;
      if (/^[1-9]$/.test(key)) {
        const pad = list()[page * pageSize() + Number(key) - 1];
        if (pad && Number(key) <= pageSize()) playSelection(pad.id, e.shiftKey);
      }
    },
    true,
  );

  return {
    mount,
    hasImportKey,
    importFiles,
    hide,
    status,
    reset,
    settings,
    bindSettings,
    get layout() {
      return layout;
    },
    get generation() {
      return token;
    },
  };
})();
