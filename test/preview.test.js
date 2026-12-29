const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const { loadPreview } = require("../out/preview.js");

const LIMIT = 64 * 1024;

async function inTemp(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jpx-"));
  try { await run((...p) => path.join(root, ...p)); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
const write = (file, data) => (fs.writeFileSync(file, data), file);
const load = (file) => loadPreview([file]);

test("画像は拡張子で見分け、名前・更新日・大きさが付く", () => inTemp(async (at) => {
  for (const ext of ["png", "jpg", "JPEG", "gif", "webp", "avif", "svg", "bmp", "ico"]) {
    const file = write(at(`a.${ext}`), "x\0");
    fs.utimesSync(file, 1000, 1000);
    assert.deepStrictEqual(await load(file), { name: `a.${ext}`, mtimeMs: 1000000, size: 2, kind: "image", file });
  }
}));

test("PDF・動画・Office・STL は中身が文字でも Quick Look に回す", () => inTemp(async (at) => {
  for (const ext of ["pdf", "heic", "mp4", "MOV", "docx", "xlsx", "stl", "der"]) {
    const got = await load(write(at(`a.${ext}`), "solid ascii"));
    assert.equal(got.kind, "quicklook", ext);
    assert.equal(got.file, at(`a.${ext}`));
  }
}));

test("残りは中身で見分ける。ts や key は文章なら文章", () => inTemp(async (at) => {
  for (const name of ["a.ts", "a.mts", "server.key", "Makefile", ".env", "a.map"]) {
    const got = await load(write(at(name), "日本語 😀\n"));
    assert.equal(got.kind, "text", name);
    assert.equal(got.text, "日本語 😀\n");
    assert.equal(got.truncated, false);
  }
  for (const name of ["a.bin", "noext", "movie.ts"]) {
    assert.equal((await load(write(at(name), Buffer.from([0x47, 0x40, 0, 1])))).kind, "quicklook", name);
  }
  // 先頭より後ろの NUL でもバイナリ
  assert.equal((await load(write(at("late"), "a".repeat(9000) + "\0"))).kind, "quicklook");
}));

test("Markdown は md と markdown", () => inTemp(async (at) => {
  for (const name of ["a.md", "b.MARKDOWN"]) {
    const got = await load(write(at(name), "# 見出し"));
    assert.deepStrictEqual([got.kind, got.text, got.truncated], ["markdown", "# 見出し", false]);
  }
  assert.equal((await load(write(at("nul.md"), "a\0b"))).text, "a\0b");
}));

test("空のファイルは空の文章", () => inTemp(async (at) => {
  const got = await load(write(at("empty"), ""));
  assert.deepStrictEqual([got.kind, got.text, got.truncated, got.size], ["text", "", false, 0]);
}));

test("64KB の境目で日本語や絵文字が切れても、半端な文字を残さない", () => inTemp(async (at) => {
  for (const [char, extension] of [["あ", "txt"], ["😀", "md"], ["é", "txt"]]) {
    const bytes = Buffer.byteLength(char);
    for (let cut = 1; cut < bytes; cut++) {
      const head = "a".repeat(LIMIT - cut);
      const got = await load(write(at(`cut.${extension}`), head + char + "後ろ"));
      assert.equal(got.text, head, `${char} を ${cut} バイト目で切る`);
      assert.equal(got.truncated, true);
    }
    const fit = "a".repeat(LIMIT - bytes) + char;
    const exact = await load(write(at(`fit.${extension}`), fit));
    assert.deepStrictEqual([exact.text, exact.truncated], [fit, false]);
    const over = await load(write(at(`over.${extension}`), fit + "b"));
    assert.deepStrictEqual([over.text, over.truncated], [fit, true]);
  }
}));

test("BOM を外し、UTF-16 も文章として読む", () => inTemp(async (at) => {
  const text = "設定 😀 a";
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
  const be = Buffer.from(le).swap16();
  const utf8 = Buffer.from("\uFEFF" + text);
  for (const [name, data] of [["le.txt", le], ["be.txt", be], ["u8.txt", utf8], ["le.md", le]]) {
    assert.equal((await load(write(at(name), data))).text, text, name);
  }
  assert.equal((await load(write(at("u32"), Buffer.from([0xff, 0xfe, 0, 0, 0x61, 0, 0, 0])))).kind, "quicklook");
  // BOM に見えるだけのバイナリ
  assert.equal((await load(write(at("x.trc"), Buffer.from([0xff, 0xfe, 0x41, 0, 0, 0, 0x42, 0])))).kind, "quicklook");
  // 絵文字（サロゲートの組）が境目で割れる
  const head = "a".repeat(LIMIT / 2 - 2);
  const long = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(head + "😀x", "utf16le")]);
  const got = await load(write(at("long.txt"), long));
  assert.deepStrictEqual([got.text, got.truncated], [head, true]);
}));

