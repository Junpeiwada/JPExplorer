import * as fs from "fs";
import * as path from "path";
import { StringDecoder } from "string_decoder";
import { mapLimit } from "./details";
import type { PreviewInfo } from "./messages";

export type LocalPreview = PreviewInfo & (
  /** file は絶対パス。画面に渡せる URI にするのは呼び出し側 */
  | { kind: "image"; file: string }
  | { kind: "quicklook"; file: string }
  | { kind: "markdown"; text: string; truncated: boolean }
  | { kind: "text"; text: string; truncated: boolean }
  | { kind: "folder"; count: number }
  | { kind: "multi"; count: number; folders: number }
  | { kind: "none"; reason: string }
);

const TEXT_LIMIT = 64 * 1024;

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico"]);
const MARKDOWN = new Set(["md", "markdown"]);
/**
 * 中身を見ずに Quick Look に回すもの。文字だけで書けてしまう形式があるので拡張子で決める。
 * ts と mts（TypeScript）、key（鍵のファイル）は文章のことがあるので入れない（バイナリなら中身で分かる）
 */
const QUICKLOOK = new Set([
  "pdf", "ai", "rtf",
  "heic", "heif", "tif", "tiff", "psd", "dng", "cr2", "cr3", "nef", "arw", "raf", "orf", "rw2",
  "mp4", "mov", "m4v", "avi", "mkv", "webm", "mpg", "mpeg", "m2ts", "wmv",
  "mp3", "m4a", "wav", "aac", "flac", "aif", "aiff",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp",
  "stl", "3mf", "usdz",
  // 短い証明書は NUL が無いまま文字化けすることがある
  "der",
]);

/** 選ばれたものの中身を、種類を見分けて用意する。失敗は例外にせず none で返す */
export async function loadPreview(files: string[]): Promise<LocalPreview> {
  if (files.length > 1) { return several(files); }
  const file = files[0];
  if (file === undefined) { return { kind: "none", name: "", reason: "何も選んでいません" }; }

  const info: PreviewInfo = { name: path.basename(file) };
  try {
    const stat = await fs.promises.stat(file);
    info.mtimeMs = stat.mtimeMs;
    if (stat.isDirectory()) {
      // .DS_Store は Finder が勝手に作るもので、一覧にも出ないので数えない
      const count = (await fs.promises.readdir(file)).filter((n) => n !== ".DS_Store").length;
      return { ...info, kind: "folder", count };
    }
    // FIFO などは読むと返ってこないので開かない
    if (!stat.isFile()) { return { ...info, kind: "none", reason: "普通のファイルではないので表示できません" }; }
    info.size = stat.size;

    const ext = path.extname(file).slice(1).toLowerCase();
    if (IMAGE.has(ext)) {
      await fs.promises.access(file, fs.constants.R_OK);
      return { ...info, kind: "image", file };
    }
    if (QUICKLOOK.has(ext)) { return await quickLook(info, file); }

    const head = await readHead(file);
    const truncated = head.length > TEXT_LIMIT;
    const text = decode(head.subarray(0, TEXT_LIMIT), truncated);
    if (MARKDOWN.has(ext)) { return { ...info, kind: "markdown", text, truncated }; }
    // NUL があればバイナリ。デコード後に見れば、UTF-16 や UTF-32 の BOM で始まるバイナリも除ける
    if (text.includes("\0")) { return await quickLook(info, file); }
    return { ...info, kind: "text", text, truncated };
  } catch (e) {
    return { ...info, kind: "none", reason: await reasonOf(e, file) };
  }
}

async function several(files: string[]): Promise<LocalPreview> {
  // stat できないものも、リンク切れや権限なしなら一覧にあるので数える。消えたものだけを除く
  const found = await mapLimit(files, (f) => fs.promises.stat(f).catch(() => fs.promises.lstat(f).catch(
    (e: NodeJS.ErrnoException) => e.code === "ENOENT" || e.code === "ENOTDIR" ? undefined : null)));
  const selected = found.filter((s) => s !== undefined);
  if (!selected.length) { return { kind: "none", name: "", reason: "ファイルがありません" }; }
  const stats = selected.filter((s): s is fs.Stats => s !== null);
  const plain = stats.filter((s) => s.isFile());
  return {
    kind: "multi",
    name: `${selected.length} 個を選択中`,
    size: plain.length ? plain.reduce((sum, s) => sum + s.size, 0) : undefined,
    count: selected.length,
    folders: stats.filter((s) => s.isDirectory()).length,
  };
}

async function quickLook(info: PreviewInfo, file: string): Promise<LocalPreview> {
  await fs.promises.access(file, fs.constants.R_OK);
  return { ...info, kind: "quicklook", file };
}

/** 先頭だけを読む。続きがあるか分かるように1バイト多く読む */
async function readHead(file: string): Promise<Buffer> {
  // 調べた後で FIFO に置き換わっても、開くところで止まらないようにする
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  try {
    if (!(await handle.stat()).isFile()) { throw new Error("普通のファイルではありません"); }
    const buffer = Buffer.alloc(TEXT_LIMIT + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) { break; }
      length += bytesRead;
    }
    return buffer.subarray(0, length);
  } finally {
    await handle.close();
  }
}

function decode(bytes: Buffer, truncated: boolean): string {
  let encoding: "utf8" | "utf16le" = "utf8";
  let body = bytes;
  const le = bytes[0] === 0xff && bytes[1] === 0xfe, be = bytes[0] === 0xfe && bytes[1] === 0xff;
  if (le || be) {
    encoding = "utf16le";
    body = Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2)));
    if (be) { body.swap16(); }
  } else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    body = bytes.subarray(3);
  } else if (!bytes.includes(0) && read(bytes, "utf-8", truncated) === undefined) {
    // UTF-8 として正しくないときだけ、日本語の古い文章（Shift_JIS）として読めるか試す
    const text = read(bytes, "shift_jis", truncated);
    if (text !== undefined) { return text; }
  }
  // write は末尾の半端な文字を出さずに持ち越すので、途中で切ったときは end を呼ばない
  const decoder = new StringDecoder(encoding);
  const text = decoder.write(body);
  return truncated ? text : text + decoder.end();
}

/** 正しく読めなければ undefined。途中で切ったものは、末尾の半端な文字を出さない */
function read(bytes: Buffer, encoding: string, truncated: boolean): string | undefined {
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: truncated }); } catch { return undefined; }
}

async function reasonOf(error: unknown, file: string): Promise<string> {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "EACCES" || code === "EPERM") { return "読む権限がありません"; }
  if (code === "ENOENT") {
    const link = await fs.promises.lstat(file).then((s) => s.isSymbolicLink(), () => false);
    return link ? "リンク先がありません" : "ファイルがありません";
  }
  return "読み込めませんでした";
}
