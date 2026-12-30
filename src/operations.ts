import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { DirEntry, FileIndex } from "./fileIndex";
import { create, duplicate, foldName, isTaken, isValidName, lstatIfExists, planMove } from "./fileOps";
import { Helper } from "./helper";
import type { Move } from "./messages";
import { isMac, UNDO_KEY } from "./platform";
import { UndoEntry, UndoStack, UndoStep } from "./undo";

export interface Host {
  index(): FileIndex | undefined;
  /** renamed → updateDirs → select の順に呼ぶので、画面にもこの順で届けること */
  renamed(moves: Move[]): void;
  updateDirs(dirs: string[]): void;
  select(webview: vscode.Webview, keys: string[]): void;
  /** 積んである知らせを送り終えてから返る。返した関数を呼ぶまで、ファイル監視による一覧の更新を待たせる */
  hold(): Promise<() => void>;
}

/** 大量に選んだときの照合が遅くならないように覚える。中身が変わると DirEntry ごと置き換わる */
const names = new WeakMap<DirEntry, Set<string>>();

/**
 * Webview から来るキーは信用せず、一覧に実際に載っているものだけをパスにする
 * （"0/." のような書き方で、一番上のフォルダなどを指せないようにする）
 */
export function listedPath(index: FileIndex | undefined, key: unknown): string | undefined {
  if (!index || typeof key !== "string") { return undefined; }
  if (index.dirs.has(key)) { return index.toPath(key); }
  const entry = index.dirs.get(parentOf(key));
  if (!entry) { return undefined; }
  let known = names.get(entry);
  if (!known) { names.set(entry, known = new Set([...entry[1], ...entry[2], ...entry[3]])); }
  return known.has(key.slice(key.lastIndexOf("/") + 1)) ? index.toPath(key) : undefined;
}

const parentOf = (key: string) => key.slice(0, Math.max(key.lastIndexOf("/"), 0));

/** 大文字小文字などの違いで取りこぼさないよう、畳んでから比べる */
function isWithin(file: string, parent: string): boolean {
  const a = foldName(file), b = foldName(parent);
  return a === b || a.startsWith(b + path.sep);
}

interface Item { key: string; path: string }

/** ファイルの変更と、その記録・取り消し。変更は1本の列で順番に行う */
export class Operations {
  private readonly undoStack: UndoStack;
  private queue: Promise<unknown> = Promise.resolve();
  /** 最後の操作が、ここからは戻せない削除だったときの呼び名 */
  private unrestorable: string | undefined;

  constructor(private readonly helper: Helper, private readonly host: Host) {
    this.undoStack = new UndoStack({
      move: (from, to) => moveOne(from, to),
      restore: async (from, to) => {
        // Node の rename は上書きするので、直前に確かめる
        if (await lstatIfExists(to)) { throw new Error(`戻す先に「${path.basename(to)}」が既にあります`); }
        await fs.promises.rename(from, to);
      },
      trash: async (target) => {
        if (!isMac) { await trashByVSCode(target); return; }
        if (!this.helper.available) { throw new Error("補助プログラムがないためゴミ箱を使えません。何も消していません"); }
        try { await this.helper.trash(target); } catch (e) {
          // 返事が無くても実際には入っていることがある。無くなっていれば一覧に反映させる
          if (await lstatIfExists(target)) { throw e; }
        }
      },
    });
  }

  /** 作れたら、そのパスを返す */
  async create(webview: vscode.Webview, parent: string, name: string, kind: "file" | "dir"): Promise<string | undefined> {
    if (!isValidName(name) || (kind !== "file" && kind !== "dir")) { return undefined; }
    const unchanged = this.sameFolders();
    let created: string | undefined;
    await this.serial(() => attempt(`「${name}」を作れませんでした`, async () => {
      unchanged();
      const dir = this.host.index()?.dirs.has(parent) ? this.host.index()!.toPath(parent) : undefined;
      if (!dir) { throw new Error("作成先のフォルダが見つかりません"); }
      const target = path.join(dir, name);
      await create(target, kind);
      this.record(`「${name}」の作成`, [target]);
      this.reflect(webview, [], [parent], [`${parent}/${name}`]);
      created = target;
    }));
    return created;
  }

