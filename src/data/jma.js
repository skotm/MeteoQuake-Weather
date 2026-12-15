// 気象庁 bosai の警報・注意報とアメダス（ホーム用）。
// bosai の JSON は画面表示用データで公式APIではない（DATA_SOURCES.md）。
// 取得失敗時は呼び出し側で「未確認」と表示し、正常に見せない。
import { reverseGeocode } from "../state/locations.js";

export const WARNING_TTL_MS = 5 * 60 * 1000;
export const AMEDAS_TTL_MS = 10 * 60 * 1000;

// 警報・注意報コード（気象庁）。level: 4=特別警報 3=危険警報 2=警報 1=注意報
export const WARNING_CODES = {
  "02": { ja: "暴風雪警報", en: "Blizzard warning", level: 2 },
  "03": { ja: "大雨警報", en: "Heavy rain warning", level: 2 },
  "04": { ja: "洪水警報", en: "Flood warning", level: 2 },
  "05": { ja: "暴風警報", en: "Storm warning", level: 2 },
  "06": { ja: "大雪警報", en: "Heavy snow warning", level: 2 },
  "07": { ja: "波浪警報", en: "High wave warning", level: 2 },
  "08": { ja: "高潮警報", en: "Storm surge warning", level: 2 },
  "09": { ja: "土砂災害警報", en: "Landslide warning", level: 2 },
  "10": { ja: "大雨注意報", en: "Heavy rain advisory", level: 1 },
  "12": { ja: "大雪注意報", en: "Heavy snow advisory", level: 1 },
  "13": { ja: "風雪注意報", en: "Snowstorm advisory", level: 1 },
  "14": { ja: "雷注意報", en: "Thunderstorm advisory", level: 1 },
  "15": { ja: "強風注意報", en: "Strong wind advisory", level: 1 },
  "16": { ja: "波浪注意報", en: "High wave advisory", level: 1 },
  "17": { ja: "融雪注意報", en: "Snowmelt advisory", level: 1 },
  "18": { ja: "洪水注意報", en: "Flood advisory", level: 1 },
  "19": { ja: "高潮注意報", en: "Storm surge advisory", level: 1 },
  "20": { ja: "濃霧注意報", en: "Dense fog advisory", level: 1 },
  "21": { ja: "乾燥注意報", en: "Dry air advisory", level: 1 },
  "22": { ja: "なだれ注意報", en: "Avalanche advisory", level: 1 },
  "23": { ja: "低温注意報", en: "Low temperature advisory", level: 1 },
  "24": { ja: "霜注意報", en: "Frost advisory", level: 1 },
  "25": { ja: "着氷注意報", en: "Icing advisory", level: 1 },
  "26": { ja: "着雪注意報", en: "Snow accretion advisory", level: 1 },
  "27": { ja: "その他の注意報", en: "Other advisory", level: 1 },
  "29": { ja: "土砂災害注意報", en: "Landslide advisory", level: 1 },
  "43": { ja: "大雨危険警報", en: "Heavy rain danger warning", level: 3 },
  "48": { ja: "高潮危険警報", en: "Storm surge danger warning", level: 3 },
  "49": { ja: "土砂災害危険警報", en: "Landslide danger warning", level: 3 },
  "32": { ja: "暴風雪特別警報", en: "Blizzard emergency warning", level: 4 },
  "33": { ja: "大雨特別警報", en: "Heavy rain emergency warning", level: 4 },
  "35": { ja: "暴風特別警報", en: "Storm emergency warning", level: 4 },
  "36": { ja: "大雪特別警報", en: "Heavy snow emergency warning", level: 4 },
  "37": { ja: "波浪特別警報", en: "High wave emergency warning", level: 4 },
  "38": { ja: "高潮特別警報", en: "Storm surge emergency warning", level: 4 },
  "39": { ja: "土砂災害特別警報", en: "Landslide emergency warning", level: 4 },
};

export const WARNING_LEVEL_COLOR = { 1: "#FFEF00", 2: "#FF2800", 3: "#AA00AA", 4: "#1A1A1A" };
export const WARNING_LEVEL_TEXT = { 1: "#000000", 2: "#ffffff", 3: "#ffffff", 4: "#ffffff" };

