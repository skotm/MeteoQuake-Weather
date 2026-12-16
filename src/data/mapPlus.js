// 地図タブ追加機能のデータ層（タップ地点天気・モデル場・
// スケール計算）。取得は表示中・操作時だけに限定し、失敗は例外にして
// 呼び出し側で「未確認」と表示させる（正常に見せない）。
import {
  GRID_LATS, GRID_LONS, MODELS, PRECIP_STOPS, contourSegments, precip3h, precipColor,
} from "./models.js";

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

// ---- モデル場（等圧線・500hPa高度・風・降水・気温・雲量・湿度・CAPE） ----
// 選択モデル1つ・開いたときだけ取得。格子は既存の日本周辺1°格子
// （270地点）。消費は地点ごとの下限1回が支配的で、10変数までは
// 同じ約270回分になるため、10変数を1回に束ねて取り、要素切替・
// 粒子表示を追加消費なしにする。
// 1時間キャッシュ（保持は直近2モデル分まで）し、失敗時は古い
// キャッシュを stale として返す。
// 面塗りの既定は格子セルそのままで、補間で細部を作らない。
// 補間オン時は双線形補間の画像に切り替える（凡例注記で明示する）。
// 色は [下限値, 色, 不透明度] の段階で、凡例と共通に使う。
export const MODEL_FIELD_VARS = {
  isobar: { kind: "contour", hourly: ["pressure_msl"], unit: "hPa", step: 4, majorStep: 20 },
  height500: { kind: "contour", hourly: ["geopotential_height_500hPa"], unit: "m", step: 60, majorStep: 300 },
  wind: { kind: "wind", hourly: ["wind_speed_10m", "wind_direction_10m"], unit: "m/s" },
  precip: {
    kind: "fill", hourly: ["precipitation"], unit: "mm/3h", accumulationHours: 3,
    stops: PRECIP_STOPS.map(([value, color]) => [value, color, 0.62]),
  },
  temp2m: { kind: "contour", hourly: ["temperature_2m"], unit: "°C", step: 2, majorStep: 10, temperature: true },
  // emphasisLevel: 雪の目安になる-6℃線だけ太線・強調色で描く（固定）。
  temp850: { kind: "contour", hourly: ["temperature_850hPa"], unit: "°C", step: 3, majorStep: 0, temperature: true, emphasisLevel: -6 },
  cloud: {
    kind: "fill", hourly: ["cloud_cover"], unit: "%",
    stops: [10, 30, 50, 70, 90].map((value) => [value, "#8b98a5", 0.1 + (value / 100) * 0.45]),
  },
  humidity: {
    kind: "fill", hourly: ["relative_humidity_2m"], unit: "%",
    stops: [30, 50, 70, 85, 95].map((value) => [value, "#0e7490", 0.12 + (value / 100) * 0.5]),
  },
  cape: {
    kind: "fill", hourly: ["cape"], unit: "J/kg",
    stops: [
      [100, "#facc15", 0.4], [250, "#f59e0b", 0.5], [500, "#ea580c", 0.55],
      [1000, "#dc2626", 0.6], [2000, "#9333ea", 0.62], [3000, "#581c87", 0.65],
    ],
  },
};
export const MODEL_FIELD_IDS = Object.keys(MODEL_FIELD_VARS);
export const MODEL_FIELD_API_COST = GRID_LATS.length * GRID_LONS.length;

const fieldCache = new Map();
export const MODEL_FIELD_TTL_MS = 60 * 60 * 1000;
export const MODEL_FIELD_CACHE_LIMIT = 2;

export const MODEL_FIELD_HOURLY = [
  "pressure_msl", "geopotential_height_500hPa", "wind_speed_10m", "wind_direction_10m",
  "precipitation", "temperature_2m", "temperature_850hPa", "cloud_cover",
  "relative_humidity_2m", "cape",
];

