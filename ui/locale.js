"use strict";
function preference(key, choices, fallback) {
  try {
    const value = localStorage.getItem("fadewire." + key);
    if (choices.includes(value)) return value;
  } catch {}
  return fallback;
}
let localeChoice = preference("locale", ["en", "ru", "auto"], "auto");
let preferRows = preference("rows", ["yes"], "no") === "yes";
let zoomChoice = preference("zoom", ["90", "100", "110", "125", "150"], "100");
const language = () =>
  localeChoice === "auto"
    ? navigator.language.toLowerCase().startsWith("ru")
      ? "ru"
      : "en"
    : localeChoice;
const localeTag = () => (language() === "ru" ? "ru-RU" : "en-US");
const tr = (key) => messages[key][language() === "ru" ? 0 : 1];
function localNumber(value, decimals) {
  return value.toLocaleString(localeTag(), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals ?? 3,
    useGrouping: false,
  });
}
function localizedError(error) {
  if (typeof error !== "string" || !error.startsWith("fw.")) return error;
  const [key, ...args] = error.slice(3).split("|");
  if (!Object.hasOwn(messages, key)) return error;
  return tr(key).replace(/\{(\d+)\}/g, (_, n) => args[n] ?? "");
}
document.documentElement.lang = language();
document.documentElement.classList.toggle(
  "reduce-motion",
  preference("motion", ["reduce"], "") === "reduce",
);
function storePreference(name, value) {
  try {
    localStorage.setItem("fadewire." + name, value);
  } catch {
    notify(tr("couldNotSaveYourProfileCheck"));
  }
}
function translateStatic() {
  document.documentElement.lang = language();
  for (const el of $$("[data-i18n]")) el.textContent = tr(el.dataset.i18n);
  for (const attr of ["title", "aria-label", "placeholder"]) {
    for (const el of $$("[data-i18n-" + attr + "]"))
      el.setAttribute(attr, tr(el.getAttribute("data-i18n-" + attr)));
  }
  const max = $("#win-maximize");
  max.title = tr(
    $("#titlebar").classList.contains("maximized") ? "restore" : "maximize",
  );
  max.setAttribute("aria-label", max.title);
  if (!$("#delete").dataset.confirm) $("#delete").textContent = tr("delete");
  if (native)
    invoke("tray_language", { english: language() === "en" }).catch(notify);
}
function translateDefaults() {
  for (const p of data.profiles) {
    if (
      p.stockName &&
      !data.profiles.some(
        (other) => other !== p && other.name === tr("default"),
      )
    )
      p.name = tr("default");
    for (const c of p.channels) {
      if (!c.stockName) continue;
      const name = createChannel(c.slot).name;
      if (!p.channels.some((other) => c !== other && other.name === name))
        c.name = name;
    }
  }
}
function refreshLanguage() {
  translateStatic();
  translateDefaults();
  syncLayout();
  render();
  if ($("#preferences").open) {
    settingsBody(true);
    $("#locale").focus();
  }
  save();
}
function initLocale() {
  translateStatic();
  translateDefaults();
  syncLayout();
  if (native && zoomChoice !== "100")
    invoke("interface_zoom", { percent: Number(zoomChoice) }).catch(() =>
      notify(tr("scaleFailed")),
    );
  window.addEventListener("languagechange", () => {
    if (localeChoice === "auto") refreshLanguage();
  });
}
function bindAppearance() {
  const selector = $("#locale"),
    motion = $("#reduce-motion"),
    zoom = $("#ui-scale");
  $("#prefer-rows").checked = preferRows;
  $("#prefer-rows").onchange = (e) => {
    preferRows = e.target.checked;
    storePreference("rows", preferRows ? "yes" : "no");
    syncDrawer();
  };
  selector.value = localeChoice;
  selector.onchange = () => {
    localeChoice = selector.value;
    storePreference("locale", localeChoice);
    refreshLanguage();
  };
  motion.checked = document.documentElement.classList.contains("reduce-motion");
  motion.onchange = () => {
    document.documentElement.classList.toggle("reduce-motion", motion.checked);
    storePreference("motion", motion.checked ? "reduce" : "full");
  };
  zoom.value = zoomChoice;
  zoom.disabled = !native;
  zoom.onchange = async () => {
    zoom.disabled = true;
    try {
      await invoke("interface_zoom", { percent: Number(zoom.value) });
      zoomChoice = zoom.value;
      storePreference("zoom", zoomChoice);
    } catch {
      zoom.value = zoomChoice;
      notify(tr("scaleFailed"));
    } finally {
      zoom.disabled = false;
    }
  };
}