  async rename(webview: vscode.Webview, key: string, name: string): Promise<void> {
    if (!isValidName(name)) { return; }
    const unchanged = this.sameFolders();
    await this.serial(() => attempt("名前を変更できませんでした", async () => {
      unchanged();
      const [{ path: source }] = this.items([key], true);
      const old = path.basename(source);
      if (old === name) { return; }
      const target = path.join(path.dirname(source), name);
      await moveOne(source, target);
      this.remember({ label: `「${old}」の名前の変更`, steps: [{ kind: "move", from: source, to: target }] });
      const parent = parentOf(key), to = `${parent}/${name}`;
      this.reflect(webview, [{ from: key, to }], [parent], [to]);
    }));
  }

  async move(webview: vscode.Webview, keys: string[], dest: string): Promise<void> {
    const unchanged = this.sameFolders();
    await this.serial(() => attempt("移動できませんでした", async () => {
      unchanged();
      const items = this.items(keys, true);
      const destDir = this.host.index()?.dirs.has(dest) ? this.host.index()!.toPath(dest) : undefined;
      if (!destDir) { throw new Error("移動先のフォルダが見つかりません"); }
      const plan = await planMove(items.map((i) => i.path), destDir);
      const keyOf = new Map(items.map((i) => [i.path, i.key]));
      const steps: UndoStep[] = [], moves: Move[] = [];
      let failure: string | undefined;
      for (const { from, to } of plan) {
        try { await moveOne(from, to); } catch (e) {
          failure = `「${path.basename(from)}」: ${reasonOf(e)}`
            + (moves.length ? `。${moves.length} 個は移動しました（${UNDO_KEY} で戻せます）` : "");
          break;
        }
        steps.push({ kind: "move", from, to });
        moves.push({ from: keyOf.get(from)!, to: `${dest}/${path.basename(to)}` });
      }
      if (plan.length) {
        this.remember({ label: labelOf(plan.slice(0, steps.length).map((m) => m.from), "移動"), steps });
        this.reflect(webview, moves, [dest, ...plan.map((m) => parentOf(keyOf.get(m.from)!))], moves.map((m) => m.to));
      }
      if (failure) { throw new Error(failure); }
    }));
  }

  async duplicate(webview: vscode.Webview | undefined, keys: string[]): Promise<void> {
    const unchanged = this.sameFolders();
    await this.serial(() => attempt("複製できませんでした", async () => {
      unchanged();
      const items = topmost(this.items(keys, false));
      const made: string[] = [], selected: string[] = [];
      let failure: string | undefined;
      for (const item of items) {
        try {
          const target = await duplicate(item.path);
          made.push(target);
          selected.push(`${parentOf(item.key)}/${path.basename(target)}`);
        } catch (e) {
          failure = `「${path.basename(item.path)}」: ${reasonOf(e)}`;
          break;
        }
      }
      this.record(labelOf(made, "複製"), made);
      // 失敗した分の作りかけが残ることもあるので、全部の親を読み直す
      this.reflect(webview, [], items.map((i) => parentOf(i.key)), selected);
      if (failure) { throw new Error(failure); }
    }));
  }

  async trash(keys: string[]): Promise<void> {
    const unchanged = this.sameFolders();
    let items: Item[] = [];
    /** 確認した時の実体。確認のあいだに入れ替わった別のものを消さないために控える */
    let seen: (fs.BigIntStats | undefined)[] = [];
    await attempt("ゴミ箱に入れられませんでした", async () => {
      const found = topmost(this.items(keys, true));
      seen = await Promise.all(found.map((i) => lstatIfExists(i.path)));
      items = found;
    });
    if (!items.length) { return; }

    // 確認を待つあいだに他の操作が止まらないよう、ここは列の外
    const what = items.length === 1 ? `「${path.basename(items[0].path)}」` : `${items.length} 個の項目`;
    const unsaved = dirtyFiles().some((file) => items.some((i) => isWithin(file, i.path)));
    const button = "ゴミ箱に入れる";
    const answer = await vscode.window.showWarningMessage(`${what}をゴミ箱に入れますか？`, {
      modal: true,
      detail: (unsaved ? "保存していない変更があるファイルは、エディタは開いたまま残ります。\n" : "")
        + (this.helper.available ? `${UNDO_KEY} で元に戻せます。` : isMac ? "Finder のゴミ箱から元に戻せます。" : "元に戻すときは、ゴミ箱を開いて戻してください。"),
    }, button);
    if (answer !== button) { return; }

    await this.serial(() => attempt(`${what}をゴミ箱に入れられませんでした`, async () => {
      unchanged();
      const steps: UndoStep[] = [], removed: string[] = [];
      let failure: string | undefined;
      for (const [i, item] of items.entries()) {
        const name = path.basename(item.path);
        try {
          const now = await lstatIfExists(item.path);
          if (!now) { throw new Error("見つかりません"); }
          if (now.ino !== seen[i]?.ino || now.dev !== seen[i]?.dev) { throw new Error("確認のあとに別のものに入れ替わりました"); }
          if (this.helper.available) {
            // 失敗しても別の方法で消し直さない（実際には入っていることがある）
            steps.push({ kind: "trash", from: item.path, to: await this.helper.trash(item.path) });
          } else {
            await trashByVSCode(item.path);
          }
          removed.push(item.path);
        } catch (e) {
          failure = `「${name}」: ${reasonOf(e)}` + (removed.length
            ? `。${removed.length} 個はゴミ箱に入れました${steps.length ? "（${UNDO_KEY} で戻せます）" : ""}` : "");
          break;
        }
      }
      this.remember({ label: labelOf(removed, "削除"), steps });
      if (removed.length && !steps.length) { this.unrestorable = labelOf(removed, "削除"); }
      this.reflect(undefined, [], items.map((i) => parentOf(i.key)), []);
      await closeTabs(removed);
      if (failure) { throw new Error(failure); }
    }));
  }

