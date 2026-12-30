"""UI提案.md の図（SVG）を作る。使い方: python3 Documents/アーカイブ/tools/gen_ui.py"""
from html import escape
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "images"
BG, PANEL, FG, SUB, LINE, SOFT, ACC, SEL = "#101214", "#191c1f", "#e4e6e8", "#949ba3", "#33383d", "#272b30", "#79add6", "#2b3f52"
THUMBS = ["#c86b3c", "#5a6fd0", "#3d9a83", "#a45bb5", "#c9a23b", "#b8474f"]


def rect(x, y, w, h, fill, r=0, stroke="none"):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}"/>'


def text(x, y, s, size=13, fill=FG, anchor="start", bold=False):
    return f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}" text-anchor="{anchor}" font-weight="{600 if bold else 400}">{escape(s)}</text>'


def folder(x, y, s):
    return rect(x, y + s * .14, s * .45, s * .3, "#5fa3d8", s * .07) + rect(x, y + s * .24, s, s * .62, "#7dbdec", s * .08)


def doc(x, y, s, color="#8fb4d4"):
    return rect(x + s * .14, y + s * .04, s * .72, s * .92, "#f2f3f4", s * .07) + rect(x + s * .3, y + s * .42, s * .4, s * .3, color, s * .05)


def thumb(x, y, w, h, i):
    c = THUMBS[i % len(THUMBS)]
    return (rect(x, y, w, h, c, 4) + f'<circle cx="{x + w * .7}" cy="{y + h * .3}" r="{min(w, h) * .12}" fill="#fff" opacity=".7"/>'
            f'<path d="M{x} {y + h}L{x + w * .35} {y + h * .5}L{x + w * .6} {y + h * .8}L{x + w * .75} {y + h * .65}L{x + w} {y + h}z" fill="#000" opacity=".28"/>')


def search(x, y, w, value=""):
    out = rect(x, y, w, 28, SOFT, 8, ACC if value else "none")
    out += f'<circle cx="{x + 14}" cy="{y + 13}" r="4.5" fill="none" stroke="{SUB}" stroke-width="1.4"/><path d="M{x + 17.5} {y + 16.5}l3.5 3.5" stroke="{SUB}" stroke-width="1.4"/>'
    return out + text(x + 28, y + 19, value or "ファイル名で絞り込む"[: 10 if w > 180 else 7], 13, FG if value else SUB)


def switch(x, y, on):
    out = rect(x, y, 66, 28, SOFT, 8) + rect(x + (2 if on == "tree" else 34), y + 2, 30, 24, "#3d444b", 6)
    out += f'<path d="M{x + 10} {y + 10}h14M{x + 13} {y + 14}h11M{x + 13} {y + 18}h11" stroke="{FG}" stroke-width="1.4"/>'
    for dx, dy in ((42, 8), (50, 8), (42, 16), (50, 16)):
        out += f'<rect x="{x + dx}" y="{y + dy}" width="5" height="5" fill="none" stroke="{FG}" stroke-width="1.2"/>'
    return out


def slider(x, y, w=74):
    return rect(x, y + 12, w, 4, "#596068", 2) + f'<circle cx="{x + w * .3}" cy="{y + 14}" r="7" fill="{ACC}"/>'


def panel(x, y, w, h):
    return rect(x, y, w, h, PANEL, 8, LINE)


def header(x, y, w, mode="tree", value=""):
    """今の試作と同じ2段の上部。次に描ける y を返す"""
    out = search(x + 10, y + 10, w - 20, value) + switch(x + 10, y + 46, mode) + slider(x + 90, y + 46)
    return out + rect(x, y + 82, w, 1, LINE), y + 88


def name(x, y, label, hit="", size=13, fill=FG):
    out = ""
    if hit and hit in label:
        before = label[: label.index(hit)]
        out += f'<text x="{x}" y="{y}" font-size="{size}" fill="{fill}">{escape(before)}<tspan fill="#ffd34d" font-weight="600">{escape(hit)}</tspan>{escape(label[len(before) + len(hit):])}</text>'
        return out
    return text(x, y, label, size, fill)


TREE = [(0, "d", "docs", True), (1, "f", "設計メモ.md", 0), (1, "i", "画面図.png", 0), (0, "d", "images", True),
        (1, "i", "夕焼け.jpg", 1), (1, "i", "山頂.jpg", 2), (0, "d", "src", False), (0, "f", "main.ts", 0), (0, "f", "README.md", 0)]


