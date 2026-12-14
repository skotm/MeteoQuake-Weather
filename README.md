# MeteoQuake-Weather (MQW)

気象専門アプリ。地点ホーム（Bento）＋複数モデル比較＋地図を同格に重視し、
[MeteoQuake](https://github.com/skotm/MeteoQuake) の土台を元に軽量化を前提として作る。

- 要件書: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)
- 実装計画: [docs/PLAN.md](docs/PLAN.md)
- データ出典台帳: [DATA_SOURCES.md](DATA_SOURCES.md)

## 開発

```sh
npm install
npm run dev
npm test
npm run build   # バンドル予算チェック込み
```

## 方針

- 登録地点は各利用者のブラウザ内にのみ保存する（サーバー側登録はしない）
- 気象庁の公式予報と、数値モデルの生出力を区別して表示する。独自の予報は行わない
- 地図エンジン（MapLibre）は地図タブを開くまで読み込まない
- ライセンスは未定（MeteoQuake と同じ MIT を検討中）
