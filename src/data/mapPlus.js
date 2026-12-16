// 地図タブ追加機能のデータ層（タップ地点天気・モデル場・
// スケール計算）。取得は表示中・操作時だけに限定し、失敗は例外にして
// 呼び出し側で「未確認」と表示させる（正常に見せない）。
import { GRID_LATS, GRID_LONS, MODELS, contourSegments } from "./models.js";

// スケール表示: 中心緯度での 1px あたり距離から、見やすい長さ
// （1/2/5×10^n m）を選んで幅(px)とラベルを返す。
export function scaleBar(latitude, zoom, targetPx = 90) {
  const metersPerPixel = (78271.51696 * Math.cos((latitude * Math.PI) / 180)) / (2 ** zoom);
  if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) return null;
  const targetMeters = metersPerPixel * targetPx;
  const power = 10 ** Math.floor(Math.log10(targetMeters));
  let meters = power;
  for (const candidate of [1, 2, 5, 10]) {
    if (candidate * power <= targetMeters) meters = candidate * power;
  }
  const widthPx = meters / metersPerPixel;
  const label = meters >= 1000 ? `${meters / 1000} km` : `${meters} m`;
  return { meters, widthPx, label };
}

// ---- タップ地点の天気（Open-Meteo、タップ時だけ取得） ----
// 座標は小数2桁（約1km）に丸めてキャッシュし、連続タップでも
// 取得を増やさない。消費は変数10以下・2日で概ね1回分。
const tapCache = new Map();
export const TAP_WEATHER_TTL_MS = 30 * 60 * 1000;

export function roundTapCoord(value) {
  return Math.round(value * 100) / 100;
}

// hourly.time は unixtime（秒）で取る。文字列も念のため受ける。
export function hourlyTimeMs(time) {
  if (typeof time === "number") return time * 1000;
  const ms = new Date(time).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function rainOutlook(hourly, nowMs = Date.now()) {
  // 時間別降水から「降り始め／止む」目安。細かい開始時刻は出せない。
  const times = hourly?.time ?? [];
  const precip = hourly?.precipitation ?? [];
  let startIndex = times.findIndex((time) => (hourlyTimeMs(time) ?? 0) >= nowMs - 3600000);
  if (startIndex < 0) startIndex = 0;
  const wet = (i) => (precip[i] ?? 0) >= 0.1;
  if (wet(startIndex)) {
    for (let i = startIndex + 1; i < Math.min(times.length, startIndex + 12); i += 1) {
      if (!wet(i)) return { kind: "stops", hours: i - startIndex };
    }
    return { kind: "continues", hours: null };
  }
  for (let i = startIndex + 1; i < Math.min(times.length, startIndex + 12); i += 1) {
    if (wet(i)) return { kind: "starts", hours: i - startIndex };
  }
  return { kind: "none", hours: null };
}

export function normalizeTapWeather(data, latitude, longitude) {
  const current = data.current ?? {};
  const hourly = data.hourly ?? {};
  const nowMs = Date.now();
  const times = hourly.time ?? [];
  let start = times.findIndex((time) => (hourlyTimeMs(time) ?? 0) >= nowMs - 3600000);
  if (start < 0) start = 0;
  const nextHours = [];
  for (let i = start; i < Math.min(times.length, start + 6); i += 1) {
    nextHours.push({
      time: hourlyTimeMs(times[i]),
      temperature: hourly.temperature_2m?.[i] ?? null,
      precipitation: hourly.precipitation?.[i] ?? null,
      weatherCode: hourly.weather_code?.[i] ?? null,
      isDay: hourly.is_day?.[i] ?? 1,
    });
  }
  return {
    latitude,
    longitude,
    temperature: current.temperature_2m ?? null,
    apparentTemperature: current.apparent_temperature ?? null,
    weatherCode: current.weather_code ?? null,
    isDay: current.is_day ?? 1,
    windSpeed: current.wind_speed_10m ?? null,
    windDirection: current.wind_direction_10m ?? null,
    humidity: current.relative_humidity_2m ?? null,
    precipitation: current.precipitation ?? null,
    nextHours,
    outlook: rainOutlook(hourly, nowMs),
    fetchedAt: nowMs,
  };
}

export async function fetchTapWeather(latitude, longitude, { signal } = {}) {
  const lat = roundTapCoord(latitude);
  const lon = roundTapCoord(longitude);
  const key = `${lat},${lon}`;
  const cached = tapCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < TAP_WEATHER_TTL_MS) {
    return { ...cached.value, stale: false };
  }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(lat));
  url.searchParams.set("longitude", String(lon));
  url.searchParams.set(
    "current",
    "temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,wind_speed_10m,wind_direction_10m,is_day",
  );
  url.searchParams.set("hourly", "temperature_2m,precipitation,weather_code,is_day");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("timeformat", "unixtime");
  url.searchParams.set("forecast_days", "2");
  url.searchParams.set("wind_speed_unit", "ms");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`open-meteo ${response.status}`);
    const value = normalizeTapWeather(await response.json(), lat, lon);
    tapCache.set(key, { fetchedAt: value.fetchedAt, value });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
    throw error;
  }
}

