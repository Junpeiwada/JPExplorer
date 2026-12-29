const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { UndoStack } = require("../out/undo.js");

/** ゴミ箱は一時フォルダで代用する。移動はわざと上書きする rename にして、検査が守ることを確かめる */
async function inTemp(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jpx-undo-"));
  const at = (...p) => path.join(root, ...p);
  fs.mkdirSync(at(".trash"));
  let n = 0;
  const calls = [];
  const rename = async (from, to) => { calls.push([from, to]); await fs.promises.rename(from, to); };
  const io = { move: rename, restore: rename, trash: (p) => rename(p, at(".trash", `${n++}`)) };
  try { await run({ at, io, calls }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

const write = (file, text = path.basename(file)) => fs.writeFileSync(file, text);
const read = (file) => fs.readFileSync(file, "utf8");
const move = (from, to) => ({ kind: "move", from, to });
const entry = (label, ...steps) => ({ label, steps });

test("移動・ゴミ箱・新規作成を、新しい順に取り消せる", () => inTemp(async ({ at, io }) => {
  const stack = new UndoStack(io);
  write(at("moved"), "m");
  write(at(".trash", "t"), "t");
  write(at("made"), "c");
  stack.push(entry("移動", move(at("orig"), at("moved"))));
  stack.push(entry("削除", { kind: "trash", from: at("deleted"), to: at(".trash", "t") }));
  stack.push(entry("作成", { kind: "create", path: at("made") }));

  assert.deepEqual(await stack.undo(), { label: "作成", moves: [], removed: [at("made")] });
  assert.equal(fs.existsSync(at("made")), false);
  assert.deepEqual(await stack.undo(), { label: "削除", moves: [{ from: at(".trash", "t"), to: at("deleted") }], removed: [] });
  assert.equal(read(at("deleted")), "t");
  assert.deepEqual(await stack.undo(), { label: "移動", moves: [{ from: at("moved"), to: at("orig") }], removed: [] });
  assert.equal(read(at("orig")), "m");
  assert.equal(await stack.undo(), undefined);
}));

test("手順は逆順に実行し、空の記録は積まない", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("a2"));
  write(at("b2"));
  stack.push(entry("移動", move(at("a1"), at("a2")), move(at("b1"), at("b2"))));
  stack.push(entry("空"));
  assert.equal((await stack.undo()).label, "移動");
  assert.deepEqual(calls, [[at("b2"), at("b1")], [at("a2"), at("a1")]]);
}));

test("戻す先に別のものがあれば何も変えず、どけた後にやり直せる", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("a2"), "A");
  write(at("b2"), "B");
  write(at("a1"), "別物");
  stack.push(entry("移動", move(at("a1"), at("a2")), move(at("b1"), at("b2"))));
  await assert.rejects(stack.undo(), /戻す先に「a1」/);
  await assert.rejects(stack.undo(), /戻す先に「a1」/);
  assert.equal(calls.length, 0);
  assert.equal(read(at("a1")), "別物");
  fs.unlinkSync(at("a1"));
  assert.equal((await stack.undo()).moves.length, 2);
  assert.equal(read(at("a1")), "A");
}));

test("戻す先が壊れたリンクやフォルダでも上書きしない", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("now"));
  stack.push(entry("移動", move(at("old"), at("now"))));
  fs.symlinkSync("nowhere", at("old"));
  await assert.rejects(stack.undo(), /戻す先/);
  fs.unlinkSync(at("old"));
  fs.mkdirSync(at("old"));
  await assert.rejects(stack.undo(), /戻す先/);
  assert.equal(calls.length, 0);
}));

test("対象が消えた・戻す先のフォルダが無いときは何も変えない", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("kept"));
  stack.push(entry("移動", move(at("k"), at("kept")), move(at("g"), at("gone"))));
  await assert.rejects(stack.undo(), /「gone」が見つからない/);
  stack.push(entry("作成", { kind: "create", path: at("kept") }, { kind: "create", path: at("vanished") }));
  await assert.rejects(stack.undo(), /「vanished」が見つからない/);
  stack.push(entry("移動", move(at("nodir", "x"), at("kept"))));
  await assert.rejects(stack.undo(), /フォルダ「nodir」がありません/);
  assert.equal(calls.length, 0);
}));

test("同じ場所へ戻す手順が重なる記録は、何も変えない", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("p"));
  write(at("q"));
  stack.push(entry("移動", move(at("Same"), at("p")), move(at("same"), at("q"))));
  await assert.rejects(stack.undo(), /重なって/);
  assert.equal(calls.length, 0);
}));