  async undo(webview: vscode.Webview): Promise<void> {
    await this.serial(() => attempt("取り消せませんでした", async () => {
      if (this.unrestorable) {
        // 黙って1つ前の操作を取り消すと、削除が戻ったと取り違える
        const label = this.unrestorable;
        this.unrestorable = undefined;
        throw new Error(`${label}はここからは戻せません。ゴミ箱を開いて戻してください。もう一度押すと、その前の操作を取り消します`);
      }
      const done = await this.undoStack.undo();
      if (!done) {
        void vscode.window.setStatusBarMessage("取り消せる操作はありません", 3000);
        return;
      }
      const index = this.host.index();
      const keyOf = (file: string) => index?.toKey(file);
      const renamed: Move[] = [], selected: string[] = [], dirs = new Set<string>();
      for (const { from, to } of done.moves) {
        // ゴミ箱から戻した分は、元のキーが無い
        const a = keyOf(from), b = keyOf(to);
        if (a?.includes("/") && b) { renamed.push({ from: a, to: b }); }
        if (b) { selected.push(b); }
      }
      for (const file of [...done.moves.flatMap((m) => [m.from, m.to]), ...done.removed]) {
        const dir = keyOf(path.dirname(file));
        if (dir !== undefined) { dirs.add(dir); }
      }
      this.reflect(webview, renamed, [...dirs], selected);
      await closeTabs(done.removed);
      if (done.error) {
        const partly = done.moves.length || done.removed.length ? "途中まで戻しました。" : "";
        throw new Error(`${done.label}: ${partly}${reasonOf(done.error)}`);
      }
    }));
  }

  /** 対象にするキーをパスにする。1つでも対象にできないものがあれば、全体をやめる。moving は元の場所から無くす操作 */
  private items(keys: unknown, moving: boolean): Item[] {
    if (!Array.isArray(keys)) { return []; }
    const roots = this.host.index()?.roots ?? [];
    return [...new Set<unknown>(keys)].map((key) => {
      if (typeof key === "string" && !key.includes("/")) { throw new Error("一番上のフォルダは変更できません"); }
      const file = listedPath(this.host.index(), key);
      if (!file) { throw new Error("対象が見つかりません"); }
      // ルートが入れ子だと、開いているフォルダが別のルートの中身としても指せる
      if (moving && roots.some((root) => isWithin(root, file))) { throw new Error("開いているフォルダやその親は変更できません"); }
      return { key: key as string, path: file };
    });
  }

  /** 受け付けた時点のルートを控える。待つあいだに変わると、同じキーが別の場所を指す */
  private sameFolders(): () => void {
    const roots = () => JSON.stringify(this.host.index()?.roots);
    const accepted = roots();
    return () => { if (roots() !== accepted) { throw new Error("フォルダ構成が変わったためやめました"); } };
  }

  /** 作ったものを記録する。ゴミ箱が使えないと取り消せず、それより古い記録も戻せなくなるので積まない */
  private record(label: string, files: string[]): void {
    if (isMac && !this.helper.available) { return; }
    this.remember({ label, steps: files.map((file) => ({ kind: "create", path: file })) });
  }

  private remember(entry: UndoEntry): void {
    if (entry.steps.length) { this.unrestorable = undefined; }
    this.undoStack.push(entry);
  }

  private reflect(webview: vscode.Webview | undefined, moves: Move[], dirs: string[], select: string[]): void {
    if (moves.length) { this.host.renamed(moves); }
    this.host.updateDirs([...new Set(dirs)]);
    if (webview && select.length) { this.host.select(webview, select); }
  }

