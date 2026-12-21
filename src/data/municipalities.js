// 市区町村辞書。郵便番号の照合と警報区域の特定に使うため、
// 警報発表区域（市区町村単位）の名称・読み・代表座標を同梱JSONから遅延取得する。
// 名称は気象庁 area.json の class20s、読みと代表座標（区域ポリゴン最大リングの
// 頂点平均）は警報区域境界データから生成した（DATA_SOURCES.md）。
import { OFFICES } from "./jma.js";

// 都道府県コード（市区町村コードの先頭2桁）順。官署表から重複を除いて作る。
export const PREFECTURES = (() => {
  const byCode = new Map();
  for (const [nameJa, nameEn, officeCode] of OFFICES) {
    const code = officeCode.slice(0, 2);
    if (!byCode.has(code)) byCode.set(code, { code, nameJa, nameEn });
  }
  return [...byCode.values()].sort((a, b) => a.code.localeCompare(b.code));
})();

export function prefectureByCode(code) {
  return PREFECTURES.find((pref) => pref.code === code) ?? null;
}

export function municipalitiesInPrefecture(municipalities, prefCode) {
  return (municipalities ?? []).filter((m) => m.code.startsWith(prefCode));
}

// 同梱JSONの行 [コード, 名称, 読み, 緯度, 経度] を検証してオブジェクト化する。
export function parseMunicipalities(rows) {
  if (!Array.isArray(rows)) return [];
  const result = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const [code, name, kana, latitude, longitude] = row;
    if (typeof code !== "string" || !/^\d{7}$/.test(code)) continue;
    if (typeof name !== "string" || !name) continue;
    if (typeof kana !== "string" || !kana) continue;
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) continue;
    if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) continue;
    result.push({ code, name, kana, latitude, longitude });
  }
  return result;
}

let municipalitiesPromise = null;

// 必要になったときだけ取得し、以後は保持する。失敗時は次回に
// 再試行できるよう、失敗したPromiseは保持しない。
export function loadMunicipalities() {
  if (!municipalitiesPromise) {
    const base = import.meta.env?.BASE_URL ?? "/";
    municipalitiesPromise = fetch(`${base}municipalities.json`)
      .then((response) => {
        if (!response.ok) throw new Error(`municipalities ${response.status}`);
        return response.json();
      })
      .then((rows) => {
        const list = parseMunicipalities(rows);
        if (list.length === 0) throw new Error("municipalities empty");
        return list;
      })
      .catch((error) => {
        municipalitiesPromise = null;
        throw error;
      });
  }
  return municipalitiesPromise;
}

// 市区町村を登録地点の形にする。市区町村コードを保存するので、
// 警報の区域特定は名前照合なしで正確に行える。
export function municipalityToLocation(municipality, prefecture, locale) {
  const ja = locale !== "en";
  return {
    id: `city:${municipality.code}`,
    name: municipality.name,
    admin1: prefecture ? (ja ? prefecture.nameJa : prefecture.nameEn) : "",
    country: ja ? "日本" : "Japan",
    latitude: municipality.latitude,
    longitude: municipality.longitude,
    timezone: "Asia/Tokyo",
    nameLocale: "ja",
    cityCode: municipality.code,
    cityNameJa: municipality.name,
  };
}

