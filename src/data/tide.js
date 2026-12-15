// 気象庁 bosai の潮位観測（ホーム用）。
// bosai の JSON は画面表示用データで公式APIではない（DATA_SOURCES.md）。
// 観測ファイルは現在時刻までの実測潮位（tide）と潮位偏差（departure、
// 実測−天文潮位）だけを含み、未来の推算潮位は含まれない。そのため
// 直近24時間の実測・天文潮位の推移と、その範囲で確認できた満潮・干潮を出す。
// 取得失敗時は呼び出し側で「未確認」と表示し、正常に見せない。

export const TIDE_TTL_MS = 15 * 60 * 1000;
// これより遠い検潮所しか無い地点（内陸・海外）では潮位を出さない。
export const TIDE_MAX_DISTANCE_KM = 60;

const TIDE_AREA_URL = "https://www.jma.go.jp/bosai/tidelevel/const/tide_area.json";
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 観測ファイル名に使う JST の YYYYMMDD。端末のタイムゾーンに依らない。
export function jstDateStr(ms) {
  const d = new Date(ms + JST_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

// JST の "HH:MM"。
export function jstTimeLabel(ms) {
  const d = new Date(ms + JST_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// JST の "M/D"。
export function jstDayLabel(ms) {
  const d = new Date(ms + JST_OFFSET_MS);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

export function parseTideStations(data) {
  const stations = [];
  for (const class20 of Object.values(data ?? {})) {
    for (const class30 of class20?.class30s ?? []) {
      for (const st of class30?.stations ?? []) {
        if (st?.code == null || !Number.isFinite(st.lat) || !Number.isFinite(st.lon)) continue;
        stations.push({
          code: String(st.code),
          name: st.name ?? "",
          areaName: class20?.name ?? "",
          typeName: st.typeName ?? "",
          reference: st.reference ?? "",
          latitude: st.lat,
          longitude: st.lon,
        });
      }
    }
  }
  return stations;
}

export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function nearestTideStation(stations, location) {
  let best = null;
  for (const station of stations) {
    const km = distanceKm(location, station);
    if (!best || km < best.distanceKm) best = { ...station, distanceKm: km };
  }
  return best;
}

// 観測ファイル群を時刻順の標本列にする。天文潮位は実測−偏差で逆算する。
function tideSamples(obsList) {
  const byTime = new Map();
  for (const obs of obsList) {
    const startMs = Date.parse(obs?.time ?? "");
    const intervalMs = (obs?.interval || 15) * 1000;
    if (!Number.isFinite(startMs) || !Array.isArray(obs?.tide)) continue;
    obs.tide.forEach((tide, i) => {
      const departure = Array.isArray(obs.departure) ? obs.departure[i] : null;
      const timeMs = startMs + i * intervalMs;
      byTime.set(timeMs, {
        timeMs,
        tide: Number.isFinite(tide) ? tide : null,
        astro:
          Number.isFinite(tide) && Number.isFinite(departure) ? tide - departure : null,
      });
    });
  }
  return [...byTime.values()].sort((a, b) => a.timeMs - b.timeMs);
}

// 指定幅のバケットで平均し、描画・極値判定に使える粗さにする。
function bucketize(samples, bucketMs, key) {
  const buckets = new Map();
  for (const sample of samples) {
    const value = sample[key];
    if (value == null) continue;
    const start = Math.floor(sample.timeMs / bucketMs) * bucketMs;
    const bucket = buckets.get(start) ?? { timeMs: start + bucketMs / 2, sum: 0, count: 0 };
    bucket.sum += value;
    bucket.count += 1;
    buckets.set(start, bucket);
  }
  return [...buckets.values()]
    .sort((a, b) => a.timeMs - b.timeMs)
    .map((bucket) => ({ timeMs: bucket.timeMs, value: bucket.sum / bucket.count }));
}

// 天文潮位の山・谷から満潮・干潮を取り出す。気象による偏差で時刻が
// ずれないよう実測ではなく天文潮位で判定し、小さな揺れは捨てる。
export function tideExtrema(samples, windowStartMs, windowEndMs) {
  const series = bucketize(samples, 5 * 60 * 1000, "astro");
  if (series.length < 3) return [];
  const smoothed = series.map((point, i) => {
    const from = Math.max(0, i - 3);
    const to = Math.min(series.length - 1, i + 3);
    let sum = 0;
    for (let j = from; j <= to; j += 1) sum += series[j].value;
    return { ...point, smooth: sum / (to - from + 1) };
  });

  const candidates = [];
  for (let i = 1; i < smoothed.length - 1; i += 1) {
    const prev = smoothed[i - 1];
    const point = smoothed[i];
    const next = smoothed[i + 1];
    // 欠測をまたいだ山・谷は確認できないものとして捨てる。
    if (point.timeMs - prev.timeMs > 30 * 60 * 1000) continue;
    if (next.timeMs - point.timeMs > 30 * 60 * 1000) continue;
    const before = point.smooth - prev.smooth;
    const after = next.smooth - point.smooth;
    if (before > 0 && after < 0) candidates.push({ kind: "high", ...point });
    else if (before < 0 && after > 0) candidates.push({ kind: "low", ...point });
  }

  // 満潮と干潮が交互になるよう整理し、差の小さい揺れを落とす。
  const kept = [];
  for (const candidate of candidates) {
    const last = kept[kept.length - 1];
    if (!last) {
      kept.push(candidate);
    } else if (candidate.kind === last.kind) {
      const moreExtreme =
        candidate.kind === "high" ? candidate.value > last.value : candidate.value < last.value;
      if (moreExtreme) kept[kept.length - 1] = candidate;
    } else if (Math.abs(candidate.value - last.value) >= 3) {
      kept.push(candidate);
    }
  }

  return kept
    .filter(
      (point) =>
        point.timeMs >= windowStartMs &&
        // 最新標本のすぐ手前の山・谷は、まだ反転を確認できない。
        point.timeMs <= windowEndMs - 20 * 60 * 1000,
    )
    .map((point) => ({ kind: point.kind, timeMs: point.timeMs, levelCm: Math.round(point.value) }));
}

export function normalizeTide(obsList, nowMs) {
  const samples = tideSamples(obsList).filter((sample) => sample.timeMs <= nowMs + 60 * 1000);
  const windowStartMs = nowMs - 24 * 60 * 60 * 1000;
  const inWindow = samples.filter((sample) => sample.timeMs >= windowStartMs);
  const tideBuckets = bucketize(inWindow, 10 * 60 * 1000, "tide");
  const astroBuckets = new Map(
    bucketize(inWindow, 10 * 60 * 1000, "astro").map((point) => [point.timeMs, point.value]),
  );
  const points = tideBuckets.map((point) => ({
    timeMs: point.timeMs,
    tide: point.value,
    astro: astroBuckets.get(point.timeMs) ?? null,
  }));
  const currentSample = [...samples].reverse().find((sample) => sample.tide != null);
  if (!currentSample || points.length < 6) return null;

  // 上げ潮・下げ潮は天文潮位の直近30分の傾きで判定する。
  const astroSeries = bucketize(samples, 5 * 60 * 1000, "astro");
  const lastAstro = astroSeries[astroSeries.length - 1] ?? null;
  const earlierAstro = lastAstro
    ? [...astroSeries].reverse().find((point) => point.timeMs <= lastAstro.timeMs - 30 * 60 * 1000)
    : null;
  let trend = "slack";
  if (lastAstro && earlierAstro && lastAstro.timeMs > earlierAstro.timeMs) {
    const slopePerHour =
      ((lastAstro.value - earlierAstro.value) / (lastAstro.timeMs - earlierAstro.timeMs)) *
      60 * 60 * 1000;
    trend = slopePerHour > 1 ? "rising" : slopePerHour < -1 ? "falling" : "slack";
  }

  return {
    windowStartMs,
    windowEndMs: nowMs,
    points,
    extrema: tideExtrema(samples, windowStartMs, currentSample.timeMs),
    current: {
      timeMs: currentSample.timeMs,
      levelCm: Math.round(currentSample.tide),
      departureCm:
        currentSample.astro == null
          ? null
          : Math.round(currentSample.tide - currentSample.astro),
    },
    trend,
  };
}

let stationsCache = null;
const resultCache = new Map();

async function fetchJson(fetchImpl, url) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`tide ${response.status}`);
  return response.json();
}

// 最寄り検潮所が遠い地点では null（表示しない）。取得失敗は例外にする。
export async function fetchTide(location, { fetchImpl = fetch, nowMs = Date.now(), useCache = true } = {}) {
  let stationList = useCache ? stationsCache : null;
  if (!stationList) {
    stationList = parseTideStations(await fetchJson(fetchImpl, TIDE_AREA_URL));
    if (stationList.length === 0) throw new Error("tide stations empty");
    if (useCache) stationsCache = stationList;
  }
  const station = nearestTideStation(stationList, location);
  if (!station || station.distanceKm > TIDE_MAX_DISTANCE_KM) return null;

  const cached = useCache ? resultCache.get(station.code) : null;
  if (cached && nowMs - cached.fetchedAt < TIDE_TTL_MS) {
    return { ...cached.core, station, distanceKm: station.distanceKm, fetchedAt: cached.fetchedAt };
  }

  const dateStrs = [jstDateStr(nowMs - 24 * 60 * 60 * 1000), jstDateStr(nowMs)];
  const settled = await Promise.allSettled(
    dateStrs.map((dateStr) =>
      fetchJson(
        fetchImpl,
        `https://www.jma.go.jp/bosai/tidelevel/data/tide/tide_obs_${dateStr}_${station.code}.json`,
      ),
    ),
  );
  const obsList = settled.filter((entry) => entry.status === "fulfilled").map((entry) => entry.value);
  if (obsList.length === 0) throw new Error("tide obs unavailable");
  const core = normalizeTide(obsList, nowMs);
  if (!core) throw new Error("tide obs insufficient");
  if (useCache) resultCache.set(station.code, { fetchedAt: nowMs, core });
  return { ...core, station, distanceKm: station.distanceKm, fetchedAt: nowMs };
}
