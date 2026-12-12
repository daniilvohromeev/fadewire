"use strict";
let padsOpen = false,
  padGain = 0.6,
  activePad = null,
  soundDB = null,
  padToken = 0;
const sounds = [
  { id: -1, name: "Звонок", notes: [659, 988, 1318], duration: 0.65 },
  { id: -2, name: "Старт", notes: [440, 554, 659, 880], duration: 0.72 },
  { id: -3, name: "Пауза", notes: [698, 523, 392], duration: 0.62 },
  { id: -4, name: "Сигнал", notes: [932, 932], duration: 0.38 },
];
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
    throw Error("Размер файла до 32 МБ");
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const clip = await ctx.decodeAudioData(await file.arrayBuffer());
  if (!clip.length || clip.duration > 60)
    throw Error("Максимальная длительность — 60 секунд");
  const mono = new Float32Array(clip.length);
  for (let c = 0; c < clip.numberOfChannels; c++) {
    const input = clip.getChannelData(c);
    for (let i = 0; i < mono.length; i++)
      mono[i] += input[i] / clip.numberOfChannels;
  }
  await padsTransaction("readwrite", (s) =>
    s.add({
      name: file.name.replace(/\.[^.]+$/, ""),
      duration: clip.duration,
      pcm: mono.buffer,
    }),
  );
}
function padState(id) {
  activePad = id;
  $$("[data-sound]").forEach((b) =>
    b.setAttribute("aria-pressed", +b.dataset.sound === id),
  );
}
async function stopPad() {
  padToken++;
  padState(null);
  if (running) await invoke("pad", new Uint8Array());
}
async function playPad(id) {
  if (!running || !routes().microphone)
    return notify("Выберите физический микрофон и запустите микшер");
  if (mix().mic_off || mix().buses[0].muted[mic()])
    return notify("Включите микрофон");
  if (activePad === id) return stopPad();
  const mode = routes().mic_mode;
  if (
    (mode === "stream_only" || (mode === "auto" && !readySlot(5))) &&
    !routes().stream &&
    !profile().channels[mic()].targets.length &&
    !recording
  )
    return notify(
      "Выберите выход стрима, прослушивание микрофона или запустите тестовую запись.",
    );
  const token = ++padToken;
  const clip =
    id < 0
      ? { pcm: synth(sounds.find((x) => x.id === id)) }
      : await padsTransaction("readonly", (s) => s.get(id));
  if (!clip || token !== padToken) return;
  const samples = new Float32Array(clip.pcm);
  for (let i = 0; i < samples.length; i++) samples[i] *= padGain;
  await invoke("pad", new Uint8Array(samples.buffer));
  if (token === padToken) padState(id);
}
async function drawPads() {
  const panel = $(".editor");
  if (!panel) return;
  panel.innerHTML = `<div class="eqtop"><strong class="title">${icon("pads")}Звуки</strong>
 <label class="pad-gain">Громкость<input type="range" min="0" max="100" value="${Math.round(padGain * 100)}" id="pad-gain"><output>${Math.round(padGain * 100)}%</output></label>
 <div class="tools"><button id="pad-add">${icon("plus", 15)}Файлы</button><button id="pad-stop">Стоп</button><button id="pad-close" title="Вернуться к эквалайзеру">${icon("close")}</button></div>
 <input id="pad-file" type="file" accept="audio/*" multiple hidden></div>
 <div class="pad-wall"></div><small class="pad-note">Звуки добавляются к голосу после обработки. Файлы хранятся на этом компьютере.</small>`;
  $("#pad-gain").oninput = (e) => {
    padGain = e.target.value / 100;
    e.target.nextElementSibling.textContent = e.target.value + "%";
  };
  $("#pad-close").onclick = () => {
    padsOpen = false;
    $("#show-pads").setAttribute("aria-pressed", false);
    editor();
  };
  $("#pad-stop").onclick = () => stopPad().catch(notify);
  $("#pad-add").onclick = () => $("#pad-file").click();
  $("#pad-file").onchange = async (e) => {
    const files = [...e.target.files];
    for (const file of files) {
      try {
        await importPad(file);
      } catch (err) {
        notify(file.name + " · " + err.message);
      }
    }
    if (padsOpen && page === 0) drawPads();
  };
  const wall = $(".pad-wall");
  try {
    const clips = [
      ...sounds,
      ...(await padsTransaction("readonly", (s) => s.getAll())),
    ];
    if (!wall.isConnected) return;
    wall.innerHTML =
      clips
        .map(
          (p) =>
            `<div class="pad-item"><button data-sound="${p.id}" style="--tint:${colorFor(p.name)}" aria-pressed="${p.id === activePad}">${icon("play", 15)}<span>${esc(p.name)}</span><small>${p.duration.toFixed(1)} с</small></button><button ${p.id < 0 ? "hidden" : ""} data-lost="${p.id}" title="Удалить звук">${icon("close", 14)}</button></div>`,
        )
        .join("") ||
      "<p>Добавьте файл WAV, MP3 или другой поддерживаемый звук до 60 секунд.</p>";
    $$("[data-sound]").forEach(
      (b) => (b.onclick = () => playPad(+b.dataset.sound).catch(notify)),
    );
    $$("[data-lost]").forEach(
      (b) =>
        (b.onclick = async () => {
          if (!b.dataset.ok) {
            b.dataset.ok = "1";
            b.textContent = "Удалить?";
            return;
          }
          if (activePad === +b.dataset.lost) await stopPad();
          await padsTransaction("readwrite", (s) => s.delete(+b.dataset.lost));
          drawPads();
        }),
    );
  } catch (e) {
    wall.textContent = "Не удалось открыть библиотеку · " + e;
  }
}