// 指定河川の氾濫情報コード: 2x=氾濫注意報 3x=氾濫警報 4x=氾濫危険警報 5x=氾濫特別警報
export function floodWarningKind(code) {
  const n = parseInt(code, 10);
  if (n >= 20 && n < 30) return { code: `flood-${n}`, ja: "氾濫注意報", en: "Flood advisory", level: 1 };
  if (n >= 30 && n < 40) return { code: `flood-${n}`, ja: "氾濫警報", en: "Flood warning", level: 2 };
  if (n >= 40 && n < 50) return { code: `flood-${n}`, ja: "氾濫危険警報", en: "Flood danger warning", level: 3 };
  if (n >= 50) return { code: `flood-${n}`, ja: "氾濫特別警報", en: "Flood emergency warning", level: 4 };
  return null;
}

// 都道府県（北海道・鹿児島・沖縄は管区が複数）→ 気象台コードと代表座標。
// 地点の admin1（都道府県名）が合えばそれを、無ければ最寄りの代表座標で選ぶ。
export const OFFICES = [
  ["北海道", "Hokkaido", "011000", 45.4, 141.9], ["北海道", "Hokkaido", "012000", 43.9, 142.4],
  ["北海道", "Hokkaido", "013000", 44.0, 143.9], ["北海道", "Hokkaido", "014100", 43.2, 144.9],
  ["北海道", "Hokkaido", "014030", 42.9, 143.2], ["北海道", "Hokkaido", "015000", 42.4, 141.4],
  ["北海道", "Hokkaido", "016000", 43.1, 141.3], ["北海道", "Hokkaido", "017000", 41.9, 140.6],
  ["青森県", "Aomori", "020000", 40.8, 140.7], ["岩手県", "Iwate", "030000", 39.7, 141.2],
  ["宮城県", "Miyagi", "040000", 38.3, 140.9], ["秋田県", "Akita", "050000", 39.7, 140.1],
  ["山形県", "Yamagata", "060000", 38.2, 140.3], ["福島県", "Fukushima", "070000", 37.4, 140.5],
  ["茨城県", "Ibaraki", "080000", 36.3, 140.4], ["栃木県", "Tochigi", "090000", 36.6, 139.9],
  ["群馬県", "Gunma", "100000", 36.4, 139.1], ["埼玉県", "Saitama", "110000", 35.9, 139.6],
  ["千葉県", "Chiba", "120000", 35.6, 140.1], ["東京都", "Tokyo", "130000", 35.7, 139.7],
  ["神奈川県", "Kanagawa", "140000", 35.4, 139.6], ["新潟県", "Niigata", "150000", 37.9, 139.1],
  ["富山県", "Toyama", "160000", 36.7, 137.2], ["石川県", "Ishikawa", "170000", 36.6, 136.6],
  ["福井県", "Fukui", "180000", 36.1, 136.2], ["山梨県", "Yamanashi", "190000", 35.7, 138.6],
  ["長野県", "Nagano", "200000", 36.7, 138.2], ["岐阜県", "Gifu", "210000", 35.4, 136.7],
  ["静岡県", "Shizuoka", "220000", 35.0, 138.4], ["愛知県", "Aichi", "230000", 35.2, 136.9],
  ["三重県", "Mie", "240000", 34.7, 136.5], ["滋賀県", "Shiga", "250000", 35.0, 135.9],
  ["京都府", "Kyoto", "260000", 35.0, 135.8], ["大阪府", "Osaka", "270000", 34.7, 135.5],
  ["兵庫県", "Hyogo", "280000", 34.7, 135.2], ["奈良県", "Nara", "290000", 34.7, 135.8],
  ["和歌山県", "Wakayama", "300000", 34.2, 135.2], ["鳥取県", "Tottori", "310000", 35.5, 134.2],
  ["島根県", "Shimane", "320000", 35.5, 133.0], ["岡山県", "Okayama", "330000", 34.7, 133.9],
  ["広島県", "Hiroshima", "340000", 34.4, 132.5], ["山口県", "Yamaguchi", "350000", 34.2, 131.5],
  ["徳島県", "Tokushima", "360000", 34.1, 134.6], ["香川県", "Kagawa", "370000", 34.3, 134.0],
  ["愛媛県", "Ehime", "380000", 33.8, 132.8], ["高知県", "Kochi", "390000", 33.6, 133.5],
  ["福岡県", "Fukuoka", "400000", 33.6, 130.4], ["佐賀県", "Saga", "410000", 33.3, 130.3],
  ["長崎県", "Nagasaki", "420000", 32.8, 129.9], ["熊本県", "Kumamoto", "430000", 32.8, 130.7],
  ["大分県", "Oita", "440000", 33.2, 131.6], ["宮崎県", "Miyazaki", "450000", 31.9, 131.4],
  ["鹿児島県", "Kagoshima", "460100", 31.6, 130.6], ["鹿児島県", "Kagoshima", "460040", 28.4, 129.5],
  ["沖縄県", "Okinawa", "471000", 26.2, 127.7], ["沖縄県", "Okinawa", "472000", 25.8, 131.2],
  ["沖縄県", "Okinawa", "473000", 24.8, 125.3], ["沖縄県", "Okinawa", "474000", 24.3, 124.2],
];

