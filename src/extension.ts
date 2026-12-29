import * as crypto from "crypto";
import * as path from "path";
import * as vscode from "vscode";
import { FileIndex } from "./fileIndex";
import { Icons } from "./icons";

type OpenMode = "preview" | "pin" | "text";
type FromWebview =
  | { type: "ready" }
  | { type: "open"; key: string; mode: OpenMode }
  | { type: "reveal"; key: string }
  | { type: "icons"; keys: string[] }
  | { type: "thumbs"; keys: string[] };

const VIEW_ID = "jpexplorer.view";
const UPDATE_DELAY_MS = 250;

class Explorer implements vscode.WebviewViewProvider, vscode.Disposable {
  private index!: FileIndex;
  private readonly icons: Icons;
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
    this.icons = new Icons(
      context.asAbsolutePath("bin/iconhelper"),
      vscode.Uri.joinPath(context.globalStorageUri, "icons").fsPath
    );
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.reload()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("jpexplorer.exclude") || e.affectsConfiguration("files.exclude")) { this.reload(); }
      }),
      vscode.window.tabGroups.onDidChangeTabs(() => this.postActive()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.postActive())
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.attach(view.webview);
    view.onDidDispose(() => { this.detach(view.webview); this.view = undefined; });
  }

  openPanel(): void {
    if (this.panel) { this.panel.reveal(); return; }
    const panel = vscode.window.createWebviewPanel("jpexplorer.panel", "JP Explorer", vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
    });
    this.panel = panel;
    this.attach(panel.webview);
    panel.onDidDispose(() => { this.detach(panel.webview); this.panel = undefined; });
  }

  async focusFilter(): Promise<void> {
    this.focusWhenReady = true;
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    if (this.view && this.ready.has(this.view.webview)) {
      this.focusWhenReady = false;
      void this.view.webview.postMessage({ type: "focusFilter" });
    }
  }

  post(message: unknown): void {
    for (const w of this.ready) { void w.postMessage(message); }
  }

  reload(): void {
    if (!this.started) { return; }
    this.enqueue(async () => {
      const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file");
      this.index = new FileIndex(folders.map((f) => f.uri.fsPath), readExcluded());
      this.watch(folders);
      await this.index.scanAll();
      for (const w of this.ready) { this.postFull(w); }
    });
  }

  pathOf(key: unknown): string | undefined {
    return typeof key === "string" ? this.index?.toPath(key) : undefined;
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.icons.dispose();
    for (const d of [...this.watchers, ...this.disposables]) { d.dispose(); }
  }

  private enqueue(job: () => Promise<void>): void {
    this.queue = this.queue.then(job).catch((e) => console.error("[JP Explorer]", e));
  }

  private attach(webview: vscode.Webview): void {
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    webview.options = { enableScripts: true, localResourceRoots: [media, vscode.Uri.file(this.icons.cacheDir)] };
    webview.onDidReceiveMessage((m: FromWebview) => this.onMessage(webview, m));
    this.webviews.add(webview);
    webview.html = html(webview, media);
    if (!this.started) { this.started = true; this.reload(); }
  }

  private detach(webview: vscode.Webview): void {
    this.webviews.delete(webview);
    this.ready.delete(webview);
  }

  private onMessage(webview: vscode.Webview, m: FromWebview): void {
    switch (m.type) {
      case "ready":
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
    }
  }

  private postImage(webview: vscode.Webview, type: string, key: string, file: string | undefined): void {
    if (!this.webviews.has(webview)) { return; }
    void webview.postMessage({ type, key, uri: file && webview.asWebviewUri(vscode.Uri.file(file)).toString() });
  }

  private postFull(webview: vscode.Webview): void {
    const names = this.index.roots.map((r) => path.basename(r));
    void webview.postMessage({ type: "full", roots: names, dirs: [...this.index.dirs.values()] });
    void webview.postMessage({ type: "active", key: this.activeKey() });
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

  private watch(folders: vscode.WorkspaceFolder[]): void {
    for (const w of this.watchers) { w.dispose(); }
    this.watchers = folders.map((folder) => {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, "**/*"));
      const onNames = (uri: vscode.Uri) => {
        const key = this.index.toKey(uri.fsPath);
        if (!key?.includes("/")) { return; }
        this.changed.add(key.slice(0, key.lastIndexOf("/")));
        // 続けて変わっても更新が先送りされ続けないよう、最初の変化から数える
        this.timer ??= setTimeout(() => this.flush(), UPDATE_DELAY_MS);
      };
      w.onDidCreate(onNames);
      w.onDidDelete(onNames);
      w.onDidChange((uri) => {
        const key = this.index.toKey(uri.fsPath);
        if (key) { this.post({ type: "modified", key }); }
      });
      return w;
    });
  }

  private flush(): void {
    this.timer = undefined;
    this.enqueue(async () => {
      const dirs = [...this.changed];
      this.changed.clear();
      if (!dirs.length) { return; }
      const patch = await this.index.update(dirs);
      if (!patch) { this.reload(); return; }
      if (patch.dirs.length) { this.post({ type: "patch", ...patch }); }
    });
  }
}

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

function html(webview: vscode.Webview, media: vscode.Uri): string {
  const nonce = crypto.randomBytes(16).toString("hex");
  const uri = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name));
  return /* html */ `<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<link rel="stylesheet" href="${uri("main.css")}"></head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}'>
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
  </div>
  <nav id="crumbs" hidden></nav>
</header>
<main id="list" tabindex="0"><div id="space"></div></main>
<footer id="status">読み込み中…</footer>
<script nonce="${nonce}" src="${uri("model.js")}"></script>
<script nonce="${nonce}" src="${uri("main.js")}"></script>
</body></html>`;
}

export function activate(context: vscode.ExtensionContext): void {
  const explorer = new Explorer(context);
  const onItem = (id: string, run: (file: string, key: string) => unknown) =>
    vscode.commands.registerCommand(id, (item?: { key?: string }) => {
      const file = explorer.pathOf(item?.key);
      if (file) { return run(file, item!.key!); }
    });
  context.subscriptions.push(
    explorer,
    vscode.window.registerWebviewViewProvider(VIEW_ID, explorer, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("jpexplorer.focusFilter", () => explorer.focusFilter()),
    vscode.commands.registerCommand("jpexplorer.openPanel", () => explorer.openPanel()),
    vscode.commands.registerCommand("jpexplorer.refresh", () => explorer.reload()),
    vscode.commands.registerCommand("jpexplorer.collapseAll", () => explorer.post({ type: "collapseAll" })),
    onItem("jpexplorer.openText", (f) => openFile(f, "text", false)),
    onItem("jpexplorer.openDefaultApp", (f) => vscode.env.openExternal(vscode.Uri.file(f))),
    onItem("jpexplorer.revealFinder", (f) => vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(f))),
    onItem("jpexplorer.openTerminal", async (f) => {
      const stat = await vscode.workspace.fs.stat(vscode.Uri.file(f));
      const isDir = (stat.type & vscode.FileType.Directory) !== 0;
      vscode.window.createTerminal({ cwd: isDir ? f : path.dirname(f) }).show();
    }),
    onItem("jpexplorer.copyPath", (f) => vscode.env.clipboard.writeText(f)),
    onItem("jpexplorer.copyRelativePath", (_, key) => vscode.env.clipboard.writeText(key.split("/").slice(1).join("/")))
  );
}

export function deactivate(): void {}
