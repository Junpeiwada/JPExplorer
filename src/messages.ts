import type { DirEntry } from "./fileIndex";

/** 拡張と Webview がやり取りする内容。キーは「ルート番号/相対パス」（例 "0/src/a.ts"） */

export type OpenMode = "preview" | "pin" | "text";
export type EditKind = "rename" | "file" | "dir";
export interface Move { from: string; to: string }

/** M 変更 / A 追加（ステージ済み）/ U 未登録 / D 削除 / R 名前の変更 / C 競合 */
export type GitLetter = "M" | "A" | "U" | "D" | "R" | "C";

/** [更新日時（ミリ秒）, 大きさ（バイト）] */
export type Detail = [mtimeMs: number, size: number];

export interface PreviewInfo { name: string; mtimeMs?: number; size?: number }
export type PreviewData = PreviewInfo & (
  /** Webview がそのまま表示できる画像。picture は Quick Look の1枚絵 */
  | { kind: "image" | "picture"; uri: string }
  | { kind: "markdown"; html: string; truncated: boolean }
  | { kind: "text"; text: string; truncated: boolean }
  /** count は直下の項目の数 */
  | { kind: "folder"; count: number }
  /** size は選んだファイルの合計。フォルダは合計に含めず folders に数える */
  | { kind: "multi"; count: number; folders: number }
  /** 中身を見せられない。reason は画面に出す文 */
  | { kind: "none"; reason: string }
);

export type FromWebview =
  | { type: "ready" }
  | { type: "open"; key: string; mode: OpenMode }
  | { type: "reveal"; key: string }
  | { type: "create"; parent: string; name: string; kind: "file" | "dir" }
  | { type: "rename"; key: string; name: string }
  /** keys に親子の重複は無い */
  | { type: "trash"; keys: string[] }
  | { type: "move"; keys: string[]; to: string }
  | { type: "undo" }
  /** 右クリックメニューの対象を決めるため、選択が変わるたびに送る */
  | { type: "selection"; keys: string[] }
  | { type: "icons"; keys: string[] }
  | { type: "thumbs"; keys: string[] }
  /** フォルダのキー。直下のファイルの更新日と大きさを求める */
  | { type: "details"; dirs: string[] }
  /** 返事には同じ seq を付ける。画面は最後に頼んだ seq 以外を捨てる */
  | { type: "preview"; seq: number; keys: string[] };

export type ToWebview =
  | { type: "full"; roots: string[]; dirs: DirEntry[] }
  | { type: "patch"; removed: string[]; dirs: DirEntry[] }
  | { type: "active"; key: string | undefined }
  | { type: "icon" | "thumb"; key: string; uri: string | undefined }
  | { type: "modified"; key: string }
  | { type: "collapseAll" }
  | { type: "focusFilter" }
  | { type: "edit"; kind: EditKind; key: string | undefined }
  /** 移動や名前の変更で変わったキー。開いているフォルダや選択を引き継ぐため patch より先に送る */
  | { type: "renamed"; moves: Move[] }
  | { type: "select"; keys: string[] }
  /** 毎回、全体を送る（前の状態は捨てる） */
  | { type: "git"; states: Record<string, GitLetter> }
  /** files はファイル名 → 情報。読めなかったファイルは含めない */
  | { type: "details"; dir: string; files: Record<string, Detail> }
  | { type: "preview"; seq: number; data: PreviewData };