for (const [title, before, after] of [["大文字と小文字", "Memo.txt", "memo.txt"], ["NFC と NFD", "\u304c.txt", "\u304b\u3099.txt"]]) {
  test(`${title}だけの変更を戻せる`, () => inTemp(async ({ at, io }) => {
    const stack = new UndoStack(io);
    write(at(after), "x");
    stack.push(entry("名前の変更", move(at(before), at(after))));
    assert.equal((await stack.undo()).error, undefined);
    assert.deepEqual(fs.readdirSync(at()).filter((n) => n !== ".trash"), [before]);
  }));
}

test("途中で失敗したら戻せた分を返し、次は残りだけを戻す", () => inTemp(async ({ at, io, calls }) => {
  let fail = true;
  const move0 = io.move;
  io.move = async (from, to) => {
    if (fail && from === at("b2")) throw new Error("失敗の代役");
    await move0(from, to);
  };
  const stack = new UndoStack(io);
  for (const n of ["a2", "b2", "c2"]) write(at(n));
  stack.push(entry("古い", { kind: "create", path: at("a2") }));
  stack.push(entry("移動", move(at("a1"), at("a2")), move(at("b1"), at("b2")), move(at("c1"), at("c2"))));

  const first = await stack.undo();
  assert.equal(first.error.message, "失敗の代役");
  assert.deepEqual(first.moves, [{ from: at("c2"), to: at("c1") }]);
  fail = false;
  calls.length = 0;
  const second = await stack.undo();
  assert.equal(second.error, undefined);
  assert.deepEqual(calls, [[at("b2"), at("b1")], [at("a2"), at("a1")]]);
}));

test("実行中に戻す先が埋まったら、上書きせずに止める", () => inTemp(async ({ at, io }) => {
  const move0 = io.move;
  io.move = async (from, to) => { await move0(from, to); if (from === at("b2")) write(at("a1"), "割り込み"); };
  const stack = new UndoStack(io);
  write(at("a2"), "A");
  write(at("b2"), "B");
  stack.push(entry("移動", move(at("a1"), at("a2")), move(at("b1"), at("b2"))));
  const done = await stack.undo();
  assert.match(done.error.message, /戻す先/);
  assert.equal(done.moves.length, 1);
  assert.equal(read(at("a1")), "割り込み");
  assert.equal(read(at("a2")), "A");
}));

test("同時に呼ばれても順番に処理する", () => inTemp(async ({ at, io }) => {
  let running = 0, most = 0;
  const move0 = io.move;
  io.move = async (from, to) => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 20));
    await move0(from, to);
    running--;
  };
  const stack = new UndoStack(io);
  write(at("c"), "x");
  stack.push(entry("1回目", move(at("a"), at("b"))));
  stack.push(entry("2回目", move(at("b"), at("c"))));
  const [x, y, z] = await Promise.all([stack.undo(), stack.undo(), stack.undo()]);
  assert.deepEqual([x.label, y.label, z], ["2回目", "1回目", undefined]);
  assert.equal(most, 1);
  assert.equal(read(at("a")), "x");
}));

test("先の呼び出しが失敗しても、次の呼び出しは動く", () => inTemp(async ({ at, io }) => {
  const stack = new UndoStack(io);
  write(at("a"));
  write(at("b"));
  stack.push(entry("移動", move(at("a"), at("b"))));
  await assert.rejects(stack.undo());
  fs.rmSync(at("a"));
  assert.equal((await stack.undo()).moves.length, 1);
}));

test("取り消しの実行中に積んだ記録を失わず、残りはその下に残る", () => inTemp(async ({ at, io }) => {
  const stack = new UndoStack(io);
  write(at("a2"));
  write(at("b2"));
  write(at("new"));
  const move0 = io.move;
  let fail = true;
  io.move = async (from, to) => {
    if (fail && from === at("b2")) {
      fail = false;
      stack.push(entry("あとから", { kind: "create", path: at("new") }));
    } else if (from === at("a2") && !io.failed) {
      io.failed = true;
      throw new Error("失敗の代役");
    }
    await move0(from, to);
  };
  stack.push(entry("移動", move(at("a1"), at("a2")), move(at("b1"), at("b2"))));
  assert.ok((await stack.undo()).error);
  assert.equal((await stack.undo()).label, "あとから");
  assert.equal((await stack.undo()).moves.length, 1);
  assert.equal(await stack.undo(), undefined);
}));

test("上限を超えたら古いものから忘れる（既定は50）", () => inTemp(async ({ at, io }) => {
  for (const [stack, limit] of [[new UndoStack(io), 50], [new UndoStack(io, 2), 2]]) {
    for (let i = 0; i <= limit; i++) {
      write(at(`f${i}`));
      stack.push(entry(`${i}`, { kind: "create", path: at(`f${i}`) }));
    }
    const labels = [];
    for (let done; (done = await stack.undo());) labels.push(done.label);
    assert.equal(labels.length, limit);
    assert.equal(labels.at(-1), "1");
    assert.equal(fs.existsSync(at("f0")), true);
  }
}));

