// 天気分布予報と降水量予報の要素定義・時刻一覧の整形。
// どちらも気象庁 bosai の画面表示用タイル（公式APIではない）。
// targetTimes.json には対象外の要素を含むエントリが混ざるため、
// elements に目的の要素名を含むエントリだけを拾う。タイルURL中の
// member は固定値ではなくエントリの値をそのまま使う（即時値のコマは
// member が変わり、固定するとそこだけ404になる）。

const RASRF_BASE = "https://www.jma.go.jp/bosai/jmatile/data/rasrf";
const WDIST_BASE = "https://www.jma.go.jp/bosai/jmatile/data/wdist";

// 降水量予報。配色は雨雲レーダーと共通のパレットで、区分の下限だけが
// 積算時間ごとに違う（気象庁の凡例の値）。表示名は i18n 側で持つ。
export const PRECIP_MODES = {
  precip1h: { element: "rasrf", bounds: [0, 1, 5, 10, 20, 30, 50, 80], unit: "mm/h" },
  precip3h: { element: "rasrf03h", bounds: [1, 20, 40, 60, 80, 100, 120, 150], unit: "mm/3h" },
  precip24h: { element: "rasrf24h", bounds: [1, 50, 80, 100, 150, 200, 250, 300], unit: "mm/24h" },
};
export const PRECIP_MODE_IDS = Object.keys(PRECIP_MODES);

// 天気分布予報（5kmメッシュ、3時間ごと・翌日24時まで、毎日5時・11時・
// 17時発表）。天気は5分類、気温は5℃刻みの分布。
export const WDIST_MODES = {
  weather: { element: "wm" },
  temperature: { element: "temp" },
};
export const WDIST_MODE_IDS = Object.keys(WDIST_MODES);

// 天気5分類の凡例色。気象庁の配色指針の値で、タイル実色とも一致を
// 確認済み（表示名は i18n 側）。
export const WEATHER_CATEGORIES = [
  { id: "sunny", color: "#ffaa00" },
  { id: "cloudy", color: "#aaaaaa" },
  { id: "rain", color: "#0041ff" },
  { id: "rainSnow", color: "#a0d2ff" },
  { id: "snow", color: "#f2f2ff" },
];

// 気温分布の凡例（℃）。左=寒い、右=暑い。最左のバンドは下限が無いため
// ラベルは空にする。-15〜30℃の帯はタイル実色の採取値、両端（-15℃未満・
// 30℃以上）は採取できていないため凡例画像からの近似値。
export const TEMP_LEGEND_COLORS = [
  [216, 214, 227], [178, 175, 201], [147, 143, 175], [77, 68, 113],
  [0, 32, 128], [0, 65, 255], [0, 150, 255], [185, 235, 255],
  [255, 255, 240], [255, 255, 150], [250, 245, 0], [255, 153, 0],
  [235, 80, 40], [180, 30, 100], [75, 10, 35],
];
export const TEMP_LEGEND_BOUNDS = [
  "", "-25", "-20", "-15", "-10", "-5", "0", "5",
  "10", "15", "20", "25", "30", "35", "40",
];

export function validtimeMs(validtime) {
  const text = String(validtime ?? "");
  if (!/^\d{12,14}$/.test(text)) return null;
  return Date.UTC(
    Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8)),
    Number(text.slice(8, 10)), Number(text.slice(10, 12)),
  );
}

// targetTimes.json の中身から、要素ごとのコマ一覧（時系列昇順）を作る。
// 取得そのものは呼び出し側で行い、ここは整形だけ（テスト可能にするため）。
export function parseDistFrames(times, base, element) {
  if (!Array.isArray(times)) return [];
  return times
    .filter((item) => item?.basetime && item?.validtime
      && Array.isArray(item.elements) && item.elements.includes(element))
    .sort((a, b) => String(a.validtime).localeCompare(String(b.validtime)))
    .map((item) => ({
      validtime: item.validtime,
      url: `${base}/${item.basetime}/${item.member || "none"}/${item.validtime}/surf/${element}/{z}/{x}/{y}.png`,
    }));
}

export async function fetchPrecipFrames(modeId) {
  const mode = PRECIP_MODES[modeId] ?? PRECIP_MODES.precip1h;
  const response = await fetch(`${RASRF_BASE}/targetTimes.json`);
  if (!response.ok) throw new Error(`rasrf ${response.status}`);
  return parseDistFrames(await response.json(), RASRF_BASE, mode.element);
}

export async function fetchWdistFrames(modeId) {
  const mode = WDIST_MODES[modeId] ?? WDIST_MODES.weather;
  const response = await fetch(`${WDIST_BASE}/targetTimes.json`);
  if (!response.ok) throw new Error(`wdist ${response.status}`);
  return parseDistFrames(await response.json(), WDIST_BASE, mode.element);
}

// 現在時刻に最も近いコマの位置（初期表示と目盛りの強調に使う）。
export function nearestFrameIndex(frames, nowMs = Date.now()) {
  let best = -1;
  let bestDiff = Infinity;
  frames.forEach((frame, index) => {
    const ms = validtimeMs(frame.validtime);
    if (ms == null) return;
    const diff = Math.abs(ms - nowMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = index;
    }
  });
  return best;
}