// ---- モデル場（等圧線・500hPa高度・風） ----
// 選択モデル1つ・開いたときだけ取得。格子は既存の日本周辺1°格子
// （270地点）。消費は地点ごとの下限1回が支配的で、1変数でも4変数でも
// 同じ約270回分になるため、等圧線・500hPa高度・風の4変数を1回に
// 束ねて取り、要素切替・粒子表示を追加消費なしにする。
// 1時間キャッシュし、失敗時は古いキャッシュを stale として返す。
export const MODEL_FIELD_VARS = {
  isobar: { hourly: ["pressure_msl"], unit: "hPa", step: 4, majorStep: 20 },
  height500: { hourly: ["geopotential_height_500hPa"], unit: "m", step: 60, majorStep: 300 },
  wind: { hourly: ["wind_speed_10m", "wind_direction_10m"], unit: "m/s" },
};
export const MODEL_FIELD_IDS = Object.keys(MODEL_FIELD_VARS);
export const MODEL_FIELD_API_COST = GRID_LATS.length * GRID_LONS.length;

const fieldCache = new Map();
export const MODEL_FIELD_TTL_MS = 60 * 60 * 1000;

export const MODEL_FIELD_HOURLY = [
  "pressure_msl", "geopotential_height_500hPa", "wind_speed_10m", "wind_direction_10m",
];

export function normalizeModelField(data, modelId) {
  const locations = Array.isArray(data) ? data : [data];
  const times = locations[0]?.hourly?.time ?? [];
  const byVariable = {};
  for (const variable of MODEL_FIELD_HOURLY) {
    // [地点][時刻]。単一モデル指定時は無接尾辞、念のため接尾辞付きも拾う。
    byVariable[variable] = locations.map(
      (loc) => loc.hourly?.[`${variable}_${modelId}`] ?? loc.hourly?.[variable] ?? [],
    );
  }
  return { times, byVariable };
}

export async function fetchModelField(modelId, { signal } = {}) {
  const model = MODELS.find((item) => item.id === modelId) ?? MODELS[0];
  const key = model.id;
  const cached = fieldCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < MODEL_FIELD_TTL_MS) {
    return { ...cached.value, stale: false };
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
  url.searchParams.set("hourly", MODEL_FIELD_HOURLY.join(","));
  url.searchParams.set("models", model.id);
  url.searchParams.set("timezone", "Asia/Tokyo");
  url.searchParams.set("forecast_days", "4");
  url.searchParams.set("wind_speed_unit", "ms");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`open-meteo ${response.status}`);
    const fetchedAt = Date.now();
    const value = { ...normalizeModelField(await response.json(), model.id), fetchedAt, modelId: model.id };
    fieldCache.set(key, { fetchedAt, value });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
    throw error;
  }
}

// 時刻 index の場を [緯度][経度] に並べ直す。
export function fieldAtTime(values, timeIndex) {
  const field = [];
  let point = 0;
  for (let j = 0; j < GRID_LATS.length; j += 1) {
    const row = [];
    for (let i = 0; i < GRID_LONS.length; i += 1) {
      row.push(values?.[point]?.[timeIndex] ?? null);
      point += 1;
    }
    field.push(row);
  }
  return field;
}

