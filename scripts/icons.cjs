// Render each Windows size from the title-bar vector, without resampling a bitmap.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const root = path.resolve(__dirname, "..");
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME });
  try {
    const page = await browser.newPage({
      viewport: { width: 256, height: 256 },
    });
    const vector = require("../ui/ribbon.js")();
    fs.writeFileSync(path.join(root, "icons/mark.svg"), vector + "\n");
    await page.setContent(
      "<style>body{margin:0}svg{display:block}</style>" + vector,
    );

    // ICONDIR followed by one 16-byte ICONDIRENTRY per transparent PNG.
    const header = Buffer.alloc(6 + sizes.length * 16);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(sizes.length, 4);
    let offset = header.length;
    const images = [];
    for (const [i, size] of sizes.entries()) {
      await page.locator("svg").evaluate((el, n) => {
        el.setAttribute("width", n);
        el.setAttribute("height", n);
      }, size);
      const png = await page.screenshot({
        omitBackground: true,
        clip: { x: 0, y: 0, width: size, height: size },
      });
      const entry = 6 + i * 16;
      header[entry] = header[entry + 1] = size === 256 ? 0 : size;
      header.writeUInt16LE(1, entry + 4);
      header.writeUInt16LE(32, entry + 6);
      header.writeUInt32LE(png.length, entry + 8);
      header.writeUInt32LE(offset, entry + 12);
      images.push(png);
      offset += png.length;
    }
    fs.writeFileSync(
      path.join(root, "icons/icon.ico"),
      Buffer.concat([header, ...images]),
    );
    fs.writeFileSync(path.join(root, "icons/icon.png"), images.at(-1));
  } finally {
    await browser.close();
  }
})();
