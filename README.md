# JP Explorer

常に出ているファイル名の絞り込み欄と、Finder のようなアイコン表示を備えた、macOS と Windows 用のエクスプローラーです。VSCode 標準のエクスプローラーの代わりに使えます。

![ファイル名で絞り込んだところ](images/screenshot-filter.png)

## できること

- **すぐ絞り込める**: 入力欄が常に出ていて、1文字打つごとに結果が変わる。空白で区切ると、すべての語を含むものに絞る
- **ツリー表示とアイコン表示**: macOS では本物のアイコンと、画像・動画・PDF のサムネイルを使う
- **Git の変更が分かる**: 名前の色と文字で示し、変更を含むフォルダには点を付ける
- **ファイル操作**: 新規作成、名前の変更、複製、ゴミ箱、複数選択、ドラッグでの移動。どれも `Cmd+Z` で戻せる
- **更新日と大きさ**: 「表示」ボタンで名前の下に出し、並べ替えられる
- **大きな画面とプレビュー**: エディタ領域に開くと、選んだ画像・Markdown・文章・PDF などが右に出る

![エディタ領域に大きく開いたところ](images/screenshot-preview.png)

## 使い方

アクティビティバーのフォルダのアイコンを押すと開きます。上部のボタンから、エディタ領域に大きく開けます。

| 操作 | 動き |
|---|---|
| `Cmd+Option+E` | 絞り込み欄へ移る |
| クリック / `Space` | 仮表示で開く |
| ダブルクリック / `Enter` | 固定して開く |
| `Option+クリック` | `.md` をプレビューでなく編集画面で開く |
| `Cmd+クリック` / `Shift+クリック` / `Cmd+A` | 複数を選ぶ |
| `F2` | 名前を変更する |
| `Cmd+Delete` | ゴミ箱に入れる（毎回確認する） |
| `Cmd+Z` | ファイル操作を取り消す |
| 右クリック | Finder と同じアプリで開く、Finder で表示、ターミナルで開く、パスのコピーなど |

Windows では `Cmd` を `Ctrl` に、`Option` を `Alt` に読み替えてください。ゴミ箱に入れるのは `Delete` です。

大きな画面では、クリックは選ぶだけです。ダブルクリックか `Enter` で開きます。

## 設定

| 設定 | 初期値 | 内容 |
|---|---|---|
| `jpexplorer.exclude` | `.git` `node_modules` など | 一覧に出さないフォルダとファイルの名前 |
| `jpexplorer.markdownPreview` | オン | `.md` をクリックしたとき、プレビューで開く |
| `jpexplorer.showOnStartup` | オフ | VSCode でフォルダを開いたとき、標準エクスプローラーの代わりに JP Explorer を表示する。サイドバーを閉じていても開く |

## 制約

- 対応しているのは macOS（Apple Silicon / Intel）と Windows（x64 / ARM）です。Intel Mac と Windows は、実機での確認がまだです
- Windows では簡易アイコンになり、サムネイルと、PDF・動画・Office 文書などのプレビューは出ません
- Windows では、ゴミ箱に入れたものを `Ctrl+Z` で戻せません。ゴミ箱を開いて戻してください
- 別のディスクへの移動はできません
- 取り消せるのは直近50回までで、ウィンドウを閉じるか再読み込みすると記録は消えます
- 他の拡張が標準エクスプローラーに足す右クリック項目は出ません

## 開発

```bash
npm install
npm run build-helper   # アイコン取得の補助プログラム（要 Xcode Command Line Tools）
npm test
npm run install-local  # VSIX を作って手元の VSCode に入れる
```

資料: [要求仕様](Documents/要求仕様.md) / [UI 提案](Documents/UI提案.md) / [公開手順](Documents/公開手順.md)

## ライセンス

[MIT License](LICENSE)
