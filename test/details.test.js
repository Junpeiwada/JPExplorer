const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");
const { readDetails } = require("../out/details.js");

async function inTemp(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jpx-"));
  try { await run((...p) => path.join(root, ...p)); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test("ファイルの更新日と大きさを返し、フォルダと消えたものは含めない", () => inTemp(async (at) => {
  fs.writeFileSync(at("a.txt"), "あい");
  fs.utimesSync(at("a.txt"), 1000, 1000);
  fs.mkdirSync(at("d"));
  assert.deepStrictEqual(await readDetails(at(), ["a.txt", "d", "消えた.txt"]), { "a.txt": [1000000, 6] });
  assert.deepStrictEqual(await readDetails(at(), []), {});
  assert.deepStrictEqual(await readDetails(at("無いフォルダ"), ["a.txt"]), {});
}));

test("リンクは指す先を見て、切れたリンクと輪になったリンクは除く", () => inTemp(async (at) => {
  fs.writeFileSync(at("a"), "12345");
  fs.utimesSync(at("a"), 2000, 2000);
  fs.symlinkSync("a", at("link"));
  fs.symlinkSync("無い", at("broken"));
  fs.symlinkSync("loop", at("loop"));
  assert.deepStrictEqual(await readDetails(at(), ["link", "broken", "loop"]), { link: [2000000, 5] });
}));

test("FIFO でも止まらず、中身を読めないファイルも情報は返す", () => inTemp(async (at) => {
  execFileSync("mkfifo", [at("pipe")]);
  fs.writeFileSync(at("locked"), "abc", { mode: 0 });
  const got = await readDetails(at(), ["pipe", "locked"]);
  assert.equal(got.pipe[1], 0);
  assert.equal(got.locked[1], 3);
}));

test("読めないフォルダの中身は除く", () => inTemp(async (at) => {
  fs.mkdirSync(at("d"));
  fs.writeFileSync(at("d", "a"), "");
  fs.chmodSync(at("d"), 0);
  try { assert.deepStrictEqual(await readDetails(at("d"), ["a"]), {}); }
  finally { fs.chmodSync(at("d"), 0o755); }
}));

test("__proto__ のような名前も普通の項目になる", () => inTemp(async (at) => {
  const names = ["__proto__", "constructor", "toString"];
  for (const n of names) fs.writeFileSync(at(n), "x");
  const got = await readDetails(at(), names);
  assert.deepStrictEqual(Object.keys(got).sort(), [...names].sort());
  const sent = JSON.parse(JSON.stringify(got));
  assert.equal(Object.getOwnPropertyDescriptor(sent, "__proto__").value[1], 1);
  assert.equal(Object.getPrototypeOf(got), Object.prototype);
}));

test("同時に読むのは 32 件まで", async () => {
  const original = fs.promises.stat;
  let active = 0, most = 0;
  fs.promises.stat = async () => {
    most = Math.max(most, ++active);
    await new Promise((r) => setTimeout(r, 2));
    active--;
    return { mtimeMs: 1, size: 2, isDirectory: () => false };
  };
  try {
    const names = Array.from({ length: 200 }, (_, i) => `f${i}`);
    assert.equal(Object.keys(await readDetails("/x", names)).length, 200);
    assert.equal(most, 32);
  } finally { fs.promises.stat = original; }
});
