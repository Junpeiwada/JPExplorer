const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { FileIndex } = require("../out/fileIndex.js");

test("走査・除外・差分更新", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "jpx-"));
  try {
    fs.mkdirSync(path.join(root, "a/b"), { recursive: true });
    fs.mkdirSync(path.join(root, "node_modules/x"), { recursive: true });
    fs.writeFileSync(path.join(root, "a/b/2.txt"), "");
    fs.writeFileSync(path.join(root, "a/b/10.txt"), "");
    fs.symlinkSync(root, path.join(root, "loop"));
    const ix = new FileIndex([root], new Set(["node_modules"]));
    await ix.scanAll();
    assert.deepEqual(ix.dirs.get("0"), ["0", ["a"], [], ["loop"]]);
    assert.deepEqual(ix.dirs.get("0/a/b")[2], ["2.txt", "10.txt"]);
    assert.equal(ix.toKey(path.join(root, "a/b")), "0/a/b");
    assert.equal(ix.toKey(path.join(root, "node_modules/x")), undefined);
    assert.equal(ix.toKey(path.dirname(root)), undefined);
    assert.equal(ix.toPath("0/../x"), undefined);

    fs.rmSync(path.join(root, "a/b"), { recursive: true });
    fs.mkdirSync(path.join(root, "a/c/d"), { recursive: true });
    fs.writeFileSync(path.join(root, "a/c/d/new.txt"), "");
    const patch = await ix.update(["0/a", "0/a/b", "0/a/c/d"]);
    assert.deepEqual(patch.removed, ["0/a/b"]);
    assert.ok(!ix.dirs.has("0/a/b"));
    assert.deepEqual(ix.dirs.get("0/a/c/d")[2], ["new.txt"]);
    assert.ok(patch.dirs.some((d) => d[0] === "0/a/c/d"));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
