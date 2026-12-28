"use strict";

// External links and local lists share one confirmation surface. An incoming
// link cannot replace an in-progress selection or start playback.
window.padImport = (() => {
  const box = document.getElementById("pad-import");
  const find = (s) => box.querySelector(s);
  const queue = [];
  let active,
    saving = false;
  const action = (id, key, primary = false) =>
    `<button type="button" id="imp-${id}" class="${primary ? "primary" : ""}">${tr(key)}</button>`;
  const row = (key, value) => `<dt>${tr(key)}</dt><dd>${esc(value)}</dd>`;
  const field = (id, accept, extra = "") =>
    `<input type="file" id="imp-${id}" accept="${accept}" ${extra} hidden>`;
  const footer = (content) => `<div class="imp-actions">${content}</div>`;
  function show(title, content) {
    box.innerHTML = `<div class="imp-head"><h2 id="pad-import-title">${title}</h2><button class="plain" id="imp-close" aria-label="${tr("close")}">${icon("close", 16)}</button></div>
      ${content}<p role="alert" hidden></p>`;
    find("#imp-close").onclick = () => box.close();
    if (!box.open) box.showModal();
    else find("#imp-close").focus();
    box.scrollTop = 0;
  }
  function message(text) {
    const p = find("[role=alert]");
    p.textContent = text;
    p.hidden = !text;
    if (text) p.scrollIntoView({ block: "nearest" });
  }
  function start(link = "") {
    if (box.open || active) return;
    const session = { link };
    active = session;
    return session;
  }
  function pump() {
    if (queue.length && !active && !box.open) uwupad(queue.shift());
  }
  box.addEventListener("cancel", (e) => {
    if (saving) e.preventDefault();
  });
  box.addEventListener("close", () => {
    if (box.open) return;
    active = null;
    box.replaceChildren();
    pump();
  });
  async function save(session, files) {
    if (session !== active || !box.open || saving) return;
    saving = true;
    show(session.title, `<p role="status">${tr("impSaving")}</p>`);
    find("#imp-close").disabled = true;
    try {
      const { count, skipped, errors } = await soundboard.importFiles(files);
      const failures = errors
        .slice(0, 8)
        .map((x) => `<li>${esc(x)}</li>`)
        .join("");
      show(
        session.title,
        `<dl role="status">${row("impOk", count)}${skipped ? row("impSkipped", skipped) : ""}${errors.length ? row("impFailed", errors.length) : ""}</dl>${failures ? `<ul>${failures}</ul>` : ""}${footer(action("done", "close", true))}`,
      );
    } catch {
      show(
        session.title,
        `<p>${tr("impProblem")}</p>${footer(action("done", "close", true))}`,
      );
    } finally {
      saving = false;
    }
    find("#imp-done").onclick = () => box.close();
    find("#imp-done").focus();
  }

  const normalize = (path) =>
    path.normalize("NFC").toLowerCase().replaceAll("\\", "/");
  function match(entries, selected) {
    const byName = new Map();
    for (const file of selected) {
      const key = normalize(file.name);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(file);
    }
    const matches = [],
      missing = [],
      ambiguous = [];
    for (const entry of entries) {
      const path = normalize(entry.path);
      const candidates = byName.get(path.split("/").pop()) || [];
      let found = candidates;
      if (candidates.length > 1) {
        found = candidates.filter(
          (f) =>
            f.webkitRelativePath &&
            ("/" + path).endsWith("/" + normalize(f.webkitRelativePath)),
        );
      }
      if (found.length === 1) matches.push({ entry, file: found[0] });
      else (candidates.length ? ambiguous : missing).push(entry);
    }
    return { matches, missing, ambiguous };
  }
  async function localSource({ entry, file }) {
    // Persist a fingerprint for reimports, never an absolute Windows path.
    const input = JSON.stringify([
      normalize(entry.path),
      file.size,
      file.lastModified,
    ]);
    const raw = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(input),
    );
    return {
      name: file.name,
      size: file.size,
      arrayBuffer: () => file.arrayBuffer(),
      importKey:
        "list:" +
        Array.from(new Uint8Array(raw), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join(""),
      displayName: entry.name,
      folderName: entry.folder,
    };
  }
  function list() {
    const session = start();
    if (!session) return;
    session.title = tr("impList");
    let entries = [],
      selection = [];
    const chooseList = () => {
      show(
        session.title,
        `<p>${tr("impListHint")}</p>${field("source", ".spl,.m3u,.m3u8")}${footer(action("choose", "impChoose", true))}`,
      );
      find("#imp-choose").onclick = () => find("#imp-source").click();
      find("#imp-source").onchange = async (e) => {
        const file = e.target.files[0];
        e.target.value = "";
        if (!file) return;
        try {
          if (file.size > soundpadList.maxBytes) return message(tr("impLimit"));
          const parsed = soundpadList.parse(
            file.name,
            await file.arrayBuffer(),
          );
          if (session !== active || !box.open) return;
          if (!parsed.length) return message(tr("impEmpty"));
          entries = parsed;
          selection = [];
          review(file.name);
        } catch (error) {
          if (session === active && box.open)
            message(tr(error.code === "list-limit" ? "impLimit" : "impBad"));
        }
      };
    };
    const review = (name) => {
      const { matches, missing, ambiguous } = match(entries, selection);
      const hasFiles = selection.length > 0;
      const issues = [...ambiguous, ...missing];
      const details =
        hasFiles && issues.length
          ? `<ul>${issues
              .slice(0, 6)
              .map((x) => `<li>${esc(x.path.split(/[\\/]/).pop())}</li>`)
              .join(
                "",
              )}${issues.length > 6 ? `<li>${tr("impMore")} ${issues.length - 6}</li>` : ""}</ul>`
          : "";
      show(
        session.title,
        `<div class="imp-source"><strong>${esc(name)}</strong>${action("change", "impChooseOther")}</div>
        <dl role="status">${row("impFiles", entries.length)}${hasFiles ? row("impMatched", matches.length) : ""}${hasFiles && missing.length ? row("impAbsent", missing.length) : ""}${ambiguous.length ? row("impAmbiguous", ambiguous.length) : ""}</dl>
        ${details}${!hasFiles || ambiguous.length ? `<p>${tr(hasFiles ? "impAmbiguousHint" : "impLocate")}</p>` : ""}
        ${field("folder-input", "audio/*", "multiple webkitdirectory")}${field("files-input", "audio/*", "multiple")}
        ${footer(action("folder", "impFolder", !matches.length) + action("files", "impAudio") + (matches.length ? action("save", "impOpen", true) : ""))}`,
      );
      find("#imp-change").onclick = chooseList;
      for (const type of ["files", "folder"]) {
        const el = find("#imp-" + type + "-input");
        find("#imp-" + type).onclick = () => el.click();
        el.onchange = () => {
          if (!el.files.length) return;
          const files = Array.from(el.files);
          if (files.length > 10000) return message(tr("impLimit"));
          // Re-selecting a name replaces just that name's candidates.
          const names = new Set(files.map((x) => normalize(x.name)));
          selection = selection
            .filter((x) => !names.has(normalize(x.name)))
            .concat(files);
          review(name);
        };
      }
      if (matches.length)
        find("#imp-save").onclick = async (e) => {
          e.target.disabled = true;
          try {
            await save(session, await Promise.all(matches.map(localSource)));
          } catch {
            if (active === session && box.open) message(tr("impProblem"));
          }
        };
    };
    chooseList();
  }

  const fallback = () =>
    `<div class="imp-local">${tr("impFallback")}${action("local", "impLocal")}${field("local-file", "audio/*")}</div>`;
  function local(session) {
    find("#imp-local").onclick = () => find("#imp-local-file").click();
    find("#imp-local-file").onchange = (e) => {
      const file = e.target.files[0];
      if (file) save(session, [file]);
    };
  }
  function unpack(data, offer) {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 4) throw "format";
    const length = new DataView(data).getUint16(0, true);
    if (!length || length + 2 >= data.byteLength || length > 512)
      throw "format";
    const name = new TextDecoder().decode(new Uint8Array(data, 2, length));
    const file = new File([data.slice(2 + length)], name);
    file.importKey = offer.key;
    return file;
  }
  function webError(error) {
    return tr(
      {
        link: "impLink",
        key: "impKeyError",
        network: "impNetwork",
        missing: "impLost",
        size: "maximumFileSizeIs32Mb",
        denied: "impDenied",
        format: "impNotAudio",
      }[error] || "impNetwork",
    );
  }
  function uwupad(link = "") {
    const session = start(link);
    if (!session) return;
    session.title = "UwUpad";
    const enter = () => {
      show(
        session.title,
        `<label for="imp-url">${tr("impUrl")}</label>
      <input id="imp-url" type="text" autocomplete="off" spellcheck="false" maxlength="4096" placeholder="https://uwupad.me/sound/…">
      ${footer(action("next", "impNext", true))}
      <section><h3>${tr("impButton")}</h3><p>${tr("impDefault")}</p>${action("defaults", "impDefaults")}</section>`,
      );
      const input = find("#imp-url");
      const next = find("#imp-next");
      input.focus();
      input.oninput = () => {
        next.disabled = !input.value.trim();
        message("");
      };
      input.oninput();
      next.onclick = () => describe(input.value.trim());
      input.onkeydown = (e) => {
        if (e.key === "Enter" && !e.repeat) next.click();
      };
      find("#imp-defaults").onclick = () =>
        invoke("pad_link_settings").catch(() => {
          if (active === session) message(tr("impPlatform"));
        });
    };
    async function describe(value) {
      session.link = value;
      const rev = (session.rev = (session.rev || 0) + 1);
      try {
        const offer = await invoke("describe_pad_link", { link: value });
        const known = await soundboard.hasImportKey(offer.key);
        if (session !== active || !box.open || rev !== session.rev) return;
        const info = `<dl>${row("impName", offer.name)}${row("impFrom", offer.host)}</dl>`;
        if (known) {
          show(
            session.title,
            info + `<p role="status">${tr("impDuplicate")}</p>`,
          );
          return;
        }
        show(
          session.title,
          info +
            (offer.requiresKey
              ? `<label for="imp-key">${tr("impApi")}</label><input id="imp-key" type="password" maxlength="512" autocomplete="off" spellcheck="false"><p>${tr("impApiHint")}</p>`
              : `<p>${tr("impSafe")}</p>`) +
            footer(
              action("back", "impBack") +
                action("download", "impDownload", true),
            ) +
            fallback(),
        );
        local(session);
        find("#imp-back").onclick = enter;
        const button = find("#imp-download");
        const password = find("#imp-key");
        if (password) {
          password.oninput = () => (button.disabled = !password.value.trim());
          password.oninput();
        }
        button.onclick = async () => {
          const apiKey = password?.value.trim() || "";
          if (password) password.value = "";
          message("");
          const buttons = box.querySelectorAll("button:not(#imp-close)");
          buttons.forEach((el) => (el.disabled = true));
          button.textContent = tr("impFetching");
          try {
            const bytes = await invoke("fetch_pad_link", {
              link: value,
              apiKey,
            });
            if (active !== session || !box.open) return;
            await save(session, [unpack(bytes, offer)]);
          } catch (error) {
            if (active !== session || !box.open) return;
            message(webError(error));
            buttons.forEach((el) => (el.disabled = false));
            button.textContent = tr("impDownload");
            if (password) password.oninput();
          }
        };
      } catch (error) {
        if (active === session && box.open && rev === session.rev) {
          message(webError(error));
        }
      }
    }
    enter();
    if (link) describe(link);
  }
  async function init() {
    async function drain() {
      const links = await invoke("take_pad_links");
      for (const link of links || [])
        if (
          (!box.open || link !== active?.link) &&
          queue.length < 12 &&
          !queue.includes(link)
        )
          queue.push(link);
      pump();
    }
    await native.event.listen("pad-links", () => drain().catch(notify));
    await drain();
  }
  return { list, uwupad, init: () => init().catch(notify) };
})();
