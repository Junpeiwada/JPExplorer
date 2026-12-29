const test = require("node:test");
const assert = require("node:assert");
const Module = require("module");
const { folders } = require("../media/git.js");

// git.ts は vscode を読むので、偽物を差し込んでから読み込む
const fake = { extensions: {} };
const load = Module._load;
Module._load = function (request, ...rest) { return request === "vscode" ? fake : load.call(this, request, ...rest); };
const { GitStatus, letterOf } = require("../out/git.js");
Module._load = load;

const emitter = () => {
  const listeners = new Set();
  return {
    listeners,
    event: (f) => { listeners.add(f); return { dispose: () => listeners.delete(f) }; },
    fire: (v) => [...listeners].forEach((f) => f(v)),
  };
};
const change = (path, status) => ({ uri: { fsPath: path }, status });
const repo = (root, groups = {}) => {
  const changed = emitter();
  return {
    changed,
    rootUri: { toString: () => root },
    state: { indexChanges: [], workingTreeChanges: [], mergeChanges: [], ...groups, onDidChange: changed.event },
  };
};
const wait = (ms = 160) => new Promise((r) => setTimeout(r, ms));

async function start(repositories = [], { enabled = true } = {}) {
  const opened = emitter(), closed = emitter(), enablement = emitter();
  const api = { repositories, onDidOpenRepository: opened.event, onDidCloseRepository: closed.event };
  const git = {
    enabled,
    onDidChangeEnablement: enablement.event,
    getAPI: () => { if (!git.enabled) throw new Error("Git model not found"); return api; },
  };
  fake.extensions = { getExtension: () => ({ activate: async () => git }), onDidChange: emitter().event };
  const count = { n: 0 };
  const status = new GitStatus(() => count.n++);
  await wait();
  return { status, count, git, opened, closed, enablement };
}
const letters = (status) => Object.fromEntries(status.snapshot());

test("フォルダの印は変更を含むすべての祖先に付く", () => {
  assert.deepEqual([...folders({ "0/a/b/c.ts": "M" })].sort(), [["0", "M"], ["0/a", "M"], ["0/a/b", "M"]]);
  assert.equal(folders({}).size, 0);
  assert.equal(folders({ "0": "M" }).size, 0);
});

test("混ざったフォルダは C、M、U の順に強い", () => {
  for (const [a, b, want] of [["U", "M", "M"], ["M", "C", "C"], ["U", "C", "C"], ["U", "A", "M"], ["U", "D", "M"], ["U", "R", "M"], ["U", "U", "U"]]) {
    for (const [x, y] of [[a, b], [b, a]]) {
      assert.equal(folders({ "0/d/x": x, "0/d/y": y }).get("0/d"), want, `${x} と ${y}`);
    }
  }
});

test("下で打ち切っても、上のフォルダには強い印が届く", () => {
  const out = folders({ "0/a/x/1": "U", "0/a/y/2": "C", "0/a/y/3": "M", "1/z": "U" });
  assert.deepEqual([out.get("0"), out.get("0/a"), out.get("0/a/x"), out.get("0/a/y"), out.get("1")], ["C", "C", "U", "C", "U"]);
});

test("状態の番号を文字にする", () => {
  const got = Array.from({ length: 19 }, (_, i) => letterOf(i) ?? "-").join("");
  assert.equal(got, "MADRAMDU-ARMCCCCCCC");
  assert.equal(letterOf(19), undefined);
});

test("同じファイルは C、U、作業ツリー、ステージの順で選ぶ", async () => {
  const { status } = await start([repo("/r", {
    indexChanges: [change("/r/both", 1), change("/r/deleted", 2), change("/r/conflict", 0), change("/r/staged", 3)],
    workingTreeChanges: [change("/r/both", 5), change("/r/untracked", 5)],
    mergeChanges: [change("/r/conflict", 18)],
    untrackedChanges: [change("/r/deleted", 7), change("/r/untracked", 7), change("/r/nested/", 7), change("/r/ignored", 8)],
  })]);
  assert.deepEqual(letters(status), {
    "/r/both": "M", "/r/deleted": "U", "/r/conflict": "C", "/r/staged": "R", "/r/untracked": "U", "/r/nested": "U",
  });
  status.dispose();
});

test("untrackedChanges が無くても動き、未登録は作業ツリー側から拾う", async () => {
  const { status } = await start([repo("/r", { workingTreeChanges: [change("/r/new", 7)] })]);
  assert.deepEqual(letters(status), { "/r/new": "U" });
  status.dispose();
});

