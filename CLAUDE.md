# CLAUDE.md

JP Explorer: VSCode 標準エクスプローラーの代わりに使う自作拡張（Webview）。必ず日本語で応答する。

## 最初に読むもの

- [Documents/引き継ぎ.md](Documents/引き継ぎ.md): 今の状態と、ユーザーが望む進め方
- [Documents/要求仕様.md](Documents/要求仕様.md)
- [Documents/UI提案.md](Documents/UI提案.md)

**UI と仕様は相談して決める。** 見た目や操作を変えるときは、先に SVG の図で案を見せて選んでもらい、決まってから実装する。

## コマンド

```bash
npm install
npm test               # コンパイルとテスト
npm run build-helper   # アイコン取得の補助プログラム（要 Xcode Command Line Tools）
npm run install-local  # VSIX を作って手元の VSCode に入れる
```

F5 で試すときも、最初に `npm run build-helper` が要る（無いと簡易アイコンになる）。

## 構成

- `src/extension.ts`: 登録、Webview とのやり取り、ファイルを開く処理、変更の監視
- `src/fileIndex.ts`: ファイル名の走査と差分更新（VSCode に依存しない）
- `src/fileOps.ts`: 新規作成・複製と名前の検査（VSCode に依存しない。テストあり）
- `src/icons.ts`: 補助プログラムの起動と PNG のキャッシュ
- `helper/main.swift`: macOS のアイコンと Quick Look のサムネイルを PNG にする
- `media/model.js`: 絞り込みと表示行の計算（画面に依存しない。テストあり）
- `media/main.js` / `main.css`: 描画と操作。見えている範囲だけ要素を置く

ファイルは「ルート番号/相対パス」のキー（例 `0/src/a.ts`）で受け渡す。一覧全体を Webview に渡し、絞り込みは Webview の中だけで行う。
