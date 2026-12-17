// 複数モデル比較（Open-Meteo の models 指定）。
// 生モデル出力の可視化であり、公式予報ではない。
export const MODELS = [
  { id: "ecmwf_ifs025", label: "IFS", org: "ECMWF", detailJa: "25km・3h・15日", detailEn: "25km · 3h · 15d", color: "#38bdf8", stepHours: 3, metaSlug: "ecmwf_ifs025", singleRunId: "ecmwf_ifs025", runIntervalHours: 6 },
  { id: "ecmwf_aifs025_single", label: "AIFS", org: "ECMWF", detailJa: "AI・25km・6h・15日", detailEn: "AI · 25km · 6h · 15d", color: "#818cf8", stepHours: 6, ai: true, metaSlug: "ecmwf_aifs025_single", singleRunId: "ecmwf_aifs025_single", runIntervalHours: 6 },
  { id: "gfs_seamless", label: "GFS", org: "NOAA", detailJa: "25km・1h・16日", detailEn: "25km · 1h · 16d", color: "#a78bfa", stepHours: 1, metaSlug: "ncep_gfs025", singleRunId: "gfs_global", runIntervalHours: 6 },
  { id: "ncep_aigfs025", label: "AIGFS", org: "NOAA", detailJa: "AI・25km・6h・16日", detailEn: "AI · 25km · 6h · 16d", color: "#e879f9", stepHours: 6, ai: true, metaSlug: "ncep_aigfs025", singleRunId: "ncep_aigfs025", runIntervalHours: 6 },
  { id: "jma_gsm", label: "GSM", org: "JMA", detailJa: "55km・6h・11日", detailEn: "55km · 6h · 11d", color: "#fb923c", stepHours: 6, metaSlug: "jma_gsm", singleRunId: "jma_gsm", runIntervalHours: 6 },
  { id: "jma_msm", label: "MSM", org: "JMA", detailJa: "5km・1h・4日", detailEn: "5km · 1h · 4d", color: "#f472b6", stepHours: 1, metaSlug: "jma_msm", singleRunId: "jma_msm", runIntervalHours: 3 },
  { id: "icon_seamless", label: "ICON", org: "DWD", detailJa: "11km・1h・7日", detailEn: "11km · 1h · 7d", color: "#34d399", stepHours: 1, metaSlug: "dwd_icon", singleRunId: "icon_global", runIntervalHours: 6 },
  { id: "ukmo_seamless", label: "UKMO", org: "Met Office", detailJa: "10km・1h・7日", detailEn: "10km · 1h · 7d", color: "#f87171", stepHours: 1, metaSlug: "ukmo_global_deterministic_10km", singleRunId: "ukmo_global_deterministic_10km", runIntervalHours: 6 },
];

export const MODEL_VARIABLES = [
  { id: "pressure_msl", unit: "hPa", ja: "海面更正気圧", en: "MSL pressure", decimals: 1 },
  { id: "temperature_2m", unit: "°C", ja: "2m気温", en: "2 m temperature", decimals: 1 },
  { id: "temperature_850hPa", unit: "°C", ja: "850hPa気温", en: "850 hPa temperature", decimals: 1 },
  { id: "geopotential_height_500hPa", unit: "m", ja: "500hPa高度", en: "500 hPa height", decimals: 0 },
  { id: "wind_speed_10m", unit: "m/s", ja: "10m風速", en: "10 m wind speed", decimals: 1 },
  { id: "wind_direction_10m", unit: "°", ja: "10m風向", en: "10 m wind direction", decimals: 0 },
  { id: "precipitation", unit: "mm", ja: "降水量", en: "Precipitation", decimals: 1 },
  { id: "precipitation_probability", unit: "%", ja: "降水確率", en: "Precipitation probability", decimals: 0 },
  { id: "cape", unit: "J/kg", ja: "CAPE", en: "CAPE", decimals: 0 },
  { id: "freezing_level_height", unit: "m", ja: "0℃高度", en: "0 °C level", decimals: 0 },
  { id: "snowfall", unit: "cm", ja: "降雪量", en: "Snowfall", decimals: 1 },
  { id: "cloud_cover", unit: "%", ja: "雲量", en: "Cloud cover", decimals: 0 },
  { id: "dew_point_2m", unit: "°C", ja: "露点", en: "Dew point", decimals: 1 },
];

