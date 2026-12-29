const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const BIN = path.join(__dirname, "..", "bin", "iconhelper");
// 偽の補助プログラムを使うテストは darwin なら走る。本物を使うテストは bin/iconhelper も要る
const darwinOnly = process.platform !== "darwin" ? "macOS ではありません" : false;
const skip = darwinOnly || (!fs.existsSync(BIN) ? "bin/iconhelper がありません" : false);

const exists = (p) => fs.promises.lstat(p).then(() => true, () => false);

async function withDir(fn) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jp-helper-"));
  try { await fn(dir); } finally { await fs.promises.rm(dir, { recursive: true, force: true }); }
}

async function withHelper(file, fn, timeout) {
  const { Helper } = require("../out/helper");
  const helper = new Helper(file, timeout);
  try { await fn(helper); } finally { helper.dispose(); }
}

/** ゴミ箱に入れて調べ、失敗しても必ず元の場所へ戻す（ゴミ箱に何も残さない） */
async function trashAndRestore(helper, request, inspect) {
  const moved = await helper.trash(request);
  // 末尾に / を付けて頼んだ場合も、調べて戻すのは項目そのもの
  const target = request.replace(/\/+$/, "");
  try {
    assert.ok(path.isAbsolute(moved));
    assert.strictEqual(await exists(target), false);
    assert.strictEqual(await exists(moved), true);
    if (inspect) { await inspect(moved); }
  } finally {
    await fs.promises.rename(moved, target);
  }
  assert.strictEqual(await exists(moved), false);
  assert.strictEqual(await exists(target), true);
}

/** 起動のたびに launches へ1行足す、偽の補助プログラム */
async function fake(dir, body) {
  const file = path.join(dir, "fake.sh");
  const log = path.join(dir, "launches");
  await fs.promises.writeFile(file, `#!/bin/sh\necho x >> '${log}'\n${body}\n`, { mode: 0o755 });
  const launches = () => fs.promises.readFile(log, "utf8").then((s) => s.trim().split("\n").length, () => 0);
  return { file, launches };
}

test("日本語・引用符・改行を含む名前をゴミ箱に入れて戻せる", { skip }, () => withDir((dir) => withHelper(BIN, async (helper) => {
  for (const name of ["普通の名前.txt", "が ぎ ぐ.txt", `"二重" '一重' \\円.txt`, "改行\nあり.txt", "  前後の空白 ", "-n"]) {
    const file = path.join(dir, name);
    await fs.promises.writeFile(file, name);
    await trashAndRestore(helper, file, async (moved) => {
      assert.strictEqual(await fs.promises.readFile(moved, "utf8"), name);
    });
  }
})));

test("フォルダと、リンクそのもの（先は残す）をゴミ箱に入れる", { skip }, () => withDir((dir) => withHelper(BIN, async (helper) => {
  const folder = path.join(dir, "フォルダ");
  await fs.promises.mkdir(folder);
  await fs.promises.writeFile(path.join(folder, "中身"), "a");
  await trashAndRestore(helper, folder + "/");

  for (const [name, to] of [["フォルダへのリンク", folder], ["ファイルへのリンク", path.join(folder, "中身")], ["切れたリンク", path.join(dir, "無い")]]) {
    const link = path.join(dir, name);
    await fs.promises.symlink(to, link);
    await trashAndRestore(helper, link + (name === "フォルダへのリンク" ? "/" : ""), async (moved) => {
      assert.ok((await fs.promises.lstat(moved)).isSymbolicLink());
      assert.strictEqual(await exists(path.join(folder, "中身")), true);
    });
  }
})));

test("存在しないパスや不正なパスは理由つきで失敗し、続けて使える", { skip }, () => withDir((dir) => withHelper(BIN, async (helper) => {
  await assert.rejects(helper.trash(path.join(dir, "無い")), /ゴミ箱に入れられませんでした: .*無い/);
  await assert.rejects(helper.trash(""), /パスが正しくありません/);
  await assert.rejects(helper.trash("relative.txt"), /パスが正しくありません/);
  const file = path.join(dir, "a");
  await fs.promises.writeFile(file, "a");
  await assert.rejects(helper.trash(`${file}\0b`), /パスが正しくありません/);
  assert.strictEqual(await exists(file), true);
  await trashAndRestore(helper, file);
})));

test("指定した寸法で画像を作り、キャッシュは寸法ごとに分ける", { skip }, () => withDir((dir) => withHelper(BIN, async (helper) => {
  const { Icons } = require("../out/icons");
  const icons = new Icons(helper, path.join(dir, "cache"));
  // PNG の IHDR から幅を読む
  const width = async (file) => (await fs.promises.readFile(file)).readUInt32BE(16);

  assert.strictEqual(await width(await icons.icon("dir")), 256);
  const out = path.join(dir, "large.png");
  assert.strictEqual(await helper.image("ext", "txt", out, 640), true);
  assert.strictEqual(await width(out), 640);

  const source = path.join(dir, "元の絵.png");
  assert.strictEqual(await helper.image("dir", "", source, 1200), true);
  const small = await icons.thumbnail(source);
  const large = await icons.thumbnail(source, 1024);
  assert.notStrictEqual(small, large);
  assert.strictEqual(await width(small), 256);
  assert.strictEqual(await width(large), 1024);
  icons.dispose();
  assert.strictEqual(await helper.image("dir", "", out), true);
})));

