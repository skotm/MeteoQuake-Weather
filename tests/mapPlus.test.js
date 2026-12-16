import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contourFeatures, fieldAtTime,
  normalizeModelField, normalizeTapWeather, rainOutlook, roundTapCoord,
  sampleWind, scaleBar, windArrowFeatures, windUV,
} from "../src/data/mapPlus.js";
import { GRID_LATS, GRID_LONS } from "../src/data/models.js";

test("スケールは見やすい長さを選ぶ", () => {
  const scale = scaleBar(35, 8);
  assert.ok(scale.meters > 0);
  assert.ok(scale.widthPx > 20 && scale.widthPx <= 95);
  assert.match(scale.label, /km|m/);
  assert.equal(scaleBar(35, Number.NaN), null);
});

test("タップ座標は約1kmに丸める", () => {
  assert.equal(roundTapCoord(35.681234), 35.68);
  assert.equal(roundTapCoord(139.767125), 139.77);
});

test("雨の目安は降り始め・止む・継続・なしを分ける", () => {
  const base = Date.UTC(2026, 11, 16, 0, 0);
  const hourly = (precip) => ({
    time: precip.map((_, i) => new Date(base + i * 3600000).toISOString()),
    precipitation: precip,
  });
  assert.deepEqual(rainOutlook(hourly([0, 0, 1, 1]), base), { kind: "starts", hours: 2 });
  assert.deepEqual(rainOutlook(hourly([1, 1, 0, 0]), base), { kind: "stops", hours: 2 });
  assert.equal(rainOutlook(hourly(Array(14).fill(1)), base).kind, "continues");
  assert.equal(rainOutlook(hourly(Array(14).fill(0)), base).kind, "none");
});

test("タップ地点天気の正規化", () => {
  const now = new Date();
  const times = Array.from({ length: 8 }, (_, i) => new Date(now.getTime() + i * 3600000).toISOString());
  const value = normalizeTapWeather({
    current: {
      temperature_2m: 8.4, apparent_temperature: 6.1, weather_code: 2, is_day: 1,
      wind_speed_10m: 3.2, wind_direction_10m: 320, relative_humidity_2m: 55,
      precipitation: 0,
    },
    hourly: {
      time: times,
      temperature_2m: times.map(() => 8),
      precipitation: times.map(() => 0),
      weather_code: times.map(() => 2),
      is_day: times.map(() => 1),
    },
  }, 35.68, 139.77);
  assert.equal(value.temperature, 8.4);
  assert.equal(value.nextHours.length, 6);
  assert.equal(value.outlook.kind, "none");
});

test("モデル場の正規化は接尾辞あり・なし両対応", () => {
  const data = [
    { hourly: { time: ["2026-12-16T00:00"], pressure_msl: [1013], wind_speed_10m_ecmwf_ifs025: [5] } },
  ];
  const value = normalizeModelField(data, "ecmwf_ifs025");
  assert.deepEqual(value.byVariable.pressure_msl, [[1013]]);
  assert.deepEqual(value.byVariable.wind_speed_10m, [[5]]);
  assert.deepEqual(value.byVariable.geopotential_height_500hPa, [[]]);
});

test("等値線と値ラベルを作る", () => {
  const field = GRID_LATS.map((lat) => GRID_LONS.map((lon) => 1000 + (lon - 129) * 4 + (lat - 31)));
  const { lines, labels } = contourFeatures(field, "isobar");
  assert.ok(lines.length > 0);
  assert.ok(labels.length > 0);
  assert.ok(lines.some((line) => line.properties.major === 1));
  assert.deepEqual(contourFeatures(field, "wind"), { lines: [], labels: [] });
});

test("風矢印は吹いていく向きへ回し弱風を除く", () => {
  const points = GRID_LATS.length * GRID_LONS.length;
  const speed = Array.from({ length: points }, () => [5]);
  const direction = Array.from({ length: points }, () => [0]); // 北風
  speed[0] = [0.2];
  const features = windArrowFeatures(speed, direction, 0);
  assert.equal(features.length, points - 1);
  assert.equal(features[0].properties.rot, 180); // 南へ吹く
});

test("風の成分と格子補間", () => {
  assert.deepEqual(windUV(10, 0), { u: -0, v: -10 }); // 北風は南向き成分
  const speedField = fieldAtTime(
    Array.from({ length: GRID_LATS.length * GRID_LONS.length }, () => [10]), 0,
  );
  const directionField = fieldAtTime(
    Array.from({ length: GRID_LATS.length * GRID_LONS.length }, () => [270]), 0,
  );
  const sampled = sampleWind(speedField, directionField, 35.5, 139.5);
  assert.ok(sampled.u > 9.9); // 西風は東向き成分
  assert.equal(sampleWind(speedField, directionField, 20, 139), null);
});
