const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const path = require("node:path");

// Synthetic list metadata only. The reader must never load the named files.
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const page = await browser.newPage();
    const requests = [];
    await page.route("**/*", (route) => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.addScriptTag({ path: path.resolve("ui/soundpad-list.js") });
    const read = (file, text, encoding = "utf-8") =>
      page.evaluate(
        ({ file, text, encoding }) => {
          let data;
          if (typeof text === "number") data = new ArrayBuffer(text);
          else if (Array.isArray(text)) data = Uint8Array.from(text).buffer;
          else if (encoding === "utf-16le")
            data = Uint16Array.from(("\ufeff" + text).split(""), (c) =>
              c.charCodeAt(0),
            ).buffer;
          else data = new TextEncoder().encode(text).buffer;
          try {
            return window.soundpadList.parse(file, data);
          } catch (error) {
            if (!error.code) throw error;
            return error.code;
          }
        },
        { file, text, encoding },
      );

    const simple =
      '<Soundlist><Sound url="C:\\Pads\\hello.wav" title="Привет"/></Soundlist>';
    for (const encoding of ["utf-8", "utf-16le"]) {
      assert.deepEqual(await read("soundlist.SPL", simple, encoding), [
        { path: "C:\\Pads\\hello.wav", name: "Привет" },
      ]);
    }

    const library = String.raw`<?xml version="1.0" encoding="UTF-8"?>
      <Soundlist rel="C:\Users\Example\Pads">
        <Sound hash="1234" url="one.wav" title="One &amp; two" key="12"/>
        <Sound url="https://invalid.example/broadcast.mp3"/>
        <Sound url="C:\Clips\Кнопка.ogg"/>
        <Sound url="one.wav" title="Repeat"/>
        <Sound url="file:///C:/Users/Test%20User/pad.m4a"/>
        <Sound url="100%20.wav"/>
        <Categories>
          <Category type="1" name="All"><Sound id="0"/></Category>
          <Category name="Home"><Sound id="0"/><Sound id="1"/>
            <Category name="Другое"><Sound id="2"/><Sound id="31"/></Category>
          </Category>
          <Category name="Second &amp; last"><Sound id="0"/><Sound id="3"/></Category>
          <Category name="Bad index"><Sound id="4.0"/><Sound id="-1"/></Category>
        </Categories>
        <Hotbar><HotbarPage><HotbarItem soundId="2"/></HotbarPage></Hotbar>
      </Soundlist>`;

    assert.deepEqual(await read("clips.spl", library), [
      { path: "one.wav", name: "One & two", folder: "Home" },
      { path: "C:\\Clips\\Кнопка.ogg", folder: "Другое" },
      { path: "one.wav", name: "Repeat", folder: "Second & last" },
      { path: "C:/Users/Test User/pad.m4a" },
      { path: "100%20.wav" },
    ]);
    assert.deepEqual(await read("empty.spl", "<Soundlist/>"), []);
    const legacy = `<Soundlist>
      <Sound/><Sound url=""/>
      <SoundFile url="first.wav" title="Older"/>
      <Sound url="second.aac"/>
      <Categories>
        <Category type="0" name="Archive"><Sound id="1"/></Category>
      </Categories>
    </Soundlist>`;
    assert.deepEqual(await read("old.spl", legacy), [
      { path: "first.wav", name: "Older" },
      { path: "second.aac", folder: "Archive" },
    ]);
    const remote = String.raw`#EXTM3U
#EXTINF:5,Skip this remote entry
https://example.invalid/sound.mp3
\\server\share\sound.wav
//remote/audio.ogg
file://other/pad.flac
file:///C:/bad%00path.mp3
file:///C:/bad%ZZpath.mp3
file:///C:/bad%2f..%2fpath.mp3
javascript:example.wav
soundpad://sound/url/https://example.invalid/sound.mp3
C:\file:alternate.mp3
..\outside.mp3
C:\not-audio.exe`;
    for (const ext of ["m3u", "M3U8"]) {
      const data =
        "\ufeff" +
        remote +
        "\n  Click.flac  \n#EXTINF:-1,Title, with comma\n# comment\nКнопки/alarm.opus\n";
      assert.deepEqual(
        await read("pad." + ext, data.replaceAll("\n", "\r\n")),
        [
          { path: "Click.flac" },
          { path: "Кнопки/alarm.opus", name: "Title, with comma" },
        ],
      );
    }
    assert.deepEqual(await read("remote.m3u", remote), []);
    assert.equal(
      await read("stream.m3u8", "#EXTM3U\n#EXT-X-TARGETDURATION:5\ntrim.mp3"),
      "list-invalid",
    );

    for (const text of [
      "",
      "<Stats/>",
      "<Soundlist><Sound></Soundlist>",
      '<!DOCTYPE Soundlist SYSTEM "https://example.invalid/files.dtd"><Soundlist/>',
      '<?xml-stylesheet href="https://example.invalid/style.xsl"?><Soundlist/>',
      '<Soundlist xmlns="http://www.w3.org/2000/svg"><script>window.injected=1</script></Soundlist>',
      '<!DOCTYPE Soundlist [<!ENTITY x SYSTEM "file:///C:/Windows/win.ini">]><Soundlist>&x;</Soundlist>',
      "<Soundlist>\x00</Soundlist>",
      [255, 213, 233],
    ])
      assert.equal(await read("invalid.spl", text), "list-invalid");
    assert.equal(await read("bad.exe", simple), "list-invalid");
    assert.equal(await read("broken.m3u8", [0xfc]), "list-invalid");
    assert.equal(await read("huge.spl", 4 * 1024 * 1024 + 1), "list-limit");
    assert.equal(
      await read("huge.m3u", "pad.wav\n".repeat(10001)),
      "list-limit",
    );
    assert.equal(
      await read(
        "huge.spl",
        "<Soundlist>" +
          '<Sound url="clip.mp3"/>'.repeat(10001) +
          "</Soundlist>",
      ),
      "list-limit",
    );
    assert.equal(
      await read(
        "large-title.m3u",
        "#EXTINF:4," + "x".repeat(1025) + "\nclip.wav",
      ),
      "list-limit",
    );
    assert.equal(await page.evaluate(() => window.injected), undefined);
    assert.deepEqual(requests, []);
    console.log(
      "Soundpad XML and local M3U playlists passed without media reads or network requests",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