test("成功した取り消しは、実行中に積んだ記録ではなく自分の記録を消す", () => inTemp(async ({ at, io }) => {
  const stack = new UndoStack(io);
  write(at("a2"));
  write(at("new"));
  const move0 = io.move;
  io.move = async (from, to) => {
    stack.push(entry("あとから", { kind: "create", path: at("new") }));
    await move0(from, to);
  };
  stack.push(entry("移動", move(at("a1"), at("a2"))));
  await stack.undo();
  assert.equal((await stack.undo()).label, "あとから");
  assert.equal(await stack.undo(), undefined);
}));

/** 同じ名前のまま、実体だけを別のものにする */
function replace(file, text) {
  write(`${file}.new`, text);
  fs.renameSync(`${file}.new`, file);
}

test("ゴミ箱の中身や作ったものが入れ替わっていたら、動かさずに記録から外す", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("old2"));
  write(at(".trash", "t"));
  write(at("made"));
  write(at("kept"));
  stack.push(entry("移動", move(at("old1"), at("old2"))));
  stack.push(entry("削除", { kind: "trash", from: at("t"), to: at(".trash", "t") }));
  stack.push(entry("作成", { kind: "create", path: at("made") }, { kind: "create", path: at("kept") }));
  replace(at(".trash", "t"), "別物");
  replace(at("made"), "別物");

  await assert.rejects(stack.undo(), /「made」は別のものに入れ替わっているため戻せません。.*残りを戻します/);
  assert.equal(calls.length, 0);
  assert.deepEqual((await stack.undo()).removed, [at("kept")]);
  calls.length = 0;
  await assert.rejects(stack.undo(), /「t」は別のものに入れ替わっている.*記録は消しました/);
  assert.equal(calls.length, 0);
  assert.equal(read(at("made")), "別物");
  assert.equal(read(at(".trash", "t")), "別物");
  assert.equal((await stack.undo()).moves.length, 1);
}));

test("移動は実体が入れ替わっていても戻す（置き換え保存をする編集ソフトのため）", () => inTemp(async ({ at, io }) => {
  const stack = new UndoStack(io);
  write(at("b"));
  stack.push(entry("移動", move(at("a"), at("b"))));
  replace(at("b"), "保存し直した内容");
  assert.equal((await stack.undo()).error, undefined);
  assert.equal(read(at("a")), "保存し直した内容");
}));

test("実行中に入れ替わったものは動かさない", () => inTemp(async ({ at, io }) => {
  const trash0 = io.trash;
  io.trash = async (p) => { await trash0(p); if (p === at("second")) replace(at("first"), "別物"); };
  const stack = new UndoStack(io);
  write(at("first"));
  write(at("second"));
  stack.push(entry("作成", { kind: "create", path: at("first") }, { kind: "create", path: at("second") }));
  const done = await stack.undo();
  assert.match(done.error.message, /入れ替わって/);
  assert.equal(read(at("first")), "別物");
}));

test("戻す先を確認できないときは、空いているとみなさない", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("now"));
  fs.mkdirSync(at("locked"));
  stack.push(entry("移動", move(at("locked", "old"), at("now"))));
  fs.chmodSync(at("locked"), 0o000);
  try {
    await assert.rejects(stack.undo(), /「old」を確認できません/);
    assert.equal(calls.length, 0);
  } finally { fs.chmodSync(at("locked"), 0o755); }
}));

test("消えたものだけを忘れ、残りとそれより古い操作は取り消せる", () => inTemp(async ({ at, io, calls }) => {
  const stack = new UndoStack(io);
  write(at("old2"), "古い");
  write(at(".trash", "b"), "B");
  stack.push(entry("移動", move(at("old1"), at("old2"))));
  stack.push(entry("作成", { kind: "create", path: at("gone") }));
  stack.push(entry("削除", { kind: "trash", from: at("a"), to: at(".trash", "a") }, { kind: "trash", from: at("b"), to: at(".trash", "b") }));
  await assert.rejects(stack.undo(), /「a」が見つからない.*残りを戻します/);
  assert.equal(calls.length, 0);
  assert.equal((await stack.undo()).moves.length, 1);
  assert.equal(read(at("b")), "B");
  await assert.rejects(stack.undo(), /「gone」が見つからない.*記録は消しました/);
  await stack.undo();
  assert.equal(read(at("old1")), "古い");
}));
