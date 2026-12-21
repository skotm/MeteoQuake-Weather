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
  return searchMunicipalities(await loadMunicipalities(), query, locale);
}
