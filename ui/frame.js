"use strict";

// The caption lives outside the mixer render cycle. It must still work when
// audio initialization fails or when the profile editor is open.
(() => {
  const title = document.querySelector("#titlebar");
  const maximize = document.querySelector("#win-maximize");
  const dialog = document.querySelector("dialog");
  const bridge = window.__TAURI__;
  const win = bridge?.window?.getCurrentWindow();
  const report = (error) => {
    const notice = document.querySelector("#notice");
    notice.hidden = false;
    notice.textContent = String(error);
    setTimeout(() => {
      if (notice.textContent === String(error)) notice.hidden = true;
    }, 4000);
  };

  // Keep the frame interactive while blocking the mixer behind the dialog.
  const background = document.querySelectorAll(".workspace, nav, .profiles");
  const syncDialog = () => {
    for (const element of background) element.inert = dialog.open;
    if (!dialog.open)
      document.querySelector("#manage").focus({ preventScroll: true });
  };
  new MutationObserver(syncDialog).observe(dialog, {
    attributes: true,
    attributeFilter: ["open"],
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && dialog.open) {
      event.preventDefault();
      dialog.close();
    }
  });

  if (!win) return;
  let revision = 0;
  async function syncState() {
    const request = ++revision;
    const maximized = await win.isMaximized();
    if (request !== revision) return;
    title.classList.toggle("maximized", maximized);
    const label = maximized ? "Восстановить" : "Развернуть";
    maximize.setAttribute("aria-label", label);
    maximize.title = label;
  }
  const refresh = () => syncState().catch(report);
  const menu = (atCursor) =>
    bridge.core.invoke("system_menu", { atCursor }).catch(report);
  document.querySelector("#win-menu").onclick = () => menu(false);
  document.querySelector("#win-minimize").onclick = () =>
    win.minimize().catch(report);
  document.querySelector("#win-close").onclick = () =>
    win.close().catch(report);

  // The native Snap overlay handles Windows pointer clicks. Keyboard activation
  // and hosts without the overlay still go through the ordinary button.
  maximize.onclick = () => win.toggleMaximize().then(refresh).catch(report);
  title.addEventListener("contextmenu", (event) => {
    if (event.target.closest("nav button, .profiles, .caption-buttons")) return;
    event.preventDefault();
    menu(true);
  });
  document.addEventListener("keydown", (event) => {
    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      event.code === "Space"
    ) {
      event.preventDefault();
      if (!event.repeat) menu(false);
    }
  });
  // A native resize also covers Win+Arrow, double clicks and Snap restore.
  let frame = 0;
  const resized = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        refresh();
      });
  };
  window.addEventListener("resize", resized);
  win.onResized(resized).catch(report);
  window.addEventListener("blur", () => title.classList.add("inactive"));
  window.addEventListener("focus", () => {
    title.classList.remove("inactive");
    refresh();
  });
  refresh();
})();
