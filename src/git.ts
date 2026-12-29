import * as vscode from "vscode";
import type { GitLetter } from "./messages";

// 付属の Git 拡張の API（getAPI(1)）のうち、使う分だけ
interface Change { readonly uri: vscode.Uri; readonly status: number }
interface Repository {
  readonly rootUri: vscode.Uri;
  readonly state: {
    readonly indexChanges: Change[];
    readonly workingTreeChanges: Change[];
    readonly mergeChanges: Change[];
    readonly untrackedChanges?: Change[]; // 古い版には無い
    readonly onDidChange: vscode.Event<void>;
  };
}
interface API {
  readonly repositories: Repository[];
  readonly onDidOpenRepository: vscode.Event<Repository>;
  readonly onDidCloseRepository: vscode.Event<Repository>;
}
interface GitExtension {
  readonly enabled: boolean;
  readonly onDidChangeEnablement: vscode.Event<boolean>;
  getAPI(version: 1): API;
}

// 添字は Git 拡張の Status の値。コピーは新しいファイルなので A（C は競合に使う）
const LETTERS: readonly (GitLetter | undefined)[] = [
  "M", "A", "D", "R", "A", // 0-4: INDEX_MODIFIED, INDEX_ADDED, INDEX_DELETED, INDEX_RENAMED, INDEX_COPIED
  "M", "D", "U", undefined, // 5-8: MODIFIED, DELETED, UNTRACKED, IGNORED
  "A", "R", "M", // 9-11: INTENT_TO_ADD, INTENT_TO_RENAME, TYPE_CHANGED
  "C", "C", "C", "C", "C", "C", "C", // 12-18: 競合（ADDED_BY_US 〜 BOTH_MODIFIED）
];
const WAIT_MS = 100;

export function letterOf(status: number): GitLetter | undefined {
  return LETTERS[status];
}

/** Git 拡張が知っている変更を、絶対パスごとの文字にする。使えないときは空 */
export class GitStatus implements vscode.Disposable {
  private readonly subscriptions: vscode.Disposable[] = [];
  private readonly repositories = new Map<string, { repository: Repository; watch: vscode.Disposable }>();
  private apiSubscriptions: vscode.Disposable[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private connecting = false;
  private disposed = false;

  constructor(private readonly onChange: () => void) {
    void this.connect();
  }

  snapshot(): Map<string, GitLetter> {
    const letters = new Map<string, GitLetter>();
    const ranks = new Map<string, number>();
    for (const { repository } of this.repositories.values()) {
      const state = repository.state;
      const groups: [Change[], number][] = [
        [state.indexChanges, 0], [state.mergeChanges, 0],
        [state.workingTreeChanges, 1], [state.untrackedChanges ?? [], 1],
      ];
      for (const [changes, side] of groups) {
        for (const change of changes) {
          const letter = letterOf(change.status);
          if (!letter) { continue; }
          // 未登録の入れ子リポジトリは末尾に区切りが付き、一覧のパスと合わなくなる
          const file = change.uri.fsPath.replace(/(?<=.)[/\\]+$/, "");
          const rank = letter === "C" ? 3 : letter === "U" ? 2 : side;
          if (rank > (ranks.get(file) ?? -1)) {
            ranks.set(file, rank);
            letters.set(file, letter);
          }
        }
      }
    }
    return letters;
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.timer);
    this.detach();
    this.subscriptions.forEach((s) => s.dispose());
  }

  private async connect(): Promise<void> {
    const extension = vscode.extensions.getExtension<GitExtension>("vscode.git");
    if (!extension) {
      // あとから有効にされることがある
      this.retryOnChange();
      return;
    }
    if (this.connecting) { return; }
    this.connecting = true;
    try {
      const git = await extension.activate();
      if (this.disposed) { return; }
      this.subscriptions.push(git.onDidChangeEnablement((enabled) => this.attach(git, enabled)));
      this.attach(git, git.enabled);
    } catch (error) {
      console.warn("Git の状態を取得できません", error);
      this.connecting = false;
      // すぐに繰り返すと失敗し続けるので、拡張の構成が変わるまで待つ
      this.retryOnChange();
    }
  }

  private retryOnChange(): void {
    if (this.disposed) { return; }
    const wait = vscode.extensions.onDidChange(() => {
      if (vscode.extensions.getExtension("vscode.git")) {
        wait.dispose();
        void this.connect();
      }
    });
    this.subscriptions.push(wait);
  }

  private attach(git: GitExtension, enabled: boolean): void {
    if (this.disposed) { return; }
    const had = this.repositories.size > 0;
    this.detach();
    if (had) { this.schedule(); }
    if (!enabled) { return; }
    try {
      const api = git.getAPI(1);
      this.apiSubscriptions = [
        api.onDidOpenRepository((r) => this.open(r)),
        api.onDidCloseRepository((r) => this.close(r)),
      ];
      api.repositories.forEach((r) => this.open(r));
    } catch (error) {
      console.warn("Git の状態を取得できません", error);
    }
  }

  // API は呼ぶたびに別の包みを返すので、場所で見分ける
  private open(repository: Repository): void {
    const id = repository.rootUri.toString();
    this.repositories.get(id)?.watch.dispose();
    this.repositories.set(id, { repository, watch: repository.state.onDidChange(() => this.schedule()) });
    this.schedule();
  }

  private close(repository: Repository): void {
    const id = repository.rootUri.toString();
    this.repositories.get(id)?.watch.dispose();
    if (this.repositories.delete(id)) { this.schedule(); }
  }

  private detach(): void {
    this.apiSubscriptions.forEach((s) => s.dispose());
    this.apiSubscriptions = [];
    this.repositories.forEach((r) => r.watch.dispose());
    this.repositories.clear();
  }

  // 延長はしない（変更が続くあいだも知らせが止まらないように）
  private schedule(): void {
    if (this.timer || this.disposed) { return; }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.onChange();
    }, WAIT_MS);
  }
}
