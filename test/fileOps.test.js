const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { isValidName, create, isTaken, duplicate, planMove } = require("../out/fileOps.js");

async function inTemp(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jpx-"));
  try { await run((...p) => path.join(root, ...p)); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test("別の場所を指す名前や空の名前を受け付けない", () => {
  for (const bad of ["", "  ", ".", "..", "a/b", "../a", "a\0", undefined, "あ".repeat(86)]) assert.equal(isValidName(bad), false);
  for (const ok of ["メモ.md", ".env", "a b", "..a"]) assert.equal(isValidName(ok), true);
});

test("Windows で使えない名前を受け付けない", () => {
  for (const bad of ["a:b", "a?", "a*b", 'a"', "a|b", "<a>", "a\\b", "a\t", "a.", "a ", "CON", "nul.txt", "com1", "LPT9.log"]) assert.equal(isValidName(bad, true), false, bad);
  for (const ok of ["メモ.md", ".env", "console.log", "com10", "あ".repeat(200)]) assert.equal(isValidName(ok, true), true, ok);
  for (const ok of ["a:b", "a?", "CON", "a."]) assert.equal(isValidName(ok, false), true, ok);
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

test("権限で調べられないときは、空いているとみなさず理由を知らせる", () => inTemp(async (at) => {
  fs.writeFileSync(at("a"), "");
  fs.mkdirSync(at("locked"));
  fs.chmodSync(at("locked"), 0o000);
  try {
    const failed = (e) => /「a」を確認できません（.*EACCES/.test(e.message) && e.cause.code === "EACCES";
    await assert.rejects(isTaken(at("a"), at("locked", "a")), failed);
    await assert.rejects(planMove([at("locked", "a")], at()), failed);
  } finally { fs.chmodSync(at("locked"), 0o755); }
}));

test("複製は、名前が空いているか調べられなければ止める", () => inTemp(async (at) => {
  // コピーの名前が長すぎて、調べること自体が失敗する
  const name = "a".repeat(254);
  fs.writeFileSync(at(name), "");
  await assert.rejects(duplicate(at(name)), /を確認できません（.*ENAMETOOLONG/);
}));

/** dirs を作り、files を中身つきで置く */
function lay(at, dirs, files = []) {
  for (const d of dirs) fs.mkdirSync(at(d), { recursive: true });
  for (const f of files) fs.writeFileSync(at(f), f);
}

test("NFC と NFD の違いだけなら同じもの、別のフォルダのハードリンクは別のものとみなす", () => inTemp(async (at) => {
  lay(at, ["d"], ["\u304c.txt"]);
  assert.equal(await isTaken(at("\u304c.txt"), at("\u304b\u3099.txt")), false);
  fs.linkSync(at("\u304c.txt"), at("d", "\u304c.txt"));
  assert.equal(await isTaken(at("\u304c.txt"), at("d", "\u304c.txt")), true);
}));

test("移動の計画は移動先のパスを返し、既に移動先にあるものは除く", () => inTemp(async (at) => {
  lay(at, ["src/sub", "dest", "ab", "a"], ["src/a.txt", "dest/here.txt"]);
  assert.deepEqual(await planMove([at("src", "a.txt"), at("src", "sub"), at("dest", "here.txt")], at("dest")), [
    { from: at("src", "a.txt"), to: at("dest", "a.txt") },
    { from: at("src", "sub"), to: at("dest", "sub") },
  ]);
  fs.symlinkSync(at("dest"), at("to-dest"));
  assert.deepEqual(await planMove([at("dest", "here.txt")], at("to-dest")), []);
  // 名前が前方一致するだけのフォルダは、自分の中ではない
  assert.equal((await planMove([at("a")], at("ab"))).length, 1);
  assert.equal((await planMove([at("src", "a.txt"), at("src", "a.txt")], at("dest"))).length, 1);
}));

test("移動先に同じ名前があれば全部を止める（大文字小文字・NFC/NFD の違いも同じ名前）", () => inTemp(async (at) => {
  lay(at, ["src", "dest"], ["src/ok.txt", "src/a.txt", "src/Big.txt", "src/\u304c.txt", "dest/a.txt", "dest/bIG.txt", "dest/\u304b\u3099.txt"]);
  for (const name of ["a.txt", "Big.txt", "\u304c.txt"]) {
    await assert.rejects(planMove([at("src", "ok.txt"), at("src", name)], at("dest")), (e) => e.message.includes(name) && e.message.includes("同じ名前"));
  }
  fs.symlinkSync("nowhere", at("dest", "ok.txt"));
  await assert.rejects(planMove([at("src", "ok.txt")], at("dest")), /同じ名前/);
}));

test("移動するものどうしの名前が重なれば止める", () => inTemp(async (at) => {
  lay(at, ["x", "y", "dest"], ["x/a.txt", "y/A.txt", "x/\u304c", "y/\u304b\u3099"]);
  await assert.rejects(planMove([at("x", "a.txt"), at("y", "A.txt")], at("dest")), /複数/);
  await assert.rejects(planMove([at("x", "\u304c"), at("y", "\u304b\u3099")], at("dest")), /複数/);
}));

test("フォルダを自分自身や自分の中へは移動できない（リンクや表記の違いを通しても）", () => inTemp(async (at) => {
  lay(at, ["Dir/inner/deep", "other"]);
  fs.symlinkSync(at("Dir", "inner"), at("shortcut"));
  for (const dest of [at("Dir"), at("Dir", "inner", "deep"), at("shortcut"), at("shortcut", "deep"), at("dIR", "inner")]) {
    await assert.rejects(planMove([at("Dir")], dest), /自分/);
  }
  // リンクそのものを移すのは、指している先の中へでも構わない
  assert.equal((await planMove([at("shortcut")], at("Dir", "inner", "deep"))).length, 1);
}));

test("対象や移動先が無い、親子を同時に移すときは止める", () => inTemp(async (at) => {
  lay(at, ["src/d", "dest"], ["src/d/f", "file"]);
  await assert.rejects(planMove([at("src", "d"), at("src", "gone")], at("dest")), /「gone」が見つかりません/);
  await assert.rejects(planMove([at("src", "d")], at("none")), /移動先/);
  await assert.rejects(planMove([at("src", "d")], at("file")), /移動先/);
  await assert.rejects(planMove([at("src", "d"), at("src", "d", "f")], at("dest")), /中にあります/);
}));

// /dev は別のファイルシステムなので、ディスクを用意せずに確かめられる（計画を立てるだけで何も動かさない）
test("別のディスクにあるものが1つでも混じれば全部を止める", () => inTemp(async (at) => {
  lay(at, ["dest"], ["a"]);
  assert.notEqual(fs.lstatSync("/dev/null").dev, fs.statSync(at("dest")).dev);
  await assert.rejects(planMove([at("a"), "/dev/null"], at("dest")), /「null」は別のディスクにあるため移動できません/);
}));
