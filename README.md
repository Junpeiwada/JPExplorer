# JP Explorer

常設のファイル名フィルターと、Finder 風のアイコン表示を備えた VSCode 用エクスプローラー（試作）。

- 入力欄が常に出ていて、打つそばから絞り込む
- ツリー表示とアイコン表示を切り替えられる。macOS 本物のアイコンとサムネイルを使う
- `.md` はクリックでプレビュー、`Option+クリック` で編集画面

## 使い方

```bash
npm install
npm run install-local
```

VSCode で「Developer: Reload Window」を実行し、アクティビティバーのフォルダのアイコンを押す。`Cmd+Option+E` で入力欄へ移る。

ビルドには macOS と Xcode Command Line Tools が要る。

## 資料

[要求仕様](Documents/要求仕様.md) / [UI 提案](Documents/UI提案.md) / [引き継ぎ](Documents/引き継ぎ.md)

## ライセンス

[MIT License](LICENSE)
