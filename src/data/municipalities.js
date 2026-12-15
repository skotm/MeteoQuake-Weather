// 市区町村辞書と五十音分類。地点登録を検索APIに頼らず国内で完結させるため、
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

// 五十音の行・段。行（あかさたなはまやらわ）→段（例: あいうえお）→一覧の
// 2段階の絞り込みに使う。
export const KANA_ROWS = [
  { key: "あ", columns: ["あ", "い", "う", "え", "お"] },
  { key: "か", columns: ["か", "き", "く", "け", "こ"] },
  { key: "さ", columns: ["さ", "し", "す", "せ", "そ"] },
  { key: "た", columns: ["た", "ち", "つ", "て", "と"] },
  { key: "な", columns: ["な", "に", "ぬ", "ね", "の"] },
  { key: "は", columns: ["は", "ひ", "ふ", "へ", "ほ"] },
  { key: "ま", columns: ["ま", "み", "む", "め", "も"] },
  { key: "や", columns: ["や", "ゆ", "よ"] },
  { key: "ら", columns: ["ら", "り", "る", "れ", "ろ"] },
  { key: "わ", columns: ["わ", "を", "ん"] },
];

// 濁音・半濁音・拗音・促音・小書き文字は、五十音表での分類上の基本の文字に
// 正規化する（例: 「が」は「か」行「か」段）。
const KANA_BASE_MAP = {
  "が": "か", "ぎ": "き", "ぐ": "く", "げ": "け", "ご": "こ",
  "ざ": "さ", "じ": "し", "ず": "す", "ぜ": "せ", "ぞ": "そ",
  "だ": "た", "ぢ": "ち", "づ": "つ", "で": "て", "ど": "と",
  "ば": "は", "び": "ひ", "ぶ": "ふ", "べ": "へ", "ぼ": "ほ",
  "ぱ": "は", "ぴ": "ひ", "ぷ": "ふ", "ぺ": "へ", "ぽ": "ほ",
  "ゃ": "や", "ゅ": "ゆ", "ょ": "よ", "っ": "つ",
  "ぁ": "あ", "ぃ": "い", "ぅ": "う", "ぇ": "え", "ぉ": "お",
};

const KANA_CHAR_TO_ROWCOL = (() => {
  const map = {};
  for (const row of KANA_ROWS) {
    for (const col of row.columns) map[col] = { rowKey: row.key, colChar: col };
  }
  return map;
})();

export function classifyKanaChar(ch) {
  if (!ch) return null;
  const base = KANA_BASE_MAP[ch] || ch;
  return KANA_CHAR_TO_ROWCOL[base] || null;
}

// 市区町村一覧を行→段→（読み昇順の配列）の入れ子オブジェクトに分類する。
export function groupMunicipalitiesByKana(municipalities) {
  const grouped = {};
  for (const municipality of municipalities ?? []) {
    const cls = classifyKanaChar((municipality.kana || "")[0]);
    if (!cls) continue;
    grouped[cls.rowKey] = grouped[cls.rowKey] || {};
    grouped[cls.rowKey][cls.colChar] = grouped[cls.rowKey][cls.colChar] || [];
    grouped[cls.rowKey][cls.colChar].push(municipality);
  }
  for (const rowKey in grouped) {
    for (const colChar in grouped[rowKey]) {
      grouped[rowKey][colChar].sort((a, b) => a.kana.localeCompare(b.kana, "ja"));
    }
  }
  return grouped;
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

// ピッカーを開いたときだけ取得し、以後は保持する。失敗時は次回開いたときに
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

// 選んだ市区町村を登録地点の形にする。市区町村コードを保存するので、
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
