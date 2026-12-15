// 登録地点は各利用者のブラウザ内にのみ保存する（要件書§2）。
// サーバー側登録・共有はしない。
export const MAX_LOCATIONS = 12;
const KEY = "mqw.locations";
const SELECTED_KEY = "mqw.selectedLocationId";

export function sanitizeLocation(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { id, name, admin1, country, latitude, longitude, timezone, nameLocale, cityCode, cityNameJa } = raw;
  if (typeof name !== "string" || !name) return null;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return {
    id: typeof id === "string" && id ? id : `${latitude.toFixed(4)},${longitude.toFixed(4)}`,
    name,
    admin1: typeof admin1 === "string" ? admin1 : "",
    country: typeof country === "string" ? country : "",
    latitude,
    longitude,
    timezone: typeof timezone === "string" ? timezone : "",
    nameLocale: typeof nameLocale === "string" ? nameLocale : "",
    // 警報の市区町村照合結果。再取得を避けるため地点に保存する。
    cityCode: typeof cityCode === "string" && /^\d{7}$/.test(cityCode) ? cityCode : "",
    cityNameJa: typeof cityNameJa === "string" ? cityNameJa : "",
  };
}

export function loadLocations() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.map(sanitizeLocation).filter(Boolean).slice(0, MAX_LOCATIONS);
  } catch {
    return [];
  }
}

export function saveLocations(locations) {
  try {
    localStorage.setItem(KEY, JSON.stringify(locations.slice(0, MAX_LOCATIONS)));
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