test("画像の要求が大量に並んでいても trash は先に返る", { skip }, () => withDir((dir) => withHelper(BIN, async (helper) => {
  const total = 300;
  let finished = 0;
  const images = Array.from({ length: total }, (_, i) =>
    helper.image("ext", "txt", path.join(dir, `${i}.png`), 1024).then(() => { finished++; }));
  const file = path.join(dir, "消すもの");
  await fs.promises.writeFile(file, "a");
  await trashAndRestore(helper, file, () => { assert.ok(finished < total, "画像が先に全部終わった"); });
  helper.dispose();
  await Promise.all(images);
})));

test("待っている間に落ちたら結果が分からないと知らせ、消し直さずに次は起動し直す", { skip: darwinOnly }, () => withDir(async (dir) => {
  const { file, launches } = await fake(dir, "read line\nexit 1");
  await withHelper(file, async (helper) => {
    const results = await Promise.allSettled([helper.trash("/a"), helper.trash("/b")]);
    for (const r of results) { assert.match(r.reason.message, /結果が分かりません/); }
    assert.strictEqual(await launches(), 2);
  });
}));

test("返事が来ないときは時間切れで止め、次の要求は別のプロセスで行う", { skip: darwinOnly }, () => withDir(async (dir) => {
  const { file, launches } = await fake(dir, "exec sleep 30");
  await withHelper(file, async (helper) => {
    await assert.rejects(helper.trash("/a"), /結果が分かりません/);
    await assert.rejects(helper.trash("/b"), /結果が分かりません/);
    assert.strictEqual(await launches(), 2);
  }, 300);
}));

test("画像は落ち続けたら起動し直さない。trash はその後も起動する", { skip: darwinOnly }, () => withDir(async (dir) => {
  const { file, launches } = await fake(dir, "read line\nexit 1");
  await withHelper(file, async (helper) => {
    for (let i = 0; i < 10; i++) { assert.strictEqual(await helper.image("dir", "", path.join(dir, "o.png")), false); }
    assert.strictEqual(await launches(), 3);
    await assert.rejects(helper.trash("/a"), /結果が分かりません/);
    assert.strictEqual(await launches(), 4);
  });
}));

test("起動できない・無いときは、実行していないと分かる失敗にする", { skip: darwinOnly }, () => withDir(async (dir) => {
  const broken = path.join(dir, "実行できない");
  await fs.promises.writeFile(broken, "", { mode: 0o644 });
  await withHelper(broken, async (helper) => {
    await assert.rejects(helper.trash("/a"), /起動できませんでした/);
  });
  await withHelper(path.join(dir, "無い"), async (helper) => {
    assert.strictEqual(helper.available, false);
    await assert.rejects(helper.trash("/a"), /補助プログラムがありません/);
  });
}));

test("閉じた後の trash は実行していないと分かる失敗にする", { skip }, () => withHelper(BIN, async (helper) => {
  helper.dispose();
  await assert.rejects(helper.trash("/a"), /実行していません/);
}));

test("U+2028 / U+2029 を含むパスの返事を壊さずに受け取る", { skip: darwinOnly }, () => withDir(async (dir) => {
  const moved = "/ゴミ箱/a\u2028b\u2029c";
  const { file } = await fake(dir, `read line\nprintf '%s\\n' '{"id":1,"ok":true,"path":"${moved}"}'`);
  await withHelper(file, async (helper) => {
    assert.strictEqual(await helper.trash("/a"), moved);
  });
}));

test("入った先が分からない成功は、区別できる失敗にする", { skip: darwinOnly }, () => withDir(async (dir) => {
  const { file } = await fake(dir, `read line\necho '{"id":1,"ok":true}'`);
  await withHelper(file, async (helper) => {
    await assert.rejects(helper.trash("/a"), /ゴミ箱に入れましたが、入った先が分かりません（元に戻す操作はできません）/);
  });
}));

test("処理中に閉じても送信済みは成功し、未送信は実行しない", { skip: darwinOnly }, () => withDir(async (dir) => {
  const received = path.join(dir, "received");
  const { file, launches } = await fake(dir,
    `read line\necho x > '${received}'\nsleep 0.3\necho '{"id":1,"ok":true,"path":"/moved"}'\nread line`);
  await withHelper(file, async (helper) => {
    const sent = helper.trash("/a");
    const unsent = assert.rejects(helper.trash("/b"), /実行していません/);
    while (!await exists(received)) { await new Promise((resolve) => setTimeout(resolve, 10)); }
    helper.dispose();
    assert.strictEqual(await sent, "/moved");
    await unsent;
    assert.strictEqual(await launches(), 1);
  });
}));
