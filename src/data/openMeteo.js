// Open-Meteo クライアント。無料枠は非商用のみ（DATA_SOURCES.md）。
// 取得は利用者のブラウザから直接行い、TTLキャッシュで回数を抑える。
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
export const HOME_TTL_MS = 30 * 60 * 1000;

const cache = new Map();

// オフライン再起動でも前回データを「古い」と明示して出せるよう、
// ホーム天気の最終取得分だけブラウザ内に保持する。
const PERSIST_KEY = "mqw.homeWeatherCache";
function loadPersisted() {
  try {
    if (typeof localStorage === "undefined") return;
    const raw = JSON.parse(localStorage.getItem(PERSIST_KEY) ?? "{}");
    for (const [key, entry] of Object.entries(raw)) {
      if (entry && Number.isFinite(entry.fetchedAt) && entry.value?.current) {
        cache.set(key, entry);
      }
    }
  } catch { /* 壊れていたら無視 */ }
}
function persist() {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(PERSIST_KEY, JSON.stringify(Object.fromEntries(cache)));
  } catch { /* 容量不足などは無視 */ }
}
loadPersisted();

export function isJapanLocation(location) {
  return (
    location.latitude >= 20 && location.latitude <= 46 &&
    location.longitude >= 122 && location.longitude <= 154
  );
}

function cacheKey(location) {
  return `${location.latitude.toFixed(3)},${location.longitude.toFixed(3)}`;
}

export function normalizeHomeWeather(data, fetchedAt) {
  const current = data.current ?? {};
  const hourlyTimes = data.hourly?.time ?? [];
  const allHourly = hourlyTimes.map((time, i) => ({
    time,
    temperature: data.hourly.temperature_2m?.[i] ?? null,
    precipitationProbability: data.hourly.precipitation_probability?.[i] ?? null,
    precipitation: data.hourly.precipitation?.[i] ?? null,
    weatherCode: data.hourly.weather_code?.[i] ?? null,
    windSpeed: data.hourly.wind_speed_10m?.[i] ?? null,
    uvIndex: data.hourly.uv_index?.[i] ?? null,
    visibility: data.hourly.visibility?.[i] ?? null,
    dewPoint: data.hourly.dew_point_2m?.[i] ?? null,
    pressure: data.hourly.pressure_msl?.[i] ?? null,
    isDay: data.hourly.is_day?.[i] == null ? null : data.hourly.is_day[i] === 1,
  }));
  const nowIndex = Math.max(0, hourlyTimes.findIndex((time) => time >= (current.time ?? "")));
  const hourly = allHourly.slice(nowIndex, nowIndex + 48);
  // 一日の帯用に、今日0時〜23時の分をそのまま残す。
  const todayDate = (current.time ?? hourlyTimes[0] ?? "").slice(0, 10);
  const todayHourly = allHourly.filter((hour) => hour.time.slice(0, 10) === todayDate);
  const daily = (data.daily?.time ?? []).map((date, i) => ({
    date,
    weatherCode: data.daily.weather_code?.[i] ?? null,
    tempMax: data.daily.temperature_2m_max?.[i] ?? null,
    tempMin: data.daily.temperature_2m_min?.[i] ?? null,
    precipitationProbability: data.daily.precipitation_probability_max?.[i] ?? null,
    sunrise: data.daily.sunrise?.[i] ?? null,
    sunset: data.daily.sunset?.[i] ?? null,
  }));
  return {
    source: "open-meteo",
    fetchedAt,
    timezone: data.timezone ?? "",
    current: {
      time: current.time ?? null,
      temperature: current.temperature_2m ?? null,
      apparentTemperature: current.apparent_temperature ?? null,
      humidity: current.relative_humidity_2m ?? null,
      weatherCode: current.weather_code ?? null,
      windSpeed: current.wind_speed_10m ?? null,
      windDirection: current.wind_direction_10m ?? null,
      windGusts: current.wind_gusts_10m ?? null,
      pressure: current.pressure_msl ?? null,
      precipitation: current.precipitation ?? null,
      isDay: current.is_day === 1,
    },
    hourly,
    todayHourly,
    daily,
  };
}

export async function fetchHomeWeather(location, { signal, force = false } = {}) {
  const key = cacheKey(location);
  const cached = cache.get(key);
  if (!force && cached && Date.now() - cached.fetchedAt < HOME_TTL_MS) {
    return { ...cached.value, stale: false, fromCache: true };
  }
  const url = new URL(FORECAST_URL);
  url.searchParams.set("latitude", location.latitude);
  url.searchParams.set("longitude", location.longitude);
  url.searchParams.set(
    "current",
    "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
  );
  url.searchParams.set(
    "hourly",
    "temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m,uv_index,visibility,dew_point_2m,is_day,pressure_msl",
  );
  url.searchParams.set(
    "daily",
    "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
  );
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "8");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`open-meteo ${response.status}`);
    const data = await response.json();
    const fetchedAt = Date.now();
    const value = normalizeHomeWeather(data, fetchedAt);
    cache.set(key, { fetchedAt, value });
    persist();
    return { ...value, stale: false, fromCache: false };
  } catch (error) {
    // 失敗時は古いキャッシュを「古い」と明示して返す。無ければ失敗をそのまま投げる。
    if (cached) return { ...cached.value, stale: true, fromCache: true };
    throw error;
  }
}

// ---- 大気質（AQI）----
export const AQI_TTL_MS = 30 * 60 * 1000;
const aqiCache = new Map();

export function aqiLabel(usAqi, locale) {
  if (usAqi == null || !Number.isFinite(usAqi)) return "";
  const bands = [
    [50, "良い", "Good"],
    [100, "普通", "Moderate"],
    [150, "敏感な人は注意", "Unhealthy for sensitive groups"],
    [200, "健康に良くない", "Unhealthy"],
    [300, "かなり悪い", "Very unhealthy"],
    [Infinity, "危険", "Hazardous"],
  ];
  const band = bands.find(([max]) => usAqi <= max);
  return locale === "ja" ? band[1] : band[2];
}

export async function fetchAirQuality(location, { signal } = {}) {
  const key = cacheKey(location);
  const cached = aqiCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < AQI_TTL_MS) return { ...cached.value, stale: false };
  const url = new URL("https://air-quality-api.open-meteo.com/v1/air-quality");
  url.searchParams.set("latitude", location.latitude);
  url.searchParams.set("longitude", location.longitude);
  url.searchParams.set("current", "us_aqi,european_aqi,pm2_5,pm10");
  try {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`air-quality ${response.status}`);
    const data = await response.json();
    const value = {
      usAqi: data.current?.us_aqi ?? null,
      europeanAqi: data.current?.european_aqi ?? null,
      pm25: data.current?.pm2_5 ?? null,
      pm10: data.current?.pm10 ?? null,
      fetchedAt: Date.now(),
    };
    aqiCache.set(key, { fetchedAt: value.fetchedAt, value });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
    throw error;
  }
}