test("UTF-8 で読めない文章は Shift_JIS として読む", () => inTemp(async (at) => {
  const sjis = Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x95, 0x5c, 0xb1, 0x87, 0x40, 0x0a]); // 日本語表ｱ①
  assert.equal((await load(write(at("a.txt"), sjis))).text, "日本語表ｱ①\n");
  assert.deepStrictEqual((({ kind, text }) => ({ kind, text }))(await load(write(at("a.md"), sjis))), { kind: "markdown", text: "日本語表ｱ①\n" });
  // 64KB の境目で2バイト文字が切れても、残りを正しく読む
  const long = Buffer.concat([Buffer.from("a"), ...Array(LIMIT / 2 + 10).fill(Buffer.from([0x93, 0xfa]))]);
  assert.equal((await load(write(at("long.txt"), long))).text, "a" + "日".repeat(LIMIT / 2 - 1));
  // どちらでも読めないものは、今までどおり UTF-8 として出す
  assert.equal((await load(write(at("bad.txt"), Buffer.from([0x61, 0xff, 0x62])))).text, "a\ufffdb");
}));

test("大きなファイルは先頭しか読まない", () => inTemp(async (at) => {
  const file = write(at("big.log"), "a".repeat(LIMIT * 2));
  const original = fs.promises.open;
  let read = 0;
  fs.promises.open = async (...args) => {
    const handle = await original(...args);
    const inner = handle.read.bind(handle);
    handle.read = async (...a) => { const r = await inner(...a); read += r.bytesRead; return r; };
    return handle;
  };
  try {
    const got = await load(file);
    assert.equal(got.text.length, LIMIT);
    assert.equal(read, LIMIT + 1);
  } finally { fs.promises.open = original; }
}));

test("フォルダは直下の数。.DS_Store は数えない", () => inTemp(async (at) => {
  fs.mkdirSync(at("d.png"));
  fs.mkdirSync(at("d.png", "sub"));
  write(at("d.png", "sub", "deep"), "");
  write(at("d.png", ".env"), "");
  write(at("d.png", ".DS_Store"), "");
  const got = await load(at("d.png"));
  assert.deepStrictEqual([got.kind, got.count, got.size], ["folder", 2, undefined]);
}));

test("複数選択は個数と、ファイルだけの合計", () => inTemp(async (at) => {
  write(at("a"), "123");
  write(at("b"), "45");
  fs.mkdirSync(at("d"));
  write(at("d", "c"), "6789");
  fs.symlinkSync("d", at("ld"));
  execFileSync("mkfifo", [at("pipe")]);
  assert.deepStrictEqual(await loadPreview([at("a"), at("b"), at("d"), at("ld"), at("pipe"), at("消えた")]),
    { kind: "multi", name: "5 個を選択中", size: 5, count: 5, folders: 2 });
  assert.equal((await loadPreview([at("d"), at("ld")])).size, undefined);
  assert.equal((await loadPreview([])).kind, "none");
}));

test("FIFO は開かずに none。拡張子に惑わされない", { timeout: 5000 }, () => inTemp(async (at) => {
  for (const name of ["pipe", "pipe.txt", "pipe.png", "pipe.pdf"]) {
    execFileSync("mkfifo", [at(name)]);
    const got = await load(at(name));
    assert.equal(got.kind, "none", name);
    assert.match(got.reason, /普通のファイルではない/);
  }
}));