def tree(x, y, w, row, icon, rows=TREE, selected=1, hit="", sub=None):
    out = ""
    for i, (depth, kind, label, extra) in enumerate(rows):
        yy, xx = y + i * row, x + 10 + depth * 16
        if i == selected:
            out += rect(x + 5, yy + 1, w - 10, row - 2, SEL, 7)
        mid = yy + row / 2
        if kind == "d":
            out += f'<path d="M{xx + 3} {mid - 2}l4 4l4 -4" fill="none" stroke="{SUB}" stroke-width="1.5"/>' if extra else f'<path d="M{xx + 5} {mid - 4}l4 4l-4 4" fill="none" stroke="{SUB}" stroke-width="1.5"/>'
        ix, iy = xx + 18, mid - icon / 2
        out += folder(ix, iy, icon) if kind == "d" else thumb(ix, iy + icon * .1, icon, icon * .8, extra) if kind == "i" else doc(ix, iy, icon)
        tx = ix + icon + 7
        dim = SUB if hit and hit not in label else FG
        if sub:
            out += name(tx, mid - 2, label, hit, 13, dim) + text(tx, mid + 13, sub[i], 10.5, SUB)
        else:
            out += name(tx, mid + 4.5, label, hit, 13 if row > 24 else 12.5, dim)
    return out


GRID = [("d", "旅行", 0), ("d", "資料", 0), ("i", "夕焼け.jpg", 1), ("i", "山頂.jpg", 2), ("i", "湖.jpg", 3), ("i", "花.jpg", 4),
        ("i", "街.jpg", 5), ("f", "メモ.md", 0), ("i", "駅.jpg", 0), ("i", "橋.jpg", 1), ("i", "空.jpg", 2), ("i", "海.jpg", 3)]


def grid(x, y, w, cols, icon, count, wide=False):
    out, cw, ch = "", w / cols, icon * (.66 if wide else 1) + 36
    entries = GRID[2:] if wide else GRID
    for i, (kind, label, extra) in enumerate(entries[:count]):
        cx, cy = x + (i % cols) * cw, y + (i // cols) * ch
        ih = icon * (.66 if wide else .8)
        if label == "夕焼け.jpg":
            out += rect(cx + 4, cy + 2, cw - 8, ch - 4, SEL, 8)
        ix = cx + (cw - icon) / 2
        if kind == "i":
            out += thumb(ix, cy + 8, icon, ih, extra)
        else:
            s = min(icon, ih * 1.15)
            out += (folder if kind == "d" else doc)(cx + (cw - s) / 2, cy + 8, s)
        out += text(cx + cw / 2, cy + ih + 25, label, 11.5, FG, "middle")
    return out


def crumbs(x, y, *parts):
    return text(x, y, "  ›  ".join(parts), 12, FG)


def save(filename, title, width, height, body):
    OUT.mkdir(exist_ok=True)
    (OUT / filename).write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}" width="{width}" height="{height}" font-family="-apple-system,Hiragino Sans,Noto Sans JP,sans-serif">'
        f'<title>{escape(title)}</title>{rect(0, 0, width, height, BG)}{body}</svg>\n', encoding="utf-8")


def caption(x, label, title, note, indent=52):
    return text(x, 32, label, 17, ACC, bold=True) + text(x + indent, 32, title, 14.5, bold=True) + text(x, 54, note, 12, SUB)


W, GAP, TOP, H = 290, 40, 72, 390
X = [30 + i * (W + GAP) for i in range(3)]


def q1():
    a, y = header(X[0], TOP, W)
    b = search(X[1] + 10, TOP + 10, W - 96, "") + switch(X[1] + W - 76, TOP + 10, "tree") + rect(X[1], TOP + 46, W, 1, LINE)
    body = caption(X[0], "Q1-A", "2段（今の試作）", "入力欄が広い。大きさをその場で変えられる")
    body += caption(X[1], "Q1-B", "1段", "一覧が1行分増える。大きさは ⌘+ / ⌘− で変える")
    body += panel(X[0], TOP, W, H) + a + tree(X[0], y, W, 28, 20) + panel(X[1], TOP, W, H) + b + tree(X[1], TOP + 52, W, 28, 20)
    save("Q1_上部の配置.svg", "Q1 上部の配置", X[1] + W + 30, TOP + H + 24, body)


