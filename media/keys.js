// 画面に依存しない部分: 一覧のキー操作の判定。Node のテストからも読み込む。
(function (global) {
  "use strict";

  const plain = (e) => !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  // Windows の Shift+Delete は「完全に削除」の意味なので、受け付けない
  const isTrashKey = (e, mac) => mac ? e.metaKey && e.key === "Backspace" : e.key === "Delete" && plain(e);
  const isUpKey = (e, mac) => e.key === "ArrowUp" && (mac ? e.metaKey : e.altKey && !e.ctrlKey && !e.metaKey);

  /**
   * 押されたキーで行う操作の名前を返す。
   * "none" はキーを受け切るが何もしない。undefined は一覧では扱わず、VSCode やボタンに任せる。
   * at: { mac, big: 大きな画面, grid: アイコン表示, typing: 絞り込み欄にいる, button: ボタンの上, busy: ドラッグ中 }
   */
  function keyAction(e, at) {
    const { mac, big, grid, typing, button, busy } = at;
    // 小窓やドラッグを Esc で閉じて押し続けても、絞り込みまで消さない
    if (e.key === "Escape") return e.repeat ? "none" : "clearFilter";
    if (e.key === "F2") return busy ? "none" : "rename";
    if (isTrashKey(e, mac) && !typing) return busy || e.repeat ? "none" : "trash";
    if (isUpKey(e, mac) && grid) return "goUp";
    if (e.metaKey || e.ctrlKey) return undefined;
    if (e.key === "ArrowDown") return "down";
    if (e.key === "ArrowUp") return "up";
    if (e.key === "Enter") {
      if (button) return undefined;
      // macOS の一覧では Finder と同じく名前の変更。絞り込み欄からは、見つけたものをそのまま開く
      if (mac && !typing && plain(e)) return busy || e.repeat ? "none" : "rename";
      return e.altKey ? "openText" : "openPin";
    }
    if (typing) return undefined;
    if (e.key === "ArrowRight") return grid ? "next" : "expand";
    if (e.key === "ArrowLeft") return grid ? "previous" : "collapse";
    if (e.key === " ") {
      if (button) return undefined;
      return e.repeat ? "none" : big ? "openPin" : "openPreview";
    }
    if (e.key === "Backspace" && grid) return "goUp";
    if (e.key.length === 1 && !e.altKey) return "type";
    return undefined;
  }

  const api = { keyAction };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.JPKeys = api;
})(globalThis);