// 比較表の基準モデル（差の併記に使う）。
export const BASELINE_MODEL_ID = "ecmwf_ifs025";
// 地点比較の取得日数（Open-Meteo の上限）。モデルごとに実期間は異なる。
export const MODELS_FORECAST_DAYS = 16;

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
  temperature_850hPa: 4,
  geopotential_height_500hPa: 60,
  precipitation: 3,
  wind_speed_10m: 5,
  wind_direction_10m: 60,
  pressure_msl: 6,
  precipitation_probability: 40,
  cape: 800,
  freezing_level_height: 600,
  snowfall: 2,
  cloud_cover: 40,
  dew_point_2m: 4,
};

export function agreementScore(series, variable, fromIndex = 0, hours = 48) {
  const scale = SPREAD_SCALE[variable] ?? 4;
  const scores = [];
  const length = series[0]?.values.length ?? 0;
  for (let i = fromIndex; i < Math.min(length, fromIndex + hours); i += 1) {
    const values = series.map((item) => item.values[i]).filter((v) => v != null && Number.isFinite(v));
    if (values.length < 2) continue;
    let sd;
    if (variable === "wind_direction_10m") {
      // 風向は円量。平均方向からの角偏差のRMSを使う。
      const rad = values.map((v) => (v * Math.PI) / 180);
      const meanAngle = Math.atan2(
        rad.reduce((sum, v) => sum + Math.sin(v), 0),
        rad.reduce((sum, v) => sum + Math.cos(v), 0),
      );
      sd = Math.sqrt(
        rad.reduce((sum, v) => {
          let diff = v - meanAngle;
          while (diff > Math.PI) diff -= 2 * Math.PI;
          while (diff < -Math.PI) diff += 2 * Math.PI;
          return sum + diff ** 2;
        }, 0) / values.length,
      ) * (180 / Math.PI);
    } else {
      const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
      sd = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
    }
    scores.push(Math.max(0, 100 - (sd / scale) * 100));
  }
  if (scores.length === 0) return null;
  return Math.round(scores.reduce((sum, v) => sum + v, 0) / scores.length);
}

// 全変数を1リクエストで取る（比較表が全変数を同時に必要とするため）。
// 消費目安: max(1, (変数×モデル数/10) × max(1, 日数/14)) 回分。
// 13変数×8モデル×16日で約11.9回分。
export function apiCost(variables, models, days) {
  return Math.max(1, ((variables * models) / 10) * Math.max(1, days / 14));
}
export const MODELS_API_COST = apiCost(MODEL_VARIABLES.length, MODELS.length, MODELS_FORECAST_DAYS);
export function normalizeModelDetail(data, modelIds, variables = MODEL_VARIABLES.map((v) => v.id)) {
  const times = data.hourly?.time ?? [];
  const byModel = {};
  for (const id of modelIds) {
    byModel[id] = {};
    for (const variable of variables) {
      const values = data.hourly?.[`${variable}_${id}`] ?? data.hourly?.[variable] ?? [];
      byModel[id][variable] = times.map((_, i) => values[i] ?? null);
    }
  }
  return { times, byModel };
}

export function seriesForVariable(detail, modelIds, variable) {
  return modelIds.map((id) => ({ id, values: detail?.byModel?.[id]?.[variable] ?? [] }));
}

// モデル間の幅（max-min）。風向は円上の最小被覆弧。
export function valueRange(values, variable) {
  const present = values.filter((v) => v != null && Number.isFinite(v));
  if (present.length < 2) return null;
  if (variable === "wind_direction_10m") {
    const sorted = [...present].map((v) => ((v % 360) + 360) % 360).sort((a, b) => a - b);
    let maxGap = 0;
    for (let i = 0; i < sorted.length; i += 1) {
      const next = sorted[(i + 1) % sorted.length] + (i === sorted.length - 1 ? 360 : 0);
      maxGap = Math.max(maxGap, next - sorted[i]);
    }
    return 360 - maxGap;
  }
  return Math.max(...present) - Math.min(...present);
}

