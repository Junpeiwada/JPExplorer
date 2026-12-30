import * as crypto from "crypto";
import * as path from "path";
import * as vscode from "vscode";
import { readDetails } from "./details";
import { FileIndex } from "./fileIndex";
import { ANY_APP_CONTEXT, findApp, FOLDER_APPS, openInApp } from "./folderApps";
import { GitStatus } from "./git";
import { Helper } from "./helper";
import { isMac, platform } from "./platform";
import { Icons } from "./icons";
import type { EditKind, FromWebview, GitLetter, OpenMode, PreviewData, PreviewInfo, ToWebview } from "./messages";
import { listedPath, Operations } from "./operations";
import { loadPreview, LocalPreview } from "./preview";

const VIEW_ID = "jpexplorer.view";
const UPDATE_DELAY_MS = 250;
const PREVIEW_PICTURE_PX = 1024;
const PREVIEW_WAIT_MS = 2000;

type Place = "view" | "panel";
/** 右クリックメニューから渡る内容 */
interface MenuItem { key?: string; jpPlace?: string }

class Explorer implements vscode.WebviewViewProvider, vscode.Disposable {
  /** 走査が終わったものだけを入れる。最初の走査が済むまでは無い */
  private index: FileIndex | undefined;
  private readonly helper: Helper;
  private readonly icons: Icons;
  private readonly git: GitStatus;
  private readonly operations: Operations;
  /** 右クリックの対象を決めるための、画面ごとの選択 */
  private readonly selections = new Map<vscode.Webview, string[]>();
  /** 同じフォルダへの返事が、頼まれた順に届くようにする列 */
  private readonly detailQueues = new WeakMap<vscode.Webview, Map<string, Promise<void>>>();
  /** 画面ごとの、最後に頼まれたプレビューと読み込みの列 */
  private readonly previews = new WeakMap<vscode.Webview, { seq: number; queue: Promise<unknown> }>();
  /** ファイル操作の最中は、監視による更新を待たせる */
  private holding = 0;
  private readonly webviews = new Set<vscode.Webview>();
  private readonly ready = new Set<vscode.Webview>();
  private view: vscode.WebviewView | undefined;
  private panel: vscode.WebviewPanel | undefined;
  private watchers: vscode.Disposable[] = [];
  private readonly disposables: vscode.Disposable[] = [];
  private readonly changed = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  /** 走査と差分更新を順番に実行するための列 */
  private queue: Promise<void> = Promise.resolve();
  private started = false;
  private focusWhenReady = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.helper = new Helper(context.asAbsolutePath("bin/iconhelper"));
    this.icons = new Icons(this.helper, vscode.Uri.joinPath(context.globalStorageUri, "icons").fsPath,
      isMac ? undefined : context.asAbsolutePath("media/icons"));
    this.git = new GitStatus(() => this.postGit([...this.ready]));
    this.operations = new Operations(this.helper, {
      index: () => this.index,
      renamed: (moves) => this.enqueue(async () => this.post({ type: "renamed", moves })),
      updateDirs: (dirs) => this.updateDirs(dirs),
      select: (webview, keys) => this.selectLater(webview, keys),
      hold: async () => {
        this.holding++;
        // 先に積んだ知らせが、操作の結果より後にならないようにする
        await this.queue;
        return () => { this.holding--; };
      },
    });
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => { this.updateTitle(); this.reload(); }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("jpexplorer.exclude") || e.affectsConfiguration("files.exclude")) { this.reload(); }
      }),
      vscode.window.tabGroups.onDidChangeTabs(() => this.postActive()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.postActive())
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.updateTitle();
    this.attach(view.webview);
    view.onDidDispose(() => { this.detach(view.webview); this.view = undefined; });
  }

  /** 見出しは VSCode が「JP Explorer: 表示名」の形で作る。変えられるのは表示名だけ。 */
  private updateTitle(): void {
    if (this.view) { this.view.title = vscode.workspace.name ?? "ファイル"; }
  }

  openPanel(): void {
    if (this.panel) { this.panel.reveal(); return; }
    const panel = vscode.window.createWebviewPanel("jpexplorer.panel", "JP Explorer", vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
    });
    // 閉じた後は panel.webview を読むだけで例外になるので、先に控える
    const webview = panel.webview;
    this.panel = panel;
    this.attach(webview);
    panel.onDidDispose(() => { this.panel = undefined; this.detach(webview); });
  }

  async focusFilter(): Promise<void> {
    this.focusWhenReady = true;
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    if (this.view && this.ready.has(this.view.webview)) {
      this.focusWhenReady = false;
      void this.view.webview.postMessage({ type: "focusFilter" });
    }
  }

  post(message: ToWebview): void {
    for (const w of this.ready) { void w.postMessage(message); }
  }

  reload(): void {
    if (!this.started) { return; }
    // フォルダ構成が変わったら、プレビューで読める場所も変える
    if (this.panel) { this.panel.webview.options = this.options("panel"); }
    this.enqueue(() => this.rescan());
  }

  /** 全体を読み直す。this.queue の中で呼ぶ */
  private async rescan(): Promise<void> {
    const folders = fileFolders();
    const next = new FileIndex(folders.map((f) => f.uri.fsPath), readExcluded());
    // 走査中の変化は next のキーで控える。その更新は列で後になるので、差し替えた後の一覧に効く
    this.watch(folders, next);
    await next.scanAll();
    this.index = next;
    for (const w of this.ready) { this.postFull(w); }
  }

  pathOf(key: unknown): string | undefined {
    return listedPath(this.index, key);
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.git.dispose();
    this.icons.dispose();
    this.helper.dispose();
    for (const d of [...this.watchers, ...this.disposables]) { d.dispose(); }
  }

  /** 名前の入力は一覧の中で行うので、右クリックされた画面に始めてもらう */
  startEdit(kind: EditKind, item?: MenuItem): void {
    void this.webviewAt(item?.jpPlace)?.postMessage({ type: "edit", kind, key: item?.key });
  }

  trash(item: MenuItem): Promise<void> {
    return this.operations.trash(this.targets(item));
  }

  duplicate(item: MenuItem): Promise<void> {
    return this.operations.duplicate(this.webviewAt(item.jpPlace), this.targets(item));
  }

  copyPaths(item: MenuItem, relative: boolean): Thenable<void> {
    const lines = this.targets(item).flatMap((key) => {
      const file = this.pathOf(key);
      return file === undefined ? [] : [relative ? key.split("/").slice(1).join(path.sep) : file];
    });
    return vscode.env.clipboard.writeText(lines.join("\n"));
  }

  /** 右クリックされたものが選択に含まれていれば、選択全部が対象 */
  private targets(item: MenuItem): string[] {
    const webview = this.webviewAt(item.jpPlace);
    const selected = (webview && this.selections.get(webview)) ?? [];
    return selected.includes(item.key!) ? selected : [item.key!];
  }

  private webviewAt(place: string | undefined): vscode.Webview | undefined {
    return place === "panel" ? this.panel?.webview : this.view?.webview;
  }

  /** 失敗や空振りで選ぶものが無くても、画面が頼んだときの選択を控え続けないように知らせる */
  private finished(webview: vscode.Webview): void { this.selectLater(webview, []); }

  private selectLater(webview: vscode.Webview, keys: string[]): void {
    this.enqueue(async () => { if (this.ready.has(webview)) { void webview.postMessage({ type: "select", keys }); } });
  }

  private enqueue(job: () => Promise<void>): void {
    this.queue = this.queue.then(job).catch((e) => console.error("[JP Explorer]", e));
  }

  private options(place: Place): vscode.WebviewOptions {
    const roots = [vscode.Uri.joinPath(this.context.extensionUri, "media"), vscode.Uri.file(this.icons.cacheDir)];
    // 画像のプレビューは大きな画面だけなので、サイドバーには読ませる場所を足さない
    if (place === "panel") { roots.push(...fileFolders().map((f) => f.uri)); }
    return { enableScripts: true, localResourceRoots: roots };
  }

  private attach(webview: vscode.Webview): void {
    const place: Place = webview === this.view?.webview ? "view" : "panel";
    webview.options = this.options(place);
    webview.onDidReceiveMessage((m: FromWebview) => this.onMessage(webview, m));
    this.webviews.add(webview);
    webview.html = html(webview, vscode.Uri.joinPath(this.context.extensionUri, "media"), place);
    if (!this.started) { this.started = true; this.reload(); }
  }

  private detach(webview: vscode.Webview): void {
    this.webviews.delete(webview);
    this.ready.delete(webview);
    this.selections.delete(webview);
  }

  private onMessage(webview: vscode.Webview, m: FromWebview): void {
    switch (m.type) {
      case "ready":
        this.selections.delete(webview);
        this.enqueue(async () => {
          if (!this.webviews.has(webview)) { return; }
          this.ready.add(webview);
          this.postFull(webview);
          if (this.focusWhenReady && webview === this.view?.webview) {
            this.focusWhenReady = false;
            void webview.postMessage({ type: "focusFilter" });
          }
        });
        break;
      case "open": {
        const file = this.pathOf(m.key);
        // 大きく開いた画面からは、その画面を隠さないよう隣に開く
        if (file) { void openFile(file, m.mode, webview === this.panel?.webview); }
        break;
      }
      case "reveal": {
        const file = this.pathOf(m.key);
        if (file) { void vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(file)); }
        break;
      }
      case "create":
        void this.operations.create(webview, m.parent, m.name, m.kind).then((created) => {
          this.finished(webview);
          if (created && m.kind === "file") { return openFile(created, "text", webview === this.panel?.webview); }
        });
        break;
      case "rename":
        void this.operations.rename(webview, m.key, m.name).then(() => this.finished(webview));
        break;
      case "trash":
        void this.operations.trash(m.keys);
        break;
      case "move":
        void this.operations.move(webview, m.keys, m.to).then(() => this.finished(webview));
        break;
      case "undo":
        void this.operations.undo(webview).then(() => this.finished(webview));
        break;
      case "selection":
        this.selections.set(webview, m.keys.filter((k) => typeof k === "string"));
        break;
      case "icons":
        for (const key of m.keys) {
          void this.icons.icon(key).then((f) => this.postImage(webview, "icon", key, f));
        }
        break;
      case "thumbs":
        for (const key of m.keys) {
          const file = this.pathOf(key);
          if (file) { void this.icons.thumbnail(file).then((f) => this.postImage(webview, "thumb", key, f)); }
        }
        break;
      case "details":
        for (const dir of m.dirs) { this.sendDetails(webview, dir); }
        break;
      case "preview":
        void this.sendPreview(webview, m.seq, m.keys);
        break;
    }
  }

  private sendDetails(webview: vscode.Webview, dir: string): void {
    let queues = this.detailQueues.get(webview);
    if (!queues) { this.detailQueues.set(webview, queues = new Map()); }
    const next: Promise<void> = (queues.get(dir) ?? Promise.resolve()).then(async () => {
      const entry = this.index?.dirs.get(dir);
      const folder = entry && this.index?.toPath(dir);
      const files = folder ? await readDetails(folder, entry![2]).catch(() => ({})) : {};
      if (this.webviews.has(webview)) { void webview.postMessage({ type: "details", dir, files }); }
    }).catch((e) => console.error("[JP Explorer]", e)).finally(() => {
      if (queues.get(dir) === next) { queues.delete(dir); }
    });
    queues.set(dir, next);
  }

  private async sendPreview(webview: vscode.Webview, seq: number, keys: string[]): Promise<void> {
    let state = this.previews.get(webview);
    if (!state) { this.previews.set(webview, state = { seq, queue: Promise.resolve() }); }
    state.seq = seq;
    const latest = () => state.seq === seq;
    // 続けて選んでも読み込みが積み上がらないように1本ずつ。順番が来た時に古ければ読まない
    const loading = state.queue.then(() => latest()
      ? loadPreview(keys.map((k) => this.pathOf(k)).filter((f): f is string => f !== undefined))
      : undefined);
    // 応答しないディスクのファイルがあっても、次の選択のプレビューまでは止めない
    state.queue = Promise.race([loading.then(() => undefined, () => undefined), new Promise<void>((r) => setTimeout(r, PREVIEW_WAIT_MS))]);
    let data: PreviewData;
    try {
      const local = await loading;
      // 時間のかかる絵の作成は列の外。次の選択を待たせない
      data = local && latest()
        ? await this.toPreviewData(webview, local)
        : { kind: "none", name: "", reason: "選び直されました" };
    } catch (e) {
      console.warn("[JP Explorer] プレビューを作れません", e);
      data = { kind: "none", name: "", reason: "読み込めませんでした" };
    }
    if (this.webviews.has(webview)) { void webview.postMessage({ type: "preview", seq, data }); }
  }

  private async toPreviewData(webview: vscode.Webview, local: LocalPreview): Promise<PreviewData> {
    const info: PreviewInfo = { name: local.name, mtimeMs: local.mtimeMs, size: local.size };
    const uriOf = (file: string) => webview.asWebviewUri(vscode.Uri.file(file)).toString();
    switch (local.kind) {
      case "image":
        // 同じ場所のまま中身が変わっても、古い絵が出ないようにする
        return { ...info, kind: "image", uri: `${uriOf(local.file)}?v=${Math.round(local.mtimeMs ?? 0)}` };
      case "quicklook": {
        const picture = await this.icons.thumbnail(local.file, PREVIEW_PICTURE_PX);
        return picture
          ? { ...info, kind: "picture", uri: uriOf(picture) }
          : { ...info, kind: "none", reason: "この種類は表示できません" };
      }
      case "markdown": {
        try {
          const rendered = await vscode.commands.executeCommand<string>("markdown.api.render", local.text);
          if (typeof rendered === "string") { return { ...info, kind: "markdown", html: rendered, truncated: local.truncated }; }
        } catch (e) {
          console.warn("[JP Explorer] Markdown を変換できません", e);
        }
        return { ...info, kind: "text", text: local.text, truncated: local.truncated };
      }
      default:
        return local;
    }
  }

  private postImage(webview: vscode.Webview, type: string, key: string, file: string | undefined): void {
    if (!this.webviews.has(webview)) { return; }
    void webview.postMessage({ type, key, uri: file && webview.asWebviewUri(vscode.Uri.file(file)).toString() });
  }

  private postFull(webview: vscode.Webview): void {
    if (!this.index) { return; }
    const names = this.index.roots.map((r) => path.basename(r));
    void webview.postMessage({ type: "full", roots: names, dirs: [...this.index.dirs.values()] });
    void webview.postMessage({ type: "active", key: this.activeKey() });
    this.postGit([webview]);
  }

  private postGit(webviews: vscode.Webview[]): void {
    if (!this.index || !webviews.length) { return; }
    const states: Record<string, GitLetter> = {};
    for (const [file, letter] of this.git.snapshot()) {
      const key = this.index.toKey(file);
      if (key) { states[key] = letter; }
    }
    for (const w of webviews) { void w.postMessage({ type: "git", states }); }
  }

  private activeKey(): string | undefined {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    const uri =
      input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputNotebook
        ? input.uri
        : input instanceof vscode.TabInputTextDiff ? input.modified : undefined;
    return uri?.scheme === "file" ? this.index?.toKey(uri.fsPath) : undefined;
  }

  private postActive(): void { this.post({ type: "active", key: this.activeKey() }); }

  private watch(folders: vscode.WorkspaceFolder[], index: FileIndex): void {
    for (const w of this.watchers) { w.dispose(); }
    // 控えていたキーはルート番号が変わっているかもしれない。続く走査で拾えるので捨てる
    this.changed.clear();
    this.watchers = folders.map((folder) => {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "**/*"));
      const onNames = (uri: vscode.Uri) => {
        const key = index.toKey(uri.fsPath);
        if (!key?.includes("/")) { return; }
        this.changed.add(key.slice(0, key.lastIndexOf("/")));
        // 続けて変わっても更新が先送りされ続けないよう、最初の変化から数える
        this.timer ??= setTimeout(() => this.flush(), UPDATE_DELAY_MS);
      };
      w.onDidCreate(onNames);
      w.onDidDelete(onNames);
      w.onDidChange((uri) => {
        const key = index.toKey(uri.fsPath);
        if (key) { this.post({ type: "modified", key }); }
      });
      return w;
    });
  }

  private flush(): void {
    if (this.holding) {
      this.timer = setTimeout(() => this.flush(), UPDATE_DELAY_MS);
      return;
    }
    this.timer = undefined;
    const dirs = [...this.changed];
    this.changed.clear();
    this.updateDirs(dirs);
  }

  private updateDirs(dirs: string[]): void {
    if (!dirs.length) { return; }
    this.enqueue(async () => {
      if (!this.index) { return; }
      const patch = await this.index.update(dirs);
      // 列の後ろに回すと select が full より先に届くので、この順番の中で読み直す
      if (!patch) { await this.rescan(); return; }
      if (patch.dirs.length) { this.post({ type: "patch", ...patch }); }
    });
  }
}

