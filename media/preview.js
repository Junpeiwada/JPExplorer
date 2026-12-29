// 大きな画面の右側のプレビュー欄。上が中身（ここだけスクロール）、下が名前と情報
(function (global) {
  "use strict";

  const ALLOWED = new Set(("h1 h2 h3 h4 h5 h6 p br hr ul ol li blockquote pre code em strong b i del s ins sub sup kbd mark span div " +
    "table caption thead tbody tfoot tr th td dl dt dd details summary").split(" "));
  // 中の文字ごと捨てる。ここに無い未許可の要素は、外側だけ外して中身を残す
  const DROPPED = new Set(("script style iframe frame frameset object embed applet form input button select textarea option svg math " +
    "template noscript audio video canvas link meta base title head").split(" "));
  const ATTRIBUTES = {
    ol: { start: /^-?\d+$/ },
    th: { colspan: /^\d+$/, rowspan: /^\d+$/, align: /^(left|center|right)$/ },
    td: { colspan: /^\d+$/, rowspan: /^\d+$/, align: /^(left|center|right)$/ },
    details: { open: /^/ },
  };

  /** from の子を、許可したものだけ新しく作り直して to に足す。元の要素は画面に持ち込まない */
  function copy(from, to) {
    for (const node of Array.from(from.childNodes)) {
      if (node.nodeType === 3) { to.append(node.data); continue; }
      if (node.nodeType !== 1 || node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
      const tag = node.localName;
      if (tag === "img") {
        const alt = node.getAttribute("alt");
        if (alt) to.append(make("span", "preview-alt", alt));
      } else if (DROPPED.has(tag)) {
        continue;
      } else if (ALLOWED.has(tag)) {
        const el = document.createElement(tag);
        for (const [name, valid] of Object.entries(ATTRIBUTES[tag] || {})) {
          const value = node.getAttribute(name);
          if (value !== null && valid.test(value)) el.setAttribute(name, value);
        }
        copy(node, el);
        to.append(el);
      } else {
        copy(node, to);
      }
    }
  }

  function make(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function shape(tag, attributes) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
    return el;
  }

  function folderArt() {
    const svg = shape("svg", { class: "preview-art", viewBox: "0 0 120 96", "aria-hidden": "true" });
    svg.append(
      shape("path", { class: "preview-folder-back", d: "M8 16a6 6 0 0 1 6-6h30l10 10h52a6 6 0 0 1 6 6v10H8z" }),
      shape("rect", { class: "preview-folder-front", x: 8, y: 28, width: 104, height: 60, rx: 6 }),
    );
    return svg;
  }

  /** 複数選択の絵。中身は分からないので、重ねた紙で表す */
  function stackArt() {
    const svg = shape("svg", { class: "preview-art", viewBox: "0 0 120 96", "aria-hidden": "true" });
    for (const [x, y] of [[10, 8], [26, 21], [42, 34]]) {
      svg.append(shape("rect", { class: "preview-card", x, y, width: 68, height: 54, rx: 5 }));
    }
    return svg;
  }

  const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End", " "]);

  function create(root) {
    root.classList.add("preview-root");
    const body = make("div", "preview-body");
    const info = make("div", "preview-info");
    body.tabIndex = 0;
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", "プレビュー");
    body.addEventListener("keydown", (e) => {
      // スクロールや開閉のキーを、一覧の選択移動や「開く」に取られないようにする
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (SCROLL_KEYS.has(e.key) || (e.key === "Enter" && e.target.localName === "summary")) e.stopPropagation();
    });
    root.replaceChildren(body, info);
    let current = 0; // 表示を変えるたびに増やし、遅れて来た画像の知らせを見分ける

    function reset(name) {
      current++;
      body.replaceChildren();
      body.scrollTop = body.scrollLeft = 0;
      info.replaceChildren();
      info.hidden = name === undefined;
      if (name === undefined) return;
      const title = make("div", "preview-name", name);
      title.title = name;
      info.append(title);
    }

    const message = (text) => body.replaceChildren(make("div", "preview-message", text));
    const line = (text) => { const el = make("div", "preview-meta", text); info.append(el); return el; };

    function picture(data, detail) {
      const token = current;
      const img = make("img", "preview-image");
      img.alt = data.name;
      img.draggable = false;
      img.onload = () => {
        // SVG の画素数は元の大きさを表さないことがあり、Quick Look の絵は元の寸法でないので出さない
        if (token !== current || data.kind !== "image" || !img.naturalWidth || /\.svg$/i.test(data.name)) return;
        const size = `${img.naturalWidth} × ${img.naturalHeight}`;
        detail.textContent = detail.textContent ? `${size}・${detail.textContent}` : size;
        detail.hidden = false;
      };
      img.onerror = () => { if (token === current) message("表示できません"); };
      img.src = data.uri;
      body.append(img);
    }

    function show(data) {
      const { formatDateFull, formatSize } = global.JPModel;
      const multi = data.kind === "multi";
      reset(multi ? `${data.count.toLocaleString()} 個を選択中` : data.name);

      let summary = "";
      if (data.kind === "folder") summary = `${data.count.toLocaleString()} 項目`;
      else if (multi) {
        // 全部フォルダなら合計は意味が無いので出さない
        if (data.size !== undefined && data.folders < data.count) summary = `合計 ${formatSize(data.size)}`;
      } else if (data.size !== undefined) summary = formatSize(data.size);
      const detail = line(summary);
      detail.hidden = !summary;
      if (multi && data.folders) line(`フォルダ ${data.folders.toLocaleString()} 個${summary ? "（大きさは含みません）" : ""}`);
      if (!multi && data.mtimeMs !== undefined) line(formatDateFull(data.mtimeMs));

      switch (data.kind) {
        case "image":
        case "picture":
          picture(data, detail);
          break;
        case "markdown": {
          const article = make("div", "preview-markdown");
          copy(new DOMParser().parseFromString(data.html, "text/html").body, article);
          body.append(article);
          break;
        }
        case "text":
          body.append(data.text ? make("pre", "preview-text", data.text) : make("div", "preview-message", "空のファイルです"));
          break;
        case "folder":
          body.append(folderArt());
          break;
        case "multi":
          body.append(stackArt());
          break;
        default:
          message(data.reason);
      }
      if (data.truncated) body.append(make("div", "preview-truncated", "続きは省略しています"));
    }

    reset();
    return {
      show,
      loading(name) { reset(name); message("読み込み中…"); },
      clear() { reset(); },
    };
  }

  const api = { create };
  if (typeof module === "object" && module.exports) module.exports = api;
  else global.JPPreview = api;
})(globalThis);