def q2():
    body = ""
    subs = ["3 項目", "昨日 18:20・4 KB", "12/27・820 KB", "2 項目", "12/20・3.1 MB", "12/20・2.8 MB", "14 項目", "今日 9:12・6 KB", "今日 8:40・2 KB"]
    for x, label, title, note, row, icon, sub in (
        (X[0], "Q2-A", "ゆったり（今の試作）", "行 28px・アイコン 20px", 28, 20, None),
        (X[1], "Q2-B", "詰める", "行 22px・アイコン 16px。標準とほぼ同じ密度", 22, 16, None),
        (X[2], "Q2-C", "2行", "行 40px・アイコン 30px。日付と大きさが見える", 40, 30, subs)):
        head, y = header(x, TOP, W)
        body += caption(x, label, title, note) + panel(x, TOP, W, H + 70) + head + tree(x, y, W, row, icon, sub=sub)
    save("Q2_ツリーの行.svg", "Q2 ツリーの行の見せ方", X[2] + W + 30, TOP + H + 94, body)


def q3():
    body = ""
    for x, label, title, note, cols, icon, count, wide in (
        (X[0], "Q3-A", "2列（今の試作）", "アイコン 72px。名前も読みやすい", 2, 72, 6, False),
        (X[1], "Q3-B", "3列", "アイコン 52px。多く見えるが長い名前は切れる", 3, 52, 12, False),
        (X[2], "Q3-C", "1列の大きな写真", "写真選び向き。文書だけのフォルダでは間延びする", 1, 236, 5, True)):
        head, y = header(x, TOP, W, "grid")
        clip = f"c{cols}"
        body += caption(x, label, title, note) + panel(x, TOP, W, H + 40) + head + crumbs(x + 12, y + 14, "プロジェクト", "images")
        body += f'<clipPath id="{clip}"><rect x="{x}" y="{y + 22}" width="{W}" height="{H + 40 - 111}"/></clipPath><g clip-path="url(#{clip})">{grid(x, y + 22, W, cols, icon, count, wide)}</g>'
    save("Q3_アイコン表示.svg", "Q3 アイコン表示の並べ方", X[2] + W + 30, TOP + H + 64, body)


def q4():
    rows_a = [(0, "d", "docs", True), (1, "d", "画面", True), (2, "i", "山の一覧.png", 0), (0, "d", "images", True), (1, "i", "山頂.jpg", 2), (1, "i", "山道.jpg", 4), (0, "f", "山メモ.md", 0)]
    rows_b = [(0, "f", "山メモ.md", 0), (0, "i", "山頂.jpg", 2), (0, "i", "山道.jpg", 4), (0, "i", "山の一覧.png", 0)]
    a, y = header(X[0], TOP, W, value="山")
    b, _ = header(X[1], TOP, W, value="山")
    body = caption(X[0], "Q4-A", "ツリーのまま（今の試作）", "どこにあるかが分かる。親フォルダは薄く残す")
    body += caption(X[1], "Q4-B", "平らな一覧", "一致の良い順。同じ高さに多く並び、場所は小さく出す")
    body += panel(X[0], TOP, W, 330) + a + tree(X[0], y, W, 28, 20, rows_a, 6, "山")
    body += panel(X[1], TOP, W, 330) + b + tree(X[1], y, W, 40, 30, rows_b, 0, "山", ["（一番上）", "images", "images", "docs/画面"])
    save("Q4_絞り込み結果.svg", "Q4 ツリーで絞り込んだときの結果", X[1] + W + 30, TOP + 354, body)


def q5():
    w, h, x2 = 560, 380, 630
    body = caption(30, "Q5-A", "一覧だけ（今の試作）", "一度に多く見える。ファイルは隣のエディタに開く")
    body += caption(x2, "Q5-B", "一覧＋プレビュー", "選ぶだけで右に大きく出る。Finder のギャラリー表示に近い")
    for x, inner in ((30, w), (x2, 300)):
        body += panel(x, TOP, w, h) + search(x + 10, TOP + 10, 300) + switch(x + 322, TOP + 10, "grid") + slider(x + 402, TOP + 10) + rect(x, TOP + 48, w, 1, LINE)
        body += crumbs(x + 12, TOP + 68, "プロジェクト", "images") + grid(x, TOP + 80, inner, 5 if inner == w else 3, 72 if inner == w else 60, 10 if inner == w else 9)
    px = x2 + 300
    body += rect(px, TOP + 48, 1, h - 48, LINE) + thumb(px + 18, TOP + 74, 224, 150, 1) + text(px + 18, TOP + 254, "夕焼け.jpg", 14, bold=True)
    for i, line in enumerate(("6000 × 4000", "3.1 MB", "2026/12/20 16:42")):
        body += text(px + 18, TOP + 278 + i * 20, line, 12, SUB)
    save("Q5_大きな画面.svg", "Q5 エディタ領域に大きく開いた画面", x2 + w + 30, TOP + h + 24, body)


