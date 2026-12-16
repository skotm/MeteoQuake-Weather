// ECMWF OpenCharts 公式 ENS メテオグラム。
// 鍵なし・CORS 可で、出典は CC BY 4.0（DATA_SOURCES.md）。
// 最新 base_time はスキーマ（約5KB）の base_time enum/default から取る。
// メテオグラムは IFS 最新ランより遅れ、12時間刻みで更新されるため、
// 決め打ちせず毎回スキーマで確認する（スキーマ自体は30分キャッシュ）。
// 画像は約700×966・140〜240KB あるので、折りたたみを開いたときだけ取得し、
// 地点（0.25°格子）＋レイアウト＋base_time でキャッシュする。

export const METEOGRAM_API_BASE = "https://charts.ecmwf.int/opencharts-api/v1";
export const METEOGRAM_SCHEMA_TTL_MS = 30 * 60 * 1000;

// スキーマの epsgram enum のうち、モデル比較の補完として意味のある4種。
// classical_wave（波浪）は沿岸向けで主旨から外れるため入れない。
export const METEOGRAM_LAYOUT_IDS = [
  "classical_10d",
  "classical_15d",
  "classical_15d_with_climate",
  "classical_plume",
];

// 座標を 0.25°格子へ丸める。送る座標の精度を落とす意味もある。
export function roundToGrid(latitude, longitude) {
  const round = (value) => Math.round(value * 4) / 4;
  const lat = Math.max(-90, Math.min(90, round(latitude)));
  let lon = round(longitude);
  if (lon >= 180) lon -= 360;
  if (lon < -180) lon += 360;
  // -0 を 0 に寄せてキャッシュキーと表示を安定させる。
  return { lat: lat === 0 ? 0 : lat, lon: lon === 0 ? 0 : lon };
}

export function meteogramCacheKey(grid, layout, baseTime) {
  return `${grid.lat},${grid.lon},${layout},${baseTime}`;
}

export function meteogramSchemaUrl() {
  const params = new URLSearchParams({
    package: "openchart",
    product: "opencharts_meteogram",
  });
  return `${METEOGRAM_API_BASE}/schema/?${params}`;
}

export function meteogramProductUrl(grid, layout, baseTime) {
  const params = new URLSearchParams({
    lat: String(grid.lat),
    lon: String(grid.lon),
    base_time: baseTime,
    epsgram: layout,
    format: "png",
  });
  return `${METEOGRAM_API_BASE}/products/opencharts_meteogram/?${params}`;
}

// スキーマ JSON から最新 base_time を選ぶ。default が enum 内にあれば
// それが最新。無ければ enum の最大値を取る。どちらも取れなければ null。
export function latestBaseTimeFromSchema(schema) {
  const path = schema?.paths?.["/products/opencharts_meteogram/"];
  const param = path?.get?.parameters?.find((item) => item.name === "base_time");
  const values = (param?.schema?.enum ?? []).filter(
    (value) => typeof value === "string" && Number.isFinite(Date.parse(value)),
  );
  if (values.length === 0) return null;
  const fallback = param.schema.default;
  if (typeof fallback === "string" && values.includes(fallback)) return fallback;
  return values.reduce((best, value) => (Date.parse(value) > Date.parse(best) ? value : best));
}

// 製品 API 応答から画像 URL を取り出す。想定外ホストの URL は使わない。
export function meteogramImageUrl(response) {
  const href = response?.data?.link?.href;
  if (typeof href !== "string") return null;
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" || url.hostname !== "charts.ecmwf.int") return null;
    return href;
  } catch {
    return null;
  }
}

let schemaCache = null; // { fetchedAt, baseTime }
let schemaInflight = null;
const imageCache = new Map(); // cacheKey -> { href, fetchedAt }
const IMAGE_CACHE_MAX = 12;

async function fetchLatestBaseTime({ force = false, signal } = {}) {
  if (!force && schemaCache && Date.now() - schemaCache.fetchedAt < METEOGRAM_SCHEMA_TTL_MS) {
    return schemaCache.baseTime;
  }
  if (schemaInflight && !force) return schemaInflight;
  const request = (async () => {
    try {
      const response = await fetch(meteogramSchemaUrl(), { signal });
      if (!response.ok) throw new Error(`opencharts schema ${response.status}`);
      const baseTime = latestBaseTimeFromSchema(await response.json());
      if (!baseTime) throw new Error("opencharts schema empty");
      schemaCache = { fetchedAt: Date.now(), baseTime };
      return baseTime;
    } finally {
      if (schemaInflight === request) schemaInflight = null;
    }
  })();
  schemaInflight = request;
  return request;
}

// 公式メテオグラム画像の取得。失敗時は例外にして「未確認」表示に回す。
// キャッシュ済み画像は同じ base_time の間だけ返し、古いランを最新と
// 見せないため、戻り値には常に対象 base_time を含める。
export async function fetchEcmwfMeteogram(location, layout, { force = false, signal } = {}) {
  const grid = roundToGrid(location.latitude, location.longitude);
  const baseTime = await fetchLatestBaseTime({ force, signal });
  const key = meteogramCacheKey(grid, layout, baseTime);
  const cached = imageCache.get(key);
  if (cached && !force) {
    return { href: cached.href, baseTime, grid, layout, fromCache: true };
  }
  const response = await fetch(meteogramProductUrl(grid, layout, baseTime), { signal });
  if (!response.ok) throw new Error(`opencharts meteogram ${response.status}`);
  const href = meteogramImageUrl(await response.json());
  if (!href) throw new Error("opencharts meteogram empty");
  imageCache.set(key, { href, fetchedAt: Date.now() });
  while (imageCache.size > IMAGE_CACHE_MAX) {
    imageCache.delete(imageCache.keys().next().value);
  }
  return { href, baseTime, grid, layout, fromCache: false };
}
