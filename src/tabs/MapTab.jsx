// MapLibre はこのタブを開くまで読み込まない（要件書§7）。
// フェーズ5で気象専用の薄い地図コンポーネントをここに実装する。
export default function MapTab({ t }) {
  return <section className="tab-page"><h1>{t.tabs.map}</h1><p>{t.placeholder}</p></section>;
}