// admin1 の表記ゆれ（"〜 Prefecture"、都/道/府/県の有無等）を吸収する。
// 外れると代表座標の最寄りで官署が決まり、県境近くでは隣県になるため。
export function normalizeAdmin1(name) {
  const normalized = (name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, " ")
    .replace(/ (prefecture|metropolis)$/, "")
    .trim();
  // 都/道/府/県は接尾辞のときだけ落とす（2文字の地名自体を削らない）
  return normalized.length >= 3 ? normalized.replace(/(都|道|府|県)$/, "") : normalized;
}

export function officeForLocation(location) {
  const admin1 = normalizeAdmin1(location.admin1);
  const named = OFFICES.filter(([ja, en]) => admin1 && (admin1 === normalizeAdmin1(ja) || admin1 === normalizeAdmin1(en)));
  const pool = named.length > 0 ? named : OFFICES;
  let best = null;
  let bestDist = Infinity;
  for (const [ja, en, code, lat, lon] of pool) {
    const d = (lat - location.latitude) ** 2 + (lon - location.longitude) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = { nameJa: ja, nameEn: en, code };
    }
  }
  // admin1 が合わず、代表座標からも遠すぎる場合は日本の地点でないとみなす
  if (named.length === 0 && bestDist > 9) return null;
  return best;
}

// r8 形式（2026-05-29 運用開始）の配列を集約する。各要素は種別ごとの
// 最新発表で、市区町村コードが分かれば class20Items のその区域だけ、
// 無ければ class10Items（一次細分区域）全体の kinds を見る。
// 旧 warning/{code}.json は 2026-05-28 で更新が止まっているため使わない。
export function normalizeWarnings(data, cityCode = null) {
  const entries = Array.isArray(data) ? data : [];
  const byCode = new Map();
  let reportDatetime = null;
  const headlines = [];
  for (const entry of entries) {
    if (entry?.reportDatetime && (!reportDatetime || entry.reportDatetime > reportDatetime)) {
      reportDatetime = entry.reportDatetime;
    }
    let active = false;
    const items = cityCode ? (entry?.warning?.class20Items ?? []).filter((a) => a.areaCode === cityCode) : (entry?.warning?.class10Items ?? []);
    for (const area of items) {
      for (const kind of area.kinds ?? []) {
        if (!kind.code || kind.status === "解除") continue;
        const code = String(kind.code).padStart(2, "0");
        const info = WARNING_CODES[code];
        if (!info) continue;
        active = true;
        byCode.set(code, { code, ...info });
      }
    }
    if (active && entry?.headlineText) headlines.push(entry.headlineText);
  }
  return {
    reportDatetime,
    headline: headlines.join(" "),
    warnings: [...byCode.values()].sort((a, b) => b.level - a.level || a.code.localeCompare(b.code)),
  };
}

const warningCache = new Map();

// 地点名（市区町村名）→ 市区町村コード。area.json は一度だけ取得して保持。
let areaConstCache = null;

// 英語名は接尾辞（City/Ward/Town/Village）の有無で食い違うため落として比べる。
function normalizeEnName(name) {
  return (name ?? "")
    .toLowerCase()
    .replace(/[\s-]+/g, " ")
    .trim()
    .replace(/ (city|ward|town|village)$/, "");
}

