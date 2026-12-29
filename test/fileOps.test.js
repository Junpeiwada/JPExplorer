const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { isValidName, create, isTaken, duplicate } = require("../out/fileOps.js");

async function inTemp(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jpx-"));
  try { await run((...p) => path.join(root, ...p)); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test("別の場所を指す名前や空の名前を受け付けない", () => {
  for (const bad of ["", "  ", ".", "..", "a/b", "../a", "a\0", undefined, "あ".repeat(86)]) assert.equal(isValidName(bad), false);
  for (const ok of ["メモ.md", ".env", "a b", "..a"]) assert.equal(isValidName(ok), true);
});

test("新規作成は既にあるものを上書きしない", () => inTemp(async (at) => {
  fs.writeFileSync(at("a.txt"), "中身");
  await assert.rejects(create(at("a.txt"), "file"), { code: "EEXIST" });
  await assert.rejects(create(at("a.txt"), "dir"), { code: "EEXIST" });
  assert.equal(fs.readFileSync(at("a.txt"), "utf8"), "中身");
  await create(at("d"), "dir");
  await create(at("d", "b.txt"), "file");
  assert.equal(fs.readFileSync(at("d", "b.txt"), "utf8"), "");
}));

test("名前の変更先が別のものなら使用中とみなす", () => inTemp(async (at) => {
  fs.writeFileSync(at("a.txt"), "");
  fs.writeFileSync(at("b.txt"), "");
  fs.linkSync(at("a.txt"), at("hard.txt"));
  assert.equal(await isTaken(at("a.txt"), at("b.txt")), true);
  assert.equal(await isTaken(at("a.txt"), at("hard.txt")), true);
  assert.equal(await isTaken(at("a.txt"), at("c.txt")), false);
  assert.equal(await isTaken(at("a.txt"), at("A.txt")), false);
}));

test("複製は空いている名前を選び、フォルダの中身とリンクも写す", () => inTemp(async (at) => {
  fs.writeFileSync(at("メモ.md"), "x");
  assert.equal(await duplicate(at("メモ.md")), at("メモのコピー.md"));
  assert.equal(await duplicate(at("メモ.md")), at("メモのコピー 2.md"));
  fs.writeFileSync(at(".env"), "");
  assert.equal(await duplicate(at(".env")), at(".envのコピー"));
  fs.mkdirSync(at("v1.0"));
  fs.writeFileSync(at("v1.0", "a"), "y");
  fs.symlinkSync("a", at("v1.0", "link"));
  assert.equal(await duplicate(at("v1.0")), at("v1.0のコピー"));
  assert.equal(fs.readFileSync(at("v1.0のコピー", "a"), "utf8"), "y");
  assert.equal(fs.readlinkSync(at("v1.0のコピー", "link")), "a");
}));
