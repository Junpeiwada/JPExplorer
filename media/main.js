(function () {
  "use strict";
  const { Model, ranges } = globalThis.JPModel;
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const list = $("list"), space = $("space"), input = $("filter"), size = $("size"), status = $("status"), crumbs = $("crumbs");

  const SIZES = { tree: { min: 16, max: 40, initial: 20 }, grid: { min: 40, max: 160, initial: 72 } };
  const OVERSCAN_PX = 200;
  const THUMB = /\.(png|jpe?g|gif|webp|heic|heif|avif|tiff?|bmp|svg|psd|ico|arw|dng|cr[23]|nef|raf|mp4|mov|m4v|avi|pdf|pptx?|docx?|xlsx?|key|pages|numbers|stl|obj|usdz)$/i;

  const model = new Model();
  const saved = vscode.getState() || {};
  const state = {
    mode: saved.mode === "grid" ? "grid" : "tree",
    sizes: { tree: SIZES.tree.initial, grid: SIZES.grid.initial, ...saved.sizes },
    expanded: new Set(saved.expanded || []),
    cwd: saved.cwd, // アイコン表示で今いるフォルダ
    selected: saved.selected,
  };
  let result = null;          // 絞り込み中の検索結果
  let toggled = new Map();    // 絞り込み中に手で開閉したフォルダ
  let items = [];             // 表示する行・マス [{node, depth, open}]
  let layout = { cols: 1, w: 0, h: 28 };
  let active;                 // エディタで開いているファイル
  let loaded = false;
  const elements = new Map(); // キー → 画面上の要素（使い回す）
  const images = new Map();   // "icon:…" / "thumb:…" → URI。null は取得できなかった印
  const wanted = new Set();   // 要求済みの画像

  function save() {
    vscode.setState({ mode: state.mode, sizes: state.sizes, expanded: [...state.expanded], cwd: state.cwd, selected: state.selected });
  }

  // ---- 表示内容の計算 ----

  function refresh() {
    if (state.cwd === undefined || (state.cwd !== model.top && !model.children.has(state.cwd))) state.cwd = model.top;
    const text = input.value.trim();
    result = text ? model.search(text, state.mode === "grid" ? state.cwd : model.top) : null;
    items = state.mode === "tree"
      ? model.rows(state.expanded, result, toggled)
      : (result ? result.hits : model.children.get(state.cwd) || []).map((node) => ({ node, depth: 0, open: false }));
    $("clear").hidden = !input.value;
    status.textContent = !loaded ? "読み込み中…"
      : result ? `${result.hits.length.toLocaleString()} 件が一致` : `${model.fileCount.toLocaleString()} ファイル`;
    renderCrumbs();
    measure();
    draw();
  }

  function measure() {
    const px = state.sizes[state.mode];
    const width = list.clientWidth;
    if (state.mode === "tree") {
      layout = { cols: 1, w: width, h: Math.max(24, px + 8) };
    } else {
      const cols = Math.max(1, Math.floor((width - 8) / Math.max(px + 28, 84)));
      layout = { cols, w: Math.floor((width - 8) / cols), h: px + (result ? 66 : 52) };
    }
    list.style.setProperty("--icon", px + "px");
    list.className = state.mode;
    space.style.height = Math.ceil(items.length / layout.cols) * layout.h + 8 + "px";
  }

  // ---- 描画（見えている範囲だけ要素を置く） ----

  let frame = 0;
  function draw() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(drawNow);
  }

  function drawNow() {
    const { cols, h } = layout;
    const from = Math.max(0, Math.floor((list.scrollTop - OVERSCAN_PX) / h) * cols);
    const to = Math.min(items.length, Math.ceil((list.scrollTop + list.clientHeight + OVERSCAN_PX) / h) * cols);
    const keep = new Set();
    for (let i = from; i < to; i++) {
      const key = items[i].node.key;
      keep.add(key);
      let el = elements.get(key);
      if (!el) {
        el = document.createElement("div");
        el.className = "item";
        el.innerHTML = '<span class="arrow"></span><span class="icon"><img alt="" draggable="false"></span><span class="text"><span class="name"></span><span class="sub"></span></span>';
        elements.set(key, el);
        space.append(el);
      }
      fill(el, items[i], i);
    }
    for (const [key, el] of elements) {
      if (!keep.has(key)) { el.remove(); elements.delete(key); }
    }
    requestImages();
  }

  function fill(el, item, i) {
    const { node, depth, open } = item;
    const [arrow, icon, text] = el.children;
    const grid = state.mode === "grid";
    el.dataset.index = i;
    el.dataset.vscodeContext = JSON.stringify({ webviewSection: "item", jpItem: node.type === "file" ? "file" : "dir", key: node.key });
    el.classList.toggle("selected", node.key === state.selected);
    el.classList.toggle("active", node.key === active);
    el.classList.toggle("dim", !grid && !!result && !result.matched.has(node.key));
    el.title = model.label(node.key);
    el.style.width = layout.w + "px";
    el.style.height = layout.h + "px";
    el.style.transform = `translate(${(i % layout.cols) * layout.w + (grid ? 4 : 0)}px, ${Math.floor(i / layout.cols) * layout.h + 4}px)`;
    el.style.paddingLeft = grid ? "" : 6 + depth * 16 + "px";
    arrow.className = "arrow" + (node.type === "dir" ? (open ? " open" : " closed") : "");
    highlight(text.firstChild, node);
    text.lastChild.textContent = grid && result ? model.label(node.parent) : "";

    const img = icon.firstChild;
    const thumb = THUMB.test(node.name) && node.type === "file" ? images.get("thumb:" + node.key) : null;
    const uri = thumb || images.get("icon:" + iconKey(node));
    icon.classList.toggle("thumb", !!thumb);
    icon.classList.toggle("folder", node.type !== "file");
    icon.classList.toggle("link", node.type === "link");
    icon.classList.toggle("empty", !uri);
    if (uri) { if (img.getAttribute("src") !== uri) img.src = uri; } else img.removeAttribute("src");
  }

  function highlight(el, node) {
    const parts = [];
    let at = 0;
    // 小文字化で長さが変わる文字を含む名前は、位置がずれるので強調しない
    const same = node.search.length === node.name.length;
    for (const [a, b] of result && same ? ranges(node.search, result.terms) : []) {
      const mark = document.createElement("mark");
      mark.textContent = node.name.slice(a, b);
      parts.push(node.name.slice(at, a), mark);
      at = b;
    }
    parts.push(node.name.slice(at));
    el.replaceChildren(...parts);
  }

  function renderCrumbs() {
    crumbs.hidden = state.mode !== "grid";
    if (crumbs.hidden) return;
    const chain = [];
    for (let k = state.cwd; k !== model.top && model.nodes.has(k); k = model.nodes.get(k).parent ?? model.top) chain.unshift(k);
    const make = (key, name) => {
      const b = document.createElement("button");
      b.textContent = name;
      b.onclick = () => enter(key);
      return b;
    };
    const rootName = model.top ? model.nodes.get(model.top)?.name ?? "" : "すべて";
    crumbs.replaceChildren(make(model.top, rootName), ...chain.map((k) => make(k, model.nodes.get(k).name)));
    crumbs.scrollLeft = crumbs.scrollWidth;
  }

  // ---- アイコンとサムネイル ----

  function iconKey(node) {
    if (node.type !== "file") return "dir";
    const m = /[^.]\.([^.]+)$/.exec(node.search);
    return "ext:" + (m ? m[1] : "");
  }

  let imageTimer;
  function requestImages() {
    clearTimeout(imageTimer);
    // スクロール中に通り過ぎただけのものは頼まない
    imageTimer = setTimeout(() => {
      const icons = [], thumbs = [];
      for (const key of elements.keys()) {
        const node = model.nodes.get(key);
        if (!node) continue;
        const ik = "icon:" + iconKey(node);
        if (!images.has(ik) && !wanted.has(ik)) { wanted.add(ik); icons.push(iconKey(node)); }
        const tk = "thumb:" + key;
        if (node.type === "file" && THUMB.test(node.name) && !images.has(tk) && !wanted.has(tk)) { wanted.add(tk); thumbs.push(key); }
      }
      if (icons.length) vscode.postMessage({ type: "icons", keys: icons });
      if (thumbs.length) vscode.postMessage({ type: "thumbs", keys: thumbs });
    }, 60);
  }

  // ---- 操作 ----

  const indexOfSelected = () => items.findIndex((it) => it.node.key === state.selected);

  function select(i) {
    if (!items[i]) return;
    state.selected = items[i].node.key;
    scrollTo(i);
    save();
    draw();
  }

  function scrollTo(i) {
    const top = Math.floor(i / layout.cols) * layout.h;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + layout.h + 8 > list.scrollTop + list.clientHeight) list.scrollTop = top + layout.h + 8 - list.clientHeight;
  }

  function toggle(item) {
    if (result) toggled.set(item.node.key, !item.open);
    else if (item.open) state.expanded.delete(item.node.key);
    else state.expanded.add(item.node.key);
    save();
    refresh();
  }

  function enter(key) {
    const from = state.cwd;
    state.cwd = key;
    input.value = "";
    refresh();
    // 上へ戻ったときは、いたフォルダを選んだ状態にする
    const back = items.findIndex((it) => from === it.node.key || from.startsWith(it.node.key + "/"));
    list.scrollTop = 0;
    if (back >= 0) select(back);
    save();
  }

  function activate(item, mode) {
    const { node } = item;
    if (node.type === "link") vscode.postMessage({ type: "reveal", key: node.key });
    else if (node.type === "file") vscode.postMessage({ type: "open", key: node.key, mode });
    else if (state.mode === "grid") enter(node.key);
    else toggle(item);
  }

  function setMode(mode) {
    if (mode === state.mode) return;
    state.mode = mode;
    const node = model.nodes.get(state.selected);
    if (mode === "grid" && node) state.cwd = node.parent ?? model.top;
    if (mode === "tree") for (const k of model.parents(state.selected)) state.expanded.add(k);
    showMode();
    refresh();
    const i = indexOfSelected();
    if (i >= 0) scrollTo(i); else list.scrollTop = 0;
    save();
  }

  function showMode() {
    $("tree").classList.toggle("on", state.mode === "tree");
    $("grid").classList.toggle("on", state.mode === "grid");
    size.min = SIZES[state.mode].min;
    size.max = SIZES[state.mode].max;
    size.value = state.sizes[state.mode];
  }

  function onFilter() {
    toggled = new Map();
    list.scrollTop = 0;
    refresh();
    if (result) {
      const i = result.best ? items.findIndex((it) => it.node.key === result.best.key) : -1;
      if (i >= 0) select(i);
    } else reveal(state.selected);
  }

  function clearFilter() {
    if (!input.value) return;
    input.value = "";
    onFilter();
  }

  function reveal(key) {
    if (!key || result || !model.nodes.has(key)) return;
    if (state.mode === "tree") for (const k of model.parents(key)) state.expanded.add(k);
    refresh();
    const i = items.findIndex((it) => it.node.key === key);
    if (i >= 0) scrollTo(i);
  }

  list.addEventListener("click", (e) => {
    const el = e.target.closest(".item");
    if (!el) return;
    const item = items[Number(el.dataset.index)];
    if (!item) return;
    select(Number(el.dataset.index));
    const dir = item.node.type === "dir", link = item.node.type === "link";
    if (dir && state.mode === "tree") { if (e.detail === 1 || e.target.closest(".arrow")) toggle(item); return; }
    if (dir || link) { if (e.detail === 2) activate(item); return; }
    if (e.altKey) activate(item, "text");
    else if (e.detail === 1) activate(item, "preview");
    else if (e.detail === 2) activate(item, "pin");
  });
  list.addEventListener("contextmenu", (e) => {
    const el = e.target.closest(".item");
    if (el) select(Number(el.dataset.index));
  });
  list.addEventListener("scroll", draw);

  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return; // 日本語の変換中
    const typing = document.activeElement === input;
    if (document.activeElement === size) return;
    const i = indexOfSelected(), item = items[i];
    const grid = state.mode === "grid";
    const move = (d) => select(i < 0 ? 0 : Math.min(items.length - 1, Math.max(0, i + d)));
    if (e.key === "Escape") clearFilter();
    else if (e.metaKey && e.key === "ArrowUp" && grid) goUp();
    else if (e.metaKey || e.ctrlKey) return;
    else if (e.key === "ArrowDown") move(layout.cols);
    else if (e.key === "ArrowUp") move(-layout.cols);
    else if (e.key === "Enter") { if (e.target.tagName === "BUTTON") return; if (item) activate(item, e.altKey ? "text" : "pin"); }
    else if (typing) return;
    else if (e.key === "ArrowRight") {
      if (grid) move(1);
      else if (item?.node.type === "dir") { if (item.open) move(1); else toggle(item); }
    } else if (e.key === "ArrowLeft") {
      if (grid) move(-1);
      else if (item?.open) toggle(item);
      else if (item) { const p = items.findIndex((it) => it.node.key === item.node.parent); if (p >= 0) select(p); }
    } else if (e.key === " ") { if (e.target.tagName === "BUTTON") return; if (item?.node.type === "file") activate(item, "preview"); }
    else if (e.key === "Backspace" && grid) goUp();
    else if (e.key.length === 1 && !e.altKey) { input.focus(); return; } // 打った文字はそのまま入力欄に入る
    else return;
    e.preventDefault();
  });

  function goUp() {
    if (state.cwd !== model.top) enter(model.nodes.get(state.cwd)?.parent ?? model.top);
  }

  input.addEventListener("input", onFilter);
  $("clear").onclick = () => { clearFilter(); input.focus(); };
  $("tree").onclick = () => setMode("tree");
  $("grid").onclick = () => setMode("grid");
  size.addEventListener("input", () => { state.sizes[state.mode] = Number(size.value); measure(); draw(); save(); });
  new ResizeObserver(() => { measure(); draw(); }).observe(list);

  window.addEventListener("message", ({ data: m }) => {
    switch (m.type) {
      case "full":
        model.setFull(m.roots, m.dirs);
        loaded = true;
        images.clear();
        wanted.clear();
        refresh();
        break;
      case "patch":
        model.patch(m.removed, m.dirs);
        refresh();
        break;
      case "active":
        active = m.key;
        if (active && active !== state.selected && !result) { state.selected = active; reveal(active); save(); }
        draw();
        break;
      case "icon":
      case "thumb":
        images.set(`${m.type}:${m.key}`, m.uri || null);
        draw();
        break;
      case "modified":
        images.delete("thumb:" + m.key);
        wanted.delete("thumb:" + m.key);
        if (elements.has(m.key)) draw();
        break;
      case "collapseAll":
        state.expanded.clear();
        toggled = new Map(result ? [...result.ancestors].map((k) => [k, false]) : []);
        list.scrollTop = 0;
        refresh();
        save();
        break;
      case "focusFilter":
        input.focus();
        input.select();
        break;
    }
  });

  showMode();
  vscode.postMessage({ type: "ready" });
})();
