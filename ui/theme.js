"use strict";

// Resolve the local preference before the first paint, including tray launches.
const themeKey = "fadewire.theme";
function setTheme(value, persist = true) {
  const theme = ["light", "walnut"].includes(value) ? value : "dark";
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
  root.dataset.palette =
    root.dataset.theme === "walnut"
      ? "classic"
      : choicesByTheme[root.dataset.theme];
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
applyPalette();