test("調べた後で FIFO に置き換わっても止まらない", { timeout: 5000 }, () => inTemp(async (at) => {
  execFileSync("mkfifo", [at("pipe")]);
  const original = fs.promises.stat;
  fs.promises.stat = async () => ({ mtimeMs: 0, size: 1, isDirectory: () => false, isFile: () => true });
  try { assert.equal((await load(at("pipe"))).kind, "none"); } finally { fs.promises.stat = original; }
}));

test("ソケットは none", () => inTemp(async (at) => {
  const server = require("net").createServer();
  await new Promise((r) => server.listen(at("s"), r));
  try { assert.equal((await load(at("s"))).kind, "none"); } finally { server.close(); }
}));

test("リンクは指す先の中身を見る。名前とパスはリンクのまま", () => inTemp(async (at) => {
  write(at("real.txt"), "中身");
  write(at("real.pdf"), "%PDF");
  write(at("real.png"), "x");
  fs.symlinkSync("real.txt", at("t"));
  fs.symlinkSync("real.pdf", at("p.pdf"));
  fs.symlinkSync("real.png", at("i.png"));
  const text = await load(at("t"));
  assert.deepStrictEqual([text.name, text.kind, text.text], ["t", "text", "中身"]);
  assert.equal((await load(at("p.pdf"))).file, at("p.pdf"));
  assert.equal((await load(at("i.png"))).file, at("i.png"));
}));

test("切れたリンクと消えたファイルは理由つきの none", () => inTemp(async (at) => {
  fs.symlinkSync("無い", at("broken.txt"));
  assert.deepStrictEqual(await load(at("broken.txt")), { name: "broken.txt", kind: "none", reason: "リンク先がありません" });
  assert.deepStrictEqual(await load(at("消えた.png")), { name: "消えた.png", kind: "none", reason: "ファイルがありません" });
  fs.symlinkSync("loop", at("loop"));
  assert.equal((await load(at("loop"))).kind, "none");
}));

test("読む権限が無ければ none", () => inTemp(async (at) => {
  for (const name of ["a.txt", "a.md", "a.png", "a.pdf"]) {
    fs.writeFileSync(at(name), "x", { mode: 0 });
    const got = await load(at(name));
    assert.deepStrictEqual([got.kind, got.reason, got.size], ["none", "読む権限がありません", 1], name);
  }
  fs.mkdirSync(at("d"), { mode: 0 });
  try { assert.equal((await load(at("d"))).reason, "読む権限がありません"); }
  finally { fs.chmodSync(at("d"), 0o755); }
}));

test("複数選択は、切れたリンク・輪のリンク・調べる権限の無いものも数える", () => inTemp(async (at) => {
  write(at("a"), "123");
  fs.symlinkSync("無い", at("broken"));
  fs.symlinkSync("loop", at("loop"));
  fs.mkdirSync(at("d"));
  write(at("d", "hidden"), "x");
  fs.chmodSync(at("d"), 0);
  try {
    assert.deepStrictEqual(await loadPreview([at("a"), at("broken"), at("loop"), at("d", "hidden"), at("消えた"), at("a", "下")]),
      { kind: "multi", name: "4 個を選択中", size: 3, count: 4, folders: 0 });
  } finally { fs.chmodSync(at("d"), 0o755); }
}));

test("選んだものがすべて消えていたら none", () => inTemp(async (at) => {
  assert.deepStrictEqual(await loadPreview([at("消えた1"), at("消えた2")]),
    { kind: "none", name: "", reason: "ファイルがありません" });
}));

test("NUL を含む Markdown でも、BOM を外し、境目の半端な文字を残さない", () => inTemp(async (at) => {
  for (const char of ["あ", "😀"]) {
    const head = "\0" + "a".repeat(LIMIT - 5);
    const got = await load(write(at("nul.md"), "\uFEFF" + head + char + "後ろ"));
    assert.deepStrictEqual([got.kind, got.text, got.truncated], ["markdown", head, true], char);
  }
}));

test("64KB を超える UTF-16 BE も、割れた組を残さない", () => inTemp(async (at) => {
  const head = "a".repeat(LIMIT / 2 - 2);
  const long = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(head + "😀x", "utf16le")]).swap16();
  const got = await load(write(at("be.txt"), long));
  assert.deepStrictEqual([got.kind, got.text, got.truncated], ["text", head, true]);
}));
