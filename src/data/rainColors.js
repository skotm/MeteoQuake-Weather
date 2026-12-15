// 降水タイル（雨雲レーダー・降水短時間予報）の配色と凡例、再生の刻み。
// タイル画像は固定色のパレットで描かれているため、代替配色は
// 「元の色に最も近い区分の色へ置き換える」ことで作る。

// 降水強度（mm/h）の区分下限。色は弱い順にこの並びと対応する。
export const RAIN_BOUNDS = [0, 1, 5, 10, 20, 30, 50, 80];
export const RAIN_UNIT = "mm/h";

// 標準配色（タイルそのままの色）。気象情報の配色指針で定められた
// 降水強度ごとのRGB値。
export const RAIN_SOURCE_PALETTE = [
  [242, 242, 255], // 0-1
  [160, 210, 255], // 1-5
  [33, 140, 255], // 5-10
  [0, 65, 255], // 10-20
  [250, 245, 0], // 20-30
  [255, 153, 0], // 30-50
  [255, 40, 0], // 50-80
  [180, 0, 104], // 80-
];

// 代替配色。弱い雨は水色、強い雨ほど緑→黄→橙→赤と進む並び。
const RAIN_VIVID_PALETTE = [
  [216, 246, 246], // 0-1
  [130, 210, 235], // 1-5
  [70, 150, 225], // 5-10
  [90, 200, 90], // 10-20
  [225, 225, 60], // 20-30
  [235, 165, 60], // 30-50
  [230, 70, 40], // 50-80
  [204, 0, 0], // 80-
];

// palette が null の配色は変換なし（タイルをそのまま表示する）。
// 表示名は i18n 側（map.rainSchemes）で持つ。
export const RAIN_COLOR_SCHEMES = {
  standard: { id: "standard", palette: null },
  vivid: { id: "vivid", palette: RAIN_VIVID_PALETTE },
};

export function isRainColorScheme(value) {
  return Object.prototype.hasOwnProperty.call(RAIN_COLOR_SCHEMES, value);
}

// 凡例に出す色（弱い順）。標準配色はタイル本来の色。
export function rainLegendColors(schemeId) {
  const scheme = RAIN_COLOR_SCHEMES[schemeId] ?? RAIN_COLOR_SCHEMES.standard;
  return scheme.palette ?? RAIN_SOURCE_PALETTE;
}

export function rgbCss([r, g, b]) {
  return `rgb(${r},${g},${b})`;
}

// RGBA配列の各ピクセルを、最も近い標準色に対応する代替色へ置き換える。
// 透明ピクセルと、標準色からかけ離れた色（縁のアンチエイリアス等）は
// そのまま残す。透明度は変えない。
export function remapRainColors(data, palette) {
  if (!palette) return data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    let bestIndex = -1;
    let bestDist = Infinity;
    for (let p = 0; p < RAIN_SOURCE_PALETTE.length; p += 1) {
      const [pr, pg, pb] = RAIN_SOURCE_PALETTE[p];
      const dr = r - pr;
      const dg = g - pg;
      const db = b - pb;
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        bestIndex = p;
      }
    }
    if (bestDist > 60 * 60 * 3) continue;
    const [nr, ng, nb] = palette[bestIndex];
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }
  return data;
}

// 配色に応じたタイルURLテンプレート（{z}/{x}/{y} を含む）。
// 標準配色は元のURLそのまま。代替配色は独自プロトコル経由にし、
// 取得したタイルの色を変換してから地図へ渡す（MapTab 側で登録）。
// 元タイル自体はブラウザのHTTPキャッシュに乗るため、配色を切り替えても
// 追加の通信はほぼ発生しない。
export function rainTileUrl(template, schemeId) {
  const scheme = RAIN_COLOR_SCHEMES[schemeId] ?? RAIN_COLOR_SCHEMES.standard;
  if (!scheme.palette) return template;
  return `mqwrain://${scheme.id}/{z}/{x}/{y}?u=${encodeURIComponent(template)}`;
}

// 独自プロトコルのURLを、元のタイルURLへ戻す。想定外のURLは null。
// 取得先は降水タイルの配信元だけに限定する。
export function resolveRainTileUrl(protocolUrl) {
  const match = String(protocolUrl).match(/^mqwrain:\/\/([a-z]+)\/(\d+)\/(-?\d+)\/(-?\d+)\?u=(.+)$/);
  if (!match) return null;
  const [, schemeId, z, x, y, encoded] = match;
  if (!isRainColorScheme(schemeId) || !RAIN_COLOR_SCHEMES[schemeId].palette) return null;
  let template;
  try {
    template = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  if (!template.startsWith("https://www.jma.go.jp/bosai/jmatile/data/")) return null;
  return {
    schemeId,
    url: template.replace("{z}", z).replace("{x}", x).replace("{y}", y),
  };
}

// ---- 再生 ----
// 1コマの表示時間（1倍速）。速すぎるとタイル取得が追いつかず、
// 遅すぎると雨雲の動きが読み取りにくいため、この範囲に収める。
export const PLAY_BASE_MS = 700;
export const PLAY_SPEEDS = [0.5, 1, 2];

export function playIntervalMs(speed) {
  const value = PLAY_SPEEDS.includes(speed) ? speed : 1;
  return Math.round(PLAY_BASE_MS / value);
}

export function nextPlaySpeed(speed) {
  const index = PLAY_SPEEDS.indexOf(speed);
  return PLAY_SPEEDS[(index + 1) % PLAY_SPEEDS.length] ?? 1;
}

// 次のコマ番号。末尾の次は先頭へ戻る（ループ再生）。
export function advanceFrameIndex(index, length) {
  if (!length || length < 1) return 0;
  return ((index ?? 0) + 1) % length;
}