def button(x, y, w, label, on=False):
    return rect(x, y, w, 28, "#3d444b" if on else SOFT, 8) + text(x + w / 2, y + 18.5, label, 12, FG, "middle")


def check(x, y, label, on):
    out = rect(x, y, 14, 14, ACC if on else "none", 3, ACC if on else SUB)
    if on:
        out += f'<path d="M{x + 3} {y + 7}l3 3l5 -6" fill="none" stroke="{BG}" stroke-width="1.8"/>'
    return out + text(x + 22, y + 11.5, label, 12.5)


def radio(x, y, label, on):
    out = f'<circle cx="{x + 7}" cy="{y + 7}" r="6.5" fill="none" stroke="{ACC if on else SUB}"/>'
    if on:
        out += f'<circle cx="{x + 7}" cy="{y + 7}" r="3.5" fill="{ACC}"/>'
    return out + text(x + 22, y + 11.5, label, 12.5)


SUBS = ["3 項目", "昨日 18:20・4 KB", "12/27・820 KB", "2 項目", "12/20・3.1 MB", "12/20・2.8 MB", "14 項目", "今日 9:12・6 KB", "今日 8:40・2 KB"]


def q6():
    h = H + 70
    body = caption(X[0], "Q6-A", "「表示」ボタンにまとめる", "押したときだけ設定が開く。上部はすっきり")
    body += caption(X[1], "Q6-B", "上部に並べる", "1回押すだけで変わる。狭いとスライダーが縮む")
    a, y = header(X[0], TOP, W)
    body += panel(X[0], TOP, W, h) + a + button(X[0] + W - 68, TOP + 46, 58, "表示 ▾", True) + tree(X[0], y, W, 40, 30, sub=SUBS)
    mx, my = X[0] + W - 190, TOP + 80
    body += rect(mx, my, 180, 172, "#23282d", 8, "#4a5158") + text(mx + 14, my + 22, "名前の下に出す", 11, SUB)
    body += check(mx + 14, my + 32, "更新日", True) + check(mx + 14, my + 54, "大きさ", True) + rect(mx + 10, my + 78, 160, 1, LINE)
    body += text(mx + 14, my + 97, "並べ替え", 11, SUB) + radio(mx + 14, my + 106, "名前", True)
    body += radio(mx + 14, my + 127, "更新日（新しい順）", False) + radio(mx + 14, my + 148, "大きさ（大きい順）", False)
    x = X[1]
    body += panel(x, TOP, W, h) + search(x + 10, TOP + 10, W - 20) + switch(x + 10, TOP + 46, "tree") + slider(x + 86, TOP + 46, 44)
    body += button(x + 140, TOP + 46, 64, "日付・量", True) + button(x + 210, TOP + 46, 70, "名前順 ▾")
    body += rect(x, TOP + 82, W, 1, LINE) + tree(x, TOP + 88, W, 40, 30, sub=SUBS)
    save("Q6_表示の設定.svg", "Q6 更新日・大きさと並べ替えの設定", X[1] + W + 30, TOP + h + 24, body)


GIT = {"docs": "M", "設計メモ.md": "M", "画面図.png": "U", "main.ts": "M"}
GIT_COLOR = {"M": "#e2c08d", "U": "#73c991"}


