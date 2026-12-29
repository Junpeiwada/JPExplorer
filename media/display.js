// 「表示」ボタンと、押すと開く設定（名前の下に出すもの・並べ替え）
(function (global) {
  "use strict";

  const SHOWN = [["mtime", "更新日"], ["size", "大きさ"]];
  const SORTS = [["name", "名前"], ["mtime", "更新日（新しい順）"], ["size", "大きさ（大きい順）"]];
  const MARGIN = 4;

  function create(button, { get, onChange }) {
    let pop, inputs;

    button.classList.add("display-button");
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");

    function group(title, type, name, entries, checked) {
      const set = document.createElement("fieldset");
      set.className = "display-group";
      const legend = document.createElement("legend");
      legend.textContent = title;
      set.append(legend);
      for (const [value, text] of entries) {
        const label = document.createElement("label");
        label.className = "display-row";
        const input = document.createElement("input");
        input.type = type;
        input.name = name;
        input.value = value;
        input.checked = checked(value);
        label.append(input, text);
        set.append(label);
        inputs.push(input);
      }
      return set;
    }

    function open() {
      const now = get();
      inputs = [];
      pop = document.createElement("div");
      pop.className = "display-pop";
      pop.tabIndex = -1; // 余白を押してもフォーカスが中に残り、キーが一覧へ漏れないようにする
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-label", "表示の設定");
      pop.append(
        group("名前の下に出す", "checkbox", "display-show", SHOWN, (v) => !!now[v]),
        group("並べ替え", "radio", "display-sort", SORTS, (v) => now.sort === v),
      );
      pop.addEventListener("change", changed);
      pop.addEventListener("keydown", onKeyInside);
      document.body.append(pop);
      place();
      button.setAttribute("aria-expanded", "true");
      document.addEventListener("pointerdown", onOutside, true);
      // 一覧側の Esc より先に受け取るため、window の捕捉段階で聞く
      window.addEventListener("keydown", onEscape, true);
      window.addEventListener("blur", close);
      window.addEventListener("resize", close);
      inputs[0].focus({ preventScroll: true });
    }

    function close() {
      if (!pop) return;
      document.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onEscape, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      pop.remove();
      pop = inputs = undefined;
      button.setAttribute("aria-expanded", "false");
    }

    function place() {
      const at = button.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = pop;
      const clamp = (v, max) => Math.max(MARGIN, Math.min(v, max - MARGIN));
      pop.style.left = clamp(at.right - w, window.innerWidth - w) + "px";
      pop.style.top = clamp(at.bottom + MARGIN, window.innerHeight - h) + "px";
    }

    function changed() {
      const next = { sort: inputs.find((i) => i.type === "radio" && i.checked)?.value ?? "name" };
      for (const i of inputs) if (i.type === "checkbox") next[i.value] = i.checked;
      onChange(next);
    }

    function onOutside(e) {
      // ボタンの上は click 側で閉じる（ここで閉じると、直後の click でまた開く）
      if (!pop.contains(e.target) && !button.contains(e.target)) close();
    }

    function onEscape(e) {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
      button.focus();
    }

    function onKeyInside(e) {
      // 一覧のキー操作に矢印や Space を取られないようにする。Cmd 付きは VSCode に届ける
      if (!e.metaKey && !e.ctrlKey) e.stopPropagation();
      if (e.key !== "Tab" || e.metaKey || e.ctrlKey || e.altKey) return;
      // body の末尾に置いているので、Tab で外へ出ないように中で回す（ラジオは全体で1か所）
      const radio = inputs.find((i) => i.type === "radio" && i.checked);
      const stops = inputs.filter((i) => i.type === "checkbox" || i === radio);
      const at = stops.indexOf(document.activeElement);
      const next = e.shiftKey ? Math.max(at, 0) - 1 : at + 1;
      e.preventDefault();
      stops[(next + stops.length) % stops.length].focus();
    }

    button.addEventListener("click", () => (pop ? close() : open()));

    return {
      close,
      get isOpen() { return !!pop; },
    };
  }

  const api = { create };
  if (typeof module === "object" && module.exports) module.exports = api;
  else global.JPDisplay = api;
})(globalThis);
