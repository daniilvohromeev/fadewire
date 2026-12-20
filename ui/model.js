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
// Profiles store the original palette IDs, independent of the display theme.
function swatch(color) {
  return `var(--swatch-${palette.indexOf(color)}, ${color})`;
}
function slotPresets() {
  return {
    1: [tr("game"), "game", 0],
    2: [tr("chat"), "chat", 1],
    3: [tr("media"), "media", 2],
    4: ["AUX", "aux", 3],
    5: [tr("microphone"), "mic", 4],
  };
}
const slotLabel = (id) =>
  ({ 1: "Game", 2: "Chat", 3: "Media", 4: "Aux", 5: "Mic", 6: "Stream" })[id] ||
  "Mix " + id;
const master = () => profile().channels.length,
  mic = () => master() - 1;
const endpoint = (id) => devices.sockets?.[id] || "";
const readySlot = (id) => !!endpoint(id);
const windowsMix = () =>
  profile().channels.find(
    (c) =>
      c.slot !== 5 &&
      readySlot(c.slot) &&
      endpoint(c.slot) === devices.system_default,
  );
const availableOutputs = () =>
  devices.outputs.filter((id) => !profile().exclude.includes(id));
let names = [],
  symbols = [],
  colors = [],
  maps = [],
  actions = [];
