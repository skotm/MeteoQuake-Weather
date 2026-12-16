// キキクル（危険度分布）の要素定義と時刻一覧の解釈。
// 2026年5月の統合で、浸水と洪水（大河川以外）は「大雨キキクル」に
// 重ねて表示されるようになった。土砂キキクルは従来どおり別要素。
// どちらも気象庁 bosai の画面表示用タイル（公式APIではない）。
//
// 時刻一覧は要素ごとの専用ファイルではなく、共通の targetTimes.json
// 1本だけ（専用と思われる名前のファイルは実測で404）。各エントリの
// elements に land と rain_mesh の両方が入り、タイルURL中の member は
// 固定値ではなくエントリの値をそのまま使う。直近のコマは member が
// immed0 等に変わり、固定値で組み立てるとそのコマだけ404になる
// （実測で確認。古いコマは member が none で、そちらもエントリ通り
// でなければ404になる）。member はコマが古くなるにつれて
// immed0→immed1→immed2→none と付け替わるため、古い時刻一覧から
// 組み立てたURLも10分ほどで404になる。表示中は時刻一覧を短めの
// 間隔で取り直すこと。

const RISK_BASE = "https://www.jma.go.jp/bosai/jmatile/data/risk";
export const RISK_INDEX_URL = `${RISK_BASE}/targetTimes.json`;

// 表示する要素。表示名は i18n 側で持つ（land=土砂、rain_mesh=大雨）。
export const RISK_ELEMENTS = ["land", "rain_mesh"];

// 凡例の色。危険度は無色→黄→赤→紫→黒の順に高くなる（警戒レベル
// 2〜5相当）。無色は「今後の情報等に留意」でタイル上も透明なため、
// 凡例には色の付く4段階だけを出す。色は気象庁の凡例の値。
export const RISK_LEGEND_LEVELS = [
  { id: "caution", level: 2, color: "#f2e700" },
  { id: "alert", level: 3, color: "#ff2800" },
  { id: "danger", level: 4, color: "#aa00aa" },
  { id: "imminent", level: 5, color: "#0c000c" },
];

// targetTimes.json の中身から、要素を含む最新のコマを選ぶ。並び順には
// 頼らず validtime の最大を取る。該当が無ければ null（別の要素のコマで
// 代用しない。表示名と中身が食い違う方が危ないため、呼び出し側で
// 「未確認」として扱う）。
export function pickRiskEntry(times, element) {
  if (!Array.isArray(times) || !RISK_ELEMENTS.includes(element)) return null;
  let best = null;
  for (const item of times) {
    if (!item?.basetime || !item?.validtime) continue;
    if (!Array.isArray(item.elements) || !item.elements.includes(element)) continue;
    if (!best || String(item.validtime) > String(best.validtime)) best = item;
  }
  return best;
}

export function riskTileUrl(entry, element) {
  return `${RISK_BASE}/${entry.basetime}/${entry.member || "none"}/${entry.validtime}/surf/${element}/{z}/{x}/{y}.png`;
}

// 最新コマのタイルURLと時刻を返す。取得・該当なしは例外にして、
// 呼び出し側で「未確認」と表示させる。
export async function fetchRiskTileUrl(element) {
  const response = await fetch(RISK_INDEX_URL);
  if (!response.ok) throw new Error(`risk ${response.status}`);
  const entry = pickRiskEntry(await response.json(), element);
  if (!entry) throw new Error("risk empty");
  return { url: riskTileUrl(entry, element), validtime: entry.validtime };
}

// タップ位置の危険度をタイル画像の色から読むための補助。
// 緯度経度→タイル座標とタイル内のピクセル位置（タイルは256px想定）。
export function riskTilePixel(longitude, latitude, zoom = 10) {
  const n = 2 ** zoom;
  const xFloat = ((longitude + 180) / 360) * n;
  const latRad = (Math.max(-85.0511, Math.min(85.0511, latitude)) * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const x = Math.floor(xFloat);
  const y = Math.floor(yFloat);
  return {
    z: zoom,
    x,
    y,
    px: Math.min(255, Math.max(0, Math.floor((xFloat - x) * 256))),
    py: Math.min(255, Math.max(0, Math.floor((yFloat - y) * 256))),
  };
}

function hexToRgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

// ピクセル色→危険度。透明（色なし）は null。凡例色に近いものだけ拾い、
// 境界のアンチエイリアス等で中途半端な色なら最も近い段階に寄せる。
export function riskLevelForPixel(r, g, b, a) {
  if (!Number.isFinite(a) || a < 16) return null;
  let best = null;
  for (const item of RISK_LEGEND_LEVELS) {
    const [lr, lg, lb] = hexToRgb(item.color);
    const distance = (r - lr) ** 2 + (g - lg) ** 2 + (b - lb) ** 2;
    if (!best || distance < best.distance) best = { ...item, distance };
  }
  // どの凡例色からも遠い色は危険度として読まない。
  return best && best.distance <= 120 ** 2 ? best : null;
}
