# CLAUDE.md

JP Explorer: VSCode 標準エクスプローラーの代わりに使う自作拡張（Webview）。必ず日本語で応答する。

## 最初に読むもの

- [Documents/要求仕様.md](Documents/要求仕様.md)
- [Documents/UI.md](Documents/UI.md): 今の画面の見た目と機能

**UI と仕様は相談して決める。** 見た目や操作を変えるときは、先に SVG の図で案を見せて選んでもらい、決まってから実装する。実装したら UI.md と要求仕様も直す。

## コマンド

```bash
npm install
npm test               # コンパイルとテスト
npm run build-helper   # アイコン取得の補助プログラム（要 Xcode Command Line Tools）
npm run try            # 開発中の版を、普段と別の VSCode で開く（-- <フォルダ> で開く場所を指定）
npm run install-store  # 普段の VSCode をストア版に入れ直す
```

普段の VSCode に手元の VSIX を入れない。その版に固定され、ストアからの自動更新が止まる（ストア版の上書きでは直らず、`npm run install-store` で戻す）。版を指定した導入（`@0.2.4` など）も同じ。

F5 で試すときも、最初に `npm run build-helper` が要る（無いと簡易アイコンになる）。

実際の画面で検証するときは、[引き継ぎ（アーカイブ）](Documents/アーカイブ/引き継ぎ.md) の「検証のこつ」を見る。

## 構成

- `src/extension.ts`: 登録、Webview とのやり取り、ファイルを開く処理、変更の監視
- `src/fileIndex.ts`: ファイル名の走査と差分更新（VSCode に依存しない）
- `src/messages.ts`: 拡張と Webview のやり取りの型（正本）
- `src/operations.ts`: ファイル操作の実行・記録・取り消し。変更は1本の列で順番に行う
- `src/fileOps.ts`: 新規作成・複製と、名前や移動の検査（VSCode に依存しない。テストあり）
- `src/undo.ts`: 取り消しの記録（VSCode に依存しない。テストあり）
- `src/git.ts`: VSCode の Git 拡張から変更の状態を受け取る
- `src/details.ts` / `src/preview.ts`: 更新日と大きさ、プレビューの中身を読む
- `src/helper.ts`: 補助プログラムの起動とやり取り（アイコン・サムネイル・ゴミ箱）
- `src/platform.ts`: OS の判定。Webview には `data-platform` で渡す
- `src/folderApps.ts`: フォルダを Vidspire / Imagespire で開く。入っているアプリだけメニューに出す（VSCode に依存しない。テストあり）
- `src/icons.ts`: PNG のキャッシュ。macOS 以外では内蔵の絵を返す
- `src/iconKinds.ts`: 拡張子と内蔵の絵（`media/icons/`）の対応。絵は `python3 helper/icons.py` で描き直す
- `helper/main.swift`: macOS のアイコンと Quick Look のサムネイルを PNG にする。ゴミ箱へ入れて、入った先を返す
- `media/model.js`: 絞り込みと表示行の計算（画面に依存しない。テストあり）
- `media/selection.js` / `git.js`: 複数選択、フォルダの Git の点の計算（画面に依存しない。テストあり）
- `media/keys.js`: 一覧のキーと操作の対応（画面に依存しない。テストあり）。キー操作を変えるときはここと `test/keys.test.js`
- `media/drag.js` / `display.js` / `preview.js`: ドラッグ、「表示」の設定、プレビュー欄の部品
- `media/main.js` / `main.css`: 描画と操作。見えている範囲だけ要素を置く

ファイルは「ルート番号/相対パス」のキー（例 `0/src/a.ts`）で受け渡す。一覧全体を Webview に渡し、絞り込みは Webview の中だけで行う。

複数の選択とファイルを変える操作の対象は、画面の一覧に出ているものだけにする（見えないものが一緒に動かないように）。
