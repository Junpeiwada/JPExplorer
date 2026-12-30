/** 動かしている OS。Webview には data-platform で渡す */
export type Platform = "mac" | "windows" | "other";
export const platform: Platform = process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "other";
export const isMac = platform === "mac";
export const isWindows = platform === "windows";
/** 案内に書く「取り消し」のキー */
export const UNDO_KEY = isMac ? "⌘Z" : "Ctrl+Z";