export async function fetchModelComparison(location, modelIds, _variable, { signal } = {}) {
  const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}:${modelIds.join(",")}:all`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.fetchedAt < MODELS_TTL_MS) {
    return { ...cached.value, stale: false };
  }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", location.latitude);
  url.searchParams.set("longitude", location.longitude);
  url.searchParams.set("hourly", MODEL_VARIABLES.map((v) => v.id).join(","));
  url.searchParams.set("models", modelIds.join(","));
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", String(MODELS_FORECAST_DAYS));
  url.searchParams.set("wind_speed_unit", "ms");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`open-meteo ${response.status}`);
    const data = await response.json();
    const fetchedAt = Date.now();
    const value = {
      ...normalizeModelDetail(data, modelIds),
      fetchedAt,
      timezone: data.timezone ?? "",
      utcOffsetSeconds: data.utc_offset_seconds ?? 0,
    };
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
// 消費目安: 地点数 × max(1, 変数2×モデル数/10)。8モデルで約432回分。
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

// ── モデル差分図・格子タップ詳細（既存の格子取得を再利用、追加取得なし） ──
// 差分変数は降水3時間積算と850hPa気温。色は発散配色で、0付近は無色。
// 降水は正（Aが多い）=青系・負=橙系、気温は正（Aが暖かい）=赤系・負=青系。
export const MODEL_DIFF_VARS = {
  precip: {
    unit: "mm/3h",
    decimals: 1,
    thresholds: [0.5, 1, 2, 5, 10, 20],
    positive: ["#bae6fd", "#7dd3fc", "#38bdf8", "#2563eb", "#1e40af", "#312e81"],
    negative: ["#fed7aa", "#fdba74", "#fb923c", "#ea580c", "#c2410c", "#7c2d12"],
  },
  temp850: {
    unit: "°C",
    decimals: 1,
    thresholds: [1, 2, 3, 5, 8, 12],
    positive: ["#fecaca", "#fca5a5", "#f87171", "#dc2626", "#991b1b", "#450a0a"],
    negative: ["#bfdbfe", "#93c5fd", "#60a5fa", "#2563eb", "#1e40af", "#172554"],
  },
};

// 差分値。どちらか一方でも欠測なら null（塗らない・補間で埋めない）。
export function diffValue(a, b) {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a - b;
}

// 差分の色。最小閾値未満（0付近）と欠測は null（無色）。
export function diffColor(variable, value) {
  const def = MODEL_DIFF_VARS[variable];
  if (!def || value == null || !Number.isFinite(value)) return null;
  const abs = Math.abs(value);
  if (abs < def.thresholds[0]) return null;
  let stage = 0;
  def.thresholds.forEach((threshold, i) => {
    if (abs >= threshold) stage = i;
  });
  return value > 0 ? def.positive[stage] : def.negative[stage];
}

// 格子モデル1つ分の変数値（時刻 index）。降水は3時間積算。
export function gridValueAt(model, variable, pointIndex, index) {
  if (!model) return null;
  if (variable === "precip") return precip3h(model.precip?.[pointIndex], index);
  return model.temp850?.[pointIndex]?.[index] ?? null;
}

// 差分場 [緯度index][経度index]。欠測を含む格子は null。
export function gridDiffField(modelA, modelB, variable, index) {
  return GRID_LATS.map((_, j) =>
    GRID_LONS.map((_, i) => {
      const pointIndex = j * GRID_LONS.length + i;
      return diffValue(
        gridValueAt(modelA, variable, pointIndex, index),
        gridValueAt(modelB, variable, pointIndex, index),
      );
    }),
  );
}

// 緯度経度から最寄り格子点。格子範囲外は端に寄せる。
export function nearestGridPoint(latitude, longitude) {
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const latIndex = clamp(Math.round(latitude - GRID_LATS[0]), 0, GRID_LATS.length - 1);
  const lonIndex = clamp(Math.round(longitude - GRID_LONS[0]), 0, GRID_LONS.length - 1);
  return {
    latIndex,
    lonIndex,
    lat: GRID_LATS[latIndex],
    lon: GRID_LONS[lonIndex],
    pointIndex: latIndex * GRID_LONS.length + lonIndex,
  };
}

// 格子点における全モデルの値と幅（最大−最小）。欠測モデルは null のまま。
export function gridPointSnapshot(models, pointIndex, index) {
  const rows = (models ?? []).map((model) => ({
    id: model.id,
    precip: gridValueAt(model, "precip", pointIndex, index),
    temp850: gridValueAt(model, "temp850", pointIndex, index),
  }));
  const rangeOf = (key) => {
    const values = rows.map((row) => row[key]).filter((v) => v != null && Number.isFinite(v));
    return values.length >= 2 ? Math.max(...values) - Math.min(...values) : null;
  };
  return { rows, precipRange: rangeOf("precip"), temp850Range: rangeOf("temp850") };
}

// 格子点の時系列（全時刻）。降水は3時間積算に直す。
export function gridPointSeries(model, variable, pointIndex, length) {
  return Array.from({ length }, (_, index) => gridValueAt(model, variable, pointIndex, index));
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

// ── 初期時刻（モデル更新メタデータ、API消費にカウントされない） ──
let runTimesCache = null;

export async function fetchModelRunTimes({ signal } = {}) {
  if (runTimesCache && Date.now() - runTimesCache.fetchedAt < MODELS_TTL_MS) {
    return runTimesCache.value;
  }
  const entries = await Promise.all(
    MODELS.map(async (model) => {
      try {
        const response = await fetch(
          `https://api.open-meteo.com/data/${model.metaSlug}/static/meta.json`,
          { signal },
        );
        if (!response.ok) return [model.id, null];
        const data = await response.json();
        const t = data.last_run_initialisation_time;
        return [model.id, Number.isFinite(t) ? t : null];
      } catch {
        return [model.id, null];
      }
    }),
  );
  const value = Object.fromEntries(entries);
  // 全滅した場合はキャッシュせず次回再試行する。
  if (Object.values(value).some((v) => v != null)) {
    runTimesCache = { fetchedAt: Date.now(), value };
  }
  return value;
}

