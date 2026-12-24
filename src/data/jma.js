// 気象庁 bosai の警報・注意報とアメダス（ホーム用）。
// bosai の JSON は画面表示用データで公式APIではない（DATA_SOURCES.md）。
// 取得失敗時は呼び出し側で「未確認」と表示し、正常に見せない。
import { normalizePlaceName, reverseGeocode } from "../state/locations.js";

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
// 階層全体（class20→class15→class10→office）は公式予報の区域特定にも使う。
let areaConstCache = null;
let areaHierarchyCache = null;

async function loadAreaHierarchy(signal) {
  if (!areaHierarchyCache) {
    const r = await fetch("https://www.jma.go.jp/bosai/common/const/area.json", { signal });
    if (!r.ok) throw new Error(`area ${r.status}`);
    areaHierarchyCache = await r.json();
    areaConstCache = areaHierarchyCache.class20s ?? {};
  }
  return areaHierarchyCache;
}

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
    const stem = normalizePlaceName(candidate);
    const matches = [];
    const stemMatches = [];
    for (const [code, info] of Object.entries(class20s ?? {})) {
      if (info.name === candidate || normalizeEnName(info.enName) === lowered) {
        matches.push({ code, nameJa: info.name, nameEn: info.enName ?? info.name });
      } else if (stem && normalizePlaceName(info.name) === stem) {
        // 接尾辞なしの地名検索名（「鴨川」）→ 正式名（「鴨川市」）の照合。
        stemMatches.push({ code, nameJa: info.name, nameEn: info.enName ?? info.name });
      }
    }
    if (matches.length === 0) matches.push(...stemMatches);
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
    if (!areaConstCache) await loadAreaHierarchy(signal);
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

// 登録地点の市区町村名を日英両方で解決する（言語追従リネーム用）。
// 英名は area.json class20s の enName が正で、逆ジオコーディングの
// 粒度（市が県名になる等）に依存しない。日本の地点でなければ null。
export async function resolveCityNames(location, { signal } = {}) {
  const office = officeForLocation(location);
  if (!office) return null;
  const city = await resolveCity(location, office, signal);
  if (!city) return null;
  const pref = prefectureForCityCode(city.code);
  return { ...city, prefJa: pref?.nameJa ?? "", prefEn: pref?.nameEn ?? "" };
}

// 都道府県コード内で代表座標が最も近い官署（北海道・鹿児島・沖縄は複数）。
function nearestOfficeInPref(pref, location) {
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
  return best;
}

