// 天気分布予報と降水量予報の要素定義・時刻一覧の整形。
// どちらも気象庁 bosai の画面表示用タイル（公式APIではない）。
// targetTimes.json には対象外の要素を含むエントリが混ざるため、
// elements に目的の要素名を含むエントリだけを拾う。タイルURL中の
// member は固定値ではなくエントリの値をそのまま使う（即時値のコマは
// member が変わり、固定するとそこだけ404になる）。

const RASRF_BASE = "https://www.jma.go.jp/bosai/jmatile/data/rasrf";
const WDIST_BASE = "https://www.jma.go.jp/bosai/jmatile/data/wdist";
const SNOW_BASE = "https://www.jma.go.jp/bosai/jmatile/data/snow";
const SUIKEI_BASE = "https://www.jma.go.jp/bosai/jmatile/data/suikeikishou";
// 海面水温実況（海洋）。bosai ではなく data.jma.go.jp 側のタイルで、
// 毎日11時頃に前日分が掲載され、直近5日分だけ保持される。
const SST_BASE = "https://www.data.jma.go.jp/kaikyou/data/kaikyou/tile/sst_anl";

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

// 積雪・降雪分布（現在の雪／今後の雪）。解析積雪深 snowd と
// 降雪量 snowf03h 等。時刻一覧は snow/targetTimes.json（1時間刻み、
// 過去〜6時間先）。member はエントリに無いため none。
export const SNOW_MODES = {
  depth: { element: "snowd" },
  snow3h: { element: "snowf03h" },
  snow6h: { element: "snowf06h" },
  snow12h: { element: "snowf12h" },
  snow24h: { element: "snowf24h" },
  snow48h: { element: "snowf48h" },
  snow72h: { element: "snowf72h" },
};
export const SNOW_MODE_IDS = Object.keys(SNOW_MODES);

export async function fetchSnowFrames(modeId) {
  const mode = SNOW_MODES[modeId] ?? SNOW_MODES.depth;
  const response = await fetch(`${SNOW_BASE}/targetTimes.json`);
  if (!response.ok) throw new Error(`snow ${response.status}`);
  return parseDistFrames(await response.json(), SNOW_BASE, mode.element);
}

// 雷ナウキャスト。時刻一覧は nowc/targetTimes_N3.json で、雷活動度は
// thns タイル、落雷点は liden の GeoJSON（前5分間）。
// 活動度1〜4の凡例色（気象庁の凡例）。
export const LIGHTNING_LEVEL_COLORS = ["#faf500", "#ffaa00", "#ff2800", "#c800ff"];

export function parseLightningFrames(times) {
  if (!Array.isArray(times)) return [];
  return times
    .filter((item) => item?.basetime && item?.validtime
      && Array.isArray(item.elements) && item.elements.includes("thns"))
    .sort((a, b) => String(a.validtime).localeCompare(String(b.validtime)))
    .map((item) => ({
      basetime: item.basetime,
      validtime: item.validtime,
      kind: item.validtime > item.basetime ? "forecast" : "observed",
      url: `https://www.jma.go.jp/bosai/jmatile/data/nowc/${item.basetime}/none/${item.validtime}/surf/thns/{z}/{x}/{y}.png`,
    }));
}

export function pickLidenEntry(times) {
  if (!Array.isArray(times)) return null;
  let best = null;
  for (const item of times) {
    if (!item?.basetime || !item?.validtime) continue;
    if (!Array.isArray(item.elements) || !item.elements.includes("liden")) continue;
    if (!best || String(item.validtime) > String(best.validtime)) best = item;
  }
  return best;
}

export async function fetchLightning() {
  const response = await fetch("https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N3.json");
  if (!response.ok) throw new Error(`lightning ${response.status}`);
  const times = await response.json();
  const frames = parseLightningFrames(times);
  if (frames.length === 0) throw new Error("lightning empty");
  let strikes = null;
  const liden = pickLidenEntry(times);
  if (liden) {
    try {
      const strikeResponse = await fetch(
        `https://www.jma.go.jp/bosai/jmatile/data/nowc/${liden.basetime}/none/${liden.validtime}/surf/liden/data.geojson?id=liden`,
      );
      if (strikeResponse.ok) strikes = await strikeResponse.json();
    } catch { /* 落雷点だけ取れなくても活動度は出す */ }
  }
  return { frames, strikes };
}