// ── アンサンブル（複数モデル、気温・降水・天気種類） ──
// Open-Meteo Ensemble API でメンバー別の weather_code / cloud_cover /
// snowfall が取れることを実測済み（2026-12-17）。気象庁GEPSは
// Ensemble API に無く（jma_geps は400、jma_gsm は1メンバー）、
// 代替として下記4モデルを使う。cape は AIFS ENS / ICON-EPS で
// 全欠測のため、その2モデルでは取得しない（雷の目安は weather_code のみ）。
// 消費目安: 変数×メンバー×日数の重み付け。IFS ENS は6変数×51×15日で
// 約32.8回分。開いた時だけ取得し、モデル切替ごとに1回取得する。
export const ENSEMBLE_MODELS = [
  { id: "ecmwf_ifs025", label: "IFS ENS", org: "ECMWF", members: 51, days: 15, cape: true, metaSlug: "ecmwf_ifs025_ensemble" },
  { id: "ecmwf_aifs025", label: "AIFS ENS", org: "ECMWF", members: 51, days: 15, cape: false, ai: true, metaSlug: "ecmwf_aifs025_ensemble" },
  { id: "ncep_gefs025", label: "GEFS", org: "NOAA", members: 31, days: 10, cape: true, metaSlug: "ncep_gefs025" },
  { id: "icon_seamless", label: "ICON-EPS", org: "DWD", members: 40, days: 8, cape: false, metaSlug: "dwd_icon_eps" },
];

export function ensembleVariables(model) {
  const vars = ["temperature_2m", "precipitation", "weather_code", "cloud_cover", "snowfall"];
  if (model.cape) vars.push("cape");
  return vars;
}

export function ensembleApiCost(model) {
  return apiCost(ensembleVariables(model).length * model.members, 1, model.days);
}

export const ENSEMBLE_API_COST = ensembleApiCost(ENSEMBLE_MODELS[0]);