const fileFolders = () => (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file");

function readExcluded(): Set<string> {
  const names = new Set(vscode.workspace.getConfiguration("jpexplorer").get<string[]>("exclude", []));
  const standard = vscode.workspace.getConfiguration("files").get<Record<string, unknown>>("exclude", {});
  for (const [glob, on] of Object.entries(standard)) {
    const m = /^\*\*\/([^*?{}[\]/]+)$/.exec(glob);
    if (m && on === true) { names.add(m[1]); }
  }
  return names;
}

async function openFile(file: string, mode: OpenMode, beside: boolean): Promise<void> {
  const uri = vscode.Uri.file(file);
  const options: vscode.TextDocumentShowOptions = {
    preview: mode !== "pin",
    preserveFocus: mode === "preview",
    viewColumn: beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active,
  };
  const markdown = /\.(md|markdown)$/i.test(file)
    && vscode.workspace.getConfiguration("jpexplorer").get<boolean>("markdownPreview", true);
  try {
    if (mode === "text") {
      await vscode.commands.executeCommand("vscode.openWith", uri, "default", options);
    } else if (markdown) {
      await vscode.commands.executeCommand("vscode.openWith", uri, "vscode.markdown.preview.editor", options);
    } else {
      await vscode.commands.executeCommand("vscode.open", uri, options);
    }
  } catch (e) {
    void vscode.window.showErrorMessage(`開けませんでした: ${path.basename(file)}（${e instanceof Error ? e.message : e}）`);
  }
}

function html(webview: vscode.Webview, media: vscode.Uri, place: Place): string {
  const nonce = crypto.randomBytes(16).toString("hex");
  const uri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
  return /* html */ `<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
${["main", "display", "preview", "drag"].map((n) => `<link rel="stylesheet" href="${uri(`${n}.css`)}">`).join("\n")}</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true, "jpPlace": "${place}"}' data-platform="${platform}">
<header>
  <div class="search">
    <svg viewBox="0 0 16 16"><circle cx="6.500" cy="6.500" r="4.500"/><path d="M10 10l4 4"/></svg>
    <input id="filter" type="text" placeholder="ファイル名で絞り込む" spellcheck="false" autocomplete="off" aria-label="ファイル名で絞り込む">
    <button id="clear" title="絞り込みを解除 (Esc)" hidden>×</button>
  </div>
  <div class="tools">
    <div class="segment">
      <button id="tree" title="ツリー表示"><svg viewBox="0 0 16 16"><path d="M2 4h12M5 8h9M5 12h9"/></svg></button>
      <button id="grid" title="アイコン表示"><svg viewBox="0 0 16 16"><path d="M2.500 2.500h4v4h-4zM9.500 2.500h4v4h-4zM2.500 9.500h4v4h-4zM9.500 9.500h4v4h-4z"/></svg></button>
    </div>
    <input id="size" type="range" title="アイコンの大きさ" aria-label="アイコンの大きさ">
    <button id="display" title="表示の設定">表示 ▾</button>
  </div>
  <nav id="crumbs" hidden></nav>
</header>
<div id="body"><main id="list" tabindex="0" data-vscode-context='{"jpArea": true}'><div id="space"></div></main><aside id="preview" hidden></aside></div>
<footer id="status">読み込み中…</footer>
${["model", "selection", "keys", "git", "drag", "display", "preview", "main"].map((n) => `<script nonce="${nonce}" src="${uri(`${n}.js`)}"></script>`).join("\n")}
</body></html>`;
}

export function activate(context: vscode.ExtensionContext): void {
  const explorer = new Explorer(context);
  const onItem = (id: string, run: (file: string, item: MenuItem) => unknown) =>
    vscode.commands.registerCommand(id, (item?: MenuItem) => {
      const file = explorer.pathOf(item?.key);
      if (file) { return run(file, item!); }
    });
  context.subscriptions.push(
    explorer,
    vscode.window.registerWebviewViewProvider(VIEW_ID, explorer, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("jpexplorer.focusFilter", () => explorer.focusFilter()),
    vscode.commands.registerCommand("jpexplorer.openPanel", () => explorer.openPanel()),
    vscode.commands.registerCommand("jpexplorer.refresh", () => explorer.reload()),
    vscode.commands.registerCommand("jpexplorer.collapseAll", () => explorer.post({ type: "collapseAll" })),
    vscode.commands.registerCommand("jpexplorer.newFile", (item) => explorer.startEdit("file", item)),
    vscode.commands.registerCommand("jpexplorer.newFolder", (item) => explorer.startEdit("dir", item)),
    vscode.commands.registerCommand("jpexplorer.rename", (item) => explorer.startEdit("rename", item)),
    onItem("jpexplorer.duplicate", (_, item) => explorer.duplicate(item)),
    // 「…Other」は macOS 以外で出す項目。動きは同じで、メニューの名前だけが違う
    ...["trash", "trashOther"].map((id) => onItem(`jpexplorer.${id}`, (_, item) => explorer.trash(item))),
    onItem("jpexplorer.openText", (f) => openFile(f, "text", false)),
    ...["openDefaultApp", "openDefaultAppOther"].map((id) => onItem(`jpexplorer.${id}`, (f) => vscode.env.openExternal(vscode.Uri.file(f)))),
    ...["revealFinder", "revealOther"].map((id) => onItem(`jpexplorer.${id}`, (f) => vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(f)))),
    ...FOLDER_APPS.map(({ name, command }) => onItem(command, async (f) => {
      try {
        const app = findApp(name);
        if (!app) { throw new Error("アプリが見つかりません"); }
        await openInApp(app, f);
      } catch (e) {
        void vscode.window.showErrorMessage(`${name} で開けませんでした: ${path.basename(f)}（${e instanceof Error ? e.message : e}）`);
      }
    })),
    onItem("jpexplorer.openTerminal", async (f) => {
      const stat = await vscode.workspace.fs.stat(vscode.Uri.file(f));
      const isDir = (stat.type & vscode.FileType.Directory) !== 0;
      vscode.window.createTerminal({ cwd: isDir ? f : path.dirname(f) }).show();
    }),
    onItem("jpexplorer.copyPath", (_, item) => explorer.copyPaths(item, false)),
    onItem("jpexplorer.copyRelativePath", (_, item) => explorer.copyPaths(item, true))
  );
  if (isMac) {
    updateFolderApps();
    // 後から入れたり消したりしたアプリも、ウィンドウに戻ったときに反映する
    context.subscriptions.push(vscode.window.onDidChangeWindowState((s) => { if (s.focused) { updateFolderApps(); } }));
  }
  showOnStartup();
}

/** 入っているアプリの項目だけを、右クリックメニューに出す */
function updateFolderApps(): void {
  const set = (key: string, value: boolean) => void vscode.commands.executeCommand("setContext", key, value);
  const found = FOLDER_APPS.map(({ name, context }) => {
    const installed = findApp(name) !== undefined;
    set(context, installed);
    return installed;
  });
  set(ANY_APP_CONTEXT, found.includes(true));
}

/** VSCode は開き直すと必ず標準エクスプローラーを出すので、設定がオンなら JP Explorer に切り替える。 */
function showOnStartup(): void {
  if (!vscode.workspace.workspaceFolders?.length) { return; }
  if (!vscode.workspace.getConfiguration("jpexplorer").get<boolean>("showOnStartup", false)) { return; }
  void vscode.commands.executeCommand(`${VIEW_ID}.focus`, { preserveFocus: true });
}

export function deactivate(): void {}
