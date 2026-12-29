const test = require("node:test");
const assert = require("node:assert");
const { Selection } = require("../media/selection.js");

const ORDER = ["0/a", "0/b", "0/c", "0/d", "0/e"];
const state = (s) => [[...s.keys].sort(), s.focus, s.anchor];
const picked = (...keys) => { const s = new Selection(); for (const k of keys) s.toggle(k); return s; };

test("1つだけ選ぶ・全部外す", () => {
  const s = picked("0/a", "0/b");
  s.single("0/c");
  assert.deepEqual(state(s), [["0/c"], "0/c", "0/c"]);
  s.clear();
  assert.deepEqual(state(s), [[], undefined, undefined]);
});

test("足し引き。外したら残った中の最後に移る", () => {
  const s = picked("0/a", "0/c", "0/b");
  assert.deepEqual(state(s), [["0/a", "0/b", "0/c"], "0/b", "0/b"]);
  s.toggle("0/b");
  assert.deepEqual(state(s), [["0/a", "0/c"], "0/c", "0/c"]);
  s.toggle("0/a");
  s.toggle("0/c");
  assert.deepEqual(state(s), [[], undefined, undefined]);
});

test("範囲は起点を保ったまま、どちら向きにも伸び縮みする", () => {
  const s = new Selection();
  s.single("0/c");
  s.range(ORDER, "0/e");
  assert.deepEqual(state(s), [["0/c", "0/d", "0/e"], "0/e", "0/c"]);
  s.range(ORDER, "0/a");
  assert.deepEqual(state(s), [["0/a", "0/b", "0/c"], "0/a", "0/c"]);
  s.range(ORDER, "0/c");
  assert.deepEqual(state(s), [["0/c"], "0/c", "0/c"]);
});

test("範囲を足すと今の選択が残り、端が最後に触ったものになる", () => {
  const s = picked("0/e", "0/a");
  s.range(ORDER, "0/b", true);
  assert.deepEqual(state(s), [["0/a", "0/b", "0/e"], "0/b", "0/a"]);
  s.toggle("0/e");
  assert.equal(s.focus, "0/b");
  // 端がもう選ばれていても、それが最後に触ったものになる
  const again = picked("0/c", "0/e", "0/a");
  again.range(ORDER, "0/c", true);
  again.toggle("0/e");
  assert.equal(again.focus, "0/c");
});

test("起点が並びに無ければ、1つだけ選ぶ", () => {
  const s = picked("0/x");
  s.range(ORDER, "0/c", true);
  assert.deepEqual(state(s), [["0/c"], "0/c", "0/c"]);
  const empty = new Selection();
  empty.range(ORDER, "0/b");
  assert.deepEqual(state(empty), [["0/b"], "0/b", "0/b"]);
});

test("全部選ぶ。触っていたものは保つ", () => {
  const s = picked("0/c");
  s.all(ORDER);
  assert.deepEqual(state(s), [ORDER, "0/c", "0/c"]);
  const other = picked("0/x");
  other.all(ORDER);
  assert.deepEqual(state(other), [ORDER, "0/a", "0/a"]);
});

test("親が選ばれている子は除く。名前が前方一致するだけのものは残す", () => {
  const s = picked("0/a/x/y", "0/a", "0/ab", "0/c/d", "0/c/de");
  assert.deepEqual(s.topmost(), ["0/a", "0/ab", "0/c/d", "0/c/de"]);
});

test("対象を絞ると、除いた親は子を隠さない", () => {
  const s = picked("0/a", "0/a/x", "0/b");
  assert.deepEqual(s.topmost((k) => k !== "0/a"), ["0/a/x", "0/b"]);
  assert.deepEqual([...s.keys], ["0/a", "0/a/x", "0/b"]);
});

test("名前の変更と移動は、配下のキーにも反映する", () => {
  const s = picked("0/a", "0/ab", "0/a/x");
  s.rename([{ from: "0/a", to: "0/z/a" }]);
  assert.deepEqual(state(s), [["0/ab", "0/z/a", "0/z/a/x"], "0/z/a/x", "0/z/a/x"]);
  // 続けて行われた変更は順に追う
  s.rename([{ from: "0/z/a", to: "0/q" }, { from: "0/q/x", to: "0/y" }]);
  assert.deepEqual(state(s), [["0/ab", "0/q", "0/y"], "0/y", "0/y"]);
});

test("消えたものを除き、変わったかを返す", () => {
  const s = picked("0/a", "0/b", "0/c");
  assert.equal(s.prune(() => true), false);
  assert.equal(s.prune((k) => k !== "0/c"), true);
  assert.deepEqual(state(s), [["0/a", "0/b"], "0/b", "0/b"]);
  assert.equal(s.prune(() => false), true);
  assert.deepEqual(state(s), [[], undefined, undefined]);
});

test("範囲の起点と端が別でも、片方だけの消失や名前の変更に付いていく", () => {
  const range = () => { const s = new Selection(); s.single("0/a"); s.range(ORDER, "0/c"); return s; };
  const noAnchor = range();
  noAnchor.prune((k) => k !== "0/a");
  assert.deepEqual(state(noAnchor), [["0/b", "0/c"], "0/c", "0/c"]);
  const noFocus = range();
  noFocus.prune((k) => k !== "0/c");
  assert.deepEqual(state(noFocus), [["0/a", "0/b"], "0/b", "0/a"]);
  const renamed = range();
  renamed.rename([{ from: "0/a", to: "0/z" }]);
  assert.deepEqual(state(renamed), [["0/b", "0/c", "0/z"], "0/c", "0/z"]);
});