// 天気種類（独自目安）。メンバーごとに雲量・降水・降雪・気温から判定する。
export const ENSEMBLE_WEATHER_TYPES = [
  { id: "clear", ja: "晴れ", en: "Clear", color: "#f59e0b" },
  { id: "partly", ja: "雲晴", en: "Sun & cloud", color: "#fcd34d" },
  { id: "sunDark", ja: "晴黒雲", en: "Sun & dark cloud", color: "#b8a888" },
  { id: "cloudy", ja: "くもり", en: "Cloudy", color: "#9ca3af" },
  { id: "darkCloud", ja: "黒雲", en: "Thick cloud", color: "#4b5563" },
  { id: "rain", ja: "雨", en: "Rain", color: "#2563eb" },
  { id: "sleet", ja: "雨雪", en: "Rain/snow", color: "#818cf8" },
  { id: "snow", ja: "雪", en: "Snow", color: "#bae6fd" },
];

export function classifyEnsembleWeather({ code, cloud, precip, snowfall, temp, cape }) {
  const thunder =
    (code != null && code >= 95) ||
    (cape != null && cape >= 1500 && precip != null && precip > 0.5);
  const precipitating =
    (precip != null && precip > 0.1) || (code != null && code >= 51);
  if (precipitating) {
    if (code != null && [56, 57, 66, 67].includes(code)) return { type: "sleet", thunder };
    const snowing =
      (snowfall != null && snowfall > 0.05) ||
      (code != null && [71, 73, 75, 77, 85, 86].includes(code));
    if (snowing) {
      if (temp == null || temp <= 0.5) return { type: "snow", thunder };
      if (temp <= 2.5) return { type: "sleet", thunder };
      return { type: "rain", thunder };
    }
    return { type: "rain", thunder };
  }
  if (cloud != null && Number.isFinite(cloud)) {
    if (cloud < 20) return { type: "clear", thunder };
    if (cloud < 50) return { type: "partly", thunder };
    if (cloud < 75) return { type: "sunDark", thunder };
    if (cloud < 92) return { type: "cloudy", thunder };
    return { type: "darkCloud", thunder };
  }
  if (code === 0) return { type: "clear", thunder };
  if (code === 1) return { type: "partly", thunder };
  if (code === 2) return { type: "sunDark", thunder };
  return { type: "cloudy", thunder };
}

// 一致度帯（独自目安）: 最多の天気種類が占める割合で A〜E。
// 公式の信頼度ではない。
export function ensembleAgreementGrade(maxShare) {
  if (maxShare == null) return null;
  if (maxShare >= 80) return "A";
  if (maxShare >= 65) return "B";
  if (maxShare >= 50) return "C";
  if (maxShare >= 35) return "D";
  return "E";
}

export function percentile(sorted, q) {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] != null
    ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
    : sorted[base];
}