// 同名市区町村が複数ある場合の優先順位: admin1 が合う県 →
// 官署代表座標が地点に近い県。class20s 自体に座標は無い。
function cityMatchRank(code, location) {
  const pref = code.slice(0, 2);
  const offices = OFFICES.filter(([, , officeCode]) => officeCode.startsWith(pref));
  const admin1 = normalizeAdmin1(location.admin1);
  const adminMatch = admin1 && offices.some(([ja, en]) => admin1 === normalizeAdmin1(ja) || admin1 === normalizeAdmin1(en));
  let dist = Infinity;
  for (const [, , , lat, lon] of offices) {
    if (location.latitude != null && location.longitude != null) {
      dist = Math.min(dist, (lat - location.latitude) ** 2 + (lon - location.longitude) ** 2);
    }
  }
  return [adminMatch ? 0 : 1, dist];
}

export function matchCityCode(class20s, location, prefCode) {
  const candidates = [location.cityNameJa, location.name]
    .map((name) => (name ?? "").trim())
    .filter(Boolean);
  if (candidates.length === 0) return null;
  // 保存済みの日本語名（先頭候補）を地点名より優先して照合する。
  // まず官署の県内で探し、無ければ県で絞らず全市区町村から探す
  // （県境近くで隣県の官署が選ばれると候補が全部除外されるため）。
  for (const candidate of candidates) {
    const lowered = normalizeEnName(candidate);
    const matches = [];
    for (const [code, info] of Object.entries(class20s ?? {})) {
      if (info.name === candidate || normalizeEnName(info.enName) === lowered) {
        matches.push({ code, nameJa: info.name, nameEn: info.enName ?? info.name });
      }
    }
    if (matches.length === 0) continue;
    const inPref = prefCode ? matches.filter((m) => m.code.startsWith(prefCode)) : [];
    const pool = inPref.length > 0 ? inPref : matches;
    pool.sort((a, b) => {
      const [aAdmin, aDist] = cityMatchRank(a.code, location);
      const [bAdmin, bDist] = cityMatchRank(b.code, location);
      return aAdmin - bAdmin || aDist - bDist;
    });
    return pool[0];
  }
  return null;
}

// 座標→日本語市区町村名の逆ジオコーディング結果（失敗含む）を保持し、
// 警報の再取得のたびに叩かない。特定できた結果は呼び出し側が地点に保存する。
const cityNameCache = new Map();

async function resolveCity(location, office, signal) {
  try {
    if (!areaConstCache) {
      const r = await fetch("https://www.jma.go.jp/bosai/common/const/area.json", { signal });
      if (!r.ok) return null;
      areaConstCache = (await r.json()).class20s ?? {};
    }
    const prefCode = office.code.slice(0, 2);
    // 保存済みの市区町村コードがあればそれを使う。
    const saved = location.cityCode ? areaConstCache[location.cityCode] : null;
    if (saved) {
      return { code: location.cityCode, nameJa: saved.name, nameEn: saved.enName ?? saved.name };
    }
    const byName = matchCityCode(areaConstCache, location, prefCode);
    if (byName) return byName;
    // 地点名が表示言語側の表記で照合できない場合は、座標から
    // 日本語で逆ジオコーディングして市区町村名を得て照合する。
    const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}`;
    if (!cityNameCache.has(key)) {
      let place = null;
      try {
        place = await reverseGeocode(location.latitude, location.longitude, "ja", signal);
      } catch {
        place = null;
      }
      cityNameCache.set(key, place?.name ?? "");
    }
    const cityNameJa = cityNameCache.get(key);
    if (!cityNameJa) return null;
    return matchCityCode(areaConstCache, { ...location, name: cityNameJa }, prefCode);
  } catch { return null; }
}

export async function fetchWarnings(location, { signal } = {}) {
  let office = officeForLocation(location);
  if (!office) return null;
  const city = await resolveCity(location, office, signal);
  // 市区町村が官署と別の県で特定できた場合は、その県の官署から取得する
  // （隣県の官署のデータにはその市区町村が入っていないため）。
  if (city && !city.code.startsWith(office.code.slice(0, 2))) {
    const pref = city.code.slice(0, 2);
    let best = null;
    let bestDist = Infinity;
    for (const [ja, en, code, lat, lon] of OFFICES) {
      if (!code.startsWith(pref)) continue;
      const d = (lat - location.latitude) ** 2 + (lon - location.longitude) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = { nameJa: ja, nameEn: en, code };
      }
    }
    if (best) office = best;
  }
  const cacheKey = `${office.code}:${city?.code ?? ""}`;
  const cached = warningCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < WARNING_TTL_MS) {
    return { ...cached.value, office, city, stale: false };
  }
  try {
    const response = await fetch(`https://www.jma.go.jp/bosai/warning/data/r8/${office.code}.json`, { signal });
    if (!response.ok) throw new Error(`warning ${response.status}`);
    const value = { ...normalizeWarnings(await response.json(), city?.code ?? null), fetchedAt: Date.now() };
    try {
      const flood = await fetch("https://www.jma.go.jp/bosai/flood/data/r8/flood_xml.json", { signal });
      if (flood.ok) {
        const pref = office.code.slice(0, 2);
        const seen = new Set(value.warnings.map((w) => w.code));
        for (const entry of await flood.json()) {
          const kind = floodWarningKind(entry?.item?.code);
          if (!kind || seen.has(kind.code)) continue;
          const codes = (entry?.class20Codes ?? []).map(String);
          if (city ? !codes.includes(city.code) : !codes.some((rc) => rc.startsWith(pref))) continue;
          seen.add(kind.code);
          value.warnings.push(kind);
        }
        value.warnings.sort((a, b) => b.level - a.level || a.code.localeCompare(b.code));
      }
    } catch { /* 氾濫情報の失敗は警報本体を妨げない */ }
    warningCache.set(cacheKey, { fetchedAt: value.fetchedAt, value });
    return { ...value, office, city, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, office, city, stale: true };
    throw error;
  }
}

