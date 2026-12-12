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
