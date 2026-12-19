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
    return `<div class="app-layout sd-setting"><div id="sd-label">${tr("sdTitle")}</div>
 <div class="app-options" role="radiogroup" aria-labelledby="sd-label" aria-describedby="sd-hint">${layouts
   .map(
     (key, i) => `<label>
 <input type="radio" name="sound-layout" value="${key}" ${layout === key ? "checked" : ""}>
 <svg class="app-sample" viewBox="0 0 124 51" aria-hidden="true">${previews[i]}</svg><span>${names[i]}</span></label>`,
   )
   .join("")}</div>
 <p id="sd-hint" class="hint" aria-live="polite">${hint()}</p></div>`;
  }
  function hint() {
    return [tr("sdSideHint"), tr("sdLibHint"), tr("sdDeckHint")][
      layouts.indexOf(layout)
    ];
  }
  function bindSettings() {
    for (const input of $$("input[name=sound-layout]"))
      input.onchange = () => {
        if (!input.checked) return;
        if (padsOpen) closeDrawer();
        layout = input.value;
        storePreference("soundboardLayout", layout);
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
    mode = 0,
    chat = true,
    stream = false,
    query = "",
    current = -1,
    playing = false,
    paused = false,
    playingMode = 0,
    queue = [],
    gain = 0.48,
    remote = 0.75,
    elapsed = 0,
    page = 0,
    menu = null,
    token = 0,
    loading = false;
  const metaKey = "fadewire.padLibrary";
  function saveBank() {
    const clips = db.map(({ id, star, folder, peaks, name, len }) => ({
      id,
      star,
      folder,
      ...(id > 0 ? { name, len, peaks } : {}),
    }));
    try {
      localStorage.setItem(
        metaKey,
        JSON.stringify({ clips, groups, last, gain, remote }),
      );
    } catch {
      notify(tr("couldNotSaveYourProfileCheck"));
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
      tone: db.length % 8,
      folder: groups[old?.folder] ? old.folder : 0,
      star: !!old?.star,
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
      addRecord(s.id, s.name, s.duration, peaksOf(synth(s)), cached.get(s.id));
    const ids = await padsTransaction("readonly", (s) => s.getAllKeys());
    for (const id of ids) {
      const old = cached.get(id);
      if (old?.peaks?.length && old.name && old.len)
        addRecord(id, old.name, old.len, old.peaks, old);
      else {
        const row = await padsTransaction("readonly", (s) => s.get(id));
        if (row) addRecord(id, row.name, row.duration, peaksOf(row.pcm), old);
      }
    }
    last = (Array.isArray(data.last) ? data.last : [])
      .filter((id) => record(id))
      .slice(0, 30);
    saveBank();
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
  async function start(id, m, next = []) {
    const s = record(id);
    if (!s) return;
    stop(false);
    const serial = token;
    // A playlist always calls start with m=0. Never infer recipients from the open tab.
    const mask =
      (m === 2 ? 0 : 1) |
      (m !== 0 && chat ? 2 : 0) |
      (m !== 0 && stream ? 4 : 0);
    if (!running || busy) return reportError(tr("err_startMixer"));
    if (mask & 4 && !streaming()) return reportError(tr("sdNeedStream"));
    if (mask & 6 && !activeGraph?.microphone)
      return reportError(tr("chooseAPhysicalMicrophoneAndStart"));
    if (mask & 6 && mix().mic_off)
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
      playingMode = m;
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
        start(first, 0, rest);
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
      mode = 0;
      chat = true;
      stream = false;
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
    if (!ready)
      ready = loadBank().catch((err) => {
        ready = null;
        notify(tr("couldNotOpenTheLibrary") + err);
      });
    ready.then(() => {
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
    });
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
  async function importPad(file) {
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
    const name = file.name.replace(/\.[^.]+$/, "") || file.name;
    const id = await padsTransaction("readwrite", (s) =>
      s.add({ name, duration: clip.duration, pcm: mono.buffer }),
    );
    return { id, name, duration: clip.duration, peaks: peaksOf(mono.buffer) };
  }
  const keys = {
    pauseBars: "M6 5h4v14H6zM14 5h4v14h-4z",
    star: "M12 2.8l2.86 5.79 6.4.94-4.63 4.5 1.09 6.38L12 17.4l-5.72 3 1.09-6.37-4.63-4.5 6.4-.94Z",
    folder:
      "M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 3h18",
    recent: "M3 5v5h5m-5 0a9 9 0 1 1 .8 6M12 7v5l3 2",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6",
    send: "M21 3 9.4 14.6M21 3l-7.5 18-4.1-6.4L3 10.5Z",
    both: "M3 15v-3a8 8 0 0 1 15-4M3 13h4v7H5a2 2 0 0 1-2-2ZM21 10l-3.7 11-2.1-4.8-4.8-2.1ZM15 16l6-6",
    next: "M9 5l7 7-7 7",
    prev: "m15 5-7 7 7 7",
    stop: "M5 5h14v14H5Z",
    create:
      "M3 7V5a1 1 0 0 1 1-1h5l2 3h9a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7ZM9 13h6m-3-3v6",
    playlist: "M3 5h14M3 11h9M3 17h7m5-8 7 5-7 5Z",
    trash: "M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15M10 10v7m4-7v7",
  };
  function ic(k, n = 16, filled = false) {
    return keys[k]
      ? `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${keys[k]}"/></svg>`
      : icon(k, n);
  }
  const types = () => [tr("sdOnlyMe"), tr("sdMeOthers"), tr("sdOthersOnly")],
    symbols = ["headphones", "both", "send"],
    categories = ["all", "fav", "recent"],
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
  function modeBar() {
    return `<div class="sd-modes">${types()
      .map((t, i) =>
        HTML(
          "mode-" + i,
          ic(symbols[i], 16) + t,
          mode === i ? "on" : "",
          `aria-pressed="${mode === i}"`,
        ),
      )
      .join("")}</div>`;
  }
  function recipients() {
    return `<div class="sd-rec" ${view === 1 && mode === 0 ? "inert" : ""}><span>${tr("sdSendTo")}</span>${HTML("chat", ic("chat", 15) + tr("sdChat"), chat ? "lit" : "", `aria-pressed="${chat}"`)}${HTML("stream", ic("stream", 16) + tr("sdStream"), stream ? "lit" : "", `aria-pressed="${stream}"`)}</div>`;
  }
  function tabs() {
    return `<div class="sd-tabs">${categories.map((x, i) => HTML("cat-" + x, ic(glyphs[i], 15, category === "fav" && i === 1) + labels()[i] + (i === 1 ? " <b>" + total() + "</b>" : ""), category === x ? "picked" : "")).join("")}</div>`;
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
  const logo = () => `<h2>${ic("pads", 20)}${tr("sdTitle")}</h2>`;
  const add = () => HTML("import", ic("plus") + tr("sdAdd"), "sd-add");
  const close = () => tag("close", "close", "tiny", tr("sdCloseSoundboard"));
  const listen = () =>
    HTML(
      "listen",
      ic(view === 1 ? "playlist" : "headphones", 17) + tr("sdListenToAll"),
      "listen",
      `title="${tr("sdPrivateHint")}"`,
    );
  const caption = () =>
    Number.isInteger(category)
      ? esc(folderName())
      : [tr("sdAllSounds"), tr("sdFavorites"), tr("sdRecent")][
          categories.indexOf(category)
        ];
  const target = (m) =>
    m === 0
      ? tr("sdOnlyMe")
      : [
          m === 1 ? tr("sdMe") : "",
          chat ? tr("sdChat") : "",
          stream ? tr("sdStream") : "",
        ]
          .filter(Boolean)
          .join(" + ");
  function time(n) {
    return localNumber(n, 1);
  }
  function gainBar(local) {
    const v = Math.round((local ? gain : remote) * 100);
    return `<label class="sd-gain">${ic(local ? "headphones" : "send", 15)}${view === 3 ? "" : local ? tr("forMe") : tr("sdOthers")}<input type="range" min="0" max="100" aria-label="${local ? tr("forMe") : tr("sdOthers")}" data-gain="${local ? "me" : "out"}" value="${v}" style="--v:${v}%"/><output>${v}%</output></label>`;
  }
  function busSwitches() {
    const out = [mode !== 2, mode !== 0 && chat, mode !== 0 && stream];
    return `<div class="sd-switches"><span>${tr("sdWhoHearsIt")}</span>${[tr("sdMe"), tr("sdChat"), tr("sdStream")].map((t, i) => HTML("bus-" + i, ic(["headphones", "chat", "stream"][i], 17) + t + (out[i] ? ic("check", 13) : ""), out[i] ? "lit" : "", `aria-pressed="${out[i]}"`)).join("")}<span class="sd-caption">${types()[mode]}</span></div>`;
  }
  function player() {
    const s = record(current) || db[0],
      m = playing ? playingMode : view === 2 ? 0 : mode;
    return `<div class="sd-player" style="--tone:var(--pad${s.tone})">
 ${HTML("transport", ic(playing && !paused ? "pauseBars" : "play", 19, playing && !paused), "sd-start", `aria-label="${playing && !paused ? tr("sdPause") : tr("sdPlay")}"`)}
 <div class="sd-track"><strong>${esc(s.name)}</strong><small>${ic(symbols[m], 14)}${target(m)}</small></div>
 <div class="sd-timeline"><div class="sd-progress">${wave(s, view === 1 ? 52 : 85)}<i>${wave(s, view === 1 ? 52 : 85)}</i></div><div class="sd-time"><span>${time(elapsed)}</span> / ${sec(s.len)}</div></div>
 ${HTML("stop", ic("stop", 12, true) + tr("sdStop") + " <kbd>Esc</kbd>", "stopall")}
 <div class="sd-gains">${gainBar(true)}${gainBar(false)}</div></div>`;
  }
  function tile(s, i) {
    const hot = playing && s.id === current,
      chosen = s.id === current;
    return `<div class="sd-pad ${chosen ? "selected" : ""}" data-id="${s.id}" style="--tone:var(--pad${s.tone})">
 ${HTML("sound-" + s.id, `<div class="sd-padtop"><kbd>${i + 1}</kbd>${ic(hot ? "stop" : "play", 14, hot)}</div>${wave(s, view === 1 ? 30 : 37)}<span class="sd-padname">${esc(s.name)}</span><small>${sec(s.len)}</small>`, "sd-trigger", `data-sound="${s.id}" title="${esc(s.name)} · ${types()[mode]}"`)}
 ${star(s)}${tag("move-" + s.id, "dots", "sd-more", tr("sdMoveToFolder"))}</div>`;
  }
  function row(s) {
    const hot = playing && s.id === current;
    return `<div class="sd-row ${s.id === current ? "selected" : ""}" data-id="${s.id}" style="--tone:var(--pad${s.tone})">${star(s)}
 <div class="sd-name"><span>${esc(s.name)}</span><small>${esc(groups[s.folder])}</small></div>
 ${wave(s, 39)}<time>${sec(s.len)}</time>
 ${types()
   .map((t, k) =>
     HTML(
       "row-" + s.id + "-" + k,
       ic(
         hot && playingMode === k ? "stop" : symbols[k],
         17,
         hot && playingMode === k,
       ),
       "sd-send s" + k,
       `title="${t}" aria-label="${t} · ${esc(s.name)}"`,
     ),
   )
   .join("")}
 ${tag("move-" + s.id, "dots", "sd-more", tr("sdMoveToFolder"))}</div>`;
  }
  function sidebar() {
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
  function listBody() {
    const data = list(),
      per = pageSize();
    root.style.setProperty("--columns", per);
    const many = Math.max(1, Math.ceil(data.length / per));
    page = Math.min(page, many - 1);
    const part = view === 2 ? data : data.slice(page * per, (page + 1) * per);
    const pager =
      many > 1 && view !== 2
        ? `<div class="sd-pager">${tag("prev", "prev", "tiny", tr("sdPrevious"))}${page + 1} / ${many}${tag("next", "next", "tiny", tr("sdNext"))}</div>`
        : "";
    const body =
      part.map(view === 2 ? row : tile).join("") ||
      `<div class="sd-empty">${tr("sdEmpty")}</div>`;
    if (view === 2)
      return `<div class="sd-table"><div class="sd-columns"><span>${tr("sdName")}</span><span>${tr("sdLength")}</span><span>${tr("sdOnlyMe")}</span><span>${tr("sdMeOthers")}</span><span>${tr("sdOthersOnly")}</span></div><div class="sd-list">${body}</div></div>`;
    return `<div class="sd-grid">${body}</div>${pager}`;
  }
  function refreshPlayback() {
    if (!q(".sd-player")) return;
    q(".sd-player").outerHTML = player();
    q('[data-act="stop"]').id = "pad-stop";
    for (const trigger of root.querySelectorAll(".sd-padtop svg"))
      trigger.outerHTML = ic("play", 14);
    for (const btn of root.querySelectorAll(".sd-send"))
      btn.innerHTML = ic(
        symbols[Number(btn.dataset.act.split("-").at(-1))],
        17,
      );
  }
  function draw(keep = false) {
    if (!root.isConnected || !db.length) return;
    const gridScroll = q(".sd-grid")?.scrollLeft || 0;
    const wallScroll = q(".sd-content")?.scrollTop || 0;
    const sideScroll = q(".sd-side")?.scrollLeft || 0;
    closeMenu();
    const focus = keep && q(".sd-search input") === document.activeElement;
    const pos = q(".sd-list")?.scrollTop || 0;
    root.dataset.kind = view;
    if (view === 1) {
      root.innerHTML = `<div class="sd-head">${logo()}${add()}${close()}</div>
 <div class="sd-tools">${search()}${folder()}${tag("new", "create", "new-folder", tr("sdCreateFolder"))}</div>
 ${tabs()}<div class="sd-routing">${modeBar()}${recipients()}</div>
 <div class="sd-content">${listBody()}</div>
 <div class="sd-foot">${listen()}<span>${ic("headphones", 14)}${tr("sdOnlyMe")}</span></div>${player()}`;
    } else if (view === 2) {
      root.innerHTML = `<div class="sd-head">${logo()}${search()}${add()}${close()}</div>
 <div class="sd-main">${sidebar()}<div class="sd-library"><div class="sd-listhead"><h3>${caption()} <b>${list().length}</b></h3>${listen()}${recipients()}</div>${listBody()}</div></div>${player()}`;
    } else {
      root.innerHTML = `<div class="sd-head">${logo()}${tabs()}${folder()}${tag("new", "create", "new-folder", tr("sdCreateFolder"))}${search()}${add()}${close()}</div>
 <div class="sd-deck">${busSwitches()}${listen()}</div>
 <div class="sd-content">${listBody()}</div>${player()}`;
    }
    if (focus) {
      const field = q(".sd-search input");
      field.focus();
      field.setSelectionRange(query.length, query.length);
    }
    if (keep && q(".sd-list")) q(".sd-list").scrollTop = pos;
    if (keep && q(".sd-content")) {
      q(".sd-grid").scrollLeft = gridScroll;
      q(".sd-content").scrollTop = wallScroll;
    }
    if (q(".sd-side")) q(".sd-side").scrollLeft = sideScroll;
    q('[data-act="close"]').id = "pad-close";
    q('[data-act="stop"]').id = "pad-stop";
    q('[data-act="import"]').id = "pad-add";
    const bar = q(".sd-progress");
    bar.style.setProperty(
      "--pos",
      (elapsed / (record(current) || db[0]).len) * 100 + "%",
    );
  }

  function closeMenu() {
    menu?.remove();
    menu = null;
  }
  function chooseCat(c) {
    page = 0;
    query = "";
    category = c;
    draw();
  }
  function folderMenu(button, moveId) {
    closeMenu();
    menu = document.createElement("div");
    menu.className = "sd-menu";
    const move = Number.isInteger(moveId);
    menu.innerHTML =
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
      HTML("new", ic("create") + tr("sdNewFolder"), "make");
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
    function set(i) {
      if (move) {
        record(moveId).folder = i;
        saveBank();
        draw(true);
        toast(tr("sdFolder") + " · " + groups[i]);
      } else chooseCat(i);
    }
    if (move && moveId > 0)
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
          if (current === moveId || queue.includes(moveId)) stop(false);
          try {
            await padsTransaction("readwrite", (s) => s.delete(moveId));
          } catch (err) {
            reportError(err);
            return;
          }
          db = db.filter((s) => s.id !== moveId);
          last = last.filter((id) => id !== moveId);
          if (current === moveId) current = -1;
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
  }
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
  function trigger(id, m) {
    if (playing && current === id && m === playingMode) stop();
    else start(id, m);
  }
  function setMode(m) {
    stop(false);
    mode = m;
    draw(true);
  }
  root.addEventListener("click", (e) => {
    const button = e.target.closest("button");
    if (!button || !button.dataset.act) return;
    const [, action, v, k] =
      button.dataset.act.match(/^([a-z]+)(?:-(-?\d+|[a-z]+))?(?:-(\d+))?$/) ||
      [];
    if (action === "folders") return folderMenu(button);
    if (action === "new") return folderMenu(button);
    if (action === "move") return folderMenu(button, +v);
    if (action === "manage") return folderMenu(button);
    if (action === "mode") return setMode(+v);
    if (action === "group") return chooseCat(+v);
    if (action === "cat") return chooseCat(v);
    if (action === "row") return trigger(+v, +k);
    if (action === "sound") return trigger(+v, mode);
    if (action === "close") return togglePads();
    if (action === "transport") {
      if (!playing) return start(current, view === 2 ? 0 : mode);
      paused = !paused;
      adjust();
      return draw(true);
    }
    if (action === "bus") {
      const out = [mode !== 2, mode !== 0 && chat, mode !== 0 && stream];
      out[+v] = !out[+v];
      if (!out.some(Boolean)) return toast(tr("sdSelectAtLeastOneListener"));
      if (out[1] || out[2]) {
        chat = out[1];
        stream = out[2];
      }
      return setMode(!out[0] ? 2 : out[1] || out[2] ? 1 : 0);
    }
    if (action === "stop") return stop();
    if (action === "listen") {
      const queue = list().map((x) => x.id);
      if (!queue.length) return toast(tr("sdChooseACollectionWithSounds"));
      return start(queue.shift(), 0, queue);
    }
    if (action === "star") {
      record(+v).star = !record(+v).star;
      saveBank();
      draw(true);
      return;
    }
    if (action === "chat" || action === "stream") {
      stop(false);
      if (
        (action === "chat" && chat && !stream) ||
        (action === "stream" && stream && !chat)
      ) {
        draw(true);
        return toast(tr("sdSelectAtLeastOneDestination"));
      }
      if (action === "chat") chat = !chat;
      if (action === "stream") stream = !stream;
      return draw(true);
    }
    if (action === "clear") {
      query = "";
      page = 0;
      draw();
      q(".sd-search input").focus();
      return;
    }
    if (action === "import") {
      file.click();
      return;
    }
    if (action === "next" || action === "prev") {
      const count = Math.ceil(list().length / pageSize());
      page = (page + count + (action === "next" ? 1 : -1)) % count;
      draw();
    }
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
    if (e.target.dataset.gain) saveBank();
  });
  file.onchange = async () => {
    const files = [...file.files];
    file.value = "";
    if (!files.length) return;
    const folderIndex = Number.isInteger(category) ? category : 0;
    let count = 0,
      error;
    for (const f of files) {
      try {
        const item = await importPad(f);
        addRecord(item.id, item.name, item.duration, item.peaks, {
          folder: groups[folderIndex] ? folderIndex : 0,
        });
        count++;
      } catch (e) {
        error = f.name + " · " + e.message;
      }
    }
    saveBank();
    category = folderIndex;
    query = "";
    page = Math.max(0, Math.floor((list().length - 1) / pageSize()));
    draw();
    if (q(".sd-list")) q(".sd-list").scrollTop = q(".sd-list").scrollHeight;
    if (error) reportError(error);
    else if (count) toast(tr("sdAdded") + " · " + count);
  };
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (menu && !menu.contains(e.target)) closeMenu();
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (
        !padsOpen ||
        !root.isConnected ||
        !db.length ||
        $("dialog[open]:not(#sound-library)") ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.repeat
      )
        return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (playing || loading) stop();
        else if (menu) closeMenu();
        else if (query) {
          query = "";
          draw();
        } else closeDrawer();
        return;
      }
      if (e.target.matches("input,select,textarea") || menu) return;
      if (e.key === "/") {
        e.preventDefault();
        q(".sd-search input").focus();
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        const pad = list()[page * pageSize() + Number(e.key) - 1];
        if (pad && Number(e.key) <= pageSize())
          trigger(pad.id, view === 2 ? 0 : mode);
      }
    },
    true,
  );

  return {
    mount,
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
