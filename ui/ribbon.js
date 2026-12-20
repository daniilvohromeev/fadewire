"use strict";

// Stem, upper fold and lower fold. Each row keeps the same silhouette and
// uses stronger shadows on light surfaces, including the small tray glyph.
function ribbonSvg(palette = "classic", theme = "dark") {
  const tones = {
    classic: [
      "3c16ab 7244ff 956dff e4caff b392ff 7857ff 6e42f3 a689ff d8caff",
      "280978 5423cf 8250f7 b089ff 7540ed 4811c5 5020c4 8154f6 aa83ff",
    ],
    cobalt: [
      "1334ad 2664ff 51a7ff bdeaff 77beff 3476ff 2755e4 69adff ade3ff",
      "091b81 174acd 0b79ee 79c6ff 2878ff 153ecc 193bc4 2479f4 60b4ff",
    ],
    copper: [
      "972800 ed5819 ff943b ffe2a8 ffab60 f56625 e74816 ff9148 ffce87",
      "771801 bd3906 ec6710 ffaf54 e76619 b93203 c63804 e8650a ff9c42",
    ],
    cherry: [
      "930d43 eb2761 ff659a ffcad9 ff87b0 ff407f dc1d60 ff74a1 ffb9d8",
      "7a0030 c10849 ef3361 ff88b4 ed2461 b40443 ba0242 e9336e ff729d",
    ],
    lime: [
      "427304 87cf13 bcf53c f0ffb3 c9ff5b 8bdb23 70b20d aced36 e4ff90",
      "365800 6cb408 a4de25 e3ffa1 b5ee3a 75c40f 689f04 97da1c d2f975",
    ],
    mint: [
      "00625c 00b498 39e7bb baffdf 63efc4 19c6a9 009e8e 43dbb6 9affda",
      "004748 007d71 00a484 5de0b0 00a384 007c73 00746c 00a891 39cda4",
    ],
  };
  const colors = tones[palette][theme === "light" ? 1 : 0].split(" ");
  function gradient(id, coords) {
    return `<linearGradient id="${id}" ${coords}>
  <stop offset="0" stop-color="#${colors.shift()}"/>
  <stop offset="0.5" stop-color="#${colors.shift()}"/>
  <stop offset="1" stop-color="#${colors.shift()}"/>
</linearGradient>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 100 100">
${gradient("stem", 'x1="0.5" y1="0.15" x2="0.4" y2="1"')}
${gradient("flag", 'x1="0" y1="0" x2="0.96" y2="0.54"')}
${gradient("arm", 'x1="0" y1="0.56" x2="0.87" y2="0.43"')}
<path d="M25 24Q29 7 47 7H74L63 31H48L36.25 78Q32.25 94 16 94H7.5Z" fill="url(#stem)"/>
<path d="M10.5 82L16 60Q20 44 38 44H75Q71 66 54 66H33Q14.5 66 10.5 82Z" fill="url(#arm)"/>
<path d="M19.5 46L25 24Q29 7 47 7H95Q91 31 72 31H43Q24 31 19.5 46Z" fill="url(#flag)"/>
</svg>`;
}

// Reuse the classic vector when building static Windows resources.
if (typeof module !== "undefined") module.exports = ribbonSvg;
