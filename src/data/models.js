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

// ── 地図比較（格子取得） ──
// 日本周辺 1°格子を複数地点リクエスト1回で取る。地点数が多い分
// API消費が大きいため、開いた時だけ取得し1時間キャッシュする。
export const GRID_LATS = Array.from({ length: 15 }, (_, i) => 31 + i); // 31..45
export const GRID_LONS = Array.from({ length: 18 }, (_, i) => 129 + i); // 129..146
export const GRID_POINTS = GRID_LATS.length * GRID_LONS.length;
// 消費目安: 地点数 × max(1, 変数2×モデル数/10)。7モデルで約378回分。
export const GRID_API_COST = Math.round(GRID_POINTS * Math.max(1, (2 * MODELS.length) / 10));

export function normalizeModelGrid(data, modelIds) {
  const locations = Array.isArray(data) ? data : [data];
  const times = locations[0]?.hourly?.time ?? [];
  const models = modelIds.map((id) => {
    const precipKey = `precipitation_${id}`;
    const tempKey = `temperature_850hPa_${id}`;
    return {
      id,
      // [地点][時刻]
      precip: locations.map((loc) => loc.hourly?.[precipKey] ?? loc.hourly?.precipitation ?? []),
      temp850: locations.map((loc) => loc.hourly?.[tempKey] ?? loc.hourly?.temperature_850hPa ?? []),
    };
  });
  return { times, models };
}

let gridCache = null;

export async function fetchModelGrid({ signal } = {}) {
  if (gridCache && Date.now() - gridCache.fetchedAt < MODELS_TTL_MS) {
    return { ...gridCache.value, stale: false };
  }
  const latitudes = [];
  const longitudes = [];
  for (const lat of GRID_LATS) {
    for (const lon of GRID_LONS) {
      latitudes.push(lat);
      longitudes.push(lon);
    }
  }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", latitudes.join(","));
  url.searchParams.set("longitude", longitudes.join(","));
  url.searchParams.set("hourly", "precipitation,temperature_850hPa");
  url.searchParams.set("models", MODELS.map((model) => model.id).join(","));
  url.searchParams.set("timezone", "Asia/Tokyo");
  url.searchParams.set("forecast_days", "8");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`open-meteo ${response.status}`);
    const data = await response.json();
    const fetchedAt = Date.now();
    const value = { ...normalizeModelGrid(data, MODELS.map((model) => model.id)), fetchedAt };
    gridCache = { fetchedAt, value };
    return { ...value, stale: false };
  } catch (error) {
    // 429 を含め自動再試行はしない。古いキャッシュがあればそれを出す。
    if (gridCache) return { ...gridCache.value, stale: true };
    throw error;
  }
}

// 時刻 index における3時間積算降水量（mm/3h）。欠測があれば null。
export function precip3h(values, index) {
  if (!values || index < 2) return null;
  const a = values[index - 2];
  const b = values[index - 1];
  const c = values[index];
  if (a == null || b == null || c == null) return null;
  return a + b + c;
}

// 降水量（mm/3h）の色。閾値は凡例と共通。
export const PRECIP_STOPS = [
  [0.1, "#9ca3af"], [0.5, "#6b7280"], [1, "#38bdf8"], [2, "#2563eb"],
  [3, "#16a34a"], [5, "#84cc16"], [7.5, "#eab308"], [10, "#f59e0b"],
  [15, "#ea580c"], [20, "#dc2626"], [30, "#db2777"], [50, "#9333ea"],
  [75, "#6d28d9"], [100, "#312e81"],
];

export function precipColor(mm3h) {
  if (mm3h == null || !Number.isFinite(mm3h) || mm3h < PRECIP_STOPS[0][0]) return null;
  let color = PRECIP_STOPS[0][1];
  for (const [threshold, stopColor] of PRECIP_STOPS) {
    if (mm3h >= threshold) color = stopColor;
  }
  return color;
}

// 系列の平均と最小〜最大（ばらつき帯）を作る。
export function seriesStats(series) {
  const length = series[0]?.values.length ?? 0;
  const mean = [];
  const min = [];
  const max = [];
  for (let i = 0; i < length; i += 1) {
    const values = series.map((item) => item.values[i]).filter((v) => v != null && Number.isFinite(v));
    if (values.length === 0) {
      mean.push(null); min.push(null); max.push(null);
    } else {
      mean.push(values.reduce((sum, v) => sum + v, 0) / values.length);
      min.push(Math.min(...values));
      max.push(Math.max(...values));
    }
  }
  return { mean, min, max };
}

// 等値線（marching squares）。field は [緯度index][経度index]、
// 戻り値は [lon1, lat1, lon2, lat2] の線分列。
export function contourSegments(field, lats, lons, level) {
  const segments = [];
  const interp = (a, b, va, vb) => a + ((level - va) / (vb - va)) * (b - a);
  for (let j = 0; j < lats.length - 1; j += 1) {
    for (let i = 0; i < lons.length - 1; i += 1) {
      // 角: 左下, 右下, 右上, 左上
      const corners = [
        [lons[i], lats[j], field[j]?.[i]],
        [lons[i + 1], lats[j], field[j]?.[i + 1]],
        [lons[i + 1], lats[j + 1], field[j + 1]?.[i + 1]],
        [lons[i], lats[j + 1], field[j + 1]?.[i]],
      ];
      if (corners.some((corner) => corner[2] == null || !Number.isFinite(corner[2]))) continue;
      const crossings = [];
      for (let e = 0; e < 4; e += 1) {
        const [x1, y1, v1] = corners[e];
        const [x2, y2, v2] = corners[(e + 1) % 4];
        if ((v1 < level) !== (v2 < level)) {
          crossings.push([interp(x1, x2, v1, v2), interp(y1, y2, v1, v2)]);
        }
      }
      if (crossings.length === 2) {
        segments.push([...crossings[0], ...crossings[1]]);
      } else if (crossings.length === 4) {
        segments.push([...crossings[0], ...crossings[1]], [...crossings[2], ...crossings[3]]);
      }
    }
  }
  return segments;
}
