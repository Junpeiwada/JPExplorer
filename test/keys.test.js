const test = require("node:test");
const assert = require("node:assert");
const { keyAction } = require("../media/keys.js");

const MAC = { mac: true }, WIN = { mac: false };
/** "Alt+Enter" のように書いたキーを押したときの操作。at は押した場所 */
function press(keys, at = MAC, repeat = false) {
  const parts = keys.split("+"), key = parts.pop();
  const has = (name) => parts.includes(name);
  return keyAction({
    key: key === "Space" ? " " : key, repeat,
    metaKey: has("Cmd"), ctrlKey: has("Ctrl"), altKey: has("Alt"), shiftKey: has("Shift"),
  }, at);
}

test("Enter は macOS の一覧では名前の変更、Windows では開く", () => {
  for (const place of [{}, { big: true }, { grid: true }]) {
    assert.equal(press("Enter", { ...MAC, ...place }), "rename");
    assert.equal(press("Enter", { ...WIN, ...place }), "openPin");
  }
});

test("絞り込み欄の Enter は、どちらの OS でも開く", () => {
  for (const os of [MAC, WIN]) assert.equal(press("Enter", { ...os, typing: true }), "openPin");
});

test("Option+Enter は編集画面で開く", () => {
  for (const os of [MAC, WIN]) {
    assert.equal(press("Alt+Enter", os), "openText");
    assert.equal(press("Alt+Enter", { ...os, typing: true }), "openText");
  }
});

test("Space はサイドバーでは仮表示、大きな画面では固定して開く", () => {
  for (const os of [MAC, WIN]) {
    assert.equal(press("Space", os), "openPreview");
    assert.equal(press("Space", { ...os, big: true }), "openPin");
  }
});

test("絞り込み欄では、文字と左右の矢印と削除を入力欄に任せる", () => {
  const at = { ...MAC, typing: true, grid: true };
  for (const key of ["Space", "a", "ArrowLeft", "ArrowRight", "Backspace", "Cmd+Backspace"]) assert.equal(press(key, at), undefined, key);
  assert.equal(press("Delete", { ...WIN, typing: true }), undefined);
  assert.equal(press("ArrowDown", at), "down");
  assert.equal(press("ArrowUp", at), "up");
});

test("ボタンの上の Enter と Space は、ボタンを押す操作に任せる", () => {
  for (const key of ["Enter", "Space"]) assert.equal(press(key, { ...MAC, button: true }), undefined);
});

test("押し続けても、名前の変更・開く・ゴミ箱・絞り込みの解除は繰り返さない", () => {
  for (const key of ["Enter", "Space", "Cmd+Backspace", "Escape"]) assert.equal(press(key, MAC, true), "none", key);
  assert.equal(press("ArrowDown", MAC, true), "down");
});

test("ドラッグ中は、ファイルを変える操作をしない", () => {
  for (const key of ["Enter", "F2", "Cmd+Backspace"]) assert.equal(press(key, { ...MAC, busy: true }), "none", key);
  assert.equal(press("Delete", { ...WIN, busy: true }), "none");
});

test("ゴミ箱は macOS が Cmd+Delete、Windows が Delete だけ", () => {
  assert.equal(press("Cmd+Backspace"), "trash");
  assert.equal(press("Backspace"), undefined);
  assert.equal(press("Delete"), undefined);
  assert.equal(press("Delete", WIN), "trash");
  assert.equal(press("Shift+Delete", WIN), undefined);
  assert.equal(press("Ctrl+Backspace", WIN), undefined);
});

test("名前の変更は F2 でもできる", () => {
  for (const os of [MAC, WIN]) assert.equal(press("F2", os), "rename");
});

test("左右の矢印は、ツリーでは開閉、アイコン表示では移動", () => {
  assert.equal(press("ArrowRight"), "expand");
  assert.equal(press("ArrowLeft"), "collapse");
  assert.equal(press("ArrowRight", { ...MAC, grid: true }), "next");
  assert.equal(press("ArrowLeft", { ...MAC, grid: true }), "previous");
});

test("アイコン表示では上のフォルダへ戻れる", () => {
  assert.equal(press("Cmd+ArrowUp", { ...MAC, grid: true }), "goUp");
  assert.equal(press("Alt+ArrowUp", { ...WIN, grid: true }), "goUp");
  assert.equal(press("Backspace", { ...MAC, grid: true }), "goUp");
  assert.equal(press("Cmd+ArrowUp"), undefined);
});

test("文字は絞り込み欄へ、修飾キー付きは VSCode へ渡す", () => {
  for (const key of ["a", "あ", "Shift+A"]) assert.equal(press(key), "type", key);
  for (const key of ["Cmd+c", "Ctrl+c", "Cmd+Enter", "Alt+a", "Tab"]) assert.equal(press(key), undefined, key);
});
