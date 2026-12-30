(function () {
  "use strict";
  const { Model, ranges, nameError, formatDate, formatSize } = globalThis.JPModel;
  const { Selection } = globalThis.JPSelection;
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const list = $("list"), space = $("space"), input = $("filter"), size = $("size"), status = $("status"), crumbs = $("crumbs"), pane = $("preview");

  const SIZES = { tree: { min: 16, max: 40, initial: 20 }, grid: { min: 40, max: 160, initial: 52 } };
  const OVERSCAN_PX = 200;
  const PREVIEW_MIN_WIDTH = 700; // これより狭い画面ではプレビューを隠す
  const NEW = "\0new";           // 新規作成の名前を書くための仮の行
  // 大きな画面（エディタ領域）かどうか。クリックの意味とプレビューの有無が変わる
  const big = JSON.parse(document.body.dataset.vscodeContext || "{}").jpPlace === "panel";
  const platform = document.body.dataset.platform, mac = platform === "mac";
  // 操作に使う修飾キー。macOS は Cmd、ほかは Ctrl（macOS の Ctrl+クリックは右クリックになる）
  const mod = (e) => mac ? e.metaKey : e.ctrlKey;
  const plain = (e) => !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
  // Windows の Shift+Delete は「完全に削除」の意味なので、受け付けない
  const isTrashKey = (e) => mac ? e.metaKey && e.key === "Backspace" : e.key === "Delete" && plain(e);
  const isUpKey = (e) => e.key === "ArrowUp" && (mac ? e.metaKey : e.altKey && !e.ctrlKey && !e.metaKey);
  const THUMB = /\.(png|jpe?g|gif|webp|heic|heif|avif|tiff?|bmp|svg|psd|ico|arw|dng|cr[23]|nef|raf|mp4|mov|m4v|avi|pdf|pptx?|docx?|xlsx?|key|pages|numbers|stl|obj|usdz)$/i;

  const model = new Model();
  const saved = vscode.getState() || {};
  const state = {
    mode: saved.mode === "grid" ? "grid" : "tree",
    sizes: { tree: SIZES.tree.initial, grid: SIZES.grid.initial, ...saved.sizes },
    expanded: new Set(saved.expanded || []),
    cwd: saved.cwd, // アイコン表示で今いるフォルダ
    show: {
      mtime: !!saved.display?.mtime,
      size: !!saved.display?.size,
      sort: ["mtime", "size"].includes(saved.display?.sort) ? saved.display.sort : "name",
    },
  };
  const sel = new Selection();
  sel.single(saved.selected);
  model.setSort(state.show.sort);
  let result = null;          // 絞り込み中の検索結果
  let toggled = new Map();    // 絞り込み中に手で開閉したフォルダ
  let items = [];             // 表示する行・マス [{node, depth, open}]
  let layout = { cols: 1, w: 0, h: 28 };
  let active;                 // エディタで開いているファイル
  let loaded = false;
  let editing;                // 名前の入力中 {kind: "rename"|"file"|"dir", key, parent, node}
  let selectedAtCommit;       // 名前の決定や移動を頼んだときに選んでいたもの
  const field = document.createElement("input");
  field.className = "field";
  field.spellcheck = false;
  field.setAttribute("aria-label", "名前");
  const elements = new Map(); // キー → 画面上の要素（使い回す）
  const images = new Map();   // "icon:…" / "thumb:…" → URI。null は取得できなかった印
  const wanted = new Set();   // 要求済みの画像
  let gitFiles = new Map();   // NFC にそろえたキー → Git の文字
  let gitDirs = new Map();    // NFC にそろえたキー → 変更を含むフォルダの文字
  let dragged = null;         // ドラッグで持っているキー
  let dropTarget = null;      // ドラッグ先のフォルダのキー

  function save() {
    vscode.setState({ mode: state.mode, sizes: state.sizes, expanded: [...state.expanded], cwd: state.cwd, selected: sel.focus, display: state.show });
    syncSelection();
  }

  let sentSelection;
  /** 右クリックの対象を決めるため、選択が変わるたびに拡張へ知らせる */
  function syncSelection() {
    if (!loaded) return;
    const keys = [...sel.keys];
    const signature = JSON.stringify(keys);
    if (signature === sentSelection) return;
    sentSelection = signature;
    vscode.postMessage({ type: "selection", keys });
    showStatus();
    requestPreview();
  }

  function showStatus() {
    if (editing) return; // 入力中は名前の案内を出している
    status.textContent = !loaded ? "読み込み中…"
      : sel.keys.size > 1 ? `${sel.keys.size.toLocaleString()} 個を選択中`
      : result ? `${result.hits.length.toLocaleString()} 件が一致` : `${model.fileCount.toLocaleString()} ファイル`;
  }

  // ---- 表示内容の計算 ----

  function refresh() {
    if (state.cwd === undefined || (state.cwd !== model.top && !model.children.has(state.cwd))) state.cwd = model.top;
    const text = input.value.trim();
    result = text ? model.search(text, state.mode === "grid" ? state.cwd : model.top) : null;
    items = state.mode === "tree"
      ? model.rows(state.expanded, result, toggled)
      : (result ? result.hits : model.list(state.cwd)).map((node) => ({ node, depth: 0, open: false }));
    if (editing?.kind === "rename" && !model.nodes.has(editing.key)) editing = undefined;
    if (editing && editing.kind !== "rename") {
      // 作る場所のすぐ下に、名前を書くための空の行を出す
      const at = items.findIndex((it) => it.node.key === editing.parent);
      items.splice(at + 1, 0, { node: editing.node, depth: at < 0 ? 0 : items[at].depth + 1, open: false });
    }
    $("clear").hidden = !input.value;
    showStatus();
    renderCrumbs();
    measure();
    draw();
  }

  function measure() {
    const px = state.sizes[state.mode];
    const width = list.clientWidth;
    const detailed = state.show.mtime || state.show.size;
    if (state.mode === "tree") {
      layout = { cols: 1, w: width, h: Math.max(detailed ? 40 : 24, px + 8) };
    } else {
      // 2行目の「昨日 18:20・4 KB」が切れないよう、情報を出すときはマスを広げる
      const cols = Math.max(1, Math.floor((width - 8) / Math.max(px + 28, detailed ? 104 : 84)));
      layout = { cols, w: Math.floor((width - 8) / cols), h: px + (result || detailed ? 66 : 52) };
    }
    list.style.setProperty("--icon", px + "px");
    list.classList.toggle("tree", state.mode === "tree");
    list.classList.toggle("grid", state.mode === "grid");
    list.classList.toggle("detailed", detailed);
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
    const indexes = [];
    for (let i = from; i < to; i++) indexes.push(i);
    // 入力中の行は、スクロールで外れても消さない（消すと入力が途切れる）
    const edited = editing ? items.findIndex((it) => it.node.key === editing.key) : -1;
    if (edited >= 0 && (edited < from || edited >= to)) indexes.push(edited);
    for (const i of indexes) {
      const key = items[i].node.key;
      keep.add(key);
      let el = elements.get(key);
      if (!el) {
        el = document.createElement("div");
        el.className = "item";
        el.dataset.key = key;
        el.innerHTML = '<span class="arrow"></span><span class="icon"><img alt="" draggable="false"></span><span class="text"><span class="name"></span><span class="sub"></span></span><span class="git"></span>';
        elements.set(key, el);
        space.append(el);
      }
      fill(el, items[i], i);
    }
    for (const [key, el] of elements) {
      if (!keep.has(key)) { el.remove(); elements.delete(key); }
    }
    requestImages();
    requestDetails();
  }

  function fill(el, item, i) {
    const { node, depth, open } = item;
    const [arrow, icon, text, badge] = el.children;
    const grid = state.mode === "grid";
    const selected = sel.keys.has(node.key);
    el.dataset.vscodeContext = JSON.stringify({ webviewSection: "item", jpItem: node.type === "file" ? "file" : node.parent === null ? "root" : "dir", key: node.key, jpMulti: selected && sel.keys.size > 1 ? true : undefined });
    el.classList.toggle("selected", selected);
    el.classList.toggle("dragged", !!dragged?.has(node.key));
    el.classList.toggle("drop-target", dropTarget === node.key);
    el.classList.toggle("active", node.key === active);
    el.classList.toggle("dim", !grid && !!result && !result.matched.has(node.key));
    el.title = model.label(node.key);
    el.style.width = layout.w + "px";
    el.style.height = layout.h + "px";
    el.style.transform = `translate(${(i % layout.cols) * layout.w + (grid ? 4 : 0)}px, ${Math.floor(i / layout.cols) * layout.h + 4}px)`;
    el.style.paddingLeft = grid ? "" : 6 + depth * 16 + "px";
    arrow.className = "arrow" + (node.type === "dir" ? (open ? " open" : " closed") : "");
    highlight(text.firstChild, node);
    const edit = editing?.key === node.key;
    el.classList.toggle("editing", edit);
    if (edit) { if (field.parentNode !== text) text.append(field); } else if (field.parentNode === text) field.remove();
    text.lastChild.textContent = grid && result ? model.label(node.parent) : detailText(node);
    mark(el, badge, node);

    const img = icon.firstChild;
    const thumb = THUMB.test(node.name) && node.type === "file" ? images.get("thumb:" + node.key) : null;
    const uri = thumb || images.get("icon:" + iconKey(node));
    icon.classList.toggle("thumb", !!thumb);
    icon.classList.toggle("folder", node.type !== "file");
    icon.classList.toggle("link", node.type === "link");
    icon.classList.toggle("empty", !uri);
    if (uri) { if (img.getAttribute("src") !== uri) img.src = uri; } else img.removeAttribute("src");
  }

  /** 名前の下の2行目。表示で有効にした項目だけを出す */
  function detailText(node) {
    const { mtime, size } = state.show;
    if ((!mtime && !size) || node.key === NEW) return "";
    if (node.type === "dir") return `${(model.children.get(node.key)?.length ?? 0).toLocaleString()} 項目`;
    const detail = node.type === "file" && model.detail(node.key);
    if (!detail) return "";
    return [mtime && formatDate(detail[0]), size && formatSize(detail[1])].filter(Boolean).join("・");
  }

  /** Git の色と印。フォルダは中の変更を点で示す */
  function mark(el, badge, node) {
    const key = node.key.normalize("NFC");
    const dir = node.type === "dir";
    const letter = (dir && gitDirs.get(key)) || gitFiles.get(key);
    if (letter) el.dataset.git = letter; else delete el.dataset.git;
    badge.classList.toggle("dot", dir);
    badge.textContent = letter && !dir ? letter : "";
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
      b.dataset.key = key;
      b.onclick = () => enter(key);
      return b;
    };
    const rootName = model.top ? model.nodes.get(model.top)?.name ?? "" : "すべて";
    crumbs.replaceChildren(make(model.top, rootName), ...chain.map((k) => make(k, model.nodes.get(k).name)));
    markCrumbs();
    crumbs.scrollLeft = crumbs.scrollWidth;
  }

  // ドラッグ中は作り直さず印だけ付け替える（作り直すと道順のスクロール位置が動く）
  function markCrumbs() {
    for (const b of crumbs.children) b.classList.toggle("drop-target", b.dataset.key === dropTarget);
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

  // ---- 更新日と大きさ ----

  const pending = new Map(); // 返事待ちのフォルダ → 頼んだ後に変わったか
  let detailTimer;
  function requestDetails() {
    // 延ばさずにまとめる（保存が続くと、いつまでも頼めなくなるため）
    detailTimer ||= setTimeout(() => {
      detailTimer = 0;
      const { mtime, size, sort } = state.show;
      if (!loaded || (!mtime && !size && sort === "name")) return;
      // 並べ替えは画面の外の行にも効くので、絞り込み中でなければ開いているフォルダを全部頼む
      const needed = result ? [...elements.keys()].map((key) => model.nodes.get(key)?.parent)
        : state.mode === "grid" ? [state.cwd]
        : [model.top, ...items.filter((it) => it.open).map((it) => it.node.key)];
      const dirs = [...new Set(needed)].filter((d) => d && model.nodes.has(d) && !pending.has(d) && !model.hasDetails(d));
      for (const d of dirs) pending.set(d, false);
      if (dirs.length) vscode.postMessage({ type: "details", dirs });
    }, 30);
  }

  /** 中身が変わったフォルダ。返事待ちなら、その返事を最新とは思わない */
  function outdate(dir) {
    if (pending.has(dir)) pending.set(dir, true);
    else model.dropDetails(dir); // 値は残るので、並びは跳ねない
  }

  let detailFrame = 0;
  function receiveDetails(m) {
    const outdated = pending.get(m.dir);
    pending.delete(m.dir);
    model.setDetails(m.dir, m.files);
    if (outdated) model.dropDetails(m.dir);
    // 並びが変わらないなら、描き直すだけでよい
    if (state.show.sort === "name" || !items.some((it) => it.node.parent === m.dir)) return draw();
    // フォルダごとに続けて届くので、並べ直しは1回にまとめる
    detailFrame ||= requestAnimationFrame(() => {
      detailFrame = 0;
      keepView(refresh);
      if (editing) checkName();
    });
  }

  /** 並び順や行の高さを変えても、見ている位置が飛ばないようにする */
  function keepView(change) {
    const top = list.scrollTop, h = layout.h;
    const i = indexOfSelected();
    const offset = Math.floor(i / layout.cols) * h - top;
    const anchored = top > 0 && i >= 0 && offset >= 0 && offset < list.clientHeight;
    const key = sel.focus;
    change();
    const j = anchored ? items.findIndex((it) => it.node.key === key) : -1;
    list.scrollTop = j >= 0 ? Math.floor(j / layout.cols) * layout.h - offset : top * layout.h / h;
    draw();
  }

  // ---- プレビュー（大きな画面だけ） ----

  const preview = big ? globalThis.JPPreview.create(pane) : null;
  let seq = 0, previewTimer, loadingTimer;
  const previewShown = () => big && window.innerWidth >= PREVIEW_MIN_WIDTH;

  let awaiting = false, previewStale = false; // 返事待ちか。その間に中身が変わったか

  /** quiet は同じものの読み直し。「読み込み中」を挟まない */
  function requestPreview(quiet = false) {
    if (!previewShown()) return;
    if (quiet && previewTimer) return;
    // 続けて頼むと返事を捨て続けることになるので、返事を出した後に読み直す
    if (quiet && awaiting) { previewStale = true; return; }
    clearTimeout(previewTimer);
    if (!quiet) { seq++; clearTimeout(loadingTimer); awaiting = previewStale = false; } // 前の選択への返事は、もう出さない
    previewTimer = setTimeout(() => {
      previewTimer = undefined;
      const keys = [...sel.keys].filter((key) => model.nodes.has(key));
      if (!keys.length) { seq++; clearTimeout(loadingTimer); preview.clear(); return; }
      vscode.postMessage({ type: "preview", seq: ++seq, keys });
      awaiting = true;
      if (quiet) return;
      const name = keys.length > 1 ? `${keys.length.toLocaleString()} 個を選択中` : model.nodes.get(keys[0]).name;
      loadingTimer = setTimeout(() => preview.loading(name), 200);
    }, 80);
  }

  function layoutPreview() {
    const shown = previewShown();
    if (pane.hidden !== shown) return;
    pane.hidden = !shown;
    if (shown) requestPreview();
    else { seq++; clearTimeout(previewTimer); clearTimeout(loadingTimer); previewTimer = undefined; awaiting = previewStale = false; }
  }

  // ---- 操作 ----

  const indexOf = (key) => items.findIndex((it) => it.node.key === key);
  const indexOfSelected = () => indexOf(sel.focus);
  /** 今の一覧にあるキー */
  const shownKeys = () => new Set(items.map((it) => it.node.key));

  /** 見えていないものを選択から外す。ファイルの操作に、本人に見えていないものを混ぜないため */
  function dropHidden() {
    const shown = shownKeys();
    return sel.prune((key) => shown.has(key));
  }

  /** 一覧に出る範囲を変えた後。見えない1つだけの選択は、元の場所を見せるために残す */
  function dropHiddenMulti() {
    if (sel.keys.size > 1 && dropHidden()) { save(); draw(); }
  }

  /** 絞り込みで、中の一致を見せるためだけに出ている親フォルダ */
  const context = (key) => state.mode === "tree" && !!result && result.ancestors.has(key) && !result.matched.has(key);

  /** 範囲選択と「すべて選択」の順番。ends は本人が指した両端で、薄い親でも含める */
  const order = (...ends) => items.map((it) => it.node.key)
    .filter((key) => movable(key) && (!context(key) || ends.includes(key)));

  function select(i) {
    const key = items[i]?.node.key;
    if (key === undefined || key === NEW) return;
    sel.single(key);
    scrollTo(i);
    save();
    draw();
  }

  /** Shift+矢印。選べない行は飛び越す */
  function extend(d) {
    dropHidden();
    const i = indexOfSelected();
    if (i < 0) return select(0);
    let j = Math.min(items.length - 1, Math.max(0, i + d));
    const step = Math.sign(d);
    while (items[j] && j !== i && !order(items[j].node.key).includes(items[j].node.key)) j += step;
    const key = items[j]?.node.key;
    if (key !== undefined && j !== i) {
      sel.range(order(sel.anchor, key), key);
      scrollTo(j);
    }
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
    dropHiddenMulti();
  }

  function enter(key) {
    const from = state.cwd;
    state.cwd = key;
    input.value = "";
    refresh();
    dropHiddenMulti();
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
    const node = model.nodes.get(sel.focus);
    if (mode === "grid" && node) state.cwd = node.parent ?? model.top;
    if (mode === "tree") for (const k of model.parents(sel.focus)) state.expanded.add(k);
    showMode();
    refresh();
    dropHiddenMulti();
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
    } else reveal(sel.focus);
    dropHiddenMulti();
  }

  function clearFilter() {
    if (!input.value) return;
    input.value = "";
    onFilter();
  }

  // ---- 名前の入力（新規作成と名前の変更） ----

  function startEdit(kind, key = sel.focus) {
    finishEdit(false);
    const node = model.nodes.get(key);
    if (kind === "rename") {
      if (!node || node.parent === null) return;
      editing = { kind, key, parent: node.parent, node };
      sel.single(key);
    } else {
      if (input.value) { input.value = ""; toggled = new Map(); }
      let parent = state.mode === "grid" ? state.cwd : node ? (node.type === "dir" ? key : node.parent) : model.top;
      // 複数フォルダのワークスペースの一番上には作れないので、選んでいるフォルダか最初のフォルダにする
      if (!parent) parent = node?.type === "dir" ? key : "0";
      if (!model.nodes.has(parent)) return;
      if (state.mode === "grid") state.cwd = parent;
      else if (parent !== model.top) for (const k of [parent, ...model.parents(parent)]) state.expanded.add(k);
      editing = { kind, key: NEW, parent, node: { key: NEW, name: "", search: "", type: kind, parent } };
    }
    field.value = editing.node.name;
    refresh();
    dropHiddenMulti();
    const i = items.findIndex((it) => it.node.key === editing.key);
    if (i < 0) { editing = undefined; refresh(); return; }
    scrollTo(i);
    drawNow();
    field.focus();
    const dot = editing.node.type === "file" ? field.value.lastIndexOf(".") : -1;
    field.setSelectionRange(0, dot > 0 ? dot : field.value.length);
    checkName();
    save();
  }

  function checkName() {
    const error = nameError(field.value.trim(), model.children.get(editing.parent) || [], editing.node, platform === "windows");
    // 書き始める前から「入力してください」とは言わない
    const shown = field.value ? error : "";
    field.classList.toggle("bad", !!shown);
    status.classList.toggle("bad", !!shown);
    status.textContent = shown || "Enter で決定、Esc で取り消し";
    return error;
  }

  /** 決定できない名前のときは、入力を続けるなら false を返す */
  function finishEdit(commit, keepIfBad = false) {
    if (!editing) return true;
    const { kind, key, parent, node } = editing;
    const name = field.value.trim();
    const error = commit ? checkName() : "";
    if (error && keepIfBad) return false;
    const focused = document.activeElement === field;
    editing = undefined;
    status.classList.remove("bad");
    if (commit && !error && name !== node.name) {
      selectedAtCommit = [...sel.keys];
      vscode.postMessage(kind === "rename" ? { type: "rename", key, name } : { type: "create", parent, name, kind });
    }
    refresh();
    drawNow();
    if (focused) list.focus();
    return true;
  }

  field.addEventListener("input", () => { if (editing) checkName(); });
  field.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return; // 日本語の変換中
    if (e.key === "Enter") finishEdit(true, true);
    else if (e.key === "Escape") finishEdit(false);
    else return;
    e.preventDefault();
  });
  field.addEventListener("blur", () => setTimeout(() => {
    // 別のウィンドウへ移っただけなら、入力を続けられるようにしておく
    if (document.activeElement !== field) finishEdit(true);
  }));

  /** 一番上のフォルダ自体は、動かすことも捨てることもできない */
  const movable = (key) => { const node = model.nodes.get(key); return !!node && node.parent !== null; };

  /** ファイル操作を頼む。返ってくる選択を反映するか決めるため、今の選択を控える */
  function operate(message) {
    selectedAtCommit = message.type === "trash" ? undefined : [...sel.keys];
    vscode.postMessage(message);
  }

  /** 選んでいるもののうち、動かしたり捨てたりする対象 */
  function targets() {
    const shown = shownKeys();
    return sel.topmost((key) => shown.has(key)).filter(movable);
  }

  function trash() {
    const keys = targets();
    if (keys.length) operate({ type: "trash", keys });
  }

  function reveal(key) {
    if (!key || result || !model.nodes.has(key)) return;
    if (state.mode === "tree") for (const k of model.parents(key)) state.expanded.add(k);
    refresh();
    const i = items.findIndex((it) => it.node.key === key);
    if (i >= 0) scrollTo(i);
  }

  list.addEventListener("click", (e) => {
    if (e.target === field) return;
    const el = e.target.closest(".item");
    if (!el) return;
    const i = indexOf(el.dataset.key), item = items[i];
    if (!item || item.node.key === NEW) return;
    // 複数を選ぶ操作では、開いたりフォルダを開閉したりしない
    if (mod(e) || e.shiftKey) {
      const key = item.node.key;
      dropHidden();
      // 一番上のフォルダは、複数の選択に入れない
      if (!movable(key)) sel.single(key);
      else {
        sel.prune(movable);
        if (e.shiftKey) sel.range(order(sel.anchor, key), key, mod(e));
        else sel.toggle(key);
      }
      save();
      draw();
      return;
    }
    select(i);
    const dir = item.node.type === "dir", link = item.node.type === "link";
    if (big) {
      // 大きな画面の1回のクリックは選ぶだけ。中身は右のプレビューに出る
      if (dir && state.mode === "tree") { if (e.detail === 2 || e.target.closest(".arrow")) toggle(item); }
      else if (e.detail === 2) activate(item, e.altKey ? "text" : "pin");
      return;
    }
    if (dir && state.mode === "tree") { if (e.detail === 1 || e.target.closest(".arrow")) toggle(item); return; }
    if (dir || link) { if (e.detail === 2) activate(item); return; }
    if (e.altKey) activate(item, "text");
    else if (e.detail === 1) activate(item, "preview");
    else if (e.detail === 2) activate(item, "pin");
  });
  list.addEventListener("contextmenu", (e) => {
    const el = e.target.closest(".item");
    if (!el) return;
    if (!sel.keys.has(el.dataset.key)) select(indexOf(el.dataset.key));
    else if (dropHidden()) save(); // メニューは選択全部に効くので、見えていないものは外す
    drawNow(); // メニューが開く前に、行の data-vscode-context を今の選択に合わせる
  });
  list.addEventListener("scroll", draw);

  // 取り消しのキーを VSCode にも渡すと、開いているエディタの取り消しが同時に動き、
  // 戻したはずの名前の変更などが勝手に復活する。どこに焦点があっても、ここで受け切る
  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229 || !mod(e) || (mac ? e.ctrlKey : e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const redo = key === "z" ? e.shiftKey : !mac && key === "y" && !e.shiftKey;
    if (key !== "z" && !redo) return;
    e.preventDefault();
    e.stopPropagation();
    // 入力欄では文字に対する操作にする
    if (e.target === input || e.target === field) document.execCommand(redo ? "redo" : "undo");
    // ファイル操作のやり直しは無い。押し続けで何度も取り消さない
    else if (!redo && !e.repeat && !display.isOpen && !drag.active) operate({ type: "undo" });
  }, true);

  document.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return; // 日本語の変換中
    // 「表示」の小窓を開いている間は、一覧のキー操作（ゴミ箱を含む）を受け付けない
    if (display.isOpen) return;
    if (e.target === field) return;
    const typing = document.activeElement === input;
    const busy = drag.active; // ドラッグ中は、ファイルを変える操作を受け付けない
    const command = mod(e) && !(mac ? e.ctrlKey : e.metaKey) && !e.altKey && !e.shiftKey ? e.key.toLowerCase() : "";
    // プレビュー欄を読んでいる間は、Esc 以外を一覧に効かせない（文字の選択とコピーはそのまま）
    if (pane.contains(e.target) && e.key !== "Escape") return;
    if (command === "a") {
      if (typing) return; // 入力欄では文字の全選択のまま
      e.preventDefault();
      e.stopPropagation(); // VSCode に渡すと、エディタの全選択になることがある
      if (busy) return;
      const all = order();
      if (all.length) { sel.all(all); save(); draw(); }
      return;
    }
    if (document.activeElement === size) return;
    const i = indexOfSelected(), item = items[i];
    const grid = state.mode === "grid";
    const move = (d) => e.shiftKey ? extend(d) : select(i < 0 ? 0 : Math.min(items.length - 1, Math.max(0, i + d)));
    // 小窓やドラッグを Esc で閉じて押し続けても、絞り込みまで消さない
    if (e.key === "Escape") { if (!e.repeat) clearFilter(); }
    else if (e.key === "F2") { if (!busy && sel.keys.size === 1 && shownKeys().has(sel.focus)) startEdit("rename"); }
    else if (isTrashKey(e) && !typing) { if (!busy && !e.repeat) trash(); }
    else if (isUpKey(e) && grid) goUp();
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
    } else if (e.key === " ") { if (e.target.tagName === "BUTTON") return; if (!big && item?.node.type === "file") activate(item, "preview"); }
    else if (e.key === "Backspace" && grid) goUp();
    else if (e.key.length === 1 && !e.altKey) { input.focus(); return; } // 打った文字はそのまま入力欄に入る
    else return;
    e.preventDefault();
  });

  function goUp() {
    if (state.cwd !== model.top) enter(model.nodes.get(state.cwd)?.parent ?? model.top);
  }

  // ---- ドラッグして移動 ----

  let pressed; // ドラッグを始めようと押した行
  const drag = globalThis.JPDrag.attach({
    list,
    zones: [list, crumbs],
    begin(e) {
      if (e.metaKey || e.shiftKey) return null;
      const el = e.target.closest(".item");
      const node = el && model.nodes.get(el.dataset.key);
      if (!node || node.key === editing?.key || !movable(node.key)) return null;
      pressed = node.key;
      const keys = sel.keys.has(node.key) ? targets() : [node.key];
      return { keys, label: node.name };
    },
    targetAt(x, y) {
      const hit = document.elementFromPoint(x, y);
      if (crumbs.contains(hit)) return hit.closest("button")?.dataset.key ?? null;
      if (!list.contains(hit)) return null;
      const grid = state.mode === "grid";
      const el = hit.closest(".item");
      const node = el && model.nodes.get(el.dataset.key);
      // 絞り込み中のアイコン表示は別の場所のものが並ぶので、余白を「今いるフォルダ」とはみなさない
      if (!node) return !grid ? model.top : result ? null : state.cwd;
      if (node.type === "dir") return node.key;
      // 少し滑っただけで動かないよう、押したものと同じフォルダのファイルの上では何もしない。
      // 絞り込み中のアイコン表示では、ファイルの上も移動先が画面に出ないので受け付けない
      return (grid && result) || node.parent === model.nodes.get(pressed)?.parent ? null : node.parent;
    },
    canDrop(keys, target) {
      // "" は複数フォルダのワークスペースの一番上で、実体が無い
      if (target === "" || model.nodes.get(target)?.type !== "dir") return false;
      if (keys.some((key) => !model.nodes.has(key) || target === key || target.startsWith(key + "/"))) return false;
      return keys.some((key) => model.nodes.get(key).parent !== target);
    },
    onDragging(keys) {
      dragged = keys && new Set(keys);
      draw();
    },
    onTarget(target) {
      dropTarget = target;
      // 一番上（アイコン表示では今いるフォルダ）には行が無いので、一覧ごと囲む
      list.classList.toggle("drop-target", target !== null && target === (state.mode === "grid" ? state.cwd : model.top));
      markCrumbs();
      draw();
    },
    onDwell(target) {
      if (state.mode !== "tree") return;
      const item = items.find((it) => it.node.key === target);
      if (item && !item.open) toggle(item);
    },
    onDrop(keys, target) { operate({ type: "move", keys, to: target }); },
  });

  const display = globalThis.JPDisplay.create($("display"), {
    get: () => state.show,
    onChange(next) {
      const i = indexOfSelected();
      const top = Math.floor(i / layout.cols) * layout.h - list.scrollTop;
      const visible = i >= 0 && top >= 0 && top < list.clientHeight;
      state.show = next;
      model.setSort(next.sort);
      save();
      keepView(refresh);
      if (visible) { const j = indexOfSelected(); if (j >= 0) scrollTo(j); }
    },
  });

  window.addEventListener("resize", layoutPreview);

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
        drag.cancel();
        images.clear();
        wanted.clear();
        for (const dir of pending.keys()) pending.set(dir, true); // 読み直し前に頼んだ分は古い
        sel.prune((key) => model.nodes.has(key));
        refresh();
        sentSelection = undefined;
        syncSelection();
        break;
      case "patch":
        patch(m);
        break;
      case "renamed": {
        const moved = (key) => {
          for (const { from, to } of m.moves) {
            if (key === from || key?.startsWith(from + "/")) key = to + key.slice(from.length);
          }
          return key;
        };
        if (dragged && [...dragged].some((key) => moved(key) !== key)) drag.cancel();
        state.expanded = new Set([...state.expanded].map(moved));
        toggled = new Map([...toggled].map(([key, open]) => [moved(key), open]));
        sel.rename(m.moves);
        selectedAtCommit = selectedAtCommit?.map(moved);
        state.cwd = moved(state.cwd);
        active = moved(active);
        // 一覧はまだ前のキーなので、描き直しと保存は続く patch で行う
        break;
      }
      case "select": {
        // 頼んだ後に別のものを選んでいたら、その選択を変えない
        const changed = !!selectedAtCommit
          && (selectedAtCommit.length !== sel.keys.size || !selectedAtCommit.every((key) => sel.keys.has(key)));
        selectedAtCommit = undefined;
        const keys = m.keys.filter((key) => model.nodes.has(key));
        if (changed || editing || drag.active || !keys.length) break;
        sel.single(keys[0]);
        for (const key of keys.slice(1)) sel.toggle(key);
        if (state.mode === "tree" && !result) {
          for (const key of keys) for (const k of model.parents(key)) state.expanded.add(k);
        }
        reveal(sel.focus);
        dropHiddenMulti();
        draw();
        save();
        break;
      }
      case "edit":
        startEdit(m.kind, m.key ?? null); // 何もない所の右クリックなら、一番上に作る
        break;
      case "active": {
        // 移動や名前の変更で、開いているファイルのキーが変わっただけなら選択は動かさない
        const same = m.key === active || !!selectedAtCommit;
        active = m.key;
        // 複数を選んでいる間や操作の途中では、開いたファイルへ選択を移さない
        if (!same && model.nodes.has(active) && active !== sel.focus && sel.keys.size <= 1 && !result && !editing && !drag.active && !big) {
          sel.single(active);
          reveal(active);
          save();
        }
        draw();
        break;
      }
      case "icon":
      case "thumb":
        images.set(`${m.type}:${m.key}`, m.uri || null);
        draw();
        break;
      case "modified":
        images.delete("thumb:" + m.key);
        wanted.delete("thumb:" + m.key);
        outdate(m.key.slice(0, m.key.lastIndexOf("/")));
        requestDetails(); // 画面の外のファイルでも、並び順は変わりうる
        if (sel.keys.has(m.key)) requestPreview(true);
        if (elements.has(m.key)) draw();
        break;
      case "git": {
        const states = Object.fromEntries(Object.entries(m.states).map(([key, letter]) => [key.normalize("NFC"), letter]));
        gitFiles = new Map(Object.entries(states));
        gitDirs = globalThis.JPGit.folders(states);
        draw();
        break;
      }
      case "details":
        receiveDetails(m);
        break;
      case "preview":
        if (m.seq !== seq || !previewShown()) break;
        clearTimeout(loadingTimer);
        awaiting = false;
        preview.show(m.data);
        if (previewStale) { previewStale = false; requestPreview(true); }
        break;
      case "collapseAll":
        state.expanded.clear();
        toggled = new Map(result ? [...result.ancestors].map((k) => [k, false]) : []);
        list.scrollTop = 0;
        refresh();
        dropHiddenMulti();
        save();
        break;
      case "focusFilter":
        input.focus();
        input.select();
        break;
    }
  });

  function patch(m) {
    const i = indexOfSelected();
    const had = sel.keys.size > 0;
    model.patch(m.removed, m.dirs);
    if (dragged && [...dragged].some((key) => !model.nodes.has(key))) drag.cancel();
    // 前の行がまとめて消えると位置がずれるので、その数だけ詰める
    const gone = items.slice(0, Math.max(0, i)).filter((it) => it.node.key !== NEW && !model.nodes.has(it.node.key)).length;
    for (const [dir] of m.dirs) outdate(dir);
    for (const dir of m.removed) outdate(dir);
    sel.prune((key) => model.nodes.has(key));
    refresh();
    if (editing) checkName();
    // 選んでいたものが全部消えたら、同じ位置のものを選ぶ
    if (i >= 0 && had && !sel.keys.size) {
      const key = items[Math.min(i - gone, items.length - 1)]?.node.key;
      if (key !== NEW) sel.single(key);
      draw();
    }
    save();
    // 選んでいるフォルダの中身が変わったら、項目数を出し直す
    if (m.dirs.some(([dir]) => sel.keys.has(dir))) requestPreview(true);
  }

  showMode();
  layoutPreview();
  vscode.postMessage({ type: "ready" });
})();