// ---- アメダス要素定義 ----
// stops: [値, 色] 昇順。地図の色分けと凡例に使う。
export const AMEDAS_ELEMENT_DEFS = {
  temp: { key: "temp", unit: "℃", decimals: 1, stops: [[-15, "#1a237e"], [-5, "#1976d2"], [0, "#4fc3f7"], [10, "#a5d6a7"], [20, "#fff59d"], [25, "#ffb74d"], [30, "#ff7043"], [35, "#d32f2f"], [40, "#6a1b9a"]] },
  precipitation1h: { key: "precipitation1h", unit: "mm", decimals: 1, stops: [[0, "#eef2f6"], [1, "#a0d2ff"], [5, "#2196f3"], [10, "#ffeb3b"], [20, "#ff9800"], [30, "#f44336"], [50, "#9c27b0"], [80, "#6a0080"]] },
  wind: { key: "wind", unit: "m/s", decimals: 1, stops: [[0, "#eef2f6"], [3, "#b3e5fc"], [6, "#4fc3f7"], [10, "#ffeb3b"], [15, "#ff9800"], [20, "#f44336"], [30, "#6a0080"]] },
  humidity: { key: "humidity", unit: "%", decimals: 0, stops: [[0, "#ffb74d"], [30, "#fff176"], [50, "#c5e1a5"], [70, "#81d4fa"], [100, "#1976d2"]] },
  snow: { key: "snow", unit: "cm", decimals: 0, stops: [[0, "#eef2f6"], [1, "#b3e5fc"], [10, "#4fc3f7"], [30, "#1976d2"], [100, "#6a1b9a"], [200, "#311b92"]] },
  sun1h: { key: "sun1h", unit: "h", decimals: 1, stops: [[0, "#cfd8dc"], [0.5, "#fff59d"], [1, "#ffb300"]] },
};

// [値, 品質] → 数値。品質が悪いものは欠測扱い。
export function amedasPick(obs, key) {
  const pair = obs?.[key];
  if (pair == null) return null;
  const v = Array.isArray(pair) ? pair[0] : pair;
  const q = Array.isArray(pair) ? pair[1] : 0;
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  if (q != null && q > 1) return null;
  return v;
}

// 風向: 1=北北東 … 16=北（22.5度刻み、吹いてくる方位）、0=静穏
export const WIND_DIR_NAMES_JA = ["静穏", "北北東", "北東", "東北東", "東", "東南東", "南東", "南南東", "南", "南南西", "南西", "西南西", "西", "西北西", "北西", "北北西", "北"];
export const WIND_DIR_NAMES_EN = ["Calm", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW", "N"];
export function windDirName(idx, locale) {
  const names = locale === "ja" ? WIND_DIR_NAMES_JA : WIND_DIR_NAMES_EN;
  return Number.isInteger(idx) && idx >= 0 && idx <= 16 ? names[idx] : null;
}
// 吹いていく向きの矢印回転角（度、北=0・時計回り）
export function windArrowRotation(idx) {
  if (!Number.isInteger(idx) || idx < 1 || idx > 16) return null;
  return (idx * 22.5 + 180) % 360;
}

// ---- 最寄りアメダス ----
let amedasCache = null;

export function nearestStation(stations, location) {
  let best = null;
  let bestDist = Infinity;
  for (const station of stations) {
    const d = (station.latitude - location.latitude) ** 2 + (station.longitude - location.longitude) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = station;
    }
  }
  return best ? { ...best, distanceKm: Math.sqrt(bestDist) * 111 } : null;
}

