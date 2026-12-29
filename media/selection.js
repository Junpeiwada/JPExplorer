// 画面に依存しない部分: 複数選択の計算。Node のテストからも読み込む。
(function (global) {
  "use strict";

  const last = (set) => [...set].pop();

  class Selection {
    constructor() {
      this.keys = new Set();
      this.focus = undefined;  // 最後に触ったもの（キー操作の起点）
      this.anchor = undefined; // 範囲の起点
    }

    single(key) {
      this.keys = new Set(key === undefined ? [] : [key]);
      this.focus = this.anchor = key;
    }

    toggle(key) {
      if (this.keys.delete(key)) this.focus = this.anchor = last(this.keys);
      else {
        this.keys.add(key);
        this.focus = this.anchor = key;
      }
    }

    /** anchor から key まで。order は画面の並び順 */
    range(order, key, add = false) {
      const from = order.indexOf(this.anchor), to = order.indexOf(key);
      if (from < 0 || to < 0) return this.single(key);
      if (!add) this.keys = new Set();
      const step = from <= to ? 1 : -1;
      // 足し直して、key が Set の最後（最後に触ったもの）になるようにする
      for (let i = from; i !== to + step; i += step) {
        this.keys.delete(order[i]);
        this.keys.add(order[i]);
      }
      this.focus = key;
    }

    all(order) {
      this.keys = new Set(order);
      if (!this.keys.has(this.focus)) this.focus = order[0];
      if (!this.keys.has(this.anchor)) this.anchor = order[0];
    }

    clear() {
      this.single(undefined);
    }

    /** 移動や名前の変更を、行われた順に反映する。フォルダの配下のキーも書き換える */
    rename(moves) {
      const steps = moves.map(({ from, to }) => ({ from, to, under: from + "/" }));
      const moved = (key) => {
        if (key === undefined) return key;
        for (const { from, to, under } of steps) {
          if (key === from || key.startsWith(under)) key = to + key.slice(from.length);
        }
        return key;
      };
      this.keys = new Set([...this.keys].map(moved));
      this.focus = moved(this.focus);
      this.anchor = moved(this.anchor);
    }

    /** 無くなったものを除く。選んでいるものが変わったら true */
    prune(has) {
      const before = this.keys.size;
      for (const key of this.keys) if (!has(key)) this.keys.delete(key);
      if (this.focus !== undefined && !has(this.focus)) this.focus = last(this.keys);
      if (this.anchor !== undefined && !has(this.anchor)) this.anchor = this.focus;
      return this.keys.size !== before;
    }

    /** 親も選ばれているものを除く（親を動かせば一緒に動くため）。keep があれば、通ったものだけで考える */
    topmost(keep) {
      const keys = keep ? new Set([...this.keys].filter(keep)) : this.keys;
      return [...keys].filter((key) => {
        for (let i = key.lastIndexOf("/"); i > 0; i = key.lastIndexOf("/", i - 1)) {
          if (keys.has(key.slice(0, i))) return false;
        }
        return true;
      });
    }
  }

  const api = { Selection };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else global.JPSelection = api;
})(globalThis);