def q7():
    body = caption(X[0], "Q7-A", "名前の色と文字", "標準と同じ。M は変更、U は未登録")
    body += caption(X[1], "Q7-B", "右端の点だけ", "名前の色は変えない。種類は点の色で見分ける")
    for x, letters in ((X[0], True), (X[1], False)):
        head, y = header(x, TOP, W)
        body += panel(x, TOP, W, H) + head + tree(x, y, W, 28, 20)
        for i, (depth, kind, label, _) in enumerate(TREE):
            state = GIT.get(label)
            if not state:
                continue
            color, mid = GIT_COLOR[state], y + i * 28 + 14
            if letters:
                body += text(x + 10 + depth * 16 + 45, mid + 4.5, label, 13, color)
            if letters and kind != "d":
                body += text(x + W - 20, mid + 4.5, state, 12, color, "middle", True)
            else:
                body += f'<circle cx="{x + W - 20}" cy="{mid}" r="3.5" fill="{color}"/>'
    save("Q7_Gitの変更.svg", "Q7 Git の変更の見せ方", X[1] + W + 30, TOP + H + 24, body)


def q8():
    body = caption(X[0], "Q8-A", "一覧の中で入力", "その場で書き換える。標準や Finder と同じ")
    body += caption(X[1], "Q8-B", "画面上部の入力欄", "VSCode の入力欄が開く。長い名前も全部見える")
    body += caption(X[2], "共通", "右クリックメニュー", "太字が今回足す項目")
    for x in X:
        head, y = header(x, TOP, W)
        body += panel(x, TOP, W, H) + head + tree(x, y, W, 28, 20)
    y = TOP + 88 + 28
    bx = X[0] + 68
    body += rect(bx, y + 2, W - 80, 24, "#101214", 4, ACC) + rect(bx + 5, y + 6, 54, 16, "#365f86", 2) + text(bx + 6, y + 18.5, "設計メモ.md", 13)
    bx, by = X[1] + 14, TOP + 14
    body += rect(bx, by, W - 28, 74, "#23282d", 8, "#4a5158") + rect(bx + 8, by + 8, W - 44, 28, "#101214", 4, ACC)
    body += rect(bx + 14, by + 14, 54, 16, "#365f86", 2) + text(bx + 15, by + 27, "設計メモ.md", 13) + text(bx + 10, by + 57, "新しい名前（Enter で決定、Esc で取り消し）", 11, SUB)
    items = ["エディタで開く", "Finder と同じアプリで開く", None, "*新しいファイル…", "*新しいフォルダ…", None, "*名前を変更…|F2", "*複製", "*ゴミ箱に入れる|⌘⌫", None,
             "Finder で表示", "ターミナルで開く", None, "パスをコピー", "相対パスをコピー"]
    mx, my = X[2] + 88, TOP + 104
    height = sum(9 if i is None else 21 for i in items) + 12
    body += rect(mx, my, 190, height, "#23282d", 8, "#4a5158")
    yy = my + 6
    for item in items:
        if item is None:
            body += rect(mx + 8, yy + 4, 174, 1, LINE)
            yy += 9
            continue
        label, _, key = item.lstrip("*").partition("|")
        body += text(mx + 14, yy + 15, label, 12, bold=item.startswith("*")) + text(mx + 178, yy + 15, key, 11, SUB, "end")
        yy += 21
    save("Q8_名前の入力.svg", "Q8 名前の入力と右クリックメニュー", X[2] + W + 30, TOP + H + 24, body)


def badge(x, y, n, label):
    return (rect(x, y, 128, 26, "#23282d", 7, "#4a5158") + text(x + 10, y + 17.5, label, 12) + rect(x + 100, y + 4, 20, 18, ACC, 9)
            + text(x + 110, y + 17, str(n), 11.5, BG, "middle", True))


def cursor(x, y):
    return f'<path d="M{x} {y}l0 16l4 -4l3 7l3 -1.300l-3 -6.500l6 0z" fill="#fff" stroke="#000" stroke-width="1"/>'


