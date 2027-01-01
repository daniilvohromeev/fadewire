const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  vm = require("node:vm");
const messages = vm.runInNewContext(
  fs.readFileSync("ui/messages.js", "utf8") + ";messages",
);
function exists(key) {
  assert.ok(Object.hasOwn(messages, key), "Missing translation: " + key);
}
for (const [key, [ru, en]] of Object.entries(messages)) {
  assert.ok(ru && en && !/[А-Яа-яЁё]/.test(en), key);
  assert.doesNotMatch(ru + en, /[·•]/, key + " uses a decorative separator");
  assert.deepEqual(
    ru.match(/\{\d+\}/g)?.sort(),
    en.match(/\{\d+\}/g)?.sort(),
    key,
  );
}
for (const path of fs.readdirSync("ui")) {
  const text = fs.readFileSync("ui/" + path, "utf8");
  if (/\.(?:html|css|js)$/.test(path))
    assert.doesNotMatch(
      text,
      /[\u2190-\u21ff\u27f0-\u27ff\u2039\u203a]|&(?:[lr]arr|[lr]saquo);/iu,
      path + " uses a literal direction symbol",
    );
  for (const m of text.matchAll(/(?:tr\("|data-i18n(?:-[a-z-]+)?=")([\w]+)"/g))
    exists(m[1]);
}
for (const source of fs
  .readdirSync("src", { recursive: true })
  .filter((p) => p.endsWith(".rs"))) {
  const text = fs.readFileSync("src/" + source, "utf8");
  for (const m of text.matchAll(/"fw\.(err_\w+)/g)) exists(m[1]);
}
console.log("RU and EN strings verified:", Object.keys(messages).length);
