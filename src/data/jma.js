// 気象庁 bosai の警報・注意報とアメダス（ホーム用）。
// bosai の JSON は画面表示用データで公式APIではない（DATA_SOURCES.md）。
// 取得失敗時は呼び出し側で「未確認」と表示し、正常に見せない。

export const WARNING_TTL_MS = 5 * 60 * 1000;
export const AMEDAS_TTL_MS = 10 * 60 * 1000;

// 警報・注意報コード（気象庁）。level: 3=特別警報 2=警報 1=注意報
export const WARNING_CODES = {
  "02": { ja: "暴風雪警報", en: "Blizzard warning", level: 2 },
  "03": { ja: "大雨警報", en: "Heavy rain warning", level: 2 },
  "04": { ja: "洪水警報", en: "Flood warning", level: 2 },
  "05": { ja: "暴風警報", en: "Storm warning", level: 2 },
  "06": { ja: "大雪警報", en: "Heavy snow warning", level: 2 },
  "07": { ja: "波浪警報", en: "High wave warning", level: 2 },
  "08": { ja: "高潮警報", en: "Storm surge warning", level: 2 },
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
  "32": { ja: "暴風雪特別警報", en: "Blizzard emergency warning", level: 3 },
  "33": { ja: "大雨特別警報", en: "Heavy rain emergency warning", level: 3 },
  "35": { ja: "暴風特別警報", en: "Storm emergency warning", level: 3 },
  "36": { ja: "大雪特別警報", en: "Heavy snow emergency warning", level: 3 },
  "37": { ja: "波浪特別警報", en: "High wave emergency warning", level: 3 },
  "38": { ja: "高潮特別警報", en: "Storm surge emergency warning", level: 3 },
};

// 都道府県（北海道・鹿児島・沖縄は管区が複数）→ 気象台コードと代表座標。
// 地点の admin1（都道府県名）が合えばそれを、無ければ最寄りの代表座標で選ぶ。
export const OFFICES = [
  ["北海道", "Hokkaido", "011000", 45.4, 141.9], ["北海道", "Hokkaido", "012000", 43.9, 142.4],
  ["北海道", "Hokkaido", "013000", 44.0, 143.9], ["北海道", "Hokkaido", "014100", 43.2, 144.9],
  ["北海道", "Hokkaido", "014300", 42.9, 143.2], ["北海道", "Hokkaido", "015000", 42.4, 141.4],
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

export function officeForLocation(location) {
  const admin1 = (location.admin1 ?? "").trim();
  const named = OFFICES.filter(([ja, en]) => admin1 && (admin1 === ja || admin1.toLowerCase() === en.toLowerCase()));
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

// areaTypes[0]（一次細分区域）の発表中（解除・なし以外）を集約する。
export function normalizeWarnings(data) {
  const areas = data?.areaTypes?.[0]?.areas ?? [];
  const byCode = new Map();
  for (const area of areas) {
    for (const warning of area.warnings ?? []) {
      if (!warning.code || warning.status === "解除") continue;
      const info = WARNING_CODES[warning.code];
      if (!info) continue;
      byCode.set(warning.code, { code: warning.code, ...info });
    }
  }
  return {
    reportDatetime: data?.reportDatetime ?? null,
    headline: data?.headlineText ?? "",
    warnings: [...byCode.values()].sort((a, b) => b.level - a.level || a.code.localeCompare(b.code)),
  };
}

const warningCache = new Map();

export async function fetchWarnings(location, { signal } = {}) {
  const office = officeForLocation(location);
  if (!office) return null;
  const cached = warningCache.get(office.code);
  if (cached && Date.now() - cached.fetchedAt < WARNING_TTL_MS) {
    return { ...cached.value, office, stale: false };
  }
  try {
    const response = await fetch(`https://www.jma.go.jp/bosai/warning/data/warning/${office.code}.json`, { signal });
    if (!response.ok) throw new Error(`warning ${response.status}`);
    const value = { ...normalizeWarnings(await response.json()), fetchedAt: Date.now() };
    warningCache.set(office.code, { fetchedAt: value.fetchedAt, value });
    return { ...value, office, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, office, stale: true };
    throw error;
  }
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
      const value = (key) => (Array.isArray(obs[key]) && typeof obs[key][0] === "number" ? obs[key][0] : null);
      stations.push({
        nameJa: station.kjName ?? "",
        nameEn: station.enName ?? station.kjName ?? "",
        latitude: station.lat[0] + station.lat[1] / 60,
        longitude: station.lon[0] + station.lon[1] / 60,
        temp: value("temp"),
        precipitation1h: value("precipitation1h"),
        wind: value("wind"),
      });
    }
    amedasCache = { fetchedAt: Date.now(), time: latestText.trim(), stations };
  }
  const nearest = nearestStation(amedasCache.stations, location);
  return nearest ? { ...nearest, time: amedasCache.time, fetchedAt: amedasCache.fetchedAt } : null;
}

// 地図の警報表示用: 全気象台の最大レベルを代表座標つきで返す。
// 都道府県ポリゴンには属性が無いため、面塗りの代わりに代表点の円で示す。
export async function fetchAllWarningLevels({ signal } = {}) {
  const results = await Promise.all(OFFICES.map(async ([nameJa, nameEn, code, lat, lon]) => {
    try {
      const response = await fetch(`https://www.jma.go.jp/bosai/warning/data/warning/${code}.json`, { signal });
      if (!response.ok) return null;
      const { warnings } = normalizeWarnings(await response.json());
      const level = warnings.reduce((max, w) => Math.max(max, w.level), 0);
      return level > 0 ? { nameJa, nameEn, code, latitude: lat, longitude: lon, level } : null;
    } catch {
      return null;
    }
  }));
  const found = results.filter(Boolean);
  if (found.length === 0) {
    // 全滅と「発表なし」を区別するため、1件も取れなければ例外にする
    const probe = await fetch(`https://www.jma.go.jp/bosai/warning/data/warning/${OFFICES[0][2]}.json`, { signal });
    if (!probe.ok) throw new Error(`warning ${probe.status}`);
  }
  return found;
}