def q10():
    body = caption(X[0], "1", "まとめて選ぶ", "⌘+クリックで足し引き、⇧+クリックで範囲", 22)
    body += caption(X[1], "2", "ツリーでドラッグ", "入る先のフォルダを枠で囲む。個数も出す", 22)
    body += caption(X[2], "3", "アイコン表示でドラッグ", "同じ動き。上部の道順にも落とせる", 22)
    picked = (1, 2, 4)
    for x in X[:2]:
        head, y = header(x, TOP, W)
        body += panel(x, TOP, W, H) + head
        for i in picked:
            body += rect(x + 5, y + i * 28 + 1, W - 10, 26, SEL, 7)
        lines = tree(x, y, W, 28, 20, selected=-1)
        body += lines
        if x == X[1]:
            for i in picked:
                body += f'<rect x="{x + 5}" y="{y + i * 28 + 1}" width="{W - 10}" height="26" rx="7" fill="{PANEL}" opacity=".5"/>'
            body += f'<rect x="{x + 5}" y="{y + 6 * 28 + 1}" width="{W - 10}" height="26" rx="7" fill="{ACC}" fill-opacity=".16" stroke="{ACC}" stroke-width="2"/>'
            body += cursor(x + 110, y + 6 * 28 + 12) + badge(x + 128, y + 6 * 28 + 24, 3, "設計メモ.md")
        else:
            body += text(x + 12, TOP + H - 14, "3 個を選択中", 11, SUB)
    x = X[2]
    head, y = header(x, TOP, W, "grid")
    cells = grid(x, y + 22, W, 3, 52, 9)
    cw, ch = W / 3, 88
    body += panel(x, TOP, W, H) + head + crumbs(x + 12, y + 14, "プロジェクト", "images")
    body += rect(x + cw + 4, y + 22 + ch + 2, cw - 8, ch - 4, SEL, 8) + cells
    body += f'<rect x="{x + 4}" y="{y + 24}" width="{cw - 8}" height="{ch - 4}" rx="8" fill="{ACC}" fill-opacity=".16" stroke="{ACC}" stroke-width="2"/>'
    body += cursor(x + 60, y + 66) + badge(x + 78, y + 78, 2, "夕焼け.jpg")
    save("Q10_複数選択とドラッグ.svg", "複数選択とドラッグ", X[2] + W + 30, TOP + H + 24, body)


def q11():
    w, h, gap = 250, 330, 24
    xs = [30 + i * (w + gap) for i in range(4)]
    body = ""
    for x, title, note in zip(xs, ("画像", "Markdown・文章", "PDF・動画・HEIC など", "複数選択・フォルダ"),
                              ("全体が入る大きさ", "Markdown は整えて表示", "Quick Look の1枚絵", "個数と合計の大きさ")):
        body += text(x, 32, title, 14.5, bold=True) + text(x, 54, note, 12, SUB) + panel(x, TOP, w, h) + rect(x, TOP + h - 82, w, 1, LINE)

    def info(x, title, *lines):
        out = text(x + 16, TOP + h - 58, title, 13.5, bold=True)
        for i, line in enumerate(lines):
            out += text(x + 16, TOP + h - 38 + i * 18, line, 11.5, SUB)
        return out

    body += thumb(xs[0] + 16, TOP + 50, w - 32, 146, 1) + info(xs[0], "夕焼け.jpg", "6000 × 4000・3.1 MB", "2026/12/20 16:42")
    x = xs[1] + 16
    body += text(x, TOP + 36, "設計メモ", 18, bold=True) + rect(x, TOP + 46, w - 32, 1, LINE)
    for i, line in enumerate(("一覧の入力欄は常に出しておく。", "・ツリーとアイコン表示", "・サムネイル")):
        body += text(x, TOP + 70 + i * 22, line, 12.5)
    body += rect(x, TOP + 134, w - 32, 58, SOFT, 6)
    for i, line in enumerate(("npm install", "npm test")):
        body += f'<text x="{x + 10}" y="{TOP + 157 + i * 20}" font-size="12" fill="{FG}" font-family="Menlo,monospace">{line}</text>'
    body += info(xs[1], "設計メモ.md", "4 KB", "2026/12/28 18:20")
    x = xs[2]
    body += rect(x + 60, TOP + 22, 130, 182, "#f2f3f4", 3) + rect(x + 74, TOP + 40, 70, 9, "#5a6068", 2)
    for i in range(6):
        body += rect(x + 74, TOP + 62 + i * 13, 102 if i % 3 else 88, 5, "#b9bfc6", 2)
    body += rect(x + 74, TOP + 146, 102, 42, "#8fb4d4", 2) + info(x, "説明書.pdf", "820 KB", "2026/12/27 10:05")
    x = xs[3]
    for i, dx in enumerate((40, 62, 84)):
        body += thumb(x + dx, TOP + 56 + i * 18, 120, 84, i + 2)
    body += info(x, "3 個を選択中", "合計 8.7 MB")
    save("Q11_プレビューの中身.svg", "プレビュー欄の中身", xs[3] + w + 30, TOP + h + 24, body)


if __name__ == "__main__":
    for draw in (q1, q2, q3, q4, q5, q6, q7, q8, q10, q11):
        draw()