// 推計気象分布（1kmメッシュ、1時間ごと、過去48コマ）と海面水温。
// 天気分布予報（5km・3時間ごとの予報）とは別製品で、こちらは
// アメダス・衛星・レーダー等からの推計（実況側）。
// ラスタタイルは偶数ズーム（4/6/8/10）だけ実在し、URLの {z} は偶数、
// {x}/{y} はその1つ下のズームの座標で、画像は512px（実測）。
// 気温の数値ラベルは temp_pbfs のベクタータイル（z10のみ実在、
// grid レイヤーの点に temp と表示ズーム帯 vzoom が入る）。
export const SUIKEI_MODES = {
  tempSst: { element: "temp", sst: "sst" },
  weather: { element: "wthr" },
  sunshine: { element: "suns1h" },
  sstAnom: { sst: "sstanom" },
};
export const SUIKEI_MODE_IDS = Object.keys(SUIKEI_MODES);

// 海面水温の凡例色（℃）。気象庁の凡例グラデーションの各区分境界色。
export const SST_LEGEND_STOPS = [
  [0, "#6d0c7f"], [5, "#1170f0"], [10, "#59d8ff"], [15, "#86ff80"],
  [20, "#fdd456"], [25, "#eb6c03"], [30, "#63100c"],
];
// 海面水温平年差の凡例色（℃）。気象庁の凡例グラデーションの境界色
// （青=平年より低い、赤=平年より高い）。
export const SST_ANOM_LEGEND_STOPS = [
  [-4, "#3333ff"], [-3, "#6666ff"], [-2, "#9999ff"], [-1, "#ccccff"],
  [0, "#ffffff"], [1, "#ffcccc"], [2, "#ff9999"], [3, "#ff6666"],
  [4, "#ff3333"],
];

function sstFrameUrl(entry, element) {
  return `${SST_BASE}/${entry.basetime}/none/${entry.validtime}/surf/${element}/{z}/{x}/{y}.png`;
}

// 海面水温のコマ一覧（日単位、時系列昇順）。時刻一覧に elements は無い。
export function parseSstFrames(times, element = "sst") {
  if (!Array.isArray(times)) return [];
  return times
    .filter((item) => item?.basetime && item?.validtime)
    .sort((a, b) => String(a.validtime).localeCompare(String(b.validtime)))
    .map((item) => ({
      basetime: item.basetime,
      validtime: item.validtime,
      url: sstFrameUrl(item, element),
    }));
}

// 推計分布のコマに、同時刻以前で最新の海面水温コマを対応付ける。
// 海面水温は日単位で前日分までしか無いため、未来分は使わない。
// 対応する海面水温が無い（保持期間より古い）コマは sstUrl なし。
export function attachSstFrames(suikeiFrames, sstFrames) {
  return suikeiFrames.map((frame) => {
    let chosen = null;
    for (const sst of sstFrames) {
      if (sst.validtime <= frame.validtime) chosen = sst;
      else break;
    }
    return chosen
      ? { ...frame, sstUrl: chosen.url, sstValidtime: chosen.validtime }
      : frame;
  });
}

export function parseSuikeiFrames(times, modeId) {
  const mode = SUIKEI_MODES[modeId] ?? SUIKEI_MODES.tempSst;
  if (!mode.element || !Array.isArray(times)) return [];
  return times
    .filter((item) => item?.basetime && item?.validtime
      && Array.isArray(item.elements) && item.elements.includes(mode.element))
    .sort((a, b) => String(a.validtime).localeCompare(String(b.validtime)))
    .map((item) => ({
      basetime: item.basetime,
      validtime: item.validtime,
      url: `${SUIKEI_BASE}/${item.basetime}/none/${item.validtime}/surf/${mode.element}/{z}/{x}/{y}.png`,
      ...(mode.element === "temp"
        ? {
          labelUrl: `${SUIKEI_BASE}/${item.basetime}/none/${item.validtime}/surf/temp_pbfs/{z}/{x}/{y}.pbf`,
        }
        : {}),
    }));
}

export async function fetchSuikeiFrames(modeId) {
  const mode = SUIKEI_MODES[modeId] ?? SUIKEI_MODES.tempSst;
  if (!mode.element) {
    // 海面水温平年差だけの表示は日単位のコマをそのまま使う。
    const response = await fetch(`${SST_BASE}/targetTimes.json`);
    if (!response.ok) throw new Error(`sst ${response.status}`);
    return parseSstFrames(await response.json(), mode.sst);
  }
  const response = await fetch(`${SUIKEI_BASE}/targetTimes.json`);
  if (!response.ok) throw new Error(`suikei ${response.status}`);
  const frames = parseSuikeiFrames(await response.json(), modeId);
  if (!mode.sst) return frames;
  // 海面水温が取れなくても陸の推計気温は出す（海は未確認として空ける）。
  try {
    const sstResponse = await fetch(`${SST_BASE}/targetTimes.json`);
    if (!sstResponse.ok) return frames;
    return attachSstFrames(frames, parseSstFrames(await sstResponse.json(), mode.sst));
  } catch {
    return frames;
  }
}
