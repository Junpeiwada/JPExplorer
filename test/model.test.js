const test = require("node:test");
const assert = require("node:assert");
const { Model, ranges } = require("../media/model.js");

const make = () => {
  const m = new Model();
  m.setFull(["proj"], [
    ["0", ["docs", "src"], ["README.md"], ["shared"]],
    ["0/docs", [], ["guide.md", "か\u3099いど.md"], []],
    ["0/src", ["docsify"], ["main.ts"], []],
    ["0/src/docsify", [], ["index.ts"], []],
  ]);
  return m;
};
const names = (rows) => rows.map((r) => "  ".repeat(r.depth) + r.node.name);

test("通常のツリーは開いたフォルダだけ中を出す", () => {
  assert.deepEqual(names(make().rows(new Set(["0/src"]), null, new Map())),
    ["docs", "src", "  docsify", "  main.ts", "shared", "README.md"]);
});
test("絞り込みは一致したものと親だけを残す", () => {
  const m = make();
  assert.deepEqual(names(m.rows(new Set(), m.search("MAIN"), new Map())), ["src", "  main.ts"]);
});
test("一致したフォルダは閉じて出し、開けば中身が全部見える", () => {
  const m = make(), r = m.search("docsify");
  assert.deepEqual(names(m.rows(new Set(), r, new Map())), ["src", "  docsify"]);
  assert.deepEqual(names(m.rows(new Set(), r, new Map([["0/src/docsify", true]]))), ["src", "  docsify", "    index.ts"]);
});
test("濁点が分かれた名前も見つかる", () => {
  assert.equal(make().search("がいど").hits.length, 1);
});
test("複数の語と、パスの一部で絞れる", () => {
  const m = make();
  assert.deepEqual(m.search("ma ts").hits.map((n) => n.name), ["main.ts"]);
  assert.deepEqual(m.search("docs/g").hits.map((n) => n.name), ["guide.md"]);
});
test("Enter の候補はファイルの先頭一致を優先する", () => {
  assert.equal(make().search("read").best.name, "README.md");
});
test("差分の反映で件数と中身が合う", () => {
  const m = make();
  m.patch(["0/src/docsify"], [["0/src", [], ["main.ts", "new.ts"], []]]);
  assert.equal(m.fileCount, 5);
  assert.equal(m.search("index").hits.length, 0);
  assert.equal(m.search("new").hits.length, 1);
});
test("強調範囲は重なりをまとめる", () => {
  assert.deepEqual(ranges("abcdef", ["bcd", "cde"]), [[1, 5]]);
});

test("入力中の名前の問題を見つける", () => {
  const { nameError } = require("../media/model.js");
  const siblings = [{ search: "readme.md" }, { search: "が.txt" }];
  assert.equal(nameError("new.md", siblings), "");
  assert.match(nameError("", siblings), /入力/);
  assert.match(nameError("a/b", siblings), /使えません/);
  assert.match(nameError("README.md", siblings), /既に/);
  assert.match(nameError("か\u3099.txt", siblings), /既に/);
  assert.equal(nameError("README.md", siblings, siblings[0]), "");
});
