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
  for (const bad of ["a:b", "a\\b", "a.", "CON", "nul.txt"]) {
    assert.notEqual(nameError(bad, siblings, undefined, true), "", bad);
    assert.equal(nameError(bad, siblings), "", bad);
  }
  assert.equal(nameError("あ".repeat(200), siblings, undefined, true), "");
});

// ---- 並べ替え ----

const makeSortable = () => {
  const m = new Model();
  m.setFull(["proj"], [
    ["0", ["b", "z"], ["a.txt", "c.txt", "d.txt", "e.txt", "f.txt"], ["ln"]],
    ["0/b", [], ["x.txt", "y.txt"], []],
    ["0/z", [], [], []],
  ]);
  return m;
};
// e と f は情報なし。a と d は更新日も大きさも同じ
const DETAILS = { "a.txt": [100, 5], "c.txt": [300, 1], "d.txt": [100, 5], b: [999, 999] };
const listed = (m, key = "0") => m.list(key).map((n) => n.name);
const BY_NAME = ["b", "z", "ln", "a.txt", "c.txt", "d.txt", "e.txt", "f.txt"];

test("更新日は新しい順、大きさは大きい順。同じ値と情報なしは名前順で後ろ", () => {
  const m = makeSortable();
  m.setDetails("0", DETAILS);
  m.setSort("mtime");
  assert.deepEqual(listed(m), ["b", "z", "ln", "c.txt", "a.txt", "d.txt", "e.txt", "f.txt"]);
  m.setSort("size");
  assert.deepEqual(listed(m), ["b", "z", "ln", "a.txt", "d.txt", "c.txt", "e.txt", "f.txt"]);
  m.setSort("name");
  assert.deepEqual(listed(m), BY_NAME);
  assert.deepEqual(m.children.get("0").map((n) => n.name), BY_NAME);
});

test("情報の無いフォルダは名前順で、並べ直さない", () => {
  const m = makeSortable();
  m.setSort("mtime");
  assert.equal(m.list("0"), m.children.get("0"));
  m.setDetails("0", DETAILS);
  assert.equal(m.list("0/b"), m.children.get("0/b"));
  assert.equal(m.list("0"), m.list("0"));
  m.setSort("name");
  assert.equal(m.list("0"), m.children.get("0"));
  assert.deepEqual(m.list("0/none"), []);
});

test("並び順は表示行と検索結果にも効き、情報が届けば並べ直す", () => {
  const m = makeSortable();
  m.setSort("mtime");
  m.setDetails("0/b", { "x.txt": [1, 1], "y.txt": [2, 2] });
  assert.deepEqual(names(m.rows(new Set(["0/b"]), null, new Map())).slice(0, 3), ["b", "  y.txt", "  x.txt"]);
  assert.deepEqual(m.search(".txt", "0/b").hits.map((n) => n.name), ["y.txt", "x.txt"]);
  m.setDetails("0/b", { "x.txt": [3, 1], "y.txt": [2, 2] });
  assert.deepEqual(listed(m, "0/b"), ["x.txt", "y.txt"]);
});

test("情報の取り出しと、読み直しの印", () => {
  const m = makeSortable();
  m.setSort("size");
  assert.equal(m.hasDetails("0"), false);
  m.setDetails("0", DETAILS);
  assert.equal(m.hasDetails("0"), true);
  assert.deepEqual(m.detail("0/c.txt"), [300, 1]);
  assert.equal(m.detail("0/e.txt"), undefined);
  assert.equal(m.detail("0/constructor"), undefined);
  assert.equal(m.detail("0"), undefined);
  const before = listed(m);
  assert.notDeepEqual(before, BY_NAME);
  // 保存のたびに並びや日付が消えて見えないよう、読み直すまでは古い値のまま
  m.dropDetails("0");
  assert.equal(m.hasDetails("0"), false);
  assert.deepEqual(m.detail("0/c.txt"), [300, 1]);
  assert.deepEqual(listed(m), before);
});

test("中身が変わったフォルダは読み直しが要る扱いになり、増えたものは後ろに出る", () => {
  const m = makeSortable();
  m.setSort("mtime");
  m.setDetails("0", DETAILS);
  listed(m);
  m.patch([], [["0", ["b", "z"], ["a.txt", "c.txt", "new.txt"], []]]);
  assert.equal(m.hasDetails("0"), false);
  assert.deepEqual(listed(m), ["b", "z", "c.txt", "a.txt", "new.txt"]);
});

test("消えたフォルダと読み直した全体では、情報を捨てる", () => {
  const m = makeSortable();
  m.setDetails("0/b", { "x.txt": [1, 1] });
  m.patch(["0/b"], []);
  assert.equal(m.hasDetails("0/b"), false);
  assert.equal(m.detail("0/b/x.txt"), undefined);
  m.setDetails("0/b", { "x.txt": [1, 1] }); // 遅れて届いた返事
  assert.equal(m.hasDetails("0/b"), false);
  m.setDetails("0", DETAILS);
  m.setFull(["proj"], [["0", [], ["a.txt"], []]]);
  assert.equal(m.hasDetails("0"), false);
  assert.equal(m.detail("0/a.txt"), undefined);
});

// ---- 日付と大きさの書き方（地域の時刻で組み立てるので、実行する日や時間帯に左右されない） ----

test("短い日付は今日・昨日・今年・それ以前で書き分ける", () => {
  const { formatDate } = require("../media/model.js");
  const at = (...a) => new Date(...a).getTime();
  const now = at(2026, 11, 29, 0, 30);
  assert.equal(formatDate(at(2026, 11, 29, 0, 0), now), "今日 0:00");
  assert.equal(formatDate(at(2026, 11, 29, 9, 12), now), "今日 9:12");
  assert.equal(formatDate(at(2026, 11, 28, 23, 59), now), "昨日 23:59");
  assert.equal(formatDate(at(2026, 11, 28, 0, 0), now), "昨日 0:00");
  assert.equal(formatDate(at(2026, 11, 27, 23, 59), now), "12/27");
  assert.equal(formatDate(at(2026, 0, 1), now), "1/1");
  assert.equal(formatDate(at(2025, 11, 29, 9, 12), now), "2025/12/29");
  // 年をまたいだ「昨日」
  assert.equal(formatDate(at(2025, 11, 31, 18, 20), at(2026, 0, 1, 8, 0)), "昨日 18:20");
});

test("詳しい日付", () => {
  const { formatDateFull } = require("../media/model.js");
  assert.equal(formatDateFull(new Date(2026, 11, 20, 16, 42).getTime()), "2026/12/20 16:42");
  assert.equal(formatDateFull(new Date(2026, 0, 5, 9, 5).getTime()), "2026/1/5 9:05");
});

test("大きさは1000区切り", () => {
  const { formatSize } = require("../media/model.js");
  const cases = [
    [0, "0 KB"], [1, "1 バイト"], [512, "512 バイト"], [999, "999 バイト"], [1000, "1 KB"], [4000, "4 KB"],
    [999_499, "999 KB"], [999_500, "1.0 MB"], [3_100_000, "3.1 MB"], [999_960_000, "1.0 GB"],
    [1_200_000_000, "1.2 GB"], [2_500_000_000_000, "2.5 TB"],
  ];
  for (const [bytes, text] of cases) assert.equal(formatSize(bytes), text, String(bytes));
});
