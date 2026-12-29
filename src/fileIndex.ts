import * as fs from "fs";
import * as path from "path";

/** フォルダ1つ分: [キー, サブフォルダ名, ファイル名, フォルダへのシンボリックリンク名] */
export type DirEntry = [string, string[], string[], string[]];
export interface Patch { removed: string[]; dirs: DirEntry[] }

const collator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });
const PARALLEL = 32;
/** これより多いフォルダが一度に変わったら、差分でなく全体を読み直す */
const FULL_RESCAN_THRESHOLD = 300;

/**
 * ワークスペースのファイル名一覧をメモリに持つ。VSCode には依存しない。
 * キーは「ルート番号/相対パス」（例 "0/src/a.ts"、ルート自体は "0"）。
 */
export class FileIndex {
  readonly dirs = new Map<string, DirEntry>();

  constructor(readonly roots: string[], private readonly excluded: Set<string>) {}

  toPath(key: string): string | undefined {
    const [root, ...rest] = key.split("/");
    const base = this.roots[Number(root)];
    if (base === undefined || rest.includes("..")) { return undefined; }
    return path.join(base, ...rest);
  }

  /** 範囲外・除外対象のパスなら undefined */
  toKey(fsPath: string): string | undefined {
    let best: string | undefined;
    let bestLength = -1;
    this.roots.forEach((root, i) => {
      const rel = path.relative(root, fsPath);
      if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel) || root.length <= bestLength) { return; }
      const parts = rel ? rel.split(path.sep) : [];
      bestLength = root.length;
      best = parts.some((p) => this.excluded.has(p)) ? undefined : [String(i), ...parts].join("/");
    });
    return best;
  }

  async scanAll(): Promise<void> {
    this.dirs.clear();
    for (const e of await this.scan(this.roots.map((_, i) => String(i)))) { this.dirs.set(e[0], e); }
  }

  /** 中身が変わったフォルダだけ読み直す。多すぎるときは undefined（全体を読み直すべき） */
  async update(changedDirs: Iterable<string>): Promise<Patch | undefined> {
    const targets = new Set<string>();
    for (let key of changedDirs) {
      while (!this.dirs.has(key) && key.includes("/")) { key = key.slice(0, key.lastIndexOf("/")); }
      if (this.dirs.has(key)) { targets.add(key); }
    }
    if (targets.size > FULL_RESCAN_THRESHOLD) { return undefined; }

    const patch: Patch = { removed: [], dirs: [] };
    for (const key of targets) {
      const before = this.dirs.get(key);
      if (!before) { continue; } // 先に処理した親と一緒に消えた
      const after = await this.read(key);
      if (!after) { continue; } // フォルダ自体が消えた。親の更新で片付く
      if (JSON.stringify(before) === JSON.stringify(after)) { continue; }
      this.dirs.set(key, after);
      patch.dirs.push(after);
      const now = new Set(after[1]);
      for (const name of before[1]) {
        if (now.has(name)) { continue; }
        const gone = `${key}/${name}`;
        patch.removed.push(gone);
        for (const k of [...this.dirs.keys()]) {
          if (k === gone || k.startsWith(gone + "/")) { this.dirs.delete(k); }
        }
      }
      const added = after[1].map((n) => `${key}/${n}`).filter((k) => !this.dirs.has(k));
      for (const e of await this.scan(added)) { this.dirs.set(e[0], e); patch.dirs.push(e); }
    }
    return patch;
  }

  private async scan(start: string[]): Promise<DirEntry[]> {
    const queue = [...start];
    const result: DirEntry[] = [];
    let active = 0;
    await new Promise<void>((resolve) => {
      const pump = () => {
        if (!queue.length && !active) { resolve(); return; }
        while (queue.length && active < PARALLEL) {
          const key = queue.pop()!;
          active++;
          void this.read(key).then((e) => {
            const entry: DirEntry = e ?? [key, [], [], []];
            result.push(entry);
            for (const name of entry[1]) { queue.push(`${key}/${name}`); }
            active--;
            pump();
          });
        }
      };
      pump();
    });
    return result;
  }

  private async read(key: string): Promise<DirEntry | undefined> {
    const dir = this.toPath(key);
    if (!dir) { return undefined; }
    let items: fs.Dirent[];
    try { items = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return undefined; }
    // Python の仮想環境は名前がまちまちなので、目印のファイルで見分けて中身を読まない
    if (items.some((i) => i.name === "pyvenv.cfg")) { return [key, [], ["pyvenv.cfg"], []]; }
    const dirs: string[] = [], files: string[] = [], links: string[] = [];
    for (const item of items) {
      if (this.excluded.has(item.name)) { continue; }
      if (item.isDirectory()) { dirs.push(item.name); continue; }
      if (item.isSymbolicLink()) {
        // リンク先のフォルダには入らない（循環と巨大なフォルダを避ける）
        const stat = await fs.promises.stat(path.join(dir, item.name)).catch(() => undefined);
        if (stat?.isDirectory()) { links.push(item.name); continue; }
      }
      files.push(item.name);
    }
    for (const list of [dirs, files, links]) { list.sort(collator.compare); }
    return [key, dirs, files, links];
  }
}
