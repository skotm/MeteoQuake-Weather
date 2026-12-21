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
  const { id, name, admin1, country, latitude, longitude, timezone, nameLocale, cityCode, cityNameJa } = raw;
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
  };
}

export function loadLocations(storage = defaultStorage()) {
  try {
    const raw = JSON.parse(storage?.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const locations = raw.map(sanitizeLocation).filter(Boolean).slice(0, MAX_LOCATIONS);
    // 移行: 丸め前の現在地座標が残っていたら、丸めた値で保存し直す。
    // 地点名・市区町村コード等は sanitizeLocation がそのまま保持する。
    const migrated = raw.some(
      (item) =>
        item && item.id === "current" &&
        (item.latitude !== roundCoordinate(item.latitude) ||
          item.longitude !== roundCoordinate(item.longitude)),
    );
    if (migrated) saveLocations(locations, storage);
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

export function loadSelectedLocationId() {
  try {
    return localStorage.getItem(SELECTED_KEY);
  } catch {
    return null;
  }
}

export function saveSelectedLocationId(id) {
  try {
    if (id) localStorage.setItem(SELECTED_KEY, id);
    else localStorage.removeItem(SELECTED_KEY);
  } catch {
    // 保存できなくてもアプリは動かす
  }
}

export function addLocation(locations, location) {
  const clean = sanitizeLocation(location);
  if (!clean) return locations;
  if (locations.some((item) => item.id === clean.id)) return locations;
  if (locations.length >= MAX_LOCATIONS) return locations;
  return [...locations, clean];
}

export function removeLocation(locations, id) {
  return locations.filter((item) => item.id !== id);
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
