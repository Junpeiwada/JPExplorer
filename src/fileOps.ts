import * as fs from "fs";
import * as path from "path";

/** 1つの名前として使えるか。別のフォルダを指す書き方は受け付けない */
export function isValidName(name: unknown): name is string {
  return typeof name === "string" && name.trim() !== "" && name !== "." && name !== ".." && !/[/\0]/.test(name)
    && Buffer.byteLength(name) <= 255;
}

/** 同じ場所に同じ名前があれば失敗する（上書きしない） */
export async function create(target: string, kind: "file" | "dir"): Promise<void> {
  if (kind === "dir") { await fs.promises.mkdir(target); }
  else { await fs.promises.writeFile(target, "", { flag: "wx" }); }
}

/** target に source とは別のものがあるか。大文字と小文字だけの変更では同じものを指すので false */
export async function isTaken(source: string, target: string): Promise<boolean> {
  const there = await fs.promises.lstat(target).catch(() => undefined);
  if (!there) { return false; }
  const self = await fs.promises.lstat(source);
  return there.ino !== self.ino || there.dev !== self.dev || path.basename(source).toLowerCase() !== path.basename(target).toLowerCase();
}

/** 「メモ.md」→「メモのコピー.md」「メモのコピー 2.md」…。作ったもののパスを返す */
export async function duplicate(source: string): Promise<string> {
  const base = path.basename(source);
  const isDir = (await fs.promises.lstat(source)).isDirectory();
  const dot = isDir ? -1 : base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot) : "";
  for (let n = 1; ; n++) {
    const target = path.join(path.dirname(source), `${stem}のコピー${n > 1 ? ` ${n}` : ""}${ext}`);
    if (await fs.promises.lstat(target).catch(() => undefined)) { continue; }
    await fs.promises.cp(source, target, { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true });
    return target;
  }
}
