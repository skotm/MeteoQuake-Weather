// 郵便番号検索。zipcloud API（出典・条件は DATA_SOURCES.md）で
// 都道府県・市区町村まで引き、同梱の市区町村辞書と照合して
// 代表座標＋市区町村コードで登録する。町域は保存も表示もしない。
import {
  findWard, loadMunicipalities, loadWards, municipalitiesInPrefecture,
  municipalityToLocation, prefectureByCode, wardToLocation,
} from "./municipalities.js";

// 7桁数字（ハイフン・空白・全角可）なら郵便番号として正規化する。
export function parsePostalCode(query) {
  if (typeof query !== "string") return null;
  const normalized = query
    .trim()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s\-‐-―ー]/g, "");
  return /^\d{7}$/.test(normalized) ? normalized : null;
}

// 入力途中も含め郵便番号らしい入力か（地名検索へ回さない判定）。
export function looksLikePostalCode(query) {
  if (typeof query !== "string") return false;
  const normalized = query
    .trim()
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s\-‐-―ー]/g, "");
  return /^\d{3,7}$/.test(normalized);
}

// zipcloud 応答から都道府県・市区町村だけを取り出す（町域は捨てる）。
// 同じ市区町村の複数結果は1件にまとめる。
export function parsePostalResults(data) {
  if (!data || data.status !== 200 || !Array.isArray(data.results)) return [];
  const seen = new Set();
  const results = [];
  for (const item of data.results) {
    const prefecture = typeof item?.address1 === "string" ? item.address1 : "";
    const municipality = typeof item?.address2 === "string" ? item.address2 : "";
    const prefCode = String(item?.prefcode ?? "").padStart(2, "0");
    if (!prefecture || !municipality || !/^\d{2}$/.test(prefCode)) continue;
    const key = `${prefCode}:${municipality}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ prefCode, prefecture, municipality });
  }
  return results;
}

export async function searchPostalCode(code, signal, fetchImpl = fetch) {
  const url = new URL("https://zipcloud.ibsnet.co.jp/api/search");
  url.searchParams.set("zipcode", code);
  const response = await fetchImpl(url, { signal });
  if (!response.ok) throw new Error(`postal ${response.status}`);
  return parsePostalResults(await response.json());
}

// 辞書（気象庁の警報発表区域）との照合。区域名は市区町村名と
// 一致しない場合があるため、段階的に候補を広げる:
// 1. 完全一致（千代田区、神戸市中央区など）
// 2. 郡名を除いた一致（足柄下郡箱根町 → 箱根町）
// 3. 政令指定都市の区 → 市名で一致（札幌市中央区 → 札幌市）
// 4. 前方一致の分割区域を候補として返す
//    （横浜市中区 → 横浜市北部／南部、栗原市 → 栗原市東部／西部）
// 候補が複数なら呼び出し側で一覧表示して選ばせる。
export function matchPostalMunicipalities(municipalities, result) {
  if (!result) return [];
  const inPrefecture = municipalitiesInPrefecture(municipalities ?? [], result.prefCode);
  const name = result.municipality;
  const exact = inPrefecture.filter((m) => m.name === name);
  if (exact.length > 0) return exact;

  const withoutCounty = name.replace(/^.+郡(?=.+[町村]$)/, "");
  if (withoutCounty !== name) {
    const matched = inPrefecture.filter((m) => m.name === withoutCounty);
    if (matched.length > 0) return matched;
    const prefixed = inPrefecture.filter((m) => m.name.startsWith(withoutCounty));
    if (prefixed.length > 0) return prefixed;
  }

  const cityWard = name.match(/^(.+市).+区$/);
  const base = cityWard ? cityWard[1] : name;
  const cityExact = inPrefecture.filter((m) => m.name === base);
  if (cityExact.length > 0) return cityExact;
  return inPrefecture.filter((m) => m.name.startsWith(base));
}

// 郵便番号 → 登録地点の候補一覧。照合できないものは含めない。
export async function resolvePostalCode(code, locale, signal) {
  const [results, municipalities, wards] = await Promise.all([
    searchPostalCode(code, signal),
    loadMunicipalities(),
    loadWards().catch(() => []),
  ]);
  const locations = [];
  const seen = new Set();
  for (const result of results) {
    // 政令市の区は区として登録できるようにする（警報は市の区域で判定）。
    const ward = findWard(wards, result.prefCode, result.municipality);
    if (ward) {
      if (!seen.has(ward.code)) {
        seen.add(ward.code);
        locations.push(wardToLocation(ward, locale));
      }
      continue;
    }
    for (const municipality of matchPostalMunicipalities(municipalities, result)) {
      if (seen.has(municipality.code)) continue;
      seen.add(municipality.code);
      locations.push(
        municipalityToLocation(municipality, prefectureByCode(result.prefCode), locale),
      );
    }
  }
  return locations;
}