// 地名検索の辞書側。Open-Meteo Geocoding は「大阪」「東京」のような
// 接尾辞なしの日本語名で結果を返さないことがあるため、同梱辞書の
// 名称・読みでも引けるようにする（市区町村コード付きで登録できる）。
function normalizeKana(text) {
  return String(text ?? "")
    .trim()
    .replace(/\s+/g, "")
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

export function searchMunicipalities(municipalities, query, locale, limit = 8) {
  const q = normalizeKana(query);
  if (!q) return [];
  // 名称の前方一致 > 読みの前方一致 > 部分一致。読みの前方一致は
  // 1文字検索で大量に当たるため、名称一致を必ず先に出す。
  const buckets = [[], [], []];
  for (const municipality of municipalities ?? []) {
    const name = normalizeKana(municipality.name);
    const kana = normalizeKana(municipality.kana);
    if (name.startsWith(q)) buckets[0].push(municipality);
    else if (kana.startsWith(q)) buckets[1].push(municipality);
    else if (name.includes(q) || kana.includes(q)) buckets[2].push(municipality);
  }
  // 短い名前（完全一致に近いもの）を先に出す。
  const byLength = (a, b) => a.name.length - b.name.length;
  return buckets.flatMap((bucket) => bucket.sort(byLength))
    .slice(0, limit)
    .map((municipality) =>
      municipalityToLocation(municipality, prefectureByCode(municipality.code.slice(0, 2)), locale));
}

export async function searchLocalPlaces(query, locale) {
  const [municipalities, wards] = await Promise.all([
    loadMunicipalities(),
    loadWards().catch(() => []),
  ]);
  const q = normalizeKana(query);
  const scoreOf = (place) => {
    const name = normalizeKana(place.name);
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    return 2;
  };
  const merged = [];
  for (const place of [
    ...searchMunicipalities(municipalities, query, locale),
    ...searchWards(wards, query, locale),
  ]) {
    if (!merged.some((item) => item.id === place.id)) merged.push(place);
  }
  // 市全体（短い名前）を区より先に出し、完全一致を最優先する。
  return merged
    .sort((a, b) => scoreOf(a) - scoreOf(b) || a.name.length - b.name.length)
    .slice(0, 8);
}

// 政令指定都市の区辞書（public/wards.json、171区）。警報区域は市全体
// （分割区域の市は該当区域、神戸・広島は区自体）のコードを持たせる。
// 名称・代表座標は国土数値情報（行政区域）、読みは総務省コード表から
// 生成した加工データ（DATA_SOURCES.md）。
let wardsPromise = null;

export function parseWards(rows) {
  if (!Array.isArray(rows)) return [];
  const result = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const [code, pref, city, ward, kana, latitude, longitude, areaCode] = row;
    if (typeof code !== "string" || !/^\d{5}$/.test(code)) continue;
    if (!pref || !city || !ward || typeof kana !== "string") continue;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    if (typeof areaCode !== "string" || !/^\d{7}$/.test(areaCode)) continue;
    result.push({ code, pref, city, ward, kana, latitude, longitude, areaCode });
  }
  return result;
}

export function loadWards() {
  if (!wardsPromise) {
    const base = import.meta.env?.BASE_URL ?? "/";
    wardsPromise = fetch(`${base}wards.json`)
      .then((response) => {
        if (!response.ok) throw new Error(`wards ${response.status}`);
        return response.json();
      })
      .then((rows) => {
        const list = parseWards(rows);
        if (list.length === 0) throw new Error("wards empty");
        return list;
      })
      .catch((error) => {
        wardsPromise = null;
        throw error;
      });
  }
  return wardsPromise;
}

export function wardToLocation(ward, locale) {
  const ja = locale !== "en";
  const prefecture = prefectureByCode(ward.code.slice(0, 2));
  return {
    id: `ward:${ward.code}`,
    name: `${ward.city}${ward.ward}`,
    admin1: prefecture ? (ja ? prefecture.nameJa : prefecture.nameEn) : ward.pref,
    country: ja ? "日本" : "Japan",
    latitude: ward.latitude,
    longitude: ward.longitude,
    timezone: "Asia/Tokyo",
    nameLocale: "ja",
    cityCode: ward.areaCode,
    cityNameJa: `${ward.city}${ward.ward}`,
    wardCode: ward.code,
  };
}

// 区の検索。市名＋区名・区名だけ・読みのいずれでも引ける。
export function searchWards(wards, query, locale, limit = 8) {
  const q = normalizeKana(query);
  if (!q) return [];
  const scored = [];
  for (const ward of wards ?? []) {
    const full = normalizeKana(`${ward.city}${ward.ward}`);
    const wardName = normalizeKana(ward.ward);
    const kana = normalizeKana(ward.kana);
    let score = null;
    if (full === q || wardName === q) score = 0;
    else if (full.startsWith(q) || wardName.startsWith(q) || kana.startsWith(q)) score = 1;
    else if (full.includes(q) || kana.includes(q)) score = 2;
    if (score != null) scored.push({ ward, score });
  }
  return scored
    .sort((a, b) => a.score - b.score
      || `${a.ward.city}${a.ward.ward}`.length - `${b.ward.city}${b.ward.ward}`.length)
    .slice(0, limit)
    .map(({ ward }) => wardToLocation(ward, locale));
}

export function findWard(wards, prefCode, municipalityName) {
  return (wards ?? []).find((ward) =>
    ward.code.startsWith(prefCode) && `${ward.city}${ward.ward}` === municipalityName) ?? null;
}