test("続けて起きた変化は1回にまとめ、dispose 後は呼ばない", async () => {
  const r = repo("/r");
  const { status, count } = await start([r]);
  assert.equal(count.n, 1);
  r.changed.fire(); r.changed.fire(); r.changed.fire();
  assert.equal(count.n, 1);
  await wait();
  assert.equal(count.n, 2);
  r.changed.fire();
  status.dispose();
  await wait();
  assert.equal(count.n, 2);
  assert.equal(r.changed.listeners.size, 0);
});

test("あとから開閉されるリポジトリを追う", async () => {
  const { status, count, opened, closed } = await start();
  assert.equal(status.snapshot().size, 0);
  const r = repo("/r", { workingTreeChanges: [change("/r/a", 5)] });
  opened.fire(r);
  await wait();
  assert.deepEqual(letters(status), { "/r/a": "M" });
  // 閉じるときは別の包みが届く
  closed.fire(repo("/r"));
  await wait();
  assert.equal(status.snapshot().size, 0);
  assert.equal(r.changed.listeners.size, 0);
  assert.equal(count.n, 2);
  status.dispose();
});

test("Git が無効なら空で、有効と無効の切り替えに追従する", async () => {
  const r = repo("/r", { workingTreeChanges: [change("/r/a", 5)] });
  const { status, count, git, enablement } = await start([r], { enabled: false });
  assert.equal(status.snapshot().size, 0);
  git.enabled = true; enablement.fire(true);
  await wait();
  assert.equal(status.snapshot().size, 1);
  git.enabled = false; enablement.fire(false);
  await wait();
  assert.equal(status.snapshot().size, 0);
  assert.equal(count.n, 2);
  status.dispose();
});

test("Git 拡張が無くても、起動に失敗しても落ちない", async (t) => {
  t.mock.method(console, "warn", () => {});
  const changes = emitter();
  let extension;
  fake.extensions = { getExtension: () => extension, onDidChange: changes.event };
  const status = new GitStatus(() => {});
  assert.equal(status.snapshot().size, 0);
  extension = { activate: async () => { throw new Error("失敗"); } };
  changes.fire();
  await wait();
  assert.equal(status.snapshot().size, 0);
  status.dispose();
});

test("起動に失敗したら、次に拡張が変化したときにもう一度試す", async (t) => {
  t.mock.method(console, "warn", () => {});
  const changes = emitter(), opened = emitter(), closed = emitter(), enablement = emitter();
  const r = repo("/r", { workingTreeChanges: [change("/r/a", 5)] });
  const api = { repositories: [r], onDidOpenRepository: opened.event, onDidCloseRepository: closed.event };
  let tries = 0;
  const activate = async () => {
    if (++tries < 3) throw new Error("失敗");
    return { enabled: true, onDidChangeEnablement: enablement.event, getAPI: () => api };
  };
  fake.extensions = { getExtension: () => ({ activate }), onDidChange: changes.event };
  const status = new GitStatus(() => {});
  await wait();
  // 変化が無いうちは繰り返さない
  assert.equal(tries, 1);
  changes.fire();
  await wait();
  assert.equal(tries, 2);
  assert.equal(changes.listeners.size, 1);
  changes.fire();
  await wait();
  assert.deepEqual(letters(status), { "/r/a": "M" });
  assert.equal(changes.listeners.size, 0);
  status.dispose();
});

test("起動を待つあいだに dispose したら、何も購読せず知らせない", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const fails of [false, true]) {
    const changes = emitter(), opened = emitter(), closed = emitter(), enablement = emitter();
    const r = repo("/r", { workingTreeChanges: [change("/r/a", 5)] });
    const api = { repositories: [r], onDidOpenRepository: opened.event, onDidCloseRepository: closed.event };
    let settle;
    const activating = new Promise((resolve, reject) => {
      settle = () => fails ? reject(new Error("失敗")) : resolve({ enabled: true, onDidChangeEnablement: enablement.event, getAPI: () => api });
    });
    fake.extensions = { getExtension: () => ({ activate: () => activating }), onDidChange: changes.event };
    let calls = 0;
    const status = new GitStatus(() => calls++);
    status.dispose();
    settle();
    await wait();
    for (const e of [changes, opened, closed, enablement, r.changed]) assert.equal(e.listeners.size, 0);
    assert.equal(calls, 0);
  }
});

test("拡張が無いまま dispose したら、監視を外す", () => {
  const changes = emitter();
  fake.extensions = { getExtension: () => undefined, onDidChange: changes.event };
  const status = new GitStatus(() => {});
  assert.equal(changes.listeners.size, 1);
  status.dispose();
  assert.equal(changes.listeners.size, 0);
});