export function normalizeEnsemble(data) {
  const times = data.hourly?.time ?? [];
  const memberKeys = (variable) =>
    Object.keys(data.hourly ?? {}).filter(
      (key) => key === variable || key.startsWith(`${variable}_member`),
    );
  const tempKeys = memberKeys("temperature_2m");
  const precipKeys = memberKeys("precipitation");
  const at = (keys, i) =>
    keys.map((key) => data.hourly[key]?.[i]).filter((v) => v != null && Number.isFinite(v));
  const mean = [];
  const p10 = [];
  const p90 = [];
  const precipProb = [];
  const precipMean = [];
  // 天気種類の割合（%）。メンバーは temperature_2m のキー接尾辞で揃える。
  const suffixes = tempKeys.map((key) => key.slice("temperature_2m".length));
  const memberValue = (variable, suffix, i) => {
    const value = data.hourly?.[`${variable}${suffix}`]?.[i];
    return value != null && Number.isFinite(value) ? value : null;
  };
  const weatherShares = Object.fromEntries(
    ENSEMBLE_WEATHER_TYPES.map((type) => [type.id, []]),
  );
  const thunderShare = [];
  const agreement = [];
  for (let i = 0; i < times.length; i += 1) {
    const counts = Object.fromEntries(ENSEMBLE_WEATHER_TYPES.map((type) => [type.id, 0]));
    let valid = 0;
    let thunderCount = 0;
    for (const suffix of suffixes) {
      const temp = memberValue("temperature_2m", suffix, i);
      const code = memberValue("weather_code", suffix, i);
      const cloud = memberValue("cloud_cover", suffix, i);
      if (temp == null && code == null && cloud == null) continue;
      const result = classifyEnsembleWeather({
        code,
        cloud,
        precip: memberValue("precipitation", suffix, i),
        snowfall: memberValue("snowfall", suffix, i),
        temp,
        cape: memberValue("cape", suffix, i),
      });
      counts[result.type] += 1;
      if (result.thunder) thunderCount += 1;
      valid += 1;
    }
    if (valid === 0) {
      for (const type of ENSEMBLE_WEATHER_TYPES) weatherShares[type.id].push(null);
      thunderShare.push(null);
      agreement.push(null);
    } else {
      let maxShare = 0;
      for (const type of ENSEMBLE_WEATHER_TYPES) {
        const share = (counts[type.id] / valid) * 100;
        weatherShares[type.id].push(share);
        if (share > maxShare) maxShare = share;
      }
      thunderShare.push((thunderCount / valid) * 100);
      agreement.push(maxShare);
    }
  }
  for (let i = 0; i < times.length; i += 1) {
    const temps = at(tempKeys, i).sort((a, b) => a - b);
    if (temps.length === 0) {
      mean.push(null); p10.push(null); p90.push(null);
    } else {
      mean.push(temps.reduce((sum, v) => sum + v, 0) / temps.length);
      p10.push(percentile(temps, 0.1));
      p90.push(percentile(temps, 0.9));
    }
    const precips = at(precipKeys, i);
    if (precips.length === 0) {
      precipProb.push(null); precipMean.push(null);
    } else {
      // 降水確率 = 0.1mm/h を超えるメンバーの割合。
      precipProb.push((precips.filter((v) => v > 0.1).length / precips.length) * 100);
      precipMean.push(precips.reduce((sum, v) => sum + v, 0) / precips.length);
    }
  }
  return {
    times, mean, p10, p90, precipProb, precipMean,
    members: tempKeys.length, weatherShares, thunderShare, agreement,
  };
}

const ensembleCache = new Map();

export async function fetchEnsemble(location, modelId = ENSEMBLE_MODELS[0].id, { signal } = {}) {
  const model = ENSEMBLE_MODELS.find((entry) => entry.id === modelId) ?? ENSEMBLE_MODELS[0];
  const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}:${model.id}`;
  const cached = ensembleCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < MODELS_TTL_MS) {
    return { ...cached.value, stale: false };
  }
  const url = new URL("https://ensemble-api.open-meteo.com/v1/ensemble");
  url.searchParams.set("latitude", location.latitude);
  url.searchParams.set("longitude", location.longitude);
  url.searchParams.set("hourly", ensembleVariables(model).join(","));
  url.searchParams.set("models", model.id);
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", String(model.days));
  try {
    const [response, initTime] = await Promise.all([
      fetch(url, { signal }),
      // 初期時刻はメタデータ（消費カウント外）。失敗しても本体は表示する。
      fetch(`https://api.open-meteo.com/data/${model.metaSlug}/static/meta.json`, { signal })
        .then((meta) => (meta.ok ? meta.json() : null))
        .then((meta) => (Number.isFinite(meta?.last_run_initialisation_time)
          ? meta.last_run_initialisation_time
          : null))
        .catch(() => null),
    ]);
    if (!response.ok) throw new Error(`ensemble ${response.status}`);
    const data = await response.json();
    const fetchedAt = Date.now();
    const value = { ...normalizeEnsemble(data), fetchedAt, modelId: model.id, initTime };
    ensembleCache.set(key, { fetchedAt, value });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
    throw error;
  }
}

// ── 前回ラン比較（Single Runs API） ──
// seamless モデルは単体モデルIDに読み替える（GFS→gfs_global、
// ICON→icon_global、UKMO→ukmo_global_deterministic_10km）。
// 消費目安: 1変数×16日で1モデル約1回分、8モデルで約8回分。
export const PREVIOUS_RUN_API_COST = MODELS.length;