// 等値線の GeoJSON。level ごとに線分をまとめ、主線（major）を分ける。
// 値ラベルは線分の中点に置く（格子1°の粗さを過信させないため間引く）。
export function contourFeatures(field, varId) {
  const def = MODEL_FIELD_VARS[varId];
  if (!def?.step) return { lines: [], labels: [] };
  const flat = field.flat().filter((v) => v != null && Number.isFinite(v));
  if (flat.length === 0) return { lines: [], labels: [] };
  const min = Math.min(...flat);
  const max = Math.max(...flat);
  const start = Math.ceil(min / def.step) * def.step;
  const lines = [];
  const labels = [];
  for (let level = start; level <= max; level += def.step) {
    const segments = contourSegments(field, GRID_LATS, GRID_LONS, level);
    if (segments.length === 0) continue;
    const major = ((level % def.majorStep) + def.majorStep) % def.majorStep === 0;
    lines.push({
      type: "Feature",
      properties: { level, major: major ? 1 : 0 },
      geometry: {
        type: "MultiLineString",
        coordinates: segments.map(([x1, y1, x2, y2]) => [[x1, y1], [x2, y2]]),
      },
    });
    // ラベルは最も長い線分の中点に1つだけ
    let best = null;
    let bestLength = 0;
    for (const [x1, y1, x2, y2] of segments) {
      const length = (x2 - x1) ** 2 + (y2 - y1) ** 2;
      if (length > bestLength) {
        bestLength = length;
        best = [(x1 + x2) / 2, (y1 + y2) / 2];
      }
    }
    if (best) {
      labels.push({
        type: "Feature",
        properties: { level, label: String(level) },
        geometry: { type: "Point", coordinates: best },
      });
    }
  }
  return { lines, labels };
}

// 風矢印の GeoJSON。風向は「吹いてくる向き」なので、矢印は
// 吹いていく向き（+180°）へ回す。弱風は出さない。
export function windArrowFeatures(speedValues, directionValues, timeIndex) {
  const features = [];
  let point = 0;
  for (let j = 0; j < GRID_LATS.length; j += 1) {
    for (let i = 0; i < GRID_LONS.length; i += 1) {
      const speed = speedValues?.[point]?.[timeIndex] ?? null;
      const direction = directionValues?.[point]?.[timeIndex] ?? null;
      point += 1;
      if (speed == null || direction == null || speed < 1) continue;
      features.push({
        type: "Feature",
        properties: {
          speed,
          rot: (direction + 180) % 360,
          size: Math.min(1.6, 0.7 + speed / 15),
        },
        geometry: { type: "Point", coordinates: [GRID_LONS[i], GRID_LATS[j]] },
      });
    }
  }
  return features;
}

// 風の u/v（吹いていく向きの成分）。パーティクル用。
export function windUV(speed, directionDeg) {
  if (speed == null || directionDeg == null) return null;
  const rad = (directionDeg * Math.PI) / 180;
  return { u: -speed * Math.sin(rad), v: -speed * Math.cos(rad) };
}

// 格子風の双線形補間。格子外は null。
export function sampleWind(speedField, directionField, latitude, longitude) {
  const fx = longitude - GRID_LONS[0];
  const fy = latitude - GRID_LATS[0];
  if (fx < 0 || fy < 0 || fx > GRID_LONS.length - 1 || fy > GRID_LATS.length - 1) return null;
  const i = Math.min(GRID_LONS.length - 2, Math.floor(fx));
  const j = Math.min(GRID_LATS.length - 2, Math.floor(fy));
  const tx = fx - i;
  const ty = fy - j;
  let u = 0;
  let v = 0;
  let weightSum = 0;
  const corners = [
    [j, i, (1 - tx) * (1 - ty)],
    [j, i + 1, tx * (1 - ty)],
    [j + 1, i, (1 - tx) * ty],
    [j + 1, i + 1, tx * ty],
  ];
  for (const [jj, ii, weight] of corners) {
    const uv = windUV(speedField?.[jj]?.[ii], directionField?.[jj]?.[ii]);
    if (!uv || weight === 0) continue;
    u += uv.u * weight;
    v += uv.v * weight;
    weightSum += weight;
  }
  if (weightSum === 0) return null;
  return { u: u / weightSum, v: v / weightSum };
}
