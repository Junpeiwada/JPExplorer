const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), path = require("path");
const { iconKind, ICON_KINDS } = require("../out/iconKinds.js");
const { Icons } = require("../out/icons.js");

test("拡張子から内蔵アイコンの種類を選ぶ", () => {
  const cases = { dir: "folder", "ext:md": "md", "ext:ts": "code", "ext:json": "data", "ext:png": "image", "ext:pdf": "pdf", "ext:xlsx": "sheet", "ext:stl": "cube", "ext:": "file", "ext:謎": "file", "ext:constructor": "file" };
  for (const [key, kind] of Object.entries(cases)) assert.equal(iconKind(key), kind, key);
});

test("内蔵アイコンは、全部の種類に絵がある", async () => {
  const dir = path.join(__dirname, "../media/icons");
  assert.deepEqual(fs.readdirSync(dir).sort(), ICON_KINDS.map((k) => `${k}.svg`).sort());
  const cache = fs.mkdtempSync(path.join(require("os").tmpdir(), "jpx-"));
  try {
    // 補助プログラムには頼まない
    const icons = new Icons({ image: () => assert.fail() }, cache, dir);
    assert.ok(fs.existsSync(await icons.icon("ext:pdf")));
    assert.ok(fs.existsSync(await icons.icon("dir")));
  } finally { fs.rmSync(cache, { recursive: true, force: true }); }
});