  private serial(job: () => Promise<void>): Promise<void> {
    const result = this.queue.then(async () => {
      // 途中でファイル監視の更新が先に届くと、画面が開閉や選択を引き継げない
      const release = await this.host.hold();
      try { await job(); } finally { release(); }
    });
    this.queue = result.catch(() => undefined);
    return result;
  }
}

/** 同じ場所は1つにまとめ、親も選ばれているものを除く。ルートが入れ子だとキーが違っても同じ場所になるのでパスで見る */
function topmost(items: Item[]): Item[] {
  const byPath = new Map(items.map((i) => [foldName(i.path), i]));
  return [...byPath].filter(([file]) => {
    for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      if (byPath.has(dir)) { return false; }
    }
    return true;
  }).map(([, item]) => item);
}

const labelOf = (files: string[], what: string) =>
  files.length === 1 ? `「${path.basename(files[0])}」の${what}` : `${files.length} 個の${what}`;

/** 入った先は分からないので、取り消しでは戻せない */
const trashByVSCode = (file: string) => vscode.workspace.fs.delete(vscode.Uri.file(file), { recursive: true, useTrash: true });

/** 上書きせずに動かす。実際に動いていなければ投げる */
async function moveOne(from: string, to: string): Promise<void> {
  if (await isTaken(from, to)) { throw new Error("同じ名前のものが既にあります"); }
  // 大文字と小文字や NFC/NFD だけの違いは、編集として行うと何も起きずに成功扱いになる
  const sameName = foldName(from) === foldName(to);
  const source = vscode.Uri.file(from), dest = vscode.Uri.file(to);
  let failure: unknown;
  try {
    if (sameName) {
      await vscode.workspace.fs.rename(source, dest, { overwrite: false });
    } else {
      // 開いているエディタや、ほかの拡張による参照の書き換えも追従するよう、VSCode の編集として行う
      const edit = new vscode.WorkspaceEdit();
      edit.renameFile(source, dest, { overwrite: false });
      if (!await vscode.workspace.applyEdit(edit)) { failure = new Error("VSCode が変更を受け付けませんでした"); }
    }
  } catch (e) {
    failure = e;
  }
  // 成否は戻り値ではなくディスクで判断する（記録と実際をずらさないため）
  const moved = sameName
    ? (await fs.promises.readdir(path.dirname(to))).includes(path.basename(to))
    : !await lstatIfExists(from) && !!await lstatIfExists(to);
  if (!moved) { throw failure ?? new Error("変更されませんでした"); }
}

function tabUris(input: unknown): vscode.Uri[] {
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook) {
    return [input.uri];
  }
  return input instanceof vscode.TabInputTextDiff || input instanceof vscode.TabInputNotebookDiff ? [input.original, input.modified] : [];
}

const allTabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
const filesOf = (uris: vscode.Uri[]) => uris.filter((u) => u.scheme === "file").map((u) => u.fsPath);

// ノートブックやカスタムエディタは textDocuments に出ないので、タブも見る
const dirtyFiles = () => filesOf([
  ...vscode.workspace.textDocuments.filter((d) => d.isDirty).map((d) => d.uri),
  ...allTabs().filter((t) => t.isDirty).flatMap((t) => tabUris(t.input)),
]);

/** 消したものを開いているタブを閉じる。保存していない変更があるものは残す */
async function closeTabs(removed: string[]): Promise<void> {
  if (!removed.length) { return; }
  const dirty = dirtyFiles();
  const tabs = allTabs().filter((tab) => {
    if (tab.isDirty) { return false; }
    const files = filesOf(tabUris(tab.input));
    // プレビューのタブ自体は未保存でなくても、元の文書が未保存なら残す
    return !files.some((f) => dirty.includes(f)) && files.some((f) => removed.some((r) => isWithin(f, r)));
  });
  if (!tabs.length) { return; }
  try { await vscode.window.tabGroups.close(tabs, true); } catch (e) { console.warn("[JP Explorer] タブを閉じられません", e); }
}

function reasonOf(e: unknown): string {
  if ((e as NodeJS.ErrnoException)?.code === "EEXIST") { return "同じ名前のものが既にあります"; }
  return e instanceof Error ? e.message : String(e);
}

async function attempt(failure: string, run: () => Promise<void>): Promise<void> {
  try { await run(); } catch (e) {
    void vscode.window.showErrorMessage(`${failure}（${reasonOf(e)}）`);
  }
}
