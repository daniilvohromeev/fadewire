"use strict";

// Offline list metadata only. Neither paths nor the Soundlist rel attribute
// grant access to files. The caller must match explicit user selections.
window.soundpadList = (() => {
  const maxBytes = 4 * 1024 * 1024;
  const maxEntries = 10000;
  const audio =
    /\.(?:aac|aiff?|flac|m4a|mp3|mp4|oga|ogg|opus|wav|web[am]|wma)$/i;

  function fail(code = "list-invalid") {
    throw Object.assign(new Error(code), { code });
  }

  function decode(bytes, utf8Only) {
    let encoding = "utf-8";
    if (!utf8Only && bytes[0] === 255 && bytes[1] === 254)
      encoding = "utf-16le";
    if (!utf8Only && bytes[0] === 254 && bytes[1] === 255)
      encoding = "utf-16be";
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch {
      fail();
    }
  }

  function label(value) {
    if (value?.length > 1024) fail("list-limit");
    return value?.trim();
  }

  function entry(url, title) {
    let path = url?.trim();
    if (!path) return null;
    if (path.length > 32767) fail("list-limit");
    // Decode URI escapes only in an explicit local file URI. A literal "%20"
    // is a valid part of a Windows file name in plain playlist paths.
    if (/^file:\/\/\/[A-Za-z]:\//i.test(path)) {
      if (/[?#]/.test(path)) return null;
      try {
        path = decodeURIComponent(path.slice(8));
      } catch {
        return null;
      }
    }
    const local = path.replace(/^[a-z]:[\\/]/i, "");
    if (
      !audio.test(local) ||
      /[:\x00-\x1f\x7f]/.test(local) ||
      /^[\\/]{2}/.test(path) ||
      /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(local)
    )
      return null;
    const name = label(title);
    return name ? { path, name } : { path };
  }

  // Soundpad 4 uses zero-based references into the direct Sound children.
  // Samples: https://github.com/qwerpik/clipdeck/tree/bd4d4ddbc239334a16eac91c9ef7df101b6feca9/re/samples/spl
  // Legacy entries: https://github.com/seblov/deckpad/blob/33f9ddb1ab5c269d4634b8c685b0486efdb85510/tests/fixtures/legacy-compat.spl
  function spl(text) {
    // Refuse DTDs, custom entities, namespaces and processing instructions
    // before handing any XML to the inert parser. Never insert its DOM.
    const body = text.replace(/^<\?xml\s[^?]*\?>/, "");
    if (/<(?:!(?!--)|\?)|\sxmlns(?:\s*=|:)/i.test(body)) fail();
    let tags = 0;
    for (const _ of body.matchAll(/</g))
      if (++tags > 100000) fail("list-limit");

    const doc = new DOMParser().parseFromString(text, "application/xml");
    const root = doc.documentElement;
    if (root?.tagName !== "Soundlist" || doc.querySelector("parsererror"))
      fail();
    const sounds = root.querySelectorAll(":scope > Sound, :scope > SoundFile");
    if (sounds.length > maxEntries) fail("list-limit");
    // Blank entries have no ID. Streams and duplicates do, so filter their
    // positions only after resolving the category references.
    const rows = [];
    for (const sound of sounds) {
      const url = sound.getAttribute("url")?.trim();
      if (url) rows.push(entry(url, sound.getAttribute("title")));
    }
    // Fadewire supports a single folder per pad. The first user category wins.
    for (const category of root.querySelectorAll(
      ":scope > Categories Category",
    )) {
      if (["1", "2"].includes(category.getAttribute("type"))) continue;
      const folder = label(category.getAttribute("name"));
      if (!folder) continue;
      for (const ref of category.children) {
        if (ref.tagName !== "Sound") continue;
        const id = ref.getAttribute("id");
        if (!/^\d+$/.test(id)) continue;
        const row = rows[Number(id)];
        if (row && !row.folder) row.folder = folder;
      }
    }
    return rows.filter(Boolean);
  }

  function m3u(text) {
    const rows = [];
    let title,
      count = 0;
    for (const [raw] of text.matchAll(/[^\r\n]+/g)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#")) {
        if (/^#EXT-X-/i.test(line)) fail(); // HLS streams are not local lists.
        if (/^#EXTINF:/i.test(line)) {
          const comma = line.indexOf(",");
          title = comma < 0 ? undefined : line.slice(comma + 1);
        }
        continue;
      }
      if (++count > maxEntries) fail("list-limit");
      const row = entry(line, title);
      if (row) rows.push(row);
      title = undefined;
    }
    return rows;
  }

  function parse(fileName, arrayBuffer) {
    if (!(arrayBuffer instanceof ArrayBuffer) || !arrayBuffer.byteLength)
      fail();
    if (arrayBuffer.byteLength > maxBytes) fail("list-limit");
    const type = /\.(spl|m3u8?)$/i.exec(fileName)?.[1].toLowerCase();
    if (!type) fail();
    const text = decode(new Uint8Array(arrayBuffer), type === "m3u8");
    if (text.includes("\0")) fail();
    return type === "spl" ? spl(text) : m3u(text);
  }

  return { maxBytes, parse };
})();
