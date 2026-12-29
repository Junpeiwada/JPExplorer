// Git の状態からフォルダに付ける印を計算する。Node のテストからも読み込む。
(function (global) {
  "use strict";

  // 混ざっているときは強いほうを出す。A・D・R もフォルダでは「変更」にまとめる
  const RANK = { U: 1, M: 2, A: 2, D: 2, R: 2, C: 3 };
  const SHOWN = [undefined, "U", "M", "C"];

  /** states はキー → 文字。変更を含むすべての祖先フォルダのキー → 文字を返す */
  function folders(states) {
    const out = new Map();
    for (const [key, letter] of Object.entries(states)) {
      const rank = RANK[letter];
      if (!rank) continue;
      for (let i = key.lastIndexOf("/"); i > 0; i = key.lastIndexOf("/", i - 1)) {
        const dir = key.slice(0, i);
        // ここより上も同じか強い印が付いている
        if (RANK[out.get(dir)] >= rank) break;
        out.set(dir, SHOWN[rank]);
      }
    }
    return out;
  }

  const api = { folders };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.JPGit = api;
})(globalThis);