export function alignSeries(times, sourceTimes, sourceValues) {
  const byTime = new Map(sourceTimes.map((time, i) => [time, sourceValues[i] ?? null]));
  return times.map((time) => byTime.get(time) ?? null);
}

const previousCache = new Map();

export async function fetchPreviousRuns(location, modelIds, variable, runTimes, { signal } = {}) {
  const results = await Promise.all(
    modelIds.map(async (id) => {
      const model = MODELS.find((entry) => entry.id === id);
      const latest = runTimes?.[id];
      if (!model || latest == null) return { id, runTime: null, times: [], values: [], failed: true };
      const prevEpoch = latest - model.runIntervalHours * 3600;
      const run = new Date(prevEpoch * 1000).toISOString().slice(0, 16);
      const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}:${id}:${variable}:${run}`;
      const cached = previousCache.get(key);
      if (cached && Date.now() - cached.fetchedAt < MODELS_TTL_MS) return cached.value;
      const url = new URL("https://single-runs-api.open-meteo.com/v1/forecast");
      url.searchParams.set("latitude", location.latitude);
      url.searchParams.set("longitude", location.longitude);
      url.searchParams.set("hourly", variable);
      url.searchParams.set("models", model.singleRunId);
      url.searchParams.set("run", run);
      url.searchParams.set("timezone", "auto");
      url.searchParams.set("forecast_days", String(MODELS_FORECAST_DAYS));
      url.searchParams.set("wind_speed_unit", "ms");
      try {
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error(`single-runs ${response.status}`);
        const data = await response.json();
        const value = {
          id,
          runTime: prevEpoch,
          times: data.hourly?.time ?? [],
          values: data.hourly?.[variable] ?? [],
          failed: false,
        };
        previousCache.set(key, { fetchedAt: Date.now(), value });
        return value;
      } catch {
        return { id, runTime: prevEpoch, times: [], values: [], failed: true };
      }
    }),
  );
  return results;
}

// ── 鉛直プロファイル（気圧面） ──
// 上位4モデル×7面×4要素=112変数、7日で消費約11.2回分。開いた時だけ取得。
export const PROFILE_MODEL_IDS = ["ecmwf_ifs025", "gfs_seamless", "jma_msm", "icon_seamless"];
export const PROFILE_LEVELS = [1000, 925, 850, 700, 500, 300, 200];
export const PROFILE_API_COST = apiCost(PROFILE_LEVELS.length * 4 * PROFILE_MODEL_IDS.length, 1, 7);

export function normalizeProfile(data) {
  const times = data.hourly?.time ?? [];
  const byModel = {};
  for (const id of PROFILE_MODEL_IDS) {
    byModel[id] = PROFILE_LEVELS.map((level) => ({
      level,
      temperature: data.hourly?.[`temperature_${level}hPa_${id}`] ?? [],
      dewPoint: data.hourly?.[`dew_point_${level}hPa_${id}`] ?? [],
      windSpeed: data.hourly?.[`wind_speed_${level}hPa_${id}`] ?? [],
      windDirection: data.hourly?.[`wind_direction_${level}hPa_${id}`] ?? [],
    }));
  }
  return { times, byModel };
}

const profileCache = new Map();

export async function fetchProfile(location, { signal } = {}) {
  const key = `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}`;
  const cached = profileCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < MODELS_TTL_MS) {
    return { ...cached.value, stale: false };
  }
  const hourly = PROFILE_LEVELS.flatMap((level) => [
    `temperature_${level}hPa`,
    `dew_point_${level}hPa`,
    `wind_speed_${level}hPa`,
    `wind_direction_${level}hPa`,
  ]).join(",");
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", location.latitude);
  url.searchParams.set("longitude", location.longitude);
  url.searchParams.set("hourly", hourly);
  url.searchParams.set("models", PROFILE_MODEL_IDS.join(","));
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "7");
  url.searchParams.set("wind_speed_unit", "ms");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`profile ${response.status}`);
    const data = await response.json();
    const fetchedAt = Date.now();
    const value = { ...normalizeProfile(data), fetchedAt };
    profileCache.set(key, { fetchedAt, value });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
    throw error;
  }
}