const createChannel = (slot) => {
  const [name, symbol, color] = slotPresets()[slot] || [
    `${tr("mix")} ` + slot,
    "headphones",
    (slot - 2) % palette.length,
  ];
  return {
    slot,
    name,
    stockName: true,
    symbol,
    color: palette[color],
    targets: [],
    angle: 30,
    spatial: 0,
    denoise: false,
  };
};
const stripDefaults = () => ({
  eq: true,
  bands: bands("flat"),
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
    version: 3,
    name: tr("default"),
    stockName: true,
    trigger: "",
    priority: [],
    exclude: [],
    linked: [false, false],
    channels: [createChannel(1), createChannel(5)],
    routes: {
      monitor: "",
      stream: "",
      microphone: "",
      echo: false,
      echo_delay: 35,
    },
    mix: {
      chat: null,
      mic_off: false,
      strips: [stripDefaults(), stripDefaults()],
      buses: [0, 1].map((side) => ({
        levels: [side ? 0.67 : 0.82, 0.85],
        scale: 1,
        base: [side ? 0.67 : 0.82, 0.85],
        muted: [false, false],
        solo: [false, false],
        balance: 0,
      })),
    },
  };
}
function migrate(p) {
  if (p.version === 3) return p;
  const r = p.routes;
  const n = p.mix.strips.length;
  if (p.version !== 2) {
    if (n !== 5 || r.inputs?.length !== 5) throw Error(tr("invalidProfile"));
    p.channels = r.inputs.map((_, i) => ({
      ...createChannel(i + 1),
      angle: r.angle?.[i] ?? 30,
      spatial: r.spatial?.[i] ?? 0,
      denoise: r.denoise?.[i] ?? false,
      targets: i !== 4 && r.overrides?.[i] ? [r.overrides[i]] : [],
    }));
    r.microphone = r.inputs[4]?.startsWith("In · ") ? r.inputs[4] : "";
  }
  p.channels = p.channels.map((c) => ({
    slot: c.slot,
    name: c.name,
    symbol: c.symbol,
    color: c.color,
    targets: c.slot === 5 ? [] : c.targets,
    angle: c.angle,
    spatial: c.spatial,
    denoise: c.denoise,
  }));
  p.routes = {
    monitor: r.monitor || "",
    microphone: r.microphone || "",
    stream: [OBS, "virtual"].includes(r.stream) ? r.stream : "",
    echo: !!r.echo,
    echo_delay: r.echo_delay ?? 35,
  };
  p.trigger ??= "";
  p.priority ??= [];
  p.exclude ??= [];
  p.linked = (p.linked || fill(n, false)).slice(0, n);
  for (const s of p.mix.strips) for (const b of s.bands) b.shape ??= "peak";
  for (const b of p.mix.buses) {
    const scale = b.muted[n] ? 0 : (b.levels[n] ?? 1);
    b.base = b.levels.slice(0, n);
    b.scale = scale;
    b.levels = b.base.map((x) => x * scale);
    b.muted = b.muted.slice(0, n);
  }
  p.version = 3;
  return p;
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
    p?.version === 3 &&
    typeof p.name === "string" &&
    p.name.trim() &&
    p.name.length <= 32 &&
    typeof p.trigger === "string" &&
    n >= 2 &&
    n <= 254 &&
    Array.isArray(p.channels) &&
    p.channels[0].slot === 1 &&
    p.channels.at(-1).slot === 5 &&
    new Set(p.channels.map((c) => c.slot)).size === n &&
    p.channels.every(
      (c) =>
        Number.isInteger(c.slot) &&
        c.slot > 0 &&
        c.slot <= 255 &&
        c.slot !== 6 &&
        typeof c.name === "string" &&
        c.name.trim() &&
        c.name.length <= 28 &&
        palette.includes(c.color) &&
        choices.includes(c.symbol) &&
        strings(c.targets) &&
        Number.isInteger(c.angle) &&
        range(c.angle, 15, 75) &&
        range(c.spatial, 0, 1) &&
        typeof c.denoise === "boolean",
    ) &&
    strings(p.priority) &&
    strings(p.exclude) &&
    bools(p.linked, n) &&
    r &&
    strings([r.monitor, r.stream, r.microphone]) &&
    ["", OBS, "virtual"].includes(r.stream) &&
    typeof r.echo === "boolean" &&
    Number.isInteger(r.echo_delay) &&
    range(r.echo_delay, 0, 200) &&
    m &&
    typeof m.mic_off === "boolean" &&
    (m.duck == null ||
      (typeof m.duck.enabled === "boolean" &&
        bools(m.duck.buses, 2) &&
        range(m.duck.depth, 1, 30) &&
        range(m.duck.threshold, -60, -10) &&
        Number.isInteger(m.duck.release) &&
        range(m.duck.release, 100, 2000) &&
        Array.isArray(m.duck.slots) &&
        m.duck.slots.length <= 255 &&
        m.duck.slots.every(
          (id) =>
            Number.isInteger(id) && range(id, 1, 255) && ![5, 6].includes(id),
        ))) &&
    m.buses.length === 2 &&
    m.buses.every(
      (b) =>
        bools(b.muted, n) &&
        bools(b.solo, n) &&
        b.levels.length === n &&
        range(b.scale, 0, 1) &&
        b.base.length === n &&
        b.base.every((x) => range(x, 0, 100)) &&
        b.levels.every((v) => range(v, 0, 1)) &&
        range(b.balance, -1, 1),
    ) &&
    m.strips.length === n &&
    m.strips.every(
      (s) =>
        s.bands.length === 10 &&
        s.bands.every(
          (b) =>
            Object.hasOwn(kinds(), b.shape) &&
            range(b.hz, 20, 20000) &&
            range(b.db, -12, 12) &&
            range(b.q, 0.2, 12),
        ),
    )
  );
}
function baseActions() {
  return [
    tr("microphoneOnAllOutputs"),
    tr("appsInHeadphones"),
    tr("appsOnStreamExceptMicrophone"),
    tr("personalVolumeUp"),
    tr("personalVolumeDown"),
    tr("moreGameForMe"),
    tr("moreChatForMe"),
    tr("nextPersonalOutput"),
  ];
}
function syncLayout() {
  duckOptions();
  const p = profile();
  names = p.channels.map((c) => esc(c.name));
  symbols = p.channels.map((c) => c.symbol);
  colors = p.channels.map((c) => swatch(c.color));
  for (const bus of p.mix.buses) bus.solo[mic()] = false;
  const chat = p.channels.findIndex((c) => c.slot === 2);
  p.mix.chat = chat > 0 ? chat : null;
  if (!p.mix.chat) for (const b of p.mix.buses) b.balance = 0;
  channel = Math.min(channel, names.length - 1);
  fade = fill(names.length * 4, 0);
  maps = [];
  for (const side of [0, 1])
    for (const [i, n] of [...names, tr("master")].entries())
      for (const [action, label] of [
        ["mute", tr("toggle")],
        ["up", tr("volumeUp")],
        ["down", tr("volumeDown")],
      ]) {
        maps.push({
          side,
          i,
          action,
          label: `${side ? tr("stream") : tr("forMe")} · ${n} · ${label}`,
          key: [side, p.channels[i]?.slot || 0, action].join("-"),
        });
      }
  actions = [...baseActions(), ...maps.map((m) => m.label), tr("miniKey")];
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
    ...baseActions().map((_, i) => data.keys?.[i] || ""),
    ...maps.map((m) => data.bindings[m.key] || ""),
    data.overlayKey || "",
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
    b.base.splice(index, 0, 0.7);
    b.levels.splice(index, 0, 0.7 * b.scale);
    b.muted.splice(index, 0, b === p.mix.buses[1]);
    b.solo.splice(index, 0, false);
  }
  channel = index;
}
function eraseChannel(i) {
  if (i === 0 || i >= mic()) throw Error(tr("thisChannelCannotBeRemoved"));
  const p = profile();
  const slot = p.channels[i].slot;
  p.remembered = savedRoutes().filter((r) => r.slot !== slot);
  if (p.mix.duck)
    p.mix.duck.slots = p.mix.duck.slots.filter((id) => id !== slot);
  p.channels.splice(i, 1);
  p.linked.splice(i, 1);
  p.mix.strips.splice(i, 1);
  for (const b of p.mix.buses)
    for (const list of [b.levels, b.base, b.muted, b.solo]) list.splice(i, 1);
  channel = 0;
}
function newSlot() {
  const used = new Set(profile().channels.map((c) => c.slot));
  for (let id = 2; id <= 255; id++)
    if (id !== 5 && id !== 6 && !used.has(id)) return id;
  throw Error(tr("noDeviceSlotsAvailable"));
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
  const out = personalOutputs();
  r.monitor = [r.monitor, ...p.priority].find((k) => out.includes(k)) || "";
  // Never substitute a different microphone when the configured one vanishes.
  if (r.microphone && !devices.inputs.includes(r.microphone)) {
    r.microphone = "";
    r.echo = false;
  }
  r.channels = p.channels.map((c, i) => {
    const targets =
      i === mic() ? [] : c.targets.filter((id) => out.includes(id));
    if (i !== mic() && !targets.length) {
      const backup = c.targets.length
        ? p.priority.find((id) => out.includes(id))
        : r.monitor;
      if (!backup) throw Error(`${tr("selectHeadphonesOrSpeakers")} ` + c.name);
      targets.push(backup);
    }
    return {
      slot: c.slot,
      targets,
      denoise: c.denoise,
      spatial: c.spatial,
      angle: c.angle,
    };
  });
  return {
    channels: r.channels,
    monitor: r.monitor,
    microphone: r.microphone,
    stream: r.stream,
    echo: r.echo,
    echo_delay: r.echo_delay,
  };
}
