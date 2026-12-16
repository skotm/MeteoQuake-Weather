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

import {
  MODEL_FIELD_HOURLY, MODEL_FIELD_IDS, MODEL_FILL_BOUNDS, fetchModelField,
  modelFieldHasOutput, modelFieldValuesAtTime, modelFillColorAt,
  modelFillFeatures, modelFillImageData, modelFillStyle, nearestTimeIndex,
  nextParticleBudget, particleCountForArea, particleSpawnBounds,
  sampleFieldBilinear,
} from "../src/data/mapPlus.js";

test("モデル場は10変数を束ねる（消費据え置きの上限）", () => {
  assert.equal(MODEL_FIELD_HOURLY.length, 10);
  assert.deepEqual(MODEL_FIELD_IDS, [
    "isobar", "height500", "wind", "precip", "temp2m", "temp850",
    "cloud", "humidity", "cape",
  ]);
});

test("面塗りの色段階と格子セル", () => {
  assert.equal(modelFillStyle("precip", 0.05), null);
  assert.ok(modelFillStyle("precip", 3));
  assert.equal(modelFillStyle("cape", 50), null);
  assert.ok(modelFillStyle("cape", 1500).opacity > modelFillStyle("cape", 150).opacity);
  assert.equal(modelFillStyle("cloud", null), null);
  const points = GRID_LATS.length * GRID_LONS.length;
  const values = Array.from({ length: points }, () => 80);
  const features = modelFillFeatures(values, "cloud");
  assert.equal(features.length, points);
  const ring = features[0].geometry.coordinates[0];
  assert.deepEqual(ring[0], [GRID_LONS[0] - 0.5, GRID_LATS[0] - 0.5]);
  assert.deepEqual(ring[2], [GRID_LONS[0] + 0.5, GRID_LATS[0] + 0.5]);
});

test("面塗りの双線形補間は格子点で一致し欠測を再配分する", () => {
  const points = GRID_LATS.length * GRID_LONS.length;
  const values = Array.from({ length: points }, (_, p) => p);
  // 格子点ちょうどではその点の値
  const at = (lat, lon) => values[(lat - GRID_LATS[0]) * GRID_LONS.length + (lon - GRID_LONS[0])];
  assert.equal(sampleFieldBilinear(values, 35, 139), at(35, 139));
  // 中点は4点の平均
  const mid = (at(35, 139) + at(35, 140) + at(36, 139) + at(36, 140)) / 4;
  assert.equal(sampleFieldBilinear(values, 35.5, 139.5), mid);
  // 格子外0.5°までは端の値を伸ばす
  assert.equal(sampleFieldBilinear(values, GRID_LATS[0] - 0.5, GRID_LONS[0] - 0.5), at(31, 129));
  // 欠測の角は重みを除く
  const holed = [...values];
  holed[(35 - GRID_LATS[0]) * GRID_LONS.length + (139 - GRID_LONS[0])] = null;
  const expected = (at(35, 140) + at(36, 139) + at(36, 140)) / 3;
  assert.equal(sampleFieldBilinear(holed, 35.5, 139.5), expected);
  assert.equal(sampleFieldBilinear(Array(points).fill(null), 35, 139), null);
});

test("補間表示の色は段階間を連続補間し下限未満で薄れる", () => {
  // 段階ちょうどでは段階の色・不透明度
  assert.deepEqual(modelFillColorAt("cloud", 10), [0x8b, 0x98, 0xa5, Math.round(255 * 0.145)]);
  // 段階間は中間の不透明度
  const mid = modelFillColorAt("cloud", 20);
  assert.ok(mid[3] > modelFillColorAt("cloud", 10)[3]);
  assert.ok(mid[3] < modelFillColorAt("cloud", 30)[3]);
  // 最初の段階未満は薄れ、離れると消える
  const faint = modelFillColorAt("cloud", 5);
  assert.ok(faint && faint[3] < modelFillColorAt("cloud", 10)[3]);
  assert.equal(modelFillColorAt("cloud", -15), null);
  assert.equal(modelFillColorAt("precip", 0), null);
  assert.equal(modelFillColorAt("cape", null), null);
  assert.equal(modelFillColorAt("isobar", 1013), null); // 等値線変数は対象外
  // 降水は対数軸: 1と10の中間（約3.16）で色が両段階の間になる
  const precipMid = modelFillColorAt("precip", Math.sqrt(10));
  assert.ok(precipMid && precipMid[3] > 0);
});

test("補間面塗り画像は格子セル外縁の範囲で画素を作る", () => {
  assert.deepEqual(MODEL_FILL_BOUNDS, { west: 128.5, east: 146.5, south: 30.5, north: 45.5 });
  const points = GRID_LATS.length * GRID_LONS.length;
  const values = Array.from({ length: points }, () => 80);
  const image = modelFillImageData(values, "cloud", 36, 30);
  assert.equal(image.data.length, 36 * 30 * 4);
  // 一様な場では全画素が同じ色で不透明度を持つ
  assert.ok(image.data[3] > 0);
  assert.equal(image.data[3], image.data[image.data.length - 1]);
  const empty = modelFillImageData(Array(points).fill(0), "precip", 8, 8);
  assert.ok(empty.data.every((v) => v === 0));
});

