// 複数モデル比較（Open-Meteo の models 指定）。
// 生モデル出力の可視化であり、公式予報ではない。
export const MODELS = [
  { id: "jma_msm", label: "MSM", org: "JMA", detailJa: "約5km・4日", detailEn: "~5 km, 4 days", color: "#f472b6" },
  { id: "jma_gsm", label: "GSM", org: "JMA", detailJa: "約55km・11日", detailEn: "~55 km, 11 days", color: "#fb923c" },
  { id: "ecmwf_ifs025", label: "IFS", org: "ECMWF", detailJa: "約25km", detailEn: "~25 km", color: "#38bdf8" },
  { id: "gfs_seamless", label: "GFS", org: "NOAA", detailJa: "約25km", detailEn: "~25 km", color: "#a78bfa" },
  { id: "icon_seamless", label: "ICON", org: "DWD", detailJa: "約11km", detailEn: "~11 km", color: "#34d399" },
  { id: "gem_seamless", label: "GEM", org: "ECCC", detailJa: "約15km", detailEn: "~15 km", color: "#facc15" },
  { id: "ukmo_seamless", label: "UKMO", org: "Met Office", detailJa: "約10km", detailEn: "~10 km", color: "#f87171" },
];

export const MODEL_VARIABLES = [
  { id: "temperature_2m", unit: "°C", ja: "気温", en: "Temperature" },
  { id: "precipitation", unit: "mm", ja: "降水量", en: "Precipitation" },
  { id: "wind_speed_10m", unit: "m/s", ja: "風速", en: "Wind" },
  { id: "pressure_msl", unit: "hPa", ja: "気圧", en: "Pressure" },
];

const cache = new Map();
export const MODELS_TTL_MS = 60 * 60 * 1000;

export function normalizeModelSeries(data, modelIds, variable) {
  const times = data.hourly?.time ?? [];
  const series = modelIds.map((id) => {
    const key = `${variable}_${id}`;
    const values = data.hourly?.[key] ?? data.hourly?.[variable] ?? [];
    return { id, values: times.map((_, i) => values[i] ?? null) };
  });
  return { times, series };
}

// 一致度: 各時刻のモデル間標準偏差を変数ごとの目安で 0〜100 に換算した独自指標。
const SPREAD_SCALE = {
  temperature_2m: 4,
  precipitation: 3,
  wind_speed_10m: 5,
  pressure_msl: 6,
};

export function agreementScore(series, variable, fromIndex = 0, hours = 48) {
  const scale = SPREAD_SCALE[variable] ?? 4;
  const scores = [];
  const length = series[0]?.values.length ?? 0;
  for (let i = fromIndex; i < Math.min(length, fromIndex + hours); i += 1) {
    const values = series.map((item) => item.values[i]).filter((v) => v != null && Number.isFinite(v));
    if (values.length < 2) continue;
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    const sd = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
    scores.push(Math.max(0, 100 - (sd / scale) * 100));
  }
  if (scores.length === 0) return null;
  return Math.round(scores.reduce((sum, v) => sum + v, 0) / scores.length);
}

export async function fetchModelComparison(location, modelIds, variable, { signal } = {}) {
  const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}:${modelIds.join(",")}:${variable}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < MODELS_TTL_MS) {
    return { ...cached.value, stale: false };
  }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", location.latitude);
  url.searchParams.set("longitude", location.longitude);
  url.searchParams.set("hourly", variable);
  url.searchParams.set("models", modelIds.join(","));
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "8");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`open-meteo ${response.status}`);
    const data = await response.json();
    const fetchedAt = Date.now();
    const value = { ...normalizeModelSeries(data, modelIds, variable), fetchedAt, timezone: data.timezone ?? "" };
    cache.set(key, { fetchedAt, value });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
    throw error;
  }
}