export async function fetchNearestAmedas(location, { signal } = {}) {
  if (!amedasCache || Date.now() - amedasCache.fetchedAt >= AMEDAS_TTL_MS) {
    const [table, latestText] = await Promise.all([
      fetch("https://www.jma.go.jp/bosai/amedas/const/amedastable.json", { signal }).then((r) => {
        if (!r.ok) throw new Error(`amedas table ${r.status}`);
        return r.json();
      }),
      fetch("https://www.jma.go.jp/bosai/amedas/data/latest_time.txt", { signal }).then((r) => {
        if (!r.ok) throw new Error(`amedas time ${r.status}`);
        return r.text();
      }),
    ]);
    const stamp = latestText.trim().replace(/[-:T]/g, "").slice(0, 14).padEnd(14, "0");
    const response = await fetch(`https://www.jma.go.jp/bosai/amedas/data/map/${stamp}.json`, { signal });
    if (!response.ok) throw new Error(`amedas map ${response.status}`);
    const data = await response.json();
    const stations = [];
    for (const [id, obs] of Object.entries(data)) {
      const station = table[id];
      if (!station?.lat || !station?.lon) continue;
      const value = (key) => amedasPick(obs, key);
      stations.push({
        nameJa: station.kjName ?? "",
        nameEn: station.enName ?? station.kjName ?? "",
        latitude: station.lat[0] + station.lat[1] / 60,
        longitude: station.lon[0] + station.lon[1] / 60,
        temp: value("temp"),
        precipitation10m: value("precipitation10m"),
        precipitation1h: value("precipitation1h"),
        precipitation3h: value("precipitation3h"),
        precipitation24h: value("precipitation24h"),
        wind: value("wind"),
        windDirection: value("windDirection"),
        gust: value("gust"),
        gustDirection: value("gustDirection"),
        humidity: value("humidity"),
        pressure: value("pressure"),
        sun1h: value("sun1h"),
        snow: value("snow"),
        maxTemp: value("maxTemp"),
        minTemp: value("minTemp"),
      });
    }
    amedasCache = { fetchedAt: Date.now(), time: latestText.trim(), stations };
  }
  const nearest = nearestStation(amedasCache.stations, location);
  return nearest ? { ...nearest, time: amedasCache.time, fetchedAt: amedasCache.fetchedAt } : null;
}

// 地図の警報面塗り用: 全気象台の市区町村コード→最大レベル（r8形式）。
export function warningAreaLevels(data) {
  const levels = {};
  for (const entry of Array.isArray(data) ? data : []) {
    for (const area of entry?.warning?.class20Items ?? []) {
      if (!area.areaCode) continue;
      let level = 0;
      for (const kind of area.kinds ?? []) {
        if (!kind.code || kind.status === "解除") continue;
        const code = String(kind.code).padStart(2, "0");
        level = Math.max(level, WARNING_CODES[code]?.level ?? 0);
      }
      if (level > 0) levels[area.areaCode] = Math.max(levels[area.areaCode] ?? 0, level);
    }
  }
  return levels;
}

export async function fetchWarningAreaLevels({ signal } = {}) {
  // 全国分が1ファイルに集約された map.json を使う（官署ごと58取得の代替）。
  // 形式は官署別ファイルと同じ電文配列で、class20Items まで入っている。
  const response = await fetch("https://www.jma.go.jp/bosai/warning/data/r8/map.json", { signal });
  if (!response.ok) throw new Error(`warning map ${response.status}`);
  const merged = warningAreaLevels(await response.json());
  try {
    const flood = await fetch("https://www.jma.go.jp/bosai/flood/data/r8/flood_xml.json", { signal });
    if (flood.ok) {
      for (const entry of await flood.json()) {
        const kind = floodWarningKind(entry?.item?.code);
        if (!kind) continue;
        for (const rc of entry?.class20Codes ?? []) {
          const code = String(rc);
          merged[code] = Math.max(merged[code] ?? 0, kind.level);
        }
      }
    }
  } catch { /* 氾濫情報の失敗は警報本体を妨げない */ }
  return merged;
}