// 選択変数にそのモデルの出力があるか。無い組み合わせは補間や
// 他モデル代替をせず「出力なし」と明示するために使う。
export function modelFieldHasOutput(data, varId) {
  const def = MODEL_FIELD_VARS[varId];
  if (!def || !data?.byVariable) return false;
  return def.hourly.every((variable) => (
    (data.byVariable[variable] ?? []).some(
      (series) => (series ?? []).some((value) => value != null && Number.isFinite(value)),
    )
  ));
}

// 時刻 index の値を地点順の配列で返す。降水量は3時間積算
// （欠測があれば null）に直す。
export function modelFieldValuesAtTime(data, varId, timeIndex) {
  const def = MODEL_FIELD_VARS[varId];
  const series = data?.byVariable?.[def?.hourly[0]] ?? [];
  if (def?.accumulationHours === 3) {
    return series.map((values) => precip3h(values, timeIndex));
  }
  return series.map((values) => values?.[timeIndex] ?? null);
}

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
    // 直近に使った順へ寄せ、保持上限の破棄対象から外す。
    fieldCache.delete(key);
    fieldCache.set(key, cached);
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
    fieldCache.delete(key);
    fieldCache.set(key, { fetchedAt, value });
    // 10変数×96時刻×270地点は保持メモリが大きいため直近2モデル分まで。
    while (fieldCache.size > MODEL_FIELD_CACHE_LIMIT) {
      fieldCache.delete(fieldCache.keys().next().value);
    }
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
export function contourFeatures(field, varId, { labelFor } = {}) {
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
    // majorStep=0 は0の線だけ主線（850hPa気温の0℃線）。
    const major = def.majorStep === 0
      ? level === 0
      : ((level % def.majorStep) + def.majorStep) % def.majorStep === 0;
    lines.push({
      type: "Feature",
      properties: {
        level,
        major: major ? 1 : 0,
        emphasis: def.emphasisLevel != null && level === def.emphasisLevel ? 1 : 0,
      },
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
        properties: { level, label: labelFor ? labelFor(level) : String(level) },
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

// 面塗りの色。段階の下限未満・欠測は null（描かない）。
export function modelFillStyle(varId, value) {
  const def = MODEL_FIELD_VARS[varId];
  if (!def?.stops || value == null || !Number.isFinite(value)) return null;
  if (varId === "precip") {
    const color = precipColor(value);
    return color ? { color, opacity: 0.62 } : null;
  }
  let style = null;
  for (const [threshold, color, opacity] of def.stops) {
    if (value >= threshold) style = { color, opacity };
  }
  return style;
}

// 面塗りの格子セル GeoJSON。値はセル中心の格子点値で、補間はしない。
// 境界を薄く残して1°格子の粗さが見えるようにする（描画側）。
export function modelFillFeatures(values, varId) {
  const features = [];
  let point = 0;
  for (let j = 0; j < GRID_LATS.length; j += 1) {
    for (let i = 0; i < GRID_LONS.length; i += 1) {
      const value = values?.[point] ?? null;
      point += 1;
      const style = modelFillStyle(varId, value);
      if (!style) continue;
      const lon = GRID_LONS[i];
      const lat = GRID_LATS[j];
      features.push({
        type: "Feature",
        properties: { value, color: style.color, opacity: style.opacity },
        geometry: {
          type: "Polygon",
          coordinates: [[
            [lon - 0.5, lat - 0.5], [lon + 0.5, lat - 0.5],
            [lon + 0.5, lat + 0.5], [lon - 0.5, lat + 0.5],
            [lon - 0.5, lat - 0.5],
          ]],
        },
      });
    }
  }
  return features;
}

// ---- 面塗りの補間表示 ----
// 格子点値を双線形補間し、色も段階間を連続補間した画像を作る。
// 画像の範囲は格子セルの外縁（格子点±0.5°）で、セル表示と重なる。
// 行はメルカトルY等間隔に取り、imageソースの線形配置とずれない
// ようにする（緯度等間隔だと北ほど位置がずれる）。
export const MODEL_FILL_BOUNDS = {
  west: GRID_LONS[0] - 0.5,
  east: GRID_LONS[GRID_LONS.length - 1] + 0.5,
  south: GRID_LATS[0] - 0.5,
  north: GRID_LATS[GRID_LATS.length - 1] + 0.5,
};

// 格子値（地点順）の双線形補間。格子点の外側0.5°までは端の値を
// そのまま伸ばし（セル表示と同じ範囲を塗る）、欠測の角は重みを
// 除いて再配分する。全て欠測なら null。
export function sampleFieldBilinear(values, latitude, longitude) {
  const fx = Math.max(0, Math.min(GRID_LONS.length - 1, longitude - GRID_LONS[0]));
  const fy = Math.max(0, Math.min(GRID_LATS.length - 1, latitude - GRID_LATS[0]));
  const i = Math.min(GRID_LONS.length - 2, Math.floor(fx));
  const j = Math.min(GRID_LATS.length - 2, Math.floor(fy));
  const tx = fx - i;
  const ty = fy - j;
  const corners = [
    [j, i, (1 - tx) * (1 - ty)],
    [j, i + 1, tx * (1 - ty)],
    [j + 1, i, (1 - tx) * ty],
    [j + 1, i + 1, tx * ty],
  ];
  let sum = 0;
  let weightSum = 0;
  for (const [jj, ii, weight] of corners) {
    const value = values?.[jj * GRID_LONS.length + ii];
    if (value == null || !Number.isFinite(value) || weight === 0) continue;
    sum += value * weight;
    weightSum += weight;
  }
  return weightSum > 0 ? sum / weightSum : null;
}

function hexToRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// 補間表示の色。段階の色・不透明度を値で連続補間する。降水量と
// CAPEは段階間隔が指数的なので対数軸で補間する。最初の段階未満は
// 段階間隔1つ分で不透明度を0へ落とし、硬い縁を作らない。
export function modelFillColorAt(varId, value) {
  const def = MODEL_FIELD_VARS[varId];
  if (!def?.stops || value == null || !Number.isFinite(value)) return null;
  const logScale = varId === "precip" || varId === "cape";
  if (logScale && value <= 0) return null;
  const axis = (v) => (logScale ? Math.log10(v) : v);
  const x = axis(value);
  const stops = def.stops;
  const first = stops[0];
  if (x < axis(first[0])) {
    const fadeWidth = axis(stops[1][0]) - axis(first[0]);
    const factor = 1 - (axis(first[0]) - x) / fadeWidth;
    if (factor <= 0) return null;
    const [r, g, b] = hexToRgb(first[1]);
    return [r, g, b, Math.round(255 * first[2] * factor)];
  }
  for (let k = 0; k < stops.length - 1; k += 1) {
    const [v0, c0, o0] = stops[k];
    const [v1, c1, o1] = stops[k + 1];
    if (x > axis(v1)) continue;
    const t = (x - axis(v0)) / (axis(v1) - axis(v0));
    const rgb0 = hexToRgb(c0);
    const rgb1 = hexToRgb(c1);
    return [
      Math.round(rgb0[0] + (rgb1[0] - rgb0[0]) * t),
      Math.round(rgb0[1] + (rgb1[1] - rgb0[1]) * t),
      Math.round(rgb0[2] + (rgb1[2] - rgb0[2]) * t),
      Math.round(255 * (o0 + (o1 - o0) * t)),
    ];
  }
  const last = stops[stops.length - 1];
  const [r, g, b] = hexToRgb(last[1]);
  return [r, g, b, Math.round(255 * last[2])];
}

const mercatorY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const latFromMercatorY = (y) => ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI;

// 補間面塗りのRGBA画素列（canvas不要の純関数）。既定は0.05°刻み
// 相当で、地図側の線形拡大と合わせて滑らかに見せる。
export function modelFillImageData(values, varId, width = 360, height = 300) {
  const data = new Uint8ClampedArray(width * height * 4);
  const { west, east, south, north } = MODEL_FILL_BOUNDS;
  const yNorth = mercatorY(north);
  const ySouth = mercatorY(south);
  for (let row = 0; row < height; row += 1) {
    const y = yNorth + ((row + 0.5) / height) * (ySouth - yNorth);
    const lat = latFromMercatorY(y);
    for (let col = 0; col < width; col += 1) {
      const lon = west + ((col + 0.5) / width) * (east - west);
      const color = modelFillColorAt(varId, sampleFieldBilinear(values, lat, lon));
      if (!color) continue;
      const offset = (row * width + col) * 4;
      data[offset] = color[0];
      data[offset + 1] = color[1];
      data[offset + 2] = color[2];
      data[offset + 3] = color[3];
    }
  }
  return { width, height, data };
}

// 現在時刻に最も近いコマ。時刻バーの目盛り強調に使う。
export function nearestTimeIndex(times, nowMs = Date.now()) {
  let best = -1;
  let bestDiff = Infinity;
  (times ?? []).forEach((time, index) => {
    const ms = new Date(time).getTime();
    if (!Number.isFinite(ms)) return;
    const diff = Math.abs(ms - nowMs);
    if (diff < bestDiff) { bestDiff = diff; best = index; }
  });
  return best;
}

// ---- 風パーティクル密度 ----
// 密度は縦画面（約390×700px）で見える個数を基準にし、画面面積比で
// 増やす（上限あり）。密度が上がるほど線は細く・薄くする。
export const PARTICLE_DENSITIES = {
  standard: { count: 320, lineWidth: 1.1, alpha: 0.55 },
  medium: { count: 640, lineWidth: 1.0, alpha: 0.45 },
  dense: { count: 1000, lineWidth: 0.9, alpha: 0.38 },
  max: { count: 1600, lineWidth: 0.8, alpha: 0.32 },
};
export const PARTICLE_DENSITY_IDS = Object.keys(PARTICLE_DENSITIES);
const PARTICLE_BASE_AREA = 390 * 700;
const PARTICLE_MAX_COUNT = 2400;

export function particleCountForArea(densityId, width, height) {
  const base = PARTICLE_DENSITIES[densityId]?.count ?? PARTICLE_DENSITIES.medium.count;
  if (!(width > 0) || !(height > 0)) return base;
  const ratio = Math.min(2, Math.max(0.5, (width * height) / PARTICLE_BASE_AREA));
  return Math.min(PARTICLE_MAX_COUNT, Math.round(base * ratio));
}

// フレーム時間が目標（33ms）を継続的に超えたら粒子数を段階的に減らす。
// 選択した密度は上限として扱い、増やす方向には戻さない。
export function nextParticleBudget(current, avgFrameMs, minCount = 80) {
  if (!Number.isFinite(avgFrameMs) || avgFrameMs <= 40) return current;
  return Math.max(minCount, Math.floor(current * 0.75));
}

// 粒子の発生範囲。画面範囲＋余白（約20%）と格子範囲の重なり。
// 重なりが無ければ null（その領域では粒子を出さない）。
export function particleSpawnBounds(bounds, marginRatio = 0.2) {
  if (!bounds) return null;
  const width = bounds.east - bounds.west;
  const height = bounds.north - bounds.south;
  if (!(width > 0) || !(height > 0)) return null;
  const west = Math.max(GRID_LONS[0], bounds.west - width * marginRatio);
  const east = Math.min(GRID_LONS[GRID_LONS.length - 1], bounds.east + width * marginRatio);
  const south = Math.max(GRID_LATS[0], bounds.south - height * marginRatio);
  const north = Math.min(GRID_LATS[GRID_LATS.length - 1], bounds.north + height * marginRatio);
  if (east <= west || north <= south) return null;
  return { west, east, south, north };
}

export function randomParticlePoint(bounds, random = Math.random) {
  return {
    lon: bounds.west + random() * (bounds.east - bounds.west),
    lat: bounds.south + random() * (bounds.north - bounds.south),
  };
}