export async function fetchWarnings(location, { signal } = {}) {
  let office = officeForLocation(location);
  if (!office) return null;
  const city = await resolveCity(location, office, signal);
  // 市区町村が官署と別の県で特定できた場合は、その県の官署から取得する
  // （隣県の官署のデータにはその市区町村が入っていないため）。
  if (city && !city.code.startsWith(office.code.slice(0, 2))) {
    const best = nearestOfficeInPref(city.code.slice(0, 2), location);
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

// ---- 警報・注意報の時系列推移 ----
// bosai/warning_timeline/data/{気象台コード}.json（画面表示用データ）。
// 3時間刻み14コマ（約42時間）の危険度コードと量的予想が、
// 市区町村（class20Items）・一次細分区域（class10Items）ごとに入る。
// 危険度コード: 20番台=注意報級 30番台=警報級 41=危険警報級
// 50番台=特別警報級、01/11=なし、00=欠測。レベルは WARNING_CODES と同じ
// 1=注意報 2=警報 3=危険警報 4=特別警報に寄せる。
export function timelineLevel(code) {
  const n = parseInt(code, 10);
  if (!Number.isFinite(n)) return 0;
  if (n >= 50) return 4;
  if (n >= 40) return 3;
  if (n >= 30) return 2;
  if (n >= 20) return 1;
  return 0;
}

// 要素定義。levelType は significancyParts の type、valueType は
// forecastParts の量的予想 type（あれば推移バー下に数値を並べる）。
export const TIMELINE_ELEMENTS = [
  { key: "rain", ja: "大雨", en: "Heavy rain", levelType: "大雨浸水危険度", valueType: "１時間最大雨量", valueJa: "最大雨量 1時間", valueEn: "Max rain 1h", unit: "mm" },
  { key: "landslide", ja: "土砂災害", en: "Landslide", levelType: "土砂災害危険度" },
  { key: "wind", ja: "強風", en: "Wind", levelType: "風危険度", valueType: "最大風速", valueJa: "最大風速", valueEn: "Max wind", unit: "m/s" },
  { key: "snow", ja: "大雪", en: "Snow", levelType: "雪危険度", valueType: "６時間最大降雪量", valueJa: "最大降雪量 6時間", valueEn: "Max snow 6h", unit: "cm" },
  { key: "wave", ja: "波浪", en: "Waves", levelType: "波危険度", valueType: "波高", valueJa: "波高", valueEn: "Wave height", unit: "m" },
  { key: "tide", ja: "高潮", en: "Storm surge", levelType: "高潮危険度", valueType: "潮位", valueJa: "潮位", valueEn: "Tide level", unit: "m" },
  { key: "thunder", ja: "雷", en: "Thunder", levelType: "雷危険度" },
  { key: "meltingSnow", ja: "融雪", en: "Snowmelt", levelType: "融雪危険度" },
  { key: "fog", ja: "濃霧", en: "Fog", levelType: "濃霧危険度" },
  { key: "dry", ja: "乾燥", en: "Dry air", levelType: "乾燥危険度", valueType: "最小湿度", valueJa: "最小湿度", valueEn: "Min humidity", unit: "%" },
  { key: "avalanche", ja: "なだれ", en: "Avalanche", levelType: "なだれ危険度" },
  { key: "lowTemp", ja: "低温", en: "Low temp", levelType: "低温危険度" },
  { key: "frost", ja: "霜", en: "Frost", levelType: "霜危険度" },
  { key: "ice", ja: "着氷", en: "Icing", levelType: "着氷危険度" },
  { key: "snowAccretion", ja: "着雪", en: "Snow accretion", levelType: "着雪危険度" },
];

// 24時間の量的予想（PT24H の系列）で拾う type。
const TIMELINE_DAILY_VALUES = [
  { type: "２４時間最大雨量", ja: "24時間最大雨量", en: "Max rain 24h", unit: "mm" },
  { type: "２４時間最大降雪量", ja: "24時間最大降雪量", en: "Max snow 24h", unit: "cm" },
];

function timelineItems(series, cityCode) {
  if (cityCode) {
    const item = (series?.class20Items ?? []).find((a) => a.areaCode === cityCode);
    return item ? [item] : [];
  }
  return series?.class10Items ?? [];
}

// kinds 配列から type ごとの locals を集める（複数区域は最大値を取る）。
function collectTimelineParts(items, partKey) {
  const byType = new Map();
  for (const item of items) {
    for (const kind of item.kinds ?? []) {
      for (const part of kind[partKey] ?? []) {
        if (!byType.has(part.type)) byType.set(part.type, []);
        byType.get(part.type).push(...(part.locals ?? []));
      }
    }
  }
  return byType;
}

// 時系列JSON → 表示用。cityCode があればその市区町村、無ければ
// 一次細分区域全体の最大レベルで集約する（scope で区別）。
// rows は期間内に注意報級以上がある要素だけ（レベル順）。
export function normalizeWarningTimeline(data, cityCode = null) {
  const seriesList = Array.isArray(data?.timeSeries) ? data.timeSeries : [];
  const hourly = seriesList.find((s) => s?.timeDefines?.[0]?.duration === "PT3H") ?? seriesList[0];
  const slots = (hourly?.timeDefines ?? []).map((define) => ({
    start: define.dateTime,
    durationHours: 3,
  }));
  const items = timelineItems(hourly, cityCode);
  const levelParts = collectTimelineParts(items, "significancyParts");
  const valueParts = collectTimelineParts(items, "forecastParts");

  const rows = [];
  for (const element of TIMELINE_ELEMENTS) {
    const locals = levelParts.get(element.levelType) ?? [];
    if (locals.length === 0) continue;
    const levels = slots.map((_, index) =>
      Math.max(0, ...locals.map((local) => timelineLevel(local.codes?.[index]))));
    const maxLevel = Math.max(0, ...levels);
    if (maxLevel === 0) continue;
    let values = null;
    if (element.valueType) {
      const valueLocals = valueParts.get(element.valueType) ?? [];
      if (valueLocals.length > 0) {
        values = slots.map((_, index) => {
          const nums = valueLocals
            .map((local) => parseFloat(local.values?.[index]?.value))
            .filter((v) => Number.isFinite(v));
          return nums.length > 0 ? Math.max(...nums) : null;
        });
      }
    }
    rows.push({ ...element, levels, maxLevel, values });
  }
  rows.sort((a, b) => b.maxLevel - a.maxLevel);

  // 24時間最大雨量・降雪量（PT24H 系列、2コマ）。
  const daily = seriesList.find((s) => s?.timeDefines?.[0]?.duration === "PT24H");
  const dailyValues = [];
  if (daily) {
    const dailyParts = collectTimelineParts(timelineItems(daily, cityCode), "forecastParts");
    for (const def of TIMELINE_DAILY_VALUES) {
      const locals = dailyParts.get(def.type) ?? [];
      if (locals.length === 0) continue;
      const periods = (daily.timeDefines ?? []).map((define, index) => {
        const nums = locals
          .map((local) => parseFloat(local.values?.[index]?.value))
          .filter((v) => Number.isFinite(v));
        return {
          start: define.dateTime,
          value: nums.length > 0 ? Math.max(...nums) : null,
        };
      }).filter((period) => period.value != null);
      if (periods.length > 0) dailyValues.push({ ...def, periods });
    }
  }

  return {
    reportDatetime: data?.reportDatetime ?? null,
    publishingOffice: data?.publishingOffice ?? null,
    scope: cityCode ? "city" : "area",
    slots,
    rows,
    dailyValues,
  };
}

const timelineCache = new Map();
export const WARNING_TIMELINE_TTL_MS = 10 * 60 * 1000;

// office/city は fetchWarnings の結果をそのまま渡す（区域特定の再実行を避ける）。
export async function fetchWarningTimeline(office, city, { signal } = {}) {
  if (!office?.code) return null;
  const cacheKey = `${office.code}:${city?.code ?? ""}`;
  const cached = timelineCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < WARNING_TIMELINE_TTL_MS) {
    return { ...cached.value, stale: false };
  }
  try {
    const response = await fetch(
      `https://www.jma.go.jp/bosai/warning_timeline/data/${office.code}.json`, { signal });
    if (!response.ok) throw new Error(`warning timeline ${response.status}`);
    const value = {
      ...normalizeWarningTimeline(await response.json(), city?.code ?? null),
      fetchedAt: Date.now(),
    };
    timelineCache.set(cacheKey, { fetchedAt: value.fetchedAt, value });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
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
// 公式予報の風・波の文（日本語）を英語表示用に寄せる。
// 風は風向だけ（「北東の風　やや強く」→ "NE wind"）、
// 波は数値だけ（「０．５メートル」→ "0.5 m"）を取り出す。
// 解釈できない文は空にして、日本語のまま出さない。
export function officialWindEn(text) {
  const match = /(北北東|北東|東北東|東南東|南東|南南東|南南西|南西|西南西|西北西|北西|北北西|北|東|南|西)の風/.exec(String(text ?? ""));
  if (!match) return "";
  const idx = WIND_DIR_NAMES_JA.indexOf(match[1]);
  return idx >= 0 ? `${WIND_DIR_NAMES_EN[idx]} wind` : "";
}

export function officialWaveEn(text) {
  const normalized = String(text ?? "").replace(/[０-９．]/g, (ch) =>
    ch === "．" ? "." : String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
  const match = /(\d+(?:\.\d+)?)\s*メートル/.exec(normalized);
  return match ? `${match[1]} m` : "";
}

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

// 観測点一覧はほぼ不変なので一度だけ取得し、公式予報の気温地点特定と共有する。
let amedasTableCache = null;

export async function loadAmedasTable(signal) {
  if (!amedasTableCache) {
    const r = await fetch("https://www.jma.go.jp/bosai/amedas/const/amedastable.json", { signal });
    if (!r.ok) throw new Error(`amedas table ${r.status}`);
    amedasTableCache = await r.json();
  }
  return amedasTableCache;
}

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
      loadAmedasTable(signal),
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
        code: id,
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

// 市区町村コード先頭2桁→都道府県。代表座標はその県の官署代表座標の平均
// （北海道・鹿児島・沖縄のように官署が複数ある県でも県全体の目安になる）。
// 地図で区域へ移動する際、タイル未読込で市区町村の形が取れないときの
// 寄せ先（まず県の範囲へ移動してタイルを読ませる）に使う。
export function prefectureForCityCode(code) {
  const prefCode = String(code ?? "").slice(0, 2);
  if (prefCode.length < 2) return null;
  const offices = OFFICES.filter(([, , officeCode]) => officeCode.startsWith(prefCode));
  if (offices.length === 0) return null;
  const [nameJa, nameEn] = offices[0];
  return {
    prefCode,
    nameJa,
    nameEn,
    latitude: offices.reduce((sum, office) => sum + office[3], 0) / offices.length,
    longitude: offices.reduce((sum, office) => sum + office[4], 0) / offices.length,
    officeCount: offices.length,
  };
}

// 地図の警報面塗り・区域一覧用: 発表中の市区町村ごとに種別を集約する（r8形式）。
// floodData は指定河川の氾濫情報（flood_xml.json の配列、省略可）。
// 戻り値は最大レベルの高い順、同レベルは市区町村コード順。
export function warningAreas(data, floodData = []) {
  const byCode = new Map();
  const addKind = (areaCode, kind) => {
    if (!areaCode || !kind) return;
    const code = String(areaCode);
    let area = byCode.get(code);
    if (!area) {
      area = { code, level: 0, kindsByCode: new Map() };
      byCode.set(code, area);
    }
    if (!area.kindsByCode.has(kind.code)) area.kindsByCode.set(kind.code, kind);
    area.level = Math.max(area.level, kind.level);
  };
  for (const entry of Array.isArray(data) ? data : []) {
    for (const area of entry?.warning?.class20Items ?? []) {
      for (const kind of area.kinds ?? []) {
        if (!kind.code || kind.status === "解除") continue;
        const code = String(kind.code).padStart(2, "0");
        const info = WARNING_CODES[code];
        if (info) addKind(area.areaCode, { code, ...info });
      }
    }
  }
  for (const entry of Array.isArray(floodData) ? floodData : []) {
    const kind = floodWarningKind(entry?.item?.code);
    if (!kind) continue;
    for (const rc of entry?.class20Codes ?? []) addKind(rc, kind);
  }
  return [...byCode.values()]
    .map(({ kindsByCode, ...area }) => ({
      ...area,
      kinds: [...kindsByCode.values()]
        .sort((a, b) => b.level - a.level || a.code.localeCompare(b.code)),
    }))
    .sort((a, b) => b.level - a.level || a.code.localeCompare(b.code));
}

// 市区町村コード→最大レベル（面塗りの feature-state 用）。
export function warningAreaLevels(data) {
  const levels = {};
  for (const area of warningAreas(data)) levels[area.code] = area.level;
  return levels;
}

// 区域一覧の表示用に、種類ごと→都道府県ごとへまとめる。
// 種類はレベル順（特別警報→注意報）、都道府県はコード順（北→南の目安）、
// 市区町村はコード順。areas の各要素は warningAreas() の形に
// nameJa/nameEn/prefJa/prefEn が付いていてもいなくてもよい。
export function groupWarningKinds(areas) {
  const byKind = new Map();
  for (const area of areas ?? []) {
    const pref = prefectureForCityCode(area.code);
    const prefCode = area.prefCode ?? pref?.prefCode ?? String(area.code).slice(0, 2);
    for (const kind of area.kinds ?? []) {
      let group = byKind.get(kind.code);
      if (!group) {
        group = { ...kind, areas: [], prefGroupsByCode: new Map() };
        byKind.set(kind.code, group);
      }
      group.areas.push(area);
      let prefGroup = group.prefGroupsByCode.get(prefCode);
      if (!prefGroup) {
        prefGroup = {
          prefCode,
          prefJa: area.prefJa ?? pref?.nameJa ?? null,
          prefEn: area.prefEn ?? pref?.nameEn ?? null,
          areas: [],
        };
        group.prefGroupsByCode.set(prefCode, prefGroup);
      }
      prefGroup.areas.push(area);
    }
  }
  return [...byKind.values()]
    .sort((a, b) => b.level - a.level || a.code.localeCompare(b.code))
    .map(({ prefGroupsByCode, ...group }) => ({
      ...group,
      areas: [...group.areas].sort((a, b) => a.code.localeCompare(b.code)),
      prefGroups: [...prefGroupsByCode.values()]
        .sort((a, b) => a.prefCode.localeCompare(b.prefCode))
        .map((prefGroup) => ({
          ...prefGroup,
          areas: [...prefGroup.areas].sort((a, b) => a.code.localeCompare(b.code)),
        })),
    }));
}

export async function fetchWarningAreas({ signal } = {}) {
  // 全国分が1ファイルに集約された map.json を使う（官署ごと58取得の代替）。
  // 形式は官署別ファイルと同じ電文配列で、class20Items まで入っている。
  // 面塗りのレベルと区域一覧はこの1回の取得から両方作る。
  const response = await fetch("https://www.jma.go.jp/bosai/warning/data/r8/map.json", { signal });
  if (!response.ok) throw new Error(`warning map ${response.status}`);
  const data = await response.json();
  let floodData = [];
  try {
    const flood = await fetch("https://www.jma.go.jp/bosai/flood/data/r8/flood_xml.json", { signal });
    if (flood.ok) floodData = await flood.json();
  } catch { /* 氾濫情報の失敗は警報本体を妨げない */ }
  const areas = warningAreas(data, floodData);
  // 市区町村名は map.json に入っていないため、区域定数（area.json）の
  // class20s から引く。一度だけ取得して保持する既存キャッシュを共有し、
  // 取得できなくてもコード表示で一覧自体は出す（警報本体を妨げない）。
  let class20s = {};
  try {
    class20s = (await loadAreaHierarchy(signal)).class20s ?? {};
  } catch { /* 名前が引けないだけにする */ }
  const named = areas.map((area) => {
    const info = class20s[area.code];
    const pref = prefectureForCityCode(area.code);
    return {
      ...area,
      nameJa: info?.name ?? area.code,
      nameEn: info?.enName ?? info?.name ?? area.code,
      prefCode: pref?.prefCode ?? area.code.slice(0, 2),
      prefJa: pref?.nameJa ?? null,
      prefEn: pref?.nameEn ?? null,
    };
  });
  const levels = {};
  for (const area of named) levels[area.code] = area.level;
  return { areas: named, levels };
}

export async function fetchWarningAreaLevels({ signal } = {}) {
  return (await fetchWarningAreas({ signal })).levels;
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
      code: (cols[0] ?? "").trim(),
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

// 全国の記録の地点名を英語表示用に寄せる。観測点名はアメダス表の
// enName（観測所番号で引く。無ければ日本語名で引く）、都道府県は
// 官署表の英名。地方名（十勝地方など）は英名表が無いため落とし、
// 「Hokkaido · Rikubetsu」の形にする。引けない観測点名は日本語のまま。
export function recordPlaceEn(entry, amedasTable) {
  const table = amedasTable ?? {};
  let station = entry?.code ? table[entry.code] : null;
  if (!station?.enName && entry?.name) {
    station = Object.values(table).find((st) => st?.kjName === entry.name) ?? station;
  }
  const pref = String(entry?.pref ?? "");
  // 都道府県名で始まる表記（「北海道十勝地方」等）は都道府県の英名だけ使う。
  const office = OFFICES.find(([ja]) => pref.startsWith(ja));
  const prefEn = office ? office[1] : "";
  return { prefEn, nameEn: station?.enName ?? entry?.name ?? "" };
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
    // 英語表示用の観測点英名。表が取れなくても記録自体は出す。
    let amedasTable = {};
    try {
      amedasTable = await loadAmedasTable(signal);
    } catch { /* 英名が引けないだけにする */ }
    const withEn = (entry) => ({ ...entry, ...recordPlaceEn(entry, amedasTable) });
    const value = {
      maxTemp: withEn(results[0].best),
      minTemp: withEn(results[1].best),
      precip24h: withEn(results[2].best),
      flagged: results.flatMap((r) => r.flagged).slice(0, 6).map(withEn),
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

// ---- 気象庁公式予報（府県予報・週間予報・地域時系列予報） ----
// 府県予報は office 単位、天気・降水確率は一次細分区域（class10）単位、
// 気温はアメダス観測所単位。区域の特定は警報と同じ市区町村特定
// （area.json の class20→class15→class10→office 階層）を優先し、
// 特定できない場合のみ forecast_area.json（office→class10→amedas 対応表）
// の中で最寄りの気温観測所から逆引きする。発表は概ね1日3回のため
// キャッシュは1時間。取得失敗時は呼び出し側で「未確認」と表示する。
export const FORECAST_TTL_MS = 60 * 60 * 1000;

// 行政区分としては存在するが府県予報ファイル自体が無く、別の office の
// ファイル内に区域として含まれるもの（気象庁の予報ページも同じ読み替え）。
const FORECAST_OFFICE_REDIRECTS = { "014030": "014100", "460040": "460100" };

export function forecastFetchOfficeCode(officeCode) {
  return FORECAST_OFFICE_REDIRECTS[officeCode] ?? officeCode;
}

// 気象庁天気コード → 天気文。コードは先頭の数字が「始まりの天気」
// （1=晴 2=曇 3=雨 4=雪）で、遷移（時々・後・一時雨か雪など）は
// 下2桁で決まる。週間予報はこのコードしか無いため、文言と記号の
// 両方をコードから引く。
export const JMA_WEATHER_LABELS = {
  100: "晴", 101: "晴時々曇", 102: "晴一時雨", 103: "晴時々雨",
  104: "晴一時雪", 105: "晴時々雪", 106: "晴一時雨か雪", 107: "晴時々雨か雪",
  108: "晴一時雨か雷雨", 110: "晴後時々曇", 111: "晴後曇", 112: "晴後一時雨",
  113: "晴後時々雨", 114: "晴後雨", 115: "晴後一時雪", 116: "晴後時々雪",
  117: "晴後雪", 118: "晴後雨か雪", 119: "晴後雨か雷雨", 120: "晴朝夕一時雨",
  121: "晴朝の内一時雨", 122: "晴夕方一時雨", 123: "晴山沿い雷雨",
  124: "晴山沿い雪", 125: "晴午後は雷雨", 126: "晴昼頃から雨",
  127: "晴夕方から雨", 128: "晴夜は雨", 130: "朝の内霧後晴",
  131: "晴明け方霧", 132: "晴朝夕曇", 140: "晴時々雨で雷を伴う",
  160: "晴一時雪か雨", 170: "晴時々雪か雨", 181: "晴後雪か雨",
  200: "曇", 201: "曇時々晴", 202: "曇一時雨", 203: "曇時々雨",
  204: "曇一時雪", 205: "曇時々雪", 206: "曇一時雨か雪", 207: "曇時々雨か雪",
  208: "曇一時雨か雷雨", 209: "霧", 210: "曇後時々晴", 211: "曇後晴",
  212: "曇後一時雨", 213: "曇後時々雨", 214: "曇後雨", 215: "曇後一時雪",
  216: "曇後時々雪", 217: "曇後雪", 218: "曇後雨か雪", 219: "曇後雨か雷雨",
  220: "曇朝夕一時雨", 221: "曇朝の内一時雨", 222: "曇夕方一時雨",
  223: "曇日中時々晴", 224: "曇昼頃から雨", 225: "曇夕方から雨",
  226: "曇夜は雨", 228: "曇昼頃から雪", 229: "曇夕方から雪",
  230: "曇夜は雪", 231: "曇海上海岸は霧か霧雨", 240: "曇時々雨で雷を伴う",
  250: "曇時々雪で雷を伴う", 260: "曇一時雪か雨", 270: "曇時々雪か雨",
  281: "曇後雪か雨",
  300: "雨", 301: "雨時々晴", 302: "雨時々止む", 303: "雨時々雪",
  304: "雨か雪", 306: "大雨", 308: "雨で暴風を伴う", 309: "雨一時雪",
  311: "雨後晴", 313: "雨後曇", 314: "雨後時々雪", 315: "雨後雪",
  316: "雨か雪後晴", 317: "雨か雪後曇", 320: "朝の内雨後晴",
  321: "朝の内雨後曇", 322: "雨朝晩一時雪", 323: "雨昼頃から晴",
  324: "雨夕方から晴", 325: "雨夜は晴", 326: "雨夕方から雪",
  327: "雨夜は雪", 328: "雨一時強く降る", 329: "雨一時みぞれ",
  340: "雪か雨", 350: "雨で雷を伴う", 361: "雪か雨後晴", 371: "雪か雨後曇",
  400: "雪", 401: "雪時々晴", 402: "雪時々止む", 403: "雪時々雨",
  405: "大雪", 406: "風雪強い", 407: "暴風雪", 409: "雪一時雨",
  411: "雪後晴", 413: "雪後曇", 414: "雪後雨", 420: "朝の内雪後晴",
  421: "朝の内雪後曇", 422: "雪昼頃から雨", 423: "雪夕方から雨",
  425: "雪一時強く降る", 426: "雪後みぞれ", 427: "雪一時みぞれ",
  450: "雪で雷を伴う",
};

export function jmaWeatherLabel(code) {
  return JMA_WEATHER_LABELS[String(code ?? "")] ?? null;
}

// 気象庁天気コード → 英語文言 [短縮, 忠実文]。アイコン用のWMOコード経由で
// 文言を作ると遷移が落ち、218「曇後雨か雪」が Freezing rain になるなど
// 元の予報の意味が変わるため、コード単位で1対1に訳す。短縮は表示用
// （後=→、時々=occasional、一時=brief）、忠実文は読み上げ用altに使う。
const JMA_WEATHER_LABELS_EN = {
  100: ["Sunny", "Sunny"],
  101: ["Sunny · occasional clouds", "Sunny, sometimes cloudy"],
  102: ["Sunny · brief rain", "Sunny, brief rain"],
  103: ["Sunny · occasional rain", "Sunny, sometimes rain"],
  104: ["Sunny · brief snow", "Sunny, brief snow"],
  105: ["Sunny · occasional snow", "Sunny, sometimes snow"],
  106: ["Sunny · brief rain or snow", "Sunny, brief rain or snow"],
  107: ["Sunny · occasional rain or snow", "Sunny, sometimes rain or snow"],
  108: ["Sunny · brief rain or thunderstorms", "Sunny, brief rain or thunderstorms"],
  110: ["Sunny → sometimes cloudy", "Sunny, later sometimes cloudy"],
  111: ["Sunny → cloudy", "Sunny, later cloudy"],
  112: ["Sunny → brief rain", "Sunny, later brief rain"],
  113: ["Sunny → occasional rain", "Sunny, later sometimes rain"],
  114: ["Sunny → rain", "Sunny, later rain"],
  115: ["Sunny → brief snow", "Sunny, later brief snow"],
  116: ["Sunny → occasional snow", "Sunny, later sometimes snow"],
  117: ["Sunny → snow", "Sunny, later snow"],
  118: ["Sunny → rain or snow", "Sunny, later rain or snow"],
  119: ["Sunny → rain or thunderstorms", "Sunny, later rain or thunderstorms"],
  120: ["Sunny · brief rain morning/evening", "Sunny, brief rain in the morning and evening"],
  121: ["Sunny · brief rain in the morning", "Sunny, brief rain in the morning"],
  122: ["Sunny · brief rain in the evening", "Sunny, brief rain in the evening"],
  123: ["Sunny · thunderstorms near mountains", "Sunny, thunderstorms along the mountains"],
  124: ["Sunny · snow near mountains", "Sunny, snow along the mountains"],
  125: ["Sunny · afternoon thunderstorms", "Sunny, thunderstorms in the afternoon"],
  126: ["Sunny → rain from midday", "Sunny, rain from around midday"],
  127: ["Sunny → rain from evening", "Sunny, rain from the evening"],
  128: ["Sunny → rain at night", "Sunny, rain at night"],
  130: ["Morning fog → sunny", "Fog in the morning, later sunny"],
  131: ["Sunny · fog at dawn", "Sunny, fog at dawn"],
  132: ["Sunny · morning/evening clouds", "Sunny, cloudy in the morning and evening"],
  140: ["Sunny · occasional rain with thunder", "Sunny, sometimes rain with thunder"],
  160: ["Sunny · brief snow or rain", "Sunny, brief snow or rain"],
  170: ["Sunny · occasional snow or rain", "Sunny, sometimes snow or rain"],
  181: ["Sunny → snow or rain", "Sunny, later snow or rain"],
  200: ["Cloudy", "Cloudy"],
  201: ["Cloudy · occasional sun", "Cloudy, sometimes sunny"],
  202: ["Cloudy · brief rain", "Cloudy, brief rain"],
  203: ["Cloudy · occasional rain", "Cloudy, sometimes rain"],
  204: ["Cloudy · brief snow", "Cloudy, brief snow"],
  205: ["Cloudy · occasional snow", "Cloudy, sometimes snow"],
  206: ["Cloudy · brief rain or snow", "Cloudy, brief rain or snow"],
  207: ["Cloudy · occasional rain or snow", "Cloudy, sometimes rain or snow"],
  208: ["Cloudy · brief rain or thunderstorms", "Cloudy, brief rain or thunderstorms"],
  209: ["Fog", "Fog"],
  210: ["Cloudy → sometimes sunny", "Cloudy, later sometimes sunny"],
  211: ["Cloudy → sunny", "Cloudy, later sunny"],
  212: ["Cloudy → brief rain", "Cloudy, later brief rain"],
  213: ["Cloudy → occasional rain", "Cloudy, later sometimes rain"],
  214: ["Cloudy → rain", "Cloudy, later rain"],
  215: ["Cloudy → brief snow", "Cloudy, later brief snow"],
  216: ["Cloudy → occasional snow", "Cloudy, later sometimes snow"],
  217: ["Cloudy → snow", "Cloudy, later snow"],
  218: ["Cloudy → rain or snow", "Cloudy, later rain or snow"],
  219: ["Cloudy → rain or thunderstorms", "Cloudy, later rain or thunderstorms"],
  220: ["Cloudy · brief rain morning/evening", "Cloudy, brief rain in the morning and evening"],
  221: ["Cloudy · brief rain in the morning", "Cloudy, brief rain in the morning"],
  222: ["Cloudy · brief rain in the evening", "Cloudy, brief rain in the evening"],
  223: ["Cloudy · occasional sun by day", "Cloudy, sometimes sunny during the day"],
  224: ["Cloudy → rain from midday", "Cloudy, rain from around midday"],
  225: ["Cloudy → rain from evening", "Cloudy, rain from the evening"],
  226: ["Cloudy → rain at night", "Cloudy, rain at night"],
  228: ["Cloudy → snow from midday", "Cloudy, snow from around midday"],
  229: ["Cloudy → snow from evening", "Cloudy, snow from the evening"],
  230: ["Cloudy → snow at night", "Cloudy, snow at night"],
  231: ["Cloudy · offshore/coastal fog or drizzle", "Cloudy, fog or drizzle offshore and along the coast"],
  240: ["Cloudy · occasional rain with thunder", "Cloudy, sometimes rain with thunder"],
  250: ["Cloudy · occasional snow with thunder", "Cloudy, sometimes snow with thunder"],
  260: ["Cloudy · brief snow or rain", "Cloudy, brief snow or rain"],
  270: ["Cloudy · occasional snow or rain", "Cloudy, sometimes snow or rain"],
  281: ["Cloudy → snow or rain", "Cloudy, later snow or rain"],
  300: ["Rain", "Rain"],
  301: ["Rain · occasional sun", "Rain, sometimes sunny"],
  302: ["Rain · sometimes stopping", "Rain, sometimes stopping"],
  303: ["Rain · occasional snow", "Rain, sometimes snow"],
  304: ["Rain or snow", "Rain or snow"],
  306: ["Heavy rain", "Heavy rain"],
  308: ["Rain · storm-force winds", "Rain with storm-force winds"],
  309: ["Rain · brief snow", "Rain, brief snow"],
  311: ["Rain → sunny", "Rain, later sunny"],
  313: ["Rain → cloudy", "Rain, later cloudy"],
  314: ["Rain → occasional snow", "Rain, later sometimes snow"],
  315: ["Rain → snow", "Rain, later snow"],
  316: ["Rain or snow → sunny", "Rain or snow, later sunny"],
  317: ["Rain or snow → cloudy", "Rain or snow, later cloudy"],
  320: ["Morning rain → sunny", "Rain in the morning, later sunny"],
  321: ["Morning rain → cloudy", "Rain in the morning, later cloudy"],
  322: ["Rain · brief snow morning/evening", "Rain, brief snow in the morning and evening"],
  323: ["Rain → sunny from midday", "Rain, sunny from around midday"],
  324: ["Rain → sunny from evening", "Rain, sunny from the evening"],
  325: ["Rain → sunny at night", "Rain, sunny at night"],
  326: ["Rain → snow from evening", "Rain, snow from the evening"],
  327: ["Rain → snow at night", "Rain, snow at night"],
  328: ["Rain · briefly heavy", "Rain, briefly falling heavily"],
  329: ["Rain · brief sleet", "Rain, brief sleet"],
  340: ["Snow or rain", "Snow or rain"],
  350: ["Rain with thunder", "Rain with thunder"],
  361: ["Snow or rain → sunny", "Snow or rain, later sunny"],
  371: ["Snow or rain → cloudy", "Snow or rain, later cloudy"],
  400: ["Snow", "Snow"],
  401: ["Snow · occasional sun", "Snow, sometimes sunny"],
  402: ["Snow · sometimes stopping", "Snow, sometimes stopping"],
  403: ["Snow · occasional rain", "Snow, sometimes rain"],
  405: ["Heavy snow", "Heavy snow"],
  406: ["Snow · strong winds", "Snow with strong winds"],
  407: ["Snowstorm", "Snowstorm"],
  409: ["Snow · brief rain", "Snow, brief rain"],
  411: ["Snow → sunny", "Snow, later sunny"],
  413: ["Snow → cloudy", "Snow, later cloudy"],
  414: ["Snow → rain", "Snow, later rain"],
  420: ["Morning snow → sunny", "Snow in the morning, later sunny"],
  421: ["Morning snow → cloudy", "Snow in the morning, later cloudy"],
  422: ["Snow → rain from midday", "Snow, rain from around midday"],
  423: ["Snow → rain from evening", "Snow, rain from the evening"],
  425: ["Snow · briefly heavy", "Snow, briefly falling heavily"],
  426: ["Snow → sleet", "Snow, later sleet"],
  427: ["Snow · brief sleet", "Snow, brief sleet"],
  450: ["Snow with thunder", "Snow with thunder"],
};

export function jmaWeatherLabelEn(code, full = false) {
  const entry = JMA_WEATHER_LABELS_EN[String(code ?? "")];
  return entry ? entry[full ? 1 : 0] : null;
}

// 気象庁天気コード → 天気記号用の WMO コード。先頭の数字だけで決めると
// 「曇後雨か雪」（218）や「曇時々晴」（201）まで全部くもりになるため、
// 遷移先の天気（雨・雪・晴れ間）で記号を選ぶ。雨か雪・雪か雨は
// みぞれ記号（66）、雷を伴うものは雷雨記号にする。
const JMA_ICON_THUNDER = new Set(["140", "240", "250", "350", "450"]);
const JMA_ICON_SLEET = new Set([
  "106", "107", "118", "160", "170", "181", "206", "207", "218",
  "260", "270", "281", "303", "304", "309", "314", "315", "316", "317",
  "322", "326", "327", "329", "340", "361", "371", "403", "409", "426", "427",
]);
const JMA_ICON_SNOW = new Set([
  "104", "105", "115", "116", "117", "204", "205", "215", "216", "217",
  "228", "229", "230",
]);
const JMA_ICON_RAIN = new Set([
  "102", "103", "108", "112", "113", "114", "119", "120", "121", "122",
  "125", "126", "127", "128", "202", "203", "208", "212", "213", "214",
  "219", "220", "221", "222", "224", "225", "226", "414", "422", "423",
]);
const JMA_ICON_PARTLY = new Set([
  "101", "110", "111", "132", "201", "210", "211", "223",
  "301", "311", "320", "323", "324", "325", "401", "411", "420",
]);

export function jmaWeatherIconCode(code) {
  const c = String(code ?? "");
  if (c === "209" || c === "231") return 45; // 霧
  if (JMA_ICON_THUNDER.has(c)) return 95;
  if (JMA_ICON_SLEET.has(c)) return 66;
  if (JMA_ICON_SNOW.has(c)) return 71;
  if (JMA_ICON_RAIN.has(c)) return 61;
  if (JMA_ICON_PARTLY.has(c)) return 2;
  if (c === "306" || c === "308") return 65;
  if (c === "405" || c === "407") return 75;
  if (c.startsWith("1")) return c === "100" ? 0 : 1;
  if (c.startsWith("3")) return 61;
  if (c.startsWith("4")) return 71;
  return 3;
}

// 地域時系列予報の天気は短い語のみ（「くもり」「雨」等）。荒天要素を優先する。
export function timeSeriesWeatherIconCode(text) {
  if (!text) return 3;
  if (text.includes("雷")) return 95;
  if (text.includes("雪") || text.includes("あられ") || text.includes("ひょう")) return 71;
  if (text.includes("雨")) return 61;
  if (text.includes("霧")) return 45;
  if (text.includes("曇") || text.includes("くもり")) return 3;
  if (text.includes("晴")) return 1;
  return 3;
}

function numOrNull(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// timeSeries の areas から対象区域を選ぶ。週間予報は短期より粗い区域で
// 発表されることがあるため、完全一致が無ければ区域が1つだけのとき、
// または先頭4桁が一致する区域が1つだけのときに限って代用する。
// 別区域の予報をその地点のものとして見せないため、それ以外は null。
function pickArea(series, code) {
  const areas = series?.areas ?? [];
  const exact = areas.find((a) => String(a.area?.code) === String(code));
  if (exact) return exact;
  if (areas.length === 1) return areas[0];
  const prefix = String(code).slice(0, 4);
  const near = areas.filter((a) => String(a.area?.code).startsWith(prefix));
  return near.length === 1 ? near[0] : null;
}

// 府県予報 JSON（[0]=短期 [1]=週間）を表示用に整える。
// 短期の気温は timeDefines の時刻で意味が決まる（00時=朝の最低、
// 09時=日中の最高）。ただし発表日当日の00時は既に過ぎた時刻で、
// 05時・11時発表では公式表示でも当日の最低は「-」になる。JSON には
// 当日00時の値として最高と同じ値が入っているため、最低として読むと
// 最低=最高になってしまう。最低は発表日より後の日の00時だけを採る。
// 週間予報は前日17時発表で、初日（05時・11時発表では当日、17時発表
// では明日）の降水確率・信頼度・気温が空。気象庁の週間表示と同じく、
// 短期予報がカバーする日（今日・明日・明後日）は天気・気温を短期の
// 新しい発表で上書きし、それ以降は週間の値をそのまま使う。週間気温の
// 観測点は県代表1地点のみのことが多く、短期の区域対応観測点の方が
// 地点に合う（上書きした日は tempFromShort で分かるようにする）。
export function normalizeForecast(json, class10Code, amedasCode) {
  if (!Array.isArray(json) || json.length === 0) return null;
  const [shortTerm, weekly] = json;
  const reportDate = (shortTerm?.reportDatetime ?? "").slice(0, 10);

  const weeklyWeather = pickArea(weekly?.timeSeries?.[0], class10Code);
  const weeklyTemp = pickArea(weekly?.timeSeries?.[1], amedasCode);
  const weeklyDays = (weekly?.timeSeries?.[0]?.timeDefines ?? []).map((dateTime, i) => ({
    date: dateTime.slice(0, 10),
    dateTime,
    weatherCode: weeklyWeather?.weatherCodes?.[i] || null,
    weather: jmaWeatherLabel(weeklyWeather?.weatherCodes?.[i]),
    pop: numOrNull(weeklyWeather?.pops?.[i]),
    reliability: weeklyWeather?.reliabilities?.[i] || null,
    tempMin: numOrNull(weeklyTemp?.tempsMin?.[i]),
    tempMax: numOrNull(weeklyTemp?.tempsMax?.[i]),
  }));
  const weeklyByDate = new Map(weeklyDays.map((day) => [day.date, day]));

  // 6時間降水確率（地域時系列予報への重ね合わせにも使う）
  const popSeries = shortTerm?.timeSeries?.[1];
  const popArea = pickArea(popSeries, class10Code);
  const pops6h = (popSeries?.timeDefines ?? []).map((dateTime, i) => ({
    dateTime,
    pop: numOrNull(popArea?.pops?.[i]),
  }));

  const shortTempSeries = shortTerm?.timeSeries?.[2];
  const shortTempArea = pickArea(shortTempSeries, amedasCode);
  const shortTemps = new Map();
  (shortTempSeries?.timeDefines ?? []).forEach((dateTime, i) => {
    const value = numOrNull(shortTempArea?.temps?.[i]);
    if (value == null) return;
    const date = dateTime.slice(0, 10);
    const entry = shortTemps.get(date) ?? {};
    if (dateTime.slice(11, 13) === "00") {
      // 発表日当日の00時は過ぎた時刻のダミー値（最高の複製）なので捨てる
      if (reportDate && date > reportDate) entry.tempMin = value;
    } else if (!reportDate || date >= reportDate) {
      entry.tempMax = value;
    }
    if (entry.tempMin != null || entry.tempMax != null) shortTemps.set(date, entry);
  });

  const weatherSeries = shortTerm?.timeSeries?.[0];
  const weatherArea = pickArea(weatherSeries, class10Code);
  if (!weatherArea && weeklyDays.length === 0) return null;
  const shortDays = (weatherArea ? weatherSeries?.timeDefines ?? [] : []).map((dateTime, i) => {
    const date = dateTime.slice(0, 10);
    const temps = shortTemps.get(date) ?? {};
    const weeklyDay = weeklyByDate.get(date);
    return {
      date,
      dateTime,
      weatherCode: weatherArea?.weatherCodes?.[i] || null,
      weather: (weatherArea?.weathers?.[i] ?? "").replace(/　/g, " ").trim() || null,
      wind: (weatherArea?.winds?.[i] ?? "").replace(/　/g, " ").trim() || null,
      wave: (weatherArea?.waves?.[i] ?? "").replace(/　/g, " ").trim() || null,
      pops: pops6h.filter((slot) => slot.dateTime.slice(0, 10) === date),
      // 当日の最低は短期に無いのが仕様。週間の古い値で埋めず「—」にする
      tempMin: temps.tempMin ?? (date === reportDate ? null : weeklyDay?.tempMin ?? null),
      tempMax: temps.tempMax ?? weeklyDay?.tempMax ?? null,
    };
  });

  // 週間表示のうち短期がカバーする日は、天気・気温を短期発表で上書きする
  // （週間は前日17時発表のため、今日・明日の天気や気温が古いまま残る）。
  const shortByDate = new Map(shortDays.map((day) => [day.date, day]));
  for (const day of weeklyDays) {
    const short = shortByDate.get(day.date);
    if (!short) continue;
    if (short.weatherCode) {
      day.weatherCode = short.weatherCode;
      day.weather = short.weather ?? jmaWeatherLabel(short.weatherCode);
    }
    if (day.pop == null) {
      const pops = short.pops.map((slot) => slot.pop).filter((pop) => pop != null);
      if (pops.length) day.pop = Math.max(...pops);
    }
    const temps = shortTemps.get(day.date);
    if (temps?.tempMin != null || temps?.tempMax != null || day.date === reportDate) {
      day.tempMin = temps?.tempMin ?? null;
      day.tempMax = temps?.tempMax ?? day.tempMax;
      day.tempFromShort = true;
    }
  }

  return {
    publishingOffice: shortTerm?.publishingOffice ?? weekly?.publishingOffice ?? null,
    reportDatetime: shortTerm?.reportDatetime ?? weekly?.reportDatetime ?? null,
    weeklyReportDatetime: weekly?.reportDatetime ?? null,
    areaName: weatherArea?.area?.name ?? weeklyWeather?.area?.name ?? null,
    tempStationName: shortTempArea?.area?.name ?? weeklyTemp?.area?.name ?? null,
    shortDays,
    pops6h,
    weeklyDays,
  };
}

// 地域時系列予報（VPFD、3時間ごと）。天気・風は区域単位、気温は代表地点。
// 降水確率はこのデータに無いため、府県予報の6時間降水確率を時刻で重ねる。
export function normalizeTimeSeries(json, pops6h = []) {
  const area = json?.areaTimeSeries;
  if (!area?.timeDefines?.length) return null;
  const tempByTime = new Map();
  const point = json?.pointTimeSeries;
  (point?.timeDefines ?? []).forEach((td, i) => {
    tempByTime.set(td.dateTime, numOrNull(point.temperature?.[i]));
  });
  const entries = area.timeDefines.map((td, i) => {
    const start = Date.parse(td.dateTime);
    const covering = pops6h.find((slot) => {
      const slotStart = Date.parse(slot.dateTime);
      return Number.isFinite(start) && slotStart <= start && start < slotStart + 6 * 60 * 60 * 1000;
    });
    const wind = area.wind?.[i] ?? null;
    return {
      dateTime: td.dateTime,
      weather: area.weather?.[i] || null,
      temp: tempByTime.get(td.dateTime) ?? null,
      pop: covering?.pop ?? null,
      windDirection: wind?.direction || null,
      windSpeed: numOrNull(wind?.speed),
    };
  });
  return {
    publishingOffice: json.publishingOffice ?? null,
    reportDatetime: json.reportDateTime ?? null,
    pointNameJa: point?.pointNameJP ?? null,
    pointNameEn: point?.pointNameEN ?? null,
    entries,
  };
}

// 市区町村コード → class10・office（area.json 階層）。辿れなければ null。
export function forecastAreaFromCityCode(hierarchy, cityCode) {
  const class20 = hierarchy?.class20s?.[cityCode];
  const class15 = class20 && hierarchy?.class15s?.[class20.parent];
  const class10Code = class15?.parent;
  const class10 = class10Code && hierarchy?.class10s?.[class10Code];
  const officeCode = class10?.parent;
  if (!officeCode || !hierarchy?.offices?.[officeCode]) return null;
  return {
    officeCode,
    class10Code,
    areaNameJa: class10.name ?? null,
    areaNameEn: class10.enName ?? class10.name ?? null,
  };
}

let forecastAreaCache = null;

async function loadForecastArea(signal) {
  if (!forecastAreaCache) {
    const r = await fetch("https://www.jma.go.jp/bosai/forecast/const/forecast_area.json", { signal });
    if (!r.ok) throw new Error(`forecast area ${r.status}`);
    forecastAreaCache = await r.json();
  }
  return forecastAreaCache;
}

// 区域（class10）に対応する気温観測所を、対応表の中で最寄りのものから選ぶ。
// 市区町村が特定できない場合は office 内の全観測所から最寄りを探し、
// その観測所の区域を地点の区域とみなす（遠すぎる場合は区域不明）。
async function resolveForecastTarget(location, office, city, signal) {
  const [forecastArea, table] = await Promise.all([loadForecastArea(signal), loadAmedasTable(signal)]);
  const stationPos = (code) => {
    const station = table[code];
    if (!station?.lat || !station?.lon) return null;
    return {
      code: String(code),
      nameJa: station.kjName ?? "",
      latitude: station.lat[0] + station.lat[1] / 60,
      longitude: station.lon[0] + station.lon[1] / 60,
    };
  };
  const nearest = (codes) => {
    let best = null;
    let bestDist = Infinity;
    for (const code of codes) {
      const pos = stationPos(code);
      if (!pos) continue;
      const d = (pos.latitude - location.latitude) ** 2 + (pos.longitude - location.longitude) ** 2;
      if (d < bestDist) {
        bestDist = d;
        best = { ...pos, dist2: d };
      }
    }
    return best;
  };

  if (city) {
    const hierarchy = await loadAreaHierarchy(signal);
    const resolved = forecastAreaFromCityCode(hierarchy, city.code);
    if (resolved) {
      const entry = (forecastArea[resolved.officeCode] ?? []).find((e) => String(e.class10) === String(resolved.class10Code));
      const station = entry ? nearest(entry.amedas ?? []) : null;
      if (station) return { ...resolved, amedasCode: station.code, stationNameJa: station.nameJa, exact: true };
    }
  }

  // フォールバック: 官署（市区町村が別県ならその県の官署）内の最寄り観測所。
  const fallbackOffice = city && !city.code.startsWith(office.code.slice(0, 2))
    ? (nearestOfficeInPref(city.code.slice(0, 2), location) ?? office)
    : office;
  const entries = forecastArea[fallbackOffice.code] ?? [];
  const stationToClass10 = new Map();
  for (const entry of entries) {
    for (const code of entry.amedas ?? []) stationToClass10.set(String(code), String(entry.class10));
  }
  const station = nearest([...stationToClass10.keys()]);
  // 約1.5度（160km前後）より遠い観測所しか無ければ、区域を特定できたとは言えない。
  if (!station || station.dist2 > 2.25) return null;
  const hierarchy = areaHierarchyCache;
  const class10 = hierarchy?.class10s?.[stationToClass10.get(station.code)];
  return {
    officeCode: fallbackOffice.code,
    class10Code: stationToClass10.get(station.code),
    areaNameJa: class10?.name ?? null,
    areaNameEn: class10?.enName ?? class10?.name ?? null,
    amedasCode: station.code,
    stationNameJa: station.nameJa,
    exact: false,
  };
}

const forecastCache = new Map();

export async function fetchOfficialForecast(location, { signal } = {}) {
  const office = officeForLocation(location);
  if (!office) return null; // 日本の地点でない・区域不明
  const city = await resolveCity(location, office, signal);
  const target = await resolveForecastTarget(location, office, city, signal);
  if (!target) return null;
  const fetchOffice = forecastFetchOfficeCode(target.officeCode);
  const cacheKey = `${fetchOffice}:${target.class10Code}:${target.amedasCode}`;
  const cached = forecastCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < FORECAST_TTL_MS) {
    return { ...cached.value, office, city, target, stale: false };
  }
  try {
    const response = await fetch(`https://www.jma.go.jp/bosai/forecast/data/forecast/${fetchOffice}.json`, { signal });
    if (!response.ok) throw new Error(`forecast ${response.status}`);
    const forecast = normalizeForecast(await response.json(), target.class10Code, target.amedasCode);
    if (!forecast) throw new Error("forecast parse failed");
    // 時系列予報の失敗は府県・週間予報の表示を妨げない（その部分だけ未確認）。
    let timeSeries = null;
    let timeSeriesFailed = false;
    try {
      const tsResponse = await fetch(`https://www.jma.go.jp/bosai/jmatile/data/wdist/VPFD/${target.class10Code}.json`, { signal });
      if (!tsResponse.ok) throw new Error(`vpfd ${tsResponse.status}`);
      timeSeries = normalizeTimeSeries(await tsResponse.json(), forecast.pops6h);
      if (!timeSeries) timeSeriesFailed = true;
    } catch {
      timeSeriesFailed = true;
    }
    const value = { ...forecast, timeSeries, timeSeriesFailed, fetchedAt: Date.now() };
    forecastCache.set(cacheKey, { fetchedAt: value.fetchedAt, value });
    return { ...value, office, city, target, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, office, city, target, stale: true };
    throw error;
  }
}
