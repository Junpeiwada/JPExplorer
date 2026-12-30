import * as fs from "fs";
import * as path from "path";
import { isWindows } from "./platform";

/** 1つの名前として使えるか。別のフォルダを指す書き方は受け付けない。画面側の nameError と同じ決まりにする */
export function isValidName(name: unknown, windows = isWindows): name is string {
  if (typeof name !== "string" || name.trim() === "" || name === "." || name === ".." || /[/\0]/.test(name)) { return false; }
  if (!windows) { return Buffer.byteLength(name) <= 255; }
  // 「:」は別のデータの指定に、末尾の「.」と空白は無い名前に、予約名は機器の指定に化ける
  return name.length <= 255 && !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(name) && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(\.|$)/i.test(name);
}

/** 同じ場所に同じ名前があれば失敗する（上書きしない） */
export async function create(target: string, kind: "file" | "dir"): Promise<void> {
  if (kind === "dir") { await fs.promises.mkdir(target); }
  else { await fs.promises.writeFile(target, "", { flag: "wx" }); }
}

/** macOS の既定では、大文字小文字や NFC/NFD が違うだけの名前は同じものを指す */
export function foldName(name: string): string {
  return name.normalize("NFC").toUpperCase().toLowerCase();
}

// Windows のファイル番号は number では丸められて別のものと重なるので、bigint で読む
const BIG = { bigint: true } as const;
const isSame = (a: fs.BigIntStats, b: fs.BigIntStats) => a.ino === b.ino && a.dev === b.dev;

/** target に source とは別のものがあるか。大文字と小文字だけの変更では同じものを指すので false */
export async function isTaken(source: string, target: string): Promise<boolean> {
  const there = await lstatIfExists(target);
  if (!there) { return false; }
  const self = await fs.promises.lstat(source, BIG);
  if (!isSame(there, self) || foldName(path.basename(source)) !== foldName(path.basename(target))) { return true; }
  // 別のフォルダにある同じ名前のハードリンクは、別のものとして扱う
  return !isSame(await fs.promises.stat(path.dirname(source), BIG), await fs.promises.stat(path.dirname(target), BIG));
}

/** 無いときだけ undefined。権限などの失敗は「無い」と取り違えないよう、そのまま投げる */
export async function lstatIfExists(file: string): Promise<fs.BigIntStats | undefined> {
  try { return await fs.promises.lstat(file, BIG); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") { return undefined; }
    const reason = e instanceof Error ? e.message : String(e);
    throw Object.assign(new Error(`「${path.basename(file)}」を確認できません（${reason}）`), { cause: e });
  }
}

/**
 * まとめて移動する前の検査。1つでも移せなければ Error を投げ、移せるものだけを返すことはしない。
 * 既に destDir の直下にあるものは結果から除く
 */
export async function planMove(sources: string[], destDir: string): Promise<{ from: string; to: string }[]> {
  const dest = await fs.promises.stat(destDir, BIG).catch(() => undefined);
  if (!dest?.isDirectory()) { throw new Error(`移動先のフォルダ「${path.basename(destDir)}」がありません`); }
  // 自分の中かどうかは、リンクをたどった実際の親をさかのぼって調べる（文字列の比較では大文字小文字などですり抜ける）
  const ancestors: fs.BigIntStats[] = [];
  for (let dir = await fs.promises.realpath(destDir); ; dir = path.dirname(dir)) {
    ancestors.push(await fs.promises.stat(dir, BIG));
    if (dir === path.dirname(dir)) { break; }
  }
  const existing = new Set((await fs.promises.readdir(destDir)).map(foldName));
  const incoming = new Set<string>();
  const moves: { from: string; to: string }[] = [];
  for (const from of new Set(sources)) {
    const name = path.basename(from);
    const self = await lstatIfExists(from);
    if (!self) { throw new Error(`「${name}」が見つかりません`); }
    if (isSame(await fs.promises.stat(path.dirname(from), BIG), dest)) { continue; }
    // 別のボリュームへは VSCode が「複製して元を削除」になり、シンボリックリンクが消えたり実体に変わったりする
    if (self.dev !== dest.dev) { throw new Error(`「${name}」は別のディスクにあるため移動できません`); }
    if (self.isDirectory() && ancestors.some((a) => isSame(a, self))) {
      throw new Error(`フォルダ「${name}」を、自分自身や自分の中へは移動できません`);
    }
    const to = path.join(destDir, name);
    // 一覧との比較に加えて、実際のファイルシステムの判定にも聞く
    if (existing.has(foldName(name)) || await lstatIfExists(to)) { throw new Error(`移動先に「${name}」と同じ名前のものがあります`); }
    if (incoming.has(foldName(name))) { throw new Error(`移動するものの中に、同じ名前「${name}」が複数あります`); }
    incoming.add(foldName(name));
    moves.push({ from, to });
  }
  // 親を先に移すと中身の移動が途中で失敗する
  const nested = moves.find((m) => moves.some((p) => m.from.startsWith(p.from + path.sep)));
  if (nested) { throw new Error(`「${path.basename(nested.from)}」は、一緒に移動するフォルダの中にあります`); }
  return moves;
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
    if (await lstatIfExists(target)) { continue; }
    await fs.promises.cp(source, target, { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true });
    return target;
  }
}
