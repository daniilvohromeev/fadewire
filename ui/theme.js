"use strict";

// Resolve the local preference before the first paint, including tray launches.
const themeKey = "fadewire.theme";
function setTheme(value, persist = true) {
  const theme = value === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  if (persist) {
    try {
      localStorage.setItem(themeKey, theme);
    } catch {
      return false;
    }
  }
  return true;
}
try {
  setTheme(localStorage.getItem(themeKey), false);
} catch {
  setTheme("dark", false);
}

// A theme chooses lightness, a palette chooses the channel colors. Neither
// belongs in an audio profile. Store separate choices only when unlinked.
function palettes() {
  return {
    cobalt: tr("cobalt"),
    copper: tr("copper"),
    cherry: tr("cherry"),
    lime: tr("graphiteAndLime"),
    mint: tr("mint"),
    classic: tr("classic"),
  };
}
const paletteKey = "fadewire.palettes";
const choicesByTheme = { light: "cobalt", dark: "cobalt", linked: true };
try {
  const saved = JSON.parse(localStorage.getItem(paletteKey));
  if (
    saved &&
    Object.hasOwn(palettes(), saved.light) &&
    Object.hasOwn(palettes(), saved.dark)
  ) {
    choicesByTheme.light = saved.light;
    choicesByTheme.dark = saved.dark;
    choicesByTheme.linked = saved.linked !== false;
  }
} catch {}
function applyPalette() {
  const root = document.documentElement;
  root.dataset.palette = choicesByTheme[root.dataset.theme];
  updateRibbon();
}
function choosePalette(name, linked = choicesByTheme.linked) {
  if (!Object.hasOwn(palettes(), name)) return false;
  choicesByTheme.linked = linked;
  choicesByTheme[document.documentElement.dataset.theme] = name;
  if (linked) choicesByTheme.dark = choicesByTheme.light = name;
  applyPalette();
  try {
    localStorage.setItem(paletteKey, JSON.stringify(choicesByTheme));
    return true;
  } catch {
    return false;
  }
}

// Render once per palette change, including a start minimized to the tray.
let ribbonRevision = 0;
async function updateRibbon() {
  const image = document.querySelector("#win-menu img");
  if (!image) return;
  const { palette, theme } = document.documentElement.dataset;
  const url =
    "data:image/svg+xml," + encodeURIComponent(ribbonSvg(palette, theme));
  if (image.src === url) return;
  const revision = ++ribbonRevision;
  document.querySelector('link[rel="icon"]').href = image.src = url;
  if (!window.__TAURI__) return;
  try {
    await image.decode();
    if (revision !== ribbonRevision) return;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, 64, 64);
    const pixels = ctx.getImageData(0, 0, 64, 64).data;
    await window.__TAURI__.core.invoke(
      "ribbon_icon",
      new Uint8Array(pixels.buffer),
    );
  } catch (error) {
    if (revision === ribbonRevision) console.warn("Fadewire icon", error);
  }
}
applyPalette();
document.addEventListener("DOMContentLoaded", updateRibbon, { once: true });