test("降水量は3時間積算、欠測はnull", () => {
  const data = { byVariable: { precipitation: [[1, 2, 3, null]] } };
  assert.deepEqual(modelFieldValuesAtTime(data, "precip", 2), [6]);
  assert.deepEqual(modelFieldValuesAtTime(data, "precip", 3), [null]);
  assert.deepEqual(modelFieldValuesAtTime(data, "precip", 1), [null]);
});

test("出力なしモデル×変数を判定する", () => {
  const data = {
    byVariable: {
      cape: [[null, null]], temperature_2m: [[8, 9]],
      wind_speed_10m: [[3]], wind_direction_10m: [[null]],
    },
  };
  assert.equal(modelFieldHasOutput(data, "cape"), false);
  assert.equal(modelFieldHasOutput(data, "temp2m"), true);
  assert.equal(modelFieldHasOutput(data, "wind"), false);
  assert.equal(modelFieldHasOutput(null, "cape"), false);
});

test("850hPa気温は0℃線だけ主線、ラベル換算できる", () => {
  const field = GRID_LATS.map((lat) => GRID_LONS.map((lon) => (lon - 137) * 3 + (lat - 38)));
  const { lines, labels } = contourFeatures(field, "temp850", {
    labelFor: (level) => String(Math.round(level * 9 / 5 + 32)),
  });
  const majors = lines.filter((line) => line.properties.major === 1);
  assert.ok(majors.length >= 1);
  assert.ok(majors.every((line) => line.properties.level === 0));
  assert.ok(labels.some((label) => label.properties.label === "32")); // 0℃=32°F
});

test("現在時刻に最も近いコマ", () => {
  const times = ["2026-12-16T00:00", "2026-12-16T01:00", "2026-12-16T02:00"];
  assert.equal(nearestTimeIndex(times, new Date("2026-12-16T01:20").getTime()), 1);
  assert.equal(nearestTimeIndex([], Date.now()), -1);
});

test("粒子密度は面積比で増え上限がある", () => {
  assert.equal(particleCountForArea("medium", 390, 700), 640);
  assert.equal(particleCountForArea("standard", 390, 700), 320);
  assert.ok(particleCountForArea("medium", 844, 390) > 640);
  assert.ok(particleCountForArea("max", 2560, 1440) <= 2400);
  assert.equal(particleCountForArea("unknown", 390, 700), 640);
});

test("粒子はフレーム時間が長いときだけ自動で間引く", () => {
  assert.equal(nextParticleBudget(1600, 20), 1600);
  assert.equal(nextParticleBudget(1600, 50), 1200);
  assert.equal(nextParticleBudget(100, 90), 80);
});

test("粒子の発生範囲は画面＋余白と格子の重なり", () => {
  const bounds = particleSpawnBounds({ west: 138, east: 140, south: 35, north: 36 });
  assert.ok(bounds.west < 138 && bounds.east > 140);
  assert.ok(bounds.south < 35 && bounds.north > 36);
  const edge = particleSpawnBounds({ west: 145, east: 150, south: 35, north: 36 });
  assert.equal(edge.east, GRID_LONS[GRID_LONS.length - 1]);
  assert.equal(particleSpawnBounds({ west: 160, east: 165, south: 35, north: 36 }), null);
  assert.equal(particleSpawnBounds(null), null);
});

test("モデル場キャッシュは直近2モデル分まで", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return {
      ok: true,
      json: async () => [{ hourly: { time: ["2026-12-16T00:00"], pressure_msl: [1013] } }],
    };
  };
  try {
    await fetchModelField("ecmwf_ifs025");
    await fetchModelField("gfs_seamless");
    await fetchModelField("jma_gsm");
    assert.equal(calls, 3);
    await fetchModelField("jma_gsm"); // キャッシュ内
    assert.equal(calls, 3);
    await fetchModelField("ecmwf_ifs025"); // 破棄済みなので再取得
    assert.equal(calls, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("850hPa気温の-6℃線だけ強調フラグが立つ", () => {
  const field = GRID_LATS.map((lat) => GRID_LONS.map((lon) => (lon - 137) * 3 + (lat - 38) - 6));
  const { lines } = contourFeatures(field, "temp850");
  const emphasized = lines.filter((line) => line.properties.emphasis === 1);
  assert.ok(emphasized.length >= 1);
  assert.ok(emphasized.every((line) => line.properties.level === -6));
  const pressureField = GRID_LATS.map((lat) => GRID_LONS.map((lon) => 1000 + (lon - 129) * 4 + (lat - 31)));
  const { lines: pressureLines } = contourFeatures(pressureField, "isobar");
  assert.ok(pressureLines.every((line) => line.properties.emphasis === 0));
});
