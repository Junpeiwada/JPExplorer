// 一覧の中のドラッグ。何を持てて、どこへ落とせるかは呼び出し側が決める。
(function (root) {
  "use strict";

  const START = 5; // これより小さい動きはクリックのままにする
  const EDGE = 36;
  const SPEED = { min: 120, max: 720 }; // 自動スクロールの速さ（px/秒）
  const DWELL = 700;

  /**
   * HTML5 の drag ではなく pointer イベントで作る。
   * onDragging / onTarget は変わったときだけ呼ぶので、要素を作り直す側は値を覚えて付け直すこと。
   */
  function attach({ list, zones, begin, targetAt, canDrop, onDragging, onTarget, onDwell, onDrop }) {
    let press = null; // 左ボタンを押している間 {id, x, y, keys, label, dragging}
    let target = null;
    let ghost = null;
    let dwell, frame, last, carry, disarm;

    function down(e) {
      if (press) finish(); // 離したことを取りこぼした場合
      // Ctrl+クリックは macOS では右クリック
      if (e.button !== 0 || e.ctrlKey || !e.isPrimary) return;
      if (e.target.closest("input, button, textarea, select")) return;
      const from = begin(e);
      if (!from || !from.keys.length) return;
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, keys: [...from.keys], label: from.label, dragging: false };
      listen(true);
    }

    function move(e) {
      if (e.pointerId !== press.id) return;
      if (!(e.buttons & 1)) { cancel(); return; }
      press.cx = e.clientX;
      press.cy = e.clientY;
      if (!press.dragging) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < START) return;
        start();
      }
      place();
      update();
    }

    function start() {
      press.dragging = true;
      // 始まる前に捕まえると click の宛先が一覧に変わるので、ここで捕まえる
      try { list.setPointerCapture(press.id); } catch { /* 既に離れていた */ }
      ghost = document.createElement("div");
      ghost.className = "jp-drag-ghost";
      const label = document.createElement("span");
      label.className = "jp-drag-label";
      label.textContent = press.label;
      ghost.append(label);
      if (press.keys.length > 1) {
        const count = document.createElement("span");
        count.className = "jp-drag-count";
        count.textContent = press.keys.length;
        ghost.append(count);
      }
      document.body.append(ghost);
      document.body.classList.add("jp-dragging");
      onDragging(press.keys);
      last = performance.now();
      carry = 0;
      frame = requestAnimationFrame(tick);
    }

    function place() {
      const x = Math.min(press.cx + 18, window.innerWidth - ghost.offsetWidth - 4);
      const y = Math.min(press.cy + 12, window.innerHeight - ghost.offsetHeight - 4);
      ghost.style.left = Math.max(4, x) + "px";
      ghost.style.top = Math.max(4, y) + "px";
    }

    const inside = (r, x, y) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;

    function update() {
      const { cx, cy, keys } = press;
      const found = zones.some((z) => inside(z.getBoundingClientRect(), cx, cy)) ? targetAt(cx, cy) : null;
      // キーは "" もありうるので、真偽では判定しない
      setTarget(found != null && canDrop(keys, found) ? found : null);
    }

    function setTarget(next) {
      if (next === target) return;
      target = next;
      clearTimeout(dwell);
      if (next !== null) dwell = setTimeout(() => onDwell(next), DWELL);
      onTarget(next);
    }

    // ポインタが止まっていても、スクロールや描き直しで下にあるものは変わる
    function tick(now) {
      const dt = Math.max(0, Math.min(50, now - last));
      last = now;
      const r = list.getBoundingClientRect();
      const edge = Math.min(EDGE, r.height / 2);
      let depth = 0; // 端への入り込み具合。上は負
      if (inside(r, press.cx, press.cy)) {
        if (press.cy < r.top + edge) depth = -(r.top + edge - press.cy) / edge;
        else if (press.cy > r.bottom - edge) depth = (press.cy - (r.bottom - edge)) / edge;
      }
      if (depth) {
        carry += Math.sign(depth) * (SPEED.min + (SPEED.max - SPEED.min) * Math.min(1, Math.abs(depth))) * dt / 1000;
        const step = Math.trunc(carry);
        carry -= step;
        list.scrollTop += step;
      } else carry = 0;
      update();
      if (press?.dragging) frame = requestAnimationFrame(tick);
    }

    function up(e) {
      if (e.pointerId !== press.id || e.button !== 0) return;
      if (!press.dragging) { finish(); return; }
      press.cx = e.clientX;
      press.cy = e.clientY;
      update();
      const keys = press.keys, to = target;
      finish();
      swallowClick(true);
      if (to !== null) onDrop(keys, to);
    }

    function cancel() {
      if (!press) return;
      // ボタンはまだ押されているかもしれないので、後で離したときの click も止める
      if (press.dragging) swallowClick(false);
      finish();
    }

    function finish() {
      const dragging = press.dragging;
      press = null;
      listen(false);
      if (!dragging) return;
      cancelAnimationFrame(frame);
      ghost.remove();
      ghost = null;
      document.body.classList.remove("jp-dragging");
      setTarget(null);
      onDragging(null);
    }

    /** ドラッグを終えた直後の click を1回だけ止める。来なければ次の操作の前に解除する */
    function swallowClick(released) {
      disarm?.();
      const click = (e) => {
        if (e.detail === 0) return; // キー操作による click は通す
        e.stopPropagation();
        e.preventDefault();
        off();
      };
      const later = () => setTimeout(off);
      const off = () => {
        window.removeEventListener("click", click, true);
        window.removeEventListener("pointerup", later, true);
        window.removeEventListener("pointerdown", off, true);
      };
      disarm = off;
      window.addEventListener("click", click, true);
      window.addEventListener("pointerdown", off, true);
      // click は pointerup と同じ処理の中で届く
      if (released) later(); else window.addEventListener("pointerup", later, true);
    }

    function keydown(e) {
      if (!press.dragging || e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }

    function contextmenu(e) {
      if (!press.dragging) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }

    function lost(e) {
      if (e.pointerId === press.id && press.dragging) cancel();
    }

    function pointercancel(e) {
      if (e.pointerId === press.id) cancel();
    }

    function listen(on) {
      const f = on ? "addEventListener" : "removeEventListener";
      window[f]("pointermove", move, true);
      window[f]("pointerup", up, true);
      window[f]("pointercancel", pointercancel, true);
      window[f]("keydown", keydown, true);
      window[f]("contextmenu", contextmenu, true);
      window[f]("blur", cancel);
      list[f]("lostpointercapture", lost);
    }

    list.addEventListener("pointerdown", down);
    list.addEventListener("dragstart", (e) => e.preventDefault()); // ブラウザ標準のドラッグが始まると pointer が打ち切られる

    return { cancel, get active() { return !!press?.dragging; } };
  }

  const api = { attach };
  if (typeof module !== "undefined") module.exports = api;
  else root.JPDrag = api;
})(globalThis);
