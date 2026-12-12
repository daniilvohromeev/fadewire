"use strict";
const palette = [
  "#b99aff",
  "#64dfbd",
  "#ffbb6f",
  "#75baff",
  "#ff899f",
  "#b1df82",
  "#ef9ff8",
  "#83daed",
];
const choices = [
  "game",
  "chat",
  "media",
  "aux",
  "headphones",
  "stream",
  "apps",
  "master",
  "mic",
];
const slotPresets = {
  1: ["Игра", "game", 0],
  2: ["Чат", "chat", 1],
  3: ["Медиа", "media", 2],
  4: ["AUX", "aux", 3],
  5: ["Микрофон", "mic", 4],
};
const slotLabel = (id) =>
  ({ 1: "Game", 2: "Chat", 3: "Media", 4: "Aux", 5: "Mic", 6: "Stream" })[id] ||
  "Mix " + id;
const master = () => profile().channels.length,
  mic = () => master() - 1;
const pair = (id) => devices.sockets?.[id];
const readySlot = (id) => !!(pair(id)?.capture && pair(id)?.render);
const availableOutputs = () =>
  devices.outputs.filter((id) => !profile().exclude.includes(id));
let names = [],
  symbols = [],
  colors = [],
  maps = [],
  actions = [];
const createChannel = (slot) => {
  const [name, symbol, color] = slotPresets[slot] || [
    "Микс " + slot,
    "headphones",
    (slot - 2) % palette.length,
  ];
  return {
    slot,
    name,
    symbol,
    color: palette[color],
    targets: [],
    copies: [],
    angle: 30,
    spatial: 0,
    denoise: false,
  };
};
const stripDefaults = () => ({
  eq: true,
  bands: bands("Ровный"),
  gate: -80,
  compression: 0,
  width: 1,
  pan: 0,
  trim: 0,
  normalize: 0,
  crossfeed: 0,
});
function defaults() {
  return {
    version: 2,
    name: "Основной",
    trigger: "",
    priority: [],
    exclude: [],
    linked: [false, false, false],
    channels: [createChannel(1), createChannel(5)],
    routes: {
      monitor: "",
      stream: "",
      microphone: "",
      mic_mode: "auto",
      echo: false,
      echo_delay: 35,
    },
    mix: {
      chat: null,
      mic_off: false,
      strips: [stripDefaults(), stripDefaults()],
      buses: [0, 1].map((side) => ({
        levels: [side ? 0.67 : 0.82, 0.85, 0.86],
        muted: [false, false, false],
        solo: [false, false],
        balance: 0,
      })),
    },
  };
}
function migrate(p) {
  if (p.version === 2) return p;
  const r = p.routes;
  if (!Array.isArray(r?.inputs) || r.inputs.length !== 5)
    throw Error("Некорректный профиль");
  const next = defaults();
  next.name = p.name;
  next.trigger = p.trigger || "";
  next.priority = p.priority || (p.backup ? [p.backup] : []);
  next.exclude = p.exclude || [];
  next.linked = p.linked || fill(6, false);
  next.mix = p.mix;
  next.mix.chat = 1;
  for (const s of next.mix.strips) for (const b of s.bands) b.shape ??= "peak";
  next.channels = r.inputs.map((input, i) => {
    const c = createChannel(i + 1);
    c.angle = r.angle?.[i] ?? 30;
    c.spatial = r.spatial?.[i] ?? 0;
    c.denoise = r.denoise?.[i] ?? false;
    if (i === 4) {
      if (input.startsWith("In · ")) next.routes.microphone = input;
      // Preserve the saved mute. Do not silently enable sidetone on upgrade.
      if (!next.mix.buses[0].muted[i] && (r.overrides[i] || r.monitor))
        c.targets = [r.overrides[i] || r.monitor];
    } else {
      if (input.startsWith("App · "))
        c.copies = [input, ...(r.extra?.[i] || [])];
      if (r.overrides[i]) c.targets = [r.overrides[i]];
    }
    return c;
  });
  Object.assign(next.routes, {
    monitor: r.monitor,
    stream: r.stream,
    echo: r.echo || false,
    echo_delay: r.echo_delay ?? 35,
  });
  return next;
}
function validProfile(p) {
  const n = p?.channels?.length;
  const strings = (l) =>
    Array.isArray(l) && l.every((v) => typeof v === "string");
  const bools = (l, n) =>
    Array.isArray(l) &&
    l.length === n &&
    l.every((v) => typeof v === "boolean");
  const range = (x, a, b) => Number.isFinite(x) && x >= a && x <= b;
  const r = p?.routes,
    m = p?.mix;
  return !!(
    p?.version === 2 &&
    typeof p.name === "string" &&
    p.name.trim() &&
    p.name.length <= 32 &&
    typeof p.trigger === "string" &&
    n >= 2 &&
    n <= 9998 &&
    Array.isArray(p.channels) &&
    p.channels[0].slot === 1 &&
    p.channels.at(-1).slot === 5 &&
    new Set(p.channels.map((c) => c.slot)).size === n &&
    p.channels.every(
      (c) =>
        Number.isInteger(c.slot) &&
        c.slot > 0 &&
        c.slot <= 9999 &&
        c.slot !== 6 &&
        typeof c.name === "string" &&
        c.name.trim() &&
        c.name.length <= 28 &&
        palette.includes(c.color) &&
        choices.includes(c.symbol) &&
        strings(c.targets) &&
        strings(c.copies) &&
        c.copies.every((s) => s.startsWith("App · ")) &&
        Number.isInteger(c.angle) &&
        range(c.angle, 15, 75) &&
        range(c.spatial, 0, 1) &&
        typeof c.denoise === "boolean",
    ) &&
    strings(p.priority) &&
    strings(p.exclude) &&
    bools(p.linked, n + 1) &&
    r &&
    strings([r.monitor, r.stream, r.microphone]) &&
    ["auto", "virtual", "stream_only", "original"].includes(r.mic_mode) &&
    typeof r.echo === "boolean" &&
    Number.isInteger(r.echo_delay) &&
    range(r.echo_delay, 0, 200) &&
    m &&
    typeof m.mic_off === "boolean" &&
    m.buses.length === 2 &&
    m.buses.every(
      (b) =>
        bools(b.muted, n + 1) &&
        bools(b.solo, n) &&
        b.levels.length === n + 1 &&
        b.levels.every((v) => range(v, 0, 1)) &&
        range(b.balance, -1, 1),
    ) &&
    m.strips.length === n &&
    m.strips.every(
      (s) =>
        s.bands.length === 10 &&
        s.bands.every(
          (b) =>
            Object.hasOwn(kinds, b.shape) &&
            range(b.hz, 20, 20000) &&
            range(b.db, -12, 12) &&
            range(b.q, 0.2, 12),
        ),
    )
  );
}
const baseActions = [
  "Микрофон во всех выходах",
  "Звук для меня",
  "Звук стрима",
  "Громче для меня",
  "Тише для меня",
  "Больше игры для меня",
  "Больше чата для меня",
  "Следующий выход для меня",
];
function syncLayout() {
  const p = profile();
  names = p.channels.map((c) => esc(c.name));
  symbols = p.channels.map((c) => c.symbol);
  colors = p.channels.map((c) => c.color);
  const chat = p.channels.findIndex((c) => c.slot === 2);
  p.mix.chat = chat > 0 ? chat : null;
  if (!p.mix.chat) for (const b of p.mix.buses) b.balance = 0;
  channel = Math.min(channel, names.length - 1);
  fade = fill((names.length + 1) * 2, 0);
  maps = [];
  for (const side of [0, 1])
    for (const [i, n] of [...names, "Мастер"].entries())
      for (const [action, label] of [
        ["mute", "Вкл/выкл"],
        ["up", "Громче"],
        ["down", "Тише"],
      ]) {
        maps.push({
          side,
          i,
          action,
          label: `${side ? "Стрим" : "Для меня"} · ${n} · ${label}`,
          key: [side, p.channels[i]?.slot || 0, action].join("-"),
        });
      }
  actions = [...baseActions, ...maps.map((m) => m.label)];
  data.bindings ??= {};
  if (!data.mapped) {
    const old = [1, 2, 3, 4, 5, 0];
    for (const [index, value] of (data.keys || []).entries()) {
      if (index < 8 || !value) continue;
      const offset = index - 8;
      data.bindings[
        [
          Math.floor(offset / 18),
          old[Math.floor(offset / 3) % 6],
          ["mute", "up", "down"][offset % 3],
        ].join("-")
      ] = value;
    }
    data.mapped = true;
  }
  data.keys = [
    ...baseActions.map((_, i) => data.keys?.[i] || ""),
    ...maps.map((m) => data.bindings[m.key] || ""),
  ];
  const ids = [...p.channels.map((c) => c.slot), 0, -1];
  data.midiMap ??= Object.fromEntries(
    [1, 2, 3, 4, 5, 0, -1].map((id, i) => [id, data.cc?.[i] ?? i]),
  );
  const assigned = new Set(Object.values(data.midiMap));
  for (const id of ids)
    if (!Object.hasOwn(data.midiMap, id)) {
      const cc =
        Array.from({ length: 128 }, (_, i) => i).find(
          (i) => !assigned.has(i),
        ) ?? null;
      data.midiMap[id] = cc;
      assigned.add(cc);
    }
  data.cc = ids.map((id) => data.midiMap[id]);
}
function saveBindings() {
  for (const [i, map] of maps.entries())
    data.bindings[map.key] = data.keys[8 + i];
  [...profile().channels.map((c) => c.slot), 0, -1].forEach((id, i) => {
    data.midiMap[id] = data.cc[i];
  });
}
function insertChannel(c) {
  const p = profile(),
    index = mic();
  p.channels.splice(index, 0, c);
  p.linked.splice(index, 0, false);
  p.mix.strips.splice(index, 0, stripDefaults());
  for (const b of p.mix.buses) {
    b.levels.splice(index, 0, 0.7);
    b.muted.splice(index, 0, false);
    b.solo.splice(index, 0, false);
  }
  channel = index;
}
function eraseChannel(i) {
  if (i === 0 || i >= mic()) throw Error("Этот канал нельзя удалить");
  const p = profile();
  p.channels.splice(i, 1);
  p.linked.splice(i, 1);
  p.mix.strips.splice(i, 1);
  for (const b of p.mix.buses)
    for (const list of [b.levels, b.muted, b.solo]) list.splice(i, 1);
  channel = 0;
}
function newSlot() {
  const used = new Set(profile().channels.map((c) => c.slot));
  for (let id = 2; id <= 9999; id++)
    if (id !== 5 && id !== 6 && !used.has(id)) return id;
  throw Error("Нет свободного номера устройства");
}
function rememberIds() {
  data.known = { ...data.known, ...devices.labels };
  const upgrade = (k) => {
    if (!k || k === OBS || k === "virtual") return k;
    const matches = Object.entries(devices.labels || {}).filter(
      ([id, n]) => n === k || (id.startsWith("In · ") && "In · " + n === k),
    );
    return matches.length === 1 ? matches[0][0] : k;
  };
  for (const p of data.profiles) {
    const r = p.routes;
    for (const k of ["monitor", "stream", "microphone"]) r[k] = upgrade(r[k]);
    for (const c of p.channels) c.targets = c.targets.map(upgrade);
    p.priority = p.priority.map(upgrade);
    p.exclude = p.exclude.map(upgrade);
  }
  devices.programs = [...new Set(apps.map((a) => a.name))];
}
function chooseRoutes() {
  const p = profile(),
    r = structuredClone(p.routes);
  const out = availableOutputs().filter((k) => k !== r.stream);
  r.monitor = [r.monitor, ...p.priority].find((k) => out.includes(k)) || "";
  backupActive = r.monitor !== p.routes.monitor ? r.monitor : "";
  r.channels = structuredClone(p.channels);
  for (const [i, c] of r.channels.entries()) {
    if (i === mic()) c.copies = [];
    if (readySlot(c.slot)) c.copies = [];
    const requested = c.targets.length;
    c.targets = c.targets.filter((k) => out.includes(k));
    if (requested && !c.targets.length) {
      const backup = p.priority.find((k) => out.includes(k));
      if (!backup || i === mic())
        throw Error("Устройство отключено · " + c.name);
      c.targets = [backup];
    }
    if (!requested && i !== mic() && r.monitor) c.targets = [r.monitor];
  }
  if (r.mic_mode === "auto")
    r.mic_mode = readySlot(5) ? "virtual" : "stream_only";
  return r;
}
