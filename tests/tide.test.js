import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchTide, jstDateStr, jstTimeLabel, nearestTideStation, normalizeTide,
  parseTideStations, TIDE_MAX_DISTANCE_KM,
} from "../src/data/tide.js";

// JST 2026-12-16 12:00
const NOW = Date.parse("2026-12-16T12:00:00+09:00");

const AREA = {
  a: {
    name: "区域A",
    class30s: [{
      stations: [
        { code: "100001", name: "検潮所A", typeName: "気象庁", reference: "TP", lat: 35.0, lon: 139.0 },
        { code: "100002", name: "検潮所B", typeName: "気象庁", reference: "TP", lat: 36.0, lon: 140.0 },
        { code: "100003", name: "座標なし", lat: null, lon: null },
      ],
    }],
  },
};

// 天文潮位が周期12時間・振幅50cmの正弦波、偏差+5cm固定の合成観測。
function syntheticObs(startIso, hours) {
  const startMs = Date.parse(startIso);
  const tide = [];
  const departure = [];
  for (let sec = 0; sec < hours * 3600; sec += 15) {
    const astro = 100 + 50 * Math.sin((2 * Math.PI * (startMs + sec * 1000)) / (12 * 3600 * 1000));
    tide.push(Math.round(astro + 5));
    departure.push(5);
  }
  return { time: startIso, interval: 15, tide, departure };
}

test("jstDateStr / jstTimeLabel は端末のタイムゾーンに依らずJST", () => {
  assert.equal(jstDateStr(NOW), "20261216");
  assert.equal(jstDateStr(Date.parse("2026-12-15T16:30:00Z")), "20261216");
  assert.equal(jstTimeLabel(NOW), "12:00");
});

test("parseTideStations は座標のある検潮所だけを残す", () => {
  const stations = parseTideStations(AREA);
  assert.equal(stations.length, 2);
  assert.equal(stations[0].code, "100001");
  assert.equal(stations[0].areaName, "区域A");
  assert.deepEqual(parseTideStations(null), []);
});

test("nearestTideStation は距離つきで最寄りを返す", () => {
  const stations = parseTideStations(AREA);
  const near = nearestTideStation(stations, { latitude: 35.05, longitude: 139.05 });
  assert.equal(near.code, "100001");
  assert.ok(near.distanceKm > 5 && near.distanceKm < 9);
  assert.equal(nearestTideStation([], { latitude: 35, longitude: 139 }), null);
});

test("normalizeTide は直近24時間の推移・現在値・上げ下げを組み立てる", () => {
  const value = normalizeTide(
    [syntheticObs("2026-12-15T00:00:00+09:00", 24), syntheticObs("2026-12-16T00:00:00+09:00", 12)],
    NOW,
  );
  assert.ok(value);
  assert.equal(value.windowEndMs - value.windowStartMs, 24 * 3600 * 1000);
  assert.ok(value.points.length >= 140 && value.points.length <= 145);
  assert.ok(value.points.every((point) => point.astro != null && point.tide - point.astro > 3));
  assert.equal(value.current.departureCm, 5);
  assert.ok(["rising", "falling", "slack"].includes(value.trend));
});

test("満潮・干潮は天文潮位の山・谷から交互に取り出す", () => {
  const value = normalizeTide(
    [syntheticObs("2026-12-15T00:00:00+09:00", 24), syntheticObs("2026-12-16T00:00:00+09:00", 12)],
    NOW,
  );
  assert.ok(value.extrema.length >= 3 && value.extrema.length <= 5);
  for (let i = 1; i < value.extrema.length; i += 1) {
    assert.notEqual(value.extrema[i].kind, value.extrema[i - 1].kind);
    assert.ok(value.extrema[i].timeMs > value.extrema[i - 1].timeMs);
  }
  for (const extremum of value.extrema) {
    if (extremum.kind === "high") assert.ok(extremum.levelCm > 140);
    else assert.ok(extremum.levelCm < 60);
    assert.ok(extremum.timeMs >= value.windowStartMs);
  }
});

test("normalizeTide はデータ不足を null にする", () => {
  assert.equal(normalizeTide([], NOW), null);
  assert.equal(normalizeTide([{ time: "bad", tide: [1], departure: [0] }], NOW), null);
});

test("fetchTide は遠い地点では null、近い地点では前日+当日の観測を返す", async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes("tide_area")) return { ok: true, json: async () => AREA };
    const day = url.includes("20261215") ? "2026-12-15" : "2026-12-16";
    const hours = day.endsWith("15") ? 24 : 12;
    return { ok: true, json: async () => syntheticObs(`${day}T00:00:00+09:00`, hours) };
  };
  const far = await fetchTide(
    { latitude: 35.0 + (TIDE_MAX_DISTANCE_KM + 30) / 111, longitude: 139.0 },
    { fetchImpl, nowMs: NOW, useCache: false },
  );
  // 検潮所B（36,140）にも遠い座標であることを前提に null を確認する。
  assert.equal(far, null);
  assert.equal(urls.filter((url) => url.includes("tide_obs")).length, 0);

  const near = await fetchTide(
    { latitude: 35.05, longitude: 139.05 },
    { fetchImpl, nowMs: NOW, useCache: false },
  );
  assert.equal(near.station.code, "100001");
  assert.ok(near.distanceKm < TIDE_MAX_DISTANCE_KM);
  assert.ok(near.extrema.length >= 3);
  assert.ok(urls.some((url) => url.includes("tide_obs_20261215_100001")));
  assert.ok(urls.some((url) => url.includes("tide_obs_20261216_100001")));
});

test("fetchTide は観測が両日とも取れなければ例外にする", async () => {
  const fetchImpl = async (url) =>
    url.includes("tide_area")
      ? { ok: true, json: async () => AREA }
      : { ok: false, status: 404, json: async () => ({}) };
  await assert.rejects(
    () => fetchTide({ latitude: 35.05, longitude: 139.05 }, { fetchImpl, nowMs: NOW, useCache: false }),
  );
});
