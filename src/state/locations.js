// 登録地点は各利用者のブラウザ内にのみ保存する（要件書§2）。
// サーバー側登録・共有はしない。
export const MAX_LOCATIONS = 12;
const KEY = "mqw.locations";
const SELECTED_KEY = "mqw.selectedLocationId";

// 現在地はおおよその位置（小数2桁、約1km四方）だけを保存・送信する。
// 予報格子に対して精度低下は実質なく、正確な現在位置を残さないため。
export function roundCoordinate(value) {
  if (!Number.isFinite(value)) return value;
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function sanitizeLocation(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { id, name, admin1, country, latitude, longitude, timezone, nameLocale, cityCode, cityNameJa, wardCode } = raw;
  if (typeof name !== "string" || !name) return null;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  // 現在地地点は経路によらず丸める（既存の保存値の移行もここで効く）。
  const isCurrent = id === "current";
  return {
    id: typeof id === "string" && id ? id : `${latitude.toFixed(4)},${longitude.toFixed(4)}`,
    name,
    admin1: typeof admin1 === "string" ? admin1 : "",
    country: typeof country === "string" ? country : "",
    latitude: isCurrent ? roundCoordinate(latitude) : latitude,
    longitude: isCurrent ? roundCoordinate(longitude) : longitude,
    timezone: typeof timezone === "string" ? timezone : "",
    nameLocale: typeof nameLocale === "string" ? nameLocale : "",
    // 警報の市区町村照合結果。再取得を避けるため地点に保存する。
    cityCode: typeof cityCode === "string" && /^\d{7}$/.test(cityCode) ? cityCode : "",
    cityNameJa: typeof cityNameJa === "string" ? cityNameJa : "",
    // 政令市の区コード（5桁）。cityCode は警報区域コードで市全体と
    // 同じになるため、区と市を別地点として区別するのに使う。
    wardCode: typeof wardCode === "string" && /^\d{5}$/.test(wardCode) ? wardCode : "",
  };
}

// 地名の幹。登録経路で接尾辞の有無が違う（地名検索は「横浜」、
// 郵便番号経由は「横浜市」のような正式名）ため、重複判定では
// 市区町村・都道府県の接尾辞を落として比べる。
export function normalizePlaceName(name) {
  const text = String(name ?? "").trim().replace(/[\s　]+/g, " ");
  if (!text) return "";
  if (/^[A-Za-z]/.test(text)) {
    return text
      .toLowerCase()
      .replace(/\s+(city|ward|town|village|metropolis|prefecture)$/, "")
      .trim();
  }
  const compact = text.replace(/ /g, "");
  // 北海道は「北海」にしない。都/府/県と市/区/町/村は1文字だけ落とす
  // （「市川市」→「市川」のように、幹に残る接尾辞は落とさない）。
  if (compact !== "北海道" && compact.length >= 3 && /[都府県]$/.test(compact)) {
    return compact.slice(0, -1);
  }
  if (compact.length >= 2 && /[市区町村]$/.test(compact)) {
    return compact.slice(0, -1);
  }
  return compact;
}

function normalizeCountry(country) {
  const text = String(country ?? "").trim().toLowerCase();
  return text === "日本" ? "japan" : text;
}

function placeNameStems(location) {
  return [location?.name, location?.cityNameJa]
    .map(normalizePlaceName)
    .filter(Boolean);
}

// 同じ地点かどうか。市区町村コードが両方あればそれで決める
// （分割区域のように名前が似ていてもコードが違えば別地点）。
// 片方だけコードがある場合は、名前の幹と都道府県（admin1）の
// 一致で判定する。「千代田区」と「東京都」は幹が違うので別地点。
export function isSamePlace(a, b) {
  if (!a || !b) return false;
  if (a.id && a.id === b.id) return true;
  // 政令市の区は、同じ区同士だけ同一。区と市全体は別地点。
  if (a.wardCode || b.wardCode) {
    return Boolean(a.wardCode && b.wardCode && a.wardCode === b.wardCode);
  }
  if (a.cityCode && b.cityCode) return a.cityCode === b.cityCode;
  // 保存済みの市区町村名が両方あって違えば、表示名が同じでも別地点。
  // 言語追従で両方「Tokyo」になった都と区を誤統合しないため。
  const cityStemA = normalizePlaceName(a.cityNameJa);
  const cityStemB = normalizePlaceName(b.cityNameJa);
  if (cityStemA && cityStemB && cityStemA !== cityStemB) return false;
  // 片方だけ市区町村コードがある場合、もう一方が都道府県そのもの
  // （名前の幹＝都道府県の幹）で、コード側の市区町村が都道府県名と
  // 違えば別地点（「東京都」と「千代田区」など）。
  for (const [coded, other] of [[a, b], [b, a]]) {
    if (!coded.cityCode || other.cityCode) continue;
    const otherStem = normalizePlaceName(other.name);
    const otherAdmin = normalizePlaceName(other.admin1);
    const codedCityStem = normalizePlaceName(coded.cityNameJa);
    if (otherStem && otherStem === otherAdmin && codedCityStem && codedCityStem !== otherStem) {
      return false;
    }
  }
  const countryA = normalizeCountry(a.country);
  const countryB = normalizeCountry(b.country);
  if (countryA && countryB && countryA !== countryB) return false;
  const stemsB = new Set(placeNameStems(b));
  if (!placeNameStems(a).some((stem) => stemsB.has(stem))) return false;
  const adminA = normalizePlaceName(a.admin1);
  const adminB = normalizePlaceName(b.admin1);
  if (adminA && adminB) return adminA === adminB;
  // 都道府県が分からない場合は、接尾辞違いでは統合せず完全一致だけ認める。
  return String(a.name ?? "").trim() === String(b.name ?? "").trim();
}

function preferenceScore(location) {
  let score = 0;
  if (location.id === "current") score += 4;
  if (location.cityCode) score += 2;
  if (/[市区町村都府県]$/.test(String(location.name ?? ""))) score += 1;
  return score;
}

// 重複した2件を1件に寄せる。現在地 > 市区町村コード付き > 正式名 の
// 順で土台を選び、欠けた項目はもう一方から補う。名前は正式名側を残す。
export function mergeLocations(existing, incoming) {
  const [base, other] = preferenceScore(incoming) > preferenceScore(existing)
    ? [incoming, existing]
    : [existing, incoming];
  const merged = { ...other, ...base };
  for (const key of ["admin1", "country", "timezone", "nameLocale", "cityCode", "cityNameJa", "wardCode"]) {
    if (!merged[key] && other[key]) merged[key] = other[key];
  }
  const baseName = String(base.name ?? "");
  const otherName = String(other.name ?? "");
  if (
    otherName &&
    otherName !== "現在地" && otherName !== "Current location" &&
    (baseName === "現在地" || baseName === "Current location" ||
      (otherName.startsWith(baseName) && otherName.length > baseName.length &&
        normalizePlaceName(otherName) === normalizePlaceName(baseName)))
  ) {
    merged.name = otherName;
  }
  return sanitizeLocation(merged) ?? base;
}

// 一覧内の重複を統合する。消えた側のIDから残した側のIDへの対応も返す
// （選択中IDの付け替え用）。preferredId が統合対象に含まれる場合は
// そのIDを残す（選んだ地点がリストから消えて見えないように）。
export function dedupeLocations(locations, preferredId = null) {
  const result = [];
  const remappedIds = {};
  for (const location of locations ?? []) {
    const index = result.findIndex((item) => isSamePlace(item, location));
    if (index < 0) {
      result.push(location);
      continue;
    }
    const previous = result[index];
    let merged = mergeLocations(previous, location);
    if (preferredId && (previous.id === preferredId || location.id === preferredId)
      && merged.id !== preferredId) {
      merged = { ...merged, id: preferredId };
    }
    result[index] = merged;
    for (const key of Object.keys(remappedIds)) {
      if (remappedIds[key] === previous.id) remappedIds[key] = merged.id;
    }
    remappedIds[previous.id] = merged.id;
    remappedIds[location.id] = merged.id;
  }
  return { locations: result, remappedIds };
}

export function loadLocations(storage = defaultStorage()) {
  try {
    const raw = JSON.parse(storage?.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const sanitized = raw.map(sanitizeLocation).filter(Boolean);
    // 移行: 経路違いで重複登録された同一地点を統合する。
    const { locations: deduped, remappedIds } = dedupeLocations(sanitized);
    const locations = deduped.slice(0, MAX_LOCATIONS);
    // 移行: 丸め前の現在地座標が残っていたら、丸めた値で保存し直す。
    // 地点名・市区町村コード等は sanitizeLocation がそのまま保持する。
    const migrated = raw.some(
      (item) =>
        item && item.id === "current" &&
        (item.latitude !== roundCoordinate(item.latitude) ||
          item.longitude !== roundCoordinate(item.longitude)),
    );
    const dedupedChanged = JSON.stringify(deduped) !== JSON.stringify(sanitized);
    if (migrated || dedupedChanged) saveLocations(locations, storage);
    // 選択中だった地点が統合で消えたら、残した側へ付け替える。
    const selectedId = storage?.getItem(SELECTED_KEY);
    if (selectedId && remappedIds[selectedId] && remappedIds[selectedId] !== selectedId) {
      saveSelectedLocationId(remappedIds[selectedId], storage);
    }
    return locations;
  } catch {
    return [];
  }
}

export function saveLocations(locations, storage = defaultStorage()) {
  try {
    storage?.setItem(KEY, JSON.stringify(locations.slice(0, MAX_LOCATIONS)));
  } catch {
    // 保存できなくてもアプリは動かす
  }
}

export function loadSelectedLocationId(storage = defaultStorage()) {
  try {
    return storage?.getItem(SELECTED_KEY) ?? null;
  } catch {
    return null;
  }
}

export function saveSelectedLocationId(id, storage = defaultStorage()) {
  try {
    if (id) storage?.setItem(SELECTED_KEY, id);
    else storage?.removeItem?.(SELECTED_KEY);
  } catch {
    // 保存できなくてもアプリは動かす
  }
}

export function addLocation(locations, location) {
  const clean = sanitizeLocation(location);
  if (!clean) return locations;
  // 同一地点が既にあれば追加せず、市区町村コード付き・正式名側へ寄せる。
  // 上限に達していても統合は行う。呼び出し側は isSamePlace で
  // 統合先を見つけて選択する。
  const index = locations.findIndex((item) => isSamePlace(item, clean));
  if (index >= 0) {
    const merged = mergeLocations(locations[index], clean);
    if (JSON.stringify(merged) === JSON.stringify(locations[index])) return locations;
    return locations.map((item, i) => (i === index ? merged : item));
  }
  if (locations.length >= MAX_LOCATIONS) return locations;
  return [...locations, clean];
}

export function removeLocation(locations, id) {
  return locations.filter((item) => item.id !== id);
}


// ---- 地点名の言語追従まわり ----

// 都道府県名の日英対応。気象台表（jma.js OFFICES）と循環参照になるため
// ここに最小限を持つ。admin1 の表示だけに使う。
const PREFECTURE_NAMES = [
  ["北海道", "Hokkaido"], ["青森県", "Aomori"], ["岩手県", "Iwate"],
  ["宮城県", "Miyagi"], ["秋田県", "Akita"], ["山形県", "Yamagata"],
  ["福島県", "Fukushima"], ["茨城県", "Ibaraki"], ["栃木県", "Tochigi"],
  ["群馬県", "Gunma"], ["埼玉県", "Saitama"], ["千葉県", "Chiba"],
  ["東京都", "Tokyo"], ["神奈川県", "Kanagawa"], ["新潟県", "Niigata"],
  ["富山県", "Toyama"], ["石川県", "Ishikawa"], ["福井県", "Fukui"],
  ["山梨県", "Yamanashi"], ["長野県", "Nagano"], ["岐阜県", "Gifu"],
  ["静岡県", "Shizuoka"], ["愛知県", "Aichi"], ["三重県", "Mie"],
  ["滋賀県", "Shiga"], ["京都府", "Kyoto"], ["大阪府", "Osaka"],
  ["兵庫県", "Hyogo"], ["奈良県", "Nara"], ["和歌山県", "Wakayama"],
  ["鳥取県", "Tottori"], ["島根県", "Shimane"], ["岡山県", "Okayama"],
  ["広島県", "Hiroshima"], ["山口県", "Yamaguchi"], ["徳島県", "Tokushima"],
  ["香川県", "Kagawa"], ["愛媛県", "Ehime"], ["高知県", "Kochi"],
  ["福岡県", "Fukuoka"], ["佐賀県", "Saga"], ["長崎県", "Nagasaki"],
  ["熊本県", "Kumamoto"], ["大分県", "Oita"], ["宮崎県", "Miyazaki"],
  ["鹿児島県", "Kagoshima"], ["沖縄県", "Okinawa"],
];

export function hasJapaneseText(text) {
  return /[\u3040-\u30ff\u4e00-\u9fff]/.test(String(text ?? ""));
}

// 都道府県名を表示言語に寄せる。対応が無ければそのまま返す。
export function localizePrefectureName(name, locale) {
  const text = String(name ?? "").trim();
  if (!text) return text;
  const stem = normalizePlaceName(text);
  for (const [ja, en] of PREFECTURE_NAMES) {
    if (stem === normalizePlaceName(ja) || stem === normalizePlaceName(en)) {
      return locale === "ja" ? ja : en;
    }
  }
  return text;
}

export function isPrefectureName(name) {
  const stem = normalizePlaceName(name);
  return PREFECTURE_NAMES.some(
    ([ja, en]) => stem === normalizePlaceName(ja) || stem === normalizePlaceName(en),
  );
}

// admin1 / country だけを表示言語に寄せる（地点名自体は変えない）。
// 英語表示で「千葉県 / 日本」と残るのを防ぐための表示時・保存時共用。
export function localizeAdminCountry(location, locale) {
  if (!location) return location;
  const admin1 = localizePrefectureName(location.admin1, locale);
  let country = String(location.country ?? "");
  if (locale === "ja" && country.toLowerCase() === "japan") country = "日本";
  if (locale !== "ja" && country === "日本") country = "Japan";
  return { ...location, admin1, country };
}

// 市区町村名が都道府県名に劣化した状態か
// （例: 市区町村コード付きなのに名前が県名の幹だけになっている）。
export function isDegradedPlaceName(location) {
  if (!location?.cityNameJa) return false;
  const nameStem = normalizePlaceName(location.name);
  const cityStem = normalizePlaceName(location.cityNameJa);
  const adminStem = normalizePlaceName(location.admin1);
  return Boolean(nameStem && cityStem && nameStem !== cityStem
    && (nameStem === adminStem || isPrefectureName(location.name)));
}

// 言語追従リネームの対象か。保存言語の違いだけでなく、
// 前回の劣化リネーム（県名化・文字種の不一致）も拾って直す。
export function needsNameLocalization(location, locale) {
  if (!location) return false;
  if (location.name === "現在地" || location.name === "Current location") return true;
  if (location.nameLocale !== locale) return true;
  if (isDegradedPlaceName(location)) return true;
  if (locale !== "ja" && hasJapaneseText(location.name)) return true;
  if (locale === "ja" && location.cityNameJa && !hasJapaneseText(location.name)) return true;
  const localized = localizeAdminCountry(location, locale);
  return localized.admin1 !== location.admin1 || localized.country !== location.country;
}

// 逆ジオコーディング結果でリネームしてよいか。
// 市区町村名が都道府県名に劣化する結果や、表示言語と文字種が
// 合わない結果（英語指定でも日本語名が返る等）は名前を採用しない。
export function shouldAcceptRename(location, place, locale) {
  const name = String(place?.name ?? "").trim();
  if (!name) return false;
  if (locale !== "ja" && hasJapaneseText(name)) return false;
  if (locale === "ja" && location?.cityNameJa && !hasJapaneseText(name)) return false;
  const oldStem = normalizePlaceName(location?.cityNameJa || location?.name);
  const newStem = normalizePlaceName(name);
  const adminStem = normalizePlaceName(place?.admin1 || location?.admin1);
  const oldIsMunicipality = Boolean(location?.cityCode || location?.cityNameJa
    || /[市区町村]$/.test(String(location?.name ?? ""))
    || /\s(city|ward|town|village)$/i.test(String(location?.name ?? "")));
  if (oldIsMunicipality && oldStem && newStem !== oldStem
    && (newStem === adminStem || isPrefectureName(name))) {
    return false;
  }
  return true;
}

// 1件のリネームを適用し、結果として生じた重複を統合する。
// 選択中IDの付け替え用に remappedIds も返す。preferredId（選択中地点）
// が統合対象ならそのIDを残す。dedupe: false のときは統合しない
// （警報の市区町村コード保存のような付随情報の更新で地点を消さない）。
export function renameLocation(locations, id, patch, { preferredId = null, dedupe = true } = {}) {
  const next = (locations ?? []).map((item) =>
    item.id === id ? sanitizeLocation({ ...item, ...patch }) ?? item : item);
  if (!dedupe) return { locations: next, remappedIds: {} };
  return dedupeLocations(next, preferredId);
}

// 地名検索は Open-Meteo Geocoding（出典は DATA_SOURCES.md）。
// 結果は呼び出し側でキャッシュし、入力のたびに叩かない。
export async function searchPlaces(query, language, signal) {
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", query);
  url.searchParams.set("count", "8");
  url.searchParams.set("language", language);
  url.searchParams.set("format", "json");
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`geocoding ${response.status}`);
  const data = await response.json();
  return (data.results ?? []).map((item) =>
    sanitizeLocation({
      id: String(item.id),
      name: item.name,
      admin1: item.admin1 ?? "",
      country: item.country ?? "",
      latitude: item.latitude,
      longitude: item.longitude,
      timezone: item.timezone ?? "",
      nameLocale: language,
    }),
  ).filter(Boolean);
}

// 現在地の地名解決。BigDataCloud の無料クライアントAPI（キー不要）。
// 失敗したら null を返し、呼び出し側で「現在地」表示に留める。
export async function reverseGeocode(latitude, longitude, language, signal) {
  const url = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
  url.searchParams.set("latitude", latitude);
  url.searchParams.set("longitude", longitude);
  url.searchParams.set("localityLanguage", language);
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`reverse-geocode ${response.status}`);
  const data = await response.json();
  const name = data.city || data.locality || data.principalSubdivision || "";
  if (!name) return null;
  return {
    name,
    admin1: data.principalSubdivision ?? "",
    country: data.countryName ?? "",
  };
}