// ---- 今日の全国の記録（アメダス極値CSV） ----
// 気象庁の統計ページ用CSV（Shift_JIS）。公式APIではないため、
// 列名に日付が埋め込まれる前提で列位置ベース＋ヘッダ検証で読む。
export const RECORDS_TTL_MS = 30 * 60 * 1000;

const EXTREME_CSVS = {
  maxTemp: {
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tem_rct/alltable/mxtemsadext00_rct.csv",
    headerWord: "最高気温", valueCol: 9, timeCols: [11, 12], flagCol: 18, pickMax: true,
  },
  minTemp: {
    url: "https://www.data.jma.go.jp/stats/data/mdrr/tem_rct/alltable/mntemsadext00_rct.csv",
    headerWord: "最低気温", valueCol: 9, timeCols: [11, 12], flagCol: 18, pickMax: false,
  },
  precip24h: {
    url: "https://www.data.jma.go.jp/stats/data/mdrr/pre_rct/alltable/pre24h00_rct.csv",
    headerWord: "最大値", valueCol: 11, timeCols: [13, 14], flagCol: 16, pickMax: true,
  },
};

// 地点名の読み仮名（括弧内）を落とす。入れ子括弧にも対応する。
function stripKana(name) {
  let result = name ?? "";
  let prev;
  do {
    prev = result;
    result = result.replace(/（[^（）]*）/g, "");
  } while (result !== prev);
  return result.trim();
}

export function parseExtremeCsv(text, kind) {
  const spec = EXTREME_CSVS[kind];
  if (!spec) throw new Error(`unknown extreme kind ${kind}`);
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length < 2) throw new Error("extreme csv empty");
  const header = lines[0].split(",");
  if (header[0] !== "観測所番号" || header[2] !== "地点" || !(header[spec.valueCol] ?? "").includes(spec.headerWord)) {
    throw new Error("extreme csv header mismatch");
  }
  let best = null;
  const flagged = [];
  let time = null;
  for (const line of lines.slice(1)) {
    const cols = line.split(",");
    const value = Number(cols[spec.valueCol]);
    if (!Number.isFinite(value)) continue;
    if (!time && cols[4]) {
      time = `${cols[4]}-${cols[5].padStart(2, "0")}-${cols[6].padStart(2, "0")} ${cols[7].padStart(2, "0")}:${cols[8].padStart(2, "0")}`;
    }
    const [hour, minute] = spec.timeCols.map((i) => cols[i]);
    const entry = {
      value,
      pref: (cols[1] ?? "").replace(/\s+/g, ""),
      name: stripKana(cols[2]),
      time: hour ? `${hour.padStart(2, "0")}:${(minute ?? "00").padStart(2, "0")}` : null,
      record: Boolean(cols[spec.flagCol]?.trim()),
    };
    if (!best || (spec.pickMax ? value > best.value : value < best.value)) best = entry;
    if (entry.record) flagged.push({ kind, ...entry });
  }
  if (!best) throw new Error("extreme csv no values");
  return { best, flagged, time };
}

let recordsCache = null;

export async function fetchTodayRecords({ signal } = {}) {
  if (recordsCache && Date.now() - recordsCache.fetchedAt < RECORDS_TTL_MS) {
    return { ...recordsCache.value, stale: false };
  }
  try {
    const kinds = Object.keys(EXTREME_CSVS);
    const results = await Promise.all(kinds.map(async (kind) => {
      const response = await fetch(EXTREME_CSVS[kind].url, { signal });
      if (!response.ok) throw new Error(`extreme csv ${response.status}`);
      const text = new TextDecoder("shift-jis").decode(await response.arrayBuffer());
      return parseExtremeCsv(text, kind);
    }));
    const value = {
      maxTemp: results[0].best,
      minTemp: results[1].best,
      precip24h: results[2].best,
      flagged: results.flatMap((r) => r.flagged).slice(0, 6),
      time: results[0].time ?? results[2].time,
      fetchedAt: Date.now(),
    };
    recordsCache = { fetchedAt: value.fetchedAt, value };
    return { ...value, stale: false };
  } catch (error) {
    if (recordsCache) return { ...recordsCache.value, stale: true };
    throw error;
  }
}
