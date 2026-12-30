const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { ANY_APP_CONTEXT, FOLDER_APPS, findApp } = require("../out/folderApps.js");
const { contributes } = require("../package.json");

test("入っているアプリだけを、前の置き場所から順に見つける", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jpx-"));
  try {
    const [a, b] = ["a", "b"].map((d) => path.join(tmp, d));
    fs.mkdirSync(path.join(b, "Vidspire.app"), { recursive: true });
    assert.equal(findApp("Vidspire", [a, b]), path.join(b, "Vidspire.app"));
    assert.equal(findApp("Imagespire", [a, b]), undefined);
    fs.mkdirSync(path.join(a, "Vidspire.app"), { recursive: true });
    assert.equal(findApp("Vidspire", [a, b]), path.join(a, "Vidspire.app"));
  } finally { fs.rmSync(tmp, { recursive: true }); }
});

test("メニューの定義が、アプリの一覧と合っている", () => {
  const items = contributes.menus["jpexplorer.folderApps"];
  assert.deepEqual(items.map((i) => [i.command, i.when]), FOLDER_APPS.map((a) => [a.command, a.context]));
  for (const { name, command } of FOLDER_APPS) {
    assert.equal(contributes.commands.find((c) => c.command === command).title, `${name} で開く`);
    assert.equal(contributes.menus.commandPalette.find((c) => c.command === command).when, "false");
  }
  const parent = contributes.menus["webview/context"].find((i) => i.submenu === "jpexplorer.folderApps");
  assert.ok(parent.when.includes(ANY_APP_CONTEXT));
});
