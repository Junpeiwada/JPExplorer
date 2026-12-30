// 画面に依存しない部分: ファイル名の木、絞り込み、表示行の計算。Node のテストからも読み込む。
(function (global) {
  "use strict";

  // macOS のファイル名は濁点が分かれていることがあるので、NFC にそろえて比べる
  const normalize = (s) => s.normalize("NFC").toLowerCase();

  /** 空白区切りの語すべてを含むものを探す。"/" を含む語はパス全体と比べる */
  function parseQuery(text) {
    const terms = normalize(text).split(/\s+/).filter(Boolean);
    return {
      terms,
      names: terms.filter((t) => !t.includes("/")),
      paths: terms.filter((t) => t.includes("/")),
    };
  }

  class Model {
    constructor() {
      this.children = new Map(); // フォルダのキー → 子ノードの配列
      this.nodes = new Map();
      this.top = "";
      this.fileCount = 0;
      this.sort = "name";
      this.details = new Map(); // フォルダのキー → { files: 名前 → [更新日時, 大きさ], stale }
      this.sorted = new Map();  // フォルダのキー → 並べ替えた直下の一覧（毎回並べ直さないため）
    }

    setFull(roots, dirs) {
      this.children.clear();
      this.nodes.clear();
      this.details.clear();
      this.sorted.clear();
      this.fileCount = 0;
      // フォルダを1つだけ開いているときは、その中身を一番上に出す
      this.top = roots.length === 1 ? "0" : "";
      const rootNodes = roots.map((name, i) => this.node(String(i), name, "dir", null));
      this.children.set("", rootNodes);
      for (const d of dirs) this.setDir(d);
    }

    patch(removed, dirs) {
      for (const gone of removed) {
        for (const key of [...this.children.keys()]) {
          if (key === gone || key.startsWith(gone + "/")) {
            this.dropChildren(key);
            this.details.delete(key);
          }
        }
      }
      for (const d of dirs) this.setDir(d);
    }

    node(key, name, type, parent) {
      const shown = name.normalize("NFC");
      const node = { key, name: shown, search: shown.toLowerCase(), type, parent };
      this.nodes.set(key, node);
      if (type === "file") this.fileCount++;
      return node;
    }

    dropChildren(key) {
      for (const n of this.children.get(key) || []) {
        this.nodes.delete(n.key);
        if (n.type === "file") this.fileCount--;
      }
      this.children.delete(key);
      this.sorted.delete(key);
    }

    setDir([key, dirs, files, links]) {
      this.dropChildren(key);
      this.dropDetails(key);
      const make = (type) => (name) => this.node(`${key}/${name}`, name, type, key);
      this.children.set(key, [...dirs.map(make("dir")), ...links.map(make("link")), ...files.map(make("file"))]);
    }

    setSort(sort) {
      if (sort === this.sort) return;
      this.sort = sort;
      this.sorted.clear();
    }

    setDetails(dirKey, files) {
      // 返事が届く前に消えたフォルダの分は持たない
      if (!this.children.has(dirKey)) return;
      this.details.set(dirKey, { files: new Map(Object.entries(files)), stale: false });
      this.sorted.delete(dirKey);
    }

    detail(key) {
      const at = key.lastIndexOf("/");
      return this.details.get(key.slice(0, at))?.files.get(key.slice(at + 1));
    }

    hasDetails(dirKey) {
      return this.details.get(dirKey)?.stale === false;
    }

    /** 読み直しが要る印を付ける。届くまでの間に並びが跳ねないよう、古い値は残す */
    dropDetails(dirKey) {
      const info = this.details.get(dirKey);
      if (info) info.stale = true;
    }

    /** 直下の一覧を、今の並び順で返す。返した配列は書き換えないこと */
    list(dirKey) {
      const nodes = this.children.get(dirKey) || [];
      if (this.sort === "name" || !this.details.has(dirKey)) return nodes;
      let out = this.sorted.get(dirKey);
      if (!out) {
        const column = this.sort === "mtime" ? 0 : 1;
        const value = (n) => this.detail(n.key)?.[column] ?? -Infinity;
        // sort は安定なので、同じ値どうしと情報の無いものは名前順のまま残る
        const files = nodes.filter((n) => n.type === "file").map((n) => [value(n), n])
          .sort(([a], [b]) => (a === b ? 0 : b - a));
        out = [...nodes.filter((n) => n.type !== "file"), ...files.map(([, n]) => n)];
        this.sorted.set(dirKey, out);
      }
      return out;
    }

    /** scope 以下で一致したものを、ツリーの並び順で返す */
    search(text, scope = this.top) {
      const q = parseQuery(text);
      const hits = [];
      const matched = new Set();
      const ancestors = new Set();
      const visit = (key, path) => {
        let found = false;
        for (const n of this.list(key)) {
          const p = q.paths.length ? `${path}/${n.search}` : "";
          let hit = q.names.every((t) => n.search.includes(t)) && q.paths.every((t) => p.includes(t));
          if (hit) { hits.push(n); matched.add(n.key); found = true; }
          if (n.type === "dir" && visit(n.key, p)) { ancestors.add(n.key); found = true; }
        }
        return found;
      };
      visit(scope, "");
      return { terms: q.terms, hits, matched, ancestors, best: pickBest(hits, q) };
    }

    /** ツリーの表示行。result があれば一致したものと親だけ、toggled は絞り込み中に手で開閉したもの */
    rows(expanded, result, toggled) {
      const out = [];
      const visit = (key, depth, showAll) => {
        for (const n of this.list(key)) {
          const hit = !result || showAll || result.matched.has(n.key);
          const above = !!result && result.ancestors.has(n.key);
          if (!hit && !above) continue;
          let open = false;
          if (n.type === "dir") {
            if (!result) open = expanded.has(n.key);
            else open = toggled.has(n.key) ? toggled.get(n.key) : above;
          }
          out.push({ node: n, depth, open });
          // 一致したフォルダは中身を全部見られる。ただし中にも一致があれば、それだけに絞る
          if (open) visit(n.key, depth + 1, !!result && (showAll || (result.matched.has(n.key) && !above)));
        }
      };
      visit(this.top, 0, false);
      return out;
    }

    /** node を見せるために開く必要があるフォルダ */
    parents(key) {
      const out = [];
      let n = this.nodes.get(key);
      while (n && n.parent !== null && n.parent !== this.top) { out.push(n.parent); n = this.nodes.get(n.parent); }
      return out;
    }

    /** 表示用のパス（ルート番号を除く） */
    label(key) {
      const parts = key.split("/");
      const root = this.nodes.get(parts[0]);
      const rest = parts.slice(1).join("/").normalize("NFC");
      return this.top === "" && root ? [root.name, rest].filter(Boolean).join("/") : rest;
    }
  }

  /** Enter で開く候補: 名前の完全一致 > 先頭一致 > 並び順。ファイルを優先する */
  function pickBest(hits, q) {
    const first = q.names[0];
    let best = null, bestScore = -1;
    for (const n of hits) {
      let score = n.type === "file" ? 1 : 0;
      if (first && n.search.startsWith(first)) score += 2;
      if (first && (n.search === first || n.search.replace(/\.[^.]*$/, "") === first)) score += 4;
      if (score > bestScore) { best = n; bestScore = score; }
    }
    return best;
  }

  /** 名前の中で一致した範囲 [開始, 終了) を重なりなしで返す */
  function ranges(search, terms) {
    const found = [];
    for (const raw of terms) {
      const t = raw.slice(raw.lastIndexOf("/") + 1);
      const i = t ? search.indexOf(t) : -1;
      if (i >= 0) found.push([i, i + t.length]);
    }
    found.sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const r of found) {
      const last = out[out.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else out.push(r);
    }
    return out;
  }

  /** 入力中の名前の問題点。なければ ""。macOS に合わせ、大文字と小文字の違いは同じ名前とみなす。拡張側の isValidName と同じ決まりにする */
  function nameError(name, siblings, self, windows = false) {
    if (!name) return "名前を入力してください";
    if (name === "." || name === ".." || name.includes("/")) return "この名前は使えません（/ は使えません）";
    if (windows) {
      if (/[<>:"\\|?*\x00-\x1f]/.test(name)) return '名前に \\ : * ? " < > | は使えません';
      if (/[. ]$/.test(name)) return "名前の最後に . や空白は使えません";
      if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(\.|$)/i.test(name)) return "この名前は Windows が使うため付けられません";
    }
    if ((windows ? name.length : new TextEncoder().encode(name).length) > 255) return "名前が長すぎます";
    const search = normalize(name);
    return siblings.some((n) => n !== self && n.search === search) ? "同じ名前のものが既にあります" : "";
  }

  const clock = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const fullDate = (d) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;

  /** 一覧用の短い日付。今日と昨日は時刻を付ける */
  function formatDate(ms, now = Date.now()) {
    const d = new Date(ms), today = new Date(now);
    const sameDay = (other) => d.toDateString() === other.toDateString();
    if (sameDay(today)) return `今日 ${clock(d)}`;
    // 24時間引くのではなく日付を1つ戻す（夏時間のある地域でもずれないように）
    if (sameDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1))) return `昨日 ${clock(d)}`;
    return d.getFullYear() === today.getFullYear() ? `${d.getMonth() + 1}/${d.getDate()}` : fullDate(d);
  }

  function formatDateFull(ms) {
    const d = new Date(ms);
    return `${fullDate(d)} ${clock(d)}`;
  }

  /** Finder と同じ 1000 区切り */
  function formatSize(bytes) {
    if (bytes === 0) return "0 KB";
    if (bytes < 1000) return `${bytes} バイト`;
    if (Math.round(bytes / 1000) < 1000) return `${Math.round(bytes / 1000)} KB`;
    let value = bytes / 1e6, unit = 0;
    const units = ["MB", "GB", "TB"];
    // 丸めた結果が 1000.0 になるものは、次の単位にする
    while (unit < units.length - 1 && Number(value.toFixed(1)) >= 1000) { value /= 1000; unit++; }
    return `${value.toFixed(1)} ${units[unit]}`;
  }

  const api = { Model, ranges, nameError, formatDate, formatDateFull, formatSize };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.JPModel = api;
})(globalThis);
