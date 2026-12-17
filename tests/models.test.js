import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agreementScore,
  normalizeModelSeries,
  normalizeModelGrid,
  precip3h,
  precipColor,
  seriesStats,
  contourSegments,
  GRID_POINTS,
  GRID_API_COST,
  normalizeModelDetail,
  seriesForVariable,
  valueRange,
  MODELS,
  MODEL_VARIABLES,
  MODELS_FORECAST_DAYS,
  MODELS_API_COST,
  ENSEMBLE_API_COST,
  ENSEMBLE_MODELS,
  ENSEMBLE_WEATHER_TYPES,
  ensembleApiCost,
  classifyEnsembleWeather,
  ensembleAgreementGrade,
  PROFILE_API_COST,
  normalizeEnsemble,
  percentile,
  alignSeries,
  normalizeProfile,
  PROFILE_MODEL_IDS,
  diffValue,
  diffColor,
  gridDiffField,
  nearestGridPoint,
  gridPointSnapshot,
  gridPointSeries,
  GRID_LATS,
  GRID_LONS,
} from "../src/data/models.js";

test("モデル系列を正規化できる", () => {
  const value = normalizeModelSeries(
    {
      hourly: {
        time: ["2026-12-15T09:00", "2026-12-15T10:00"],
        temperature_2m_jma_msm: [8, 9],
        temperature_2m_gfs_seamless: [7.5, null],
      },
    },
    ["jma_msm", "gfs_seamless"],
    "temperature_2m",
  );
  assert.equal(value.series[0].values[1], 9);
  assert.equal(value.series[1].values[1], null);
});

test("一致度はモデルが近いほど高い", () => {
  const close = agreementScore(
    [{ values: [10, 11] }, { values: [10.2, 11.1] }],
    "temperature_2m",
  );
  const far = agreementScore(
    [{ values: [10, 11] }, { values: [18, 20] }],
    "temperature_2m",
  );
  assert.ok(close > far);
});

test("格子データをモデルごとに正規化できる", () => {
  const value = normalizeModelGrid(
    [
      { hourly: { time: ["2026-12-15T09:00"], precipitation_gfs_seamless: [1], temperature_850hPa_gfs_seamless: [2] } },
      { hourly: { time: ["2026-12-15T09:00"], precipitation_gfs_seamless: [3], temperature_850hPa_gfs_seamless: [4] } },
    ],
    ["gfs_seamless"],
  );
  assert.equal(value.models[0].precip[1][0], 3);
  assert.equal(value.models[0].temp850[0][0], 2);
  assert.equal(GRID_POINTS, 270);
  assert.equal(GRID_API_COST, 432);
});

test("3時間積算と降水色", () => {
  assert.equal(precip3h([1, 2, 3, 4], 2), 6);
  assert.equal(precip3h([1, null, 3], 2), null);
  assert.equal(precip3h([1, 2, 3], 1), null);
  assert.equal(precipColor(0.05), null);
  assert.equal(precipColor(0.1), "#9ca3af");
  assert.equal(precipColor(120), "#312e81");
});

test("平均とばらつき帯", () => {
  const stats = seriesStats([{ values: [10, null] }, { values: [14, 20] }]);
  assert.deepEqual(stats.mean, [12, 20]);
  assert.deepEqual(stats.min, [10, 20]);
  assert.deepEqual(stats.max, [14, 20]);
});

test("等値線の線分を引ける", () => {
  const field = [[-3, 3], [-3, 3]];
  const segments = contourSegments(field, [35, 36], [139, 140], 0);
  assert.equal(segments.length, 1);
  assert.ok(Math.abs(segments[0][0] - 139.5) < 1e-9);
  assert.equal(contourSegments([[null, 3], [-3, 3]], [35, 36], [139, 140], 0).length, 0);
});

test("8モデル・13変数を正規化できる", () => {
  assert.equal(MODELS.length, 8);
  assert.equal(MODEL_VARIABLES.length, 13);
  assert.ok(MODELS.some((m) => m.id === "ecmwf_aifs025_single" && m.ai));
  assert.ok(MODELS.some((m) => m.id === "ncep_aigfs025" && m.ai));
  const detail = normalizeModelDetail(
    { hourly: { time: ["2026-12-16T00:00", "2026-12-16T01:00"],
      pressure_msl_ecmwf_ifs025: [1013, 1012],
      geopotential_height_500hPa_ncep_aigfs025: [5600, null] } },
    ["ecmwf_ifs025", "ncep_aigfs025"],
  );
  assert.equal(detail.byModel.ecmwf_ifs025.pressure_msl[1], 1012);
  assert.equal(detail.byModel.ncep_aigfs025.geopotential_height_500hPa[1], null);
  assert.equal(seriesForVariable(detail, ["ecmwf_ifs025"], "pressure_msl")[0].values[0], 1013);
});

test("モデル間の幅（風向は円上）", () => {
  assert.equal(valueRange([10, 14, null], "temperature_2m"), 4);
  assert.equal(valueRange([350, 10], "wind_direction_10m"), 20);
  assert.equal(valueRange([10], "temperature_2m"), null);
  // 風向の一致度は0/360を跨いでも高くなる
  const score = agreementScore([{ values: [359] }, { values: [1] }], "wind_direction_10m");
  assert.ok(score > 95);
});

test("取得は16日で、凡例に予報期間が入る", () => {
  assert.equal(MODELS_FORECAST_DAYS, 16);
  for (const model of MODELS) {
    assert.match(model.detailJa, /\d+日$/);
    assert.ok(model.detailJa.length <= 16, model.detailJa);
  }
});

test("追加変数と消費目安", () => {
  const ids = MODEL_VARIABLES.map((v) => v.id);
  for (const id of ["cape", "freezing_level_height", "snowfall", "cloud_cover", "dew_point_2m", "precipitation_probability"]) {
    assert.ok(ids.includes(id), id);
  }
  assert.ok(Math.abs(MODELS_API_COST - 11.9) < 0.1);
  assert.ok(Math.abs(ENSEMBLE_API_COST - 32.8) < 0.1);
  assert.ok(Math.abs(PROFILE_API_COST - 11.2) < 0.1);
  // 一致度は追加変数でも計算できる
  const score = agreementScore([{ values: [100] }, { values: [2000] }], "cape");
  assert.ok(score < 50);
});

test("アンサンブル集計（平均・帯・降水確率）", () => {
  const hourly = { time: ["2026-12-16T00:00", "2026-12-16T01:00"] };
  hourly.temperature_2m = [10, null];
  hourly.precipitation = [0, 0.2];
  for (let i = 1; i <= 50; i += 1) {
    const key = `temperature_2m_member${String(i).padStart(2, "0")}`;
    hourly[key] = [10 + i * 0.1, null];
    hourly[`precipitation_member${String(i).padStart(2, "0")}`] = [i <= 25 ? 0.2 : 0, 0];
  }
  const ens = normalizeEnsemble({ hourly });
  assert.equal(ens.members, 51);
  assert.ok(ens.mean[0] > 12 && ens.mean[0] < 13);
  assert.ok(ens.p10[0] < ens.mean[0] && ens.p90[0] > ens.mean[0]);
  // 0.1mm超は 25/51
  assert.ok(Math.abs(ens.precipProb[0] - (25 / 51) * 100) < 0.01);
  assert.equal(ens.mean[1], null);
  assert.equal(percentile([0, 10], 0.5), 5);
});

test("前回ランの時刻合わせ", () => {
  const aligned = alignSeries(
    ["2026-12-16T00:00", "2026-12-16T01:00", "2026-12-16T02:00"],
    ["2026-12-16T01:00", "2026-12-16T02:00"],
    [5, 6],
  );
  assert.deepEqual(aligned, [null, 5, 6]);
  // seamless の読み替え先が全モデルにある
  for (const model of MODELS) {
    assert.ok(model.singleRunId && model.metaSlug && model.runIntervalHours > 0, model.id);
  }
  assert.equal(MODELS.find((m) => m.id === "gfs_seamless").singleRunId, "gfs_global");
  assert.equal(MODELS.find((m) => m.id === "icon_seamless").singleRunId, "icon_global");
});

test("鉛直プロファイル正規化", () => {
  const profile = normalizeProfile({
    hourly: {
      time: ["2026-12-16T00:00"],
      temperature_850hPa_ecmwf_ifs025: [-2],
      dew_point_850hPa_ecmwf_ifs025: [-5],
      wind_speed_850hPa_ecmwf_ifs025: [8],
      wind_direction_850hPa_ecmwf_ifs025: [315],
    },
  });
  assert.equal(PROFILE_MODEL_IDS.length, 4);
  const row850 = profile.byModel.ecmwf_ifs025.find((r) => r.level === 850);
  assert.equal(row850.temperature[0], -2);
  assert.equal(row850.windDirection[0], 315);
});

test("差分値は欠測を含むと null、符号はA−B", () => {
  assert.equal(diffValue(5, 2), 3);
  assert.equal(diffValue(2, 5), -3);
  assert.equal(diffValue(null, 2), null);
  assert.equal(diffValue(5, null), null);
  assert.equal(diffValue(Number.NaN, 2), null);
});

test("差分色は0付近と欠測で無色、正負で色相が分かれる", () => {
  assert.equal(diffColor("precip", 0.4), null);
  assert.equal(diffColor("precip", -0.4), null);
  assert.equal(diffColor("temp850", 0.9), null);
  assert.equal(diffColor("precip", null), null);
  assert.ok(diffColor("precip", 3));
  assert.notEqual(diffColor("precip", 3), diffColor("precip", -3));
  assert.notEqual(diffColor("temp850", 4), diffColor("temp850", -4));
  // 大きい差ほど濃い段階になる
  assert.notEqual(diffColor("precip", 0.6), diffColor("precip", 25));
});

test("差分場は欠測格子を塗らない", () => {
  const points = GRID_LATS.length * GRID_LONS.length;
  const make = (precip, temp) => ({
    id: "x",
    precip: Array.from({ length: points }, () => [precip, precip, precip]),
    temp850: Array.from({ length: points }, () => [temp, temp, temp]),
  });
  const a = make(2, -3);
  const b = make(1, 1);
  b.temp850[0] = [null, null, null];
  const precipField = gridDiffField(a, b, "precip", 2);
  assert.equal(precipField[0][0], 3); // (2*3) - (1*3)
  const tempField = gridDiffField(a, b, "temp850", 2);
  assert.equal(tempField[0][0], null);
  assert.equal(tempField[0][1], -4);
});

test("最寄り格子は丸めて範囲内に寄せる", () => {
  const point = nearestGridPoint(35.68, 139.77);
  assert.equal(point.lat, 36);
  assert.equal(point.lon, 140);
  assert.equal(point.pointIndex, point.latIndex * GRID_LONS.length + point.lonIndex);
  const edge = nearestGridPoint(20, 160);
  assert.equal(edge.lat, GRID_LATS[0]);
  assert.equal(edge.lon, GRID_LONS[GRID_LONS.length - 1]);
});

test("格子点スナップショットと時系列", () => {
  const models = [
    { id: "a", precip: [[1, 2, 3]], temp850: [[-6, -5, -4]] },
    { id: "b", precip: [[0, 0, 1]], temp850: [[-2, null, 0]] },
  ];
  const snapshot = gridPointSnapshot(models, 0, 2);
  assert.equal(snapshot.rows[0].precip, 6);
  assert.equal(snapshot.rows[1].temp850, 0);
  assert.equal(snapshot.precipRange, 5);
  assert.equal(snapshot.temp850Range, 4);
  assert.deepEqual(gridPointSeries(models[0], "precip", 0, 3), [null, null, 6]);
  assert.deepEqual(gridPointSeries(models[1], "temp850", 0, 3), [-2, null, 0]);
});

test("アンサンブル天気種類の判定（独自目安）", () => {
  assert.equal(classifyEnsembleWeather({ code: 0, cloud: 5, precip: 0, snowfall: 0, temp: 10 }).type, "clear");
  assert.equal(classifyEnsembleWeather({ code: 2, cloud: 35, precip: 0, snowfall: 0, temp: 10 }).type, "partly");
  assert.equal(classifyEnsembleWeather({ code: 2, cloud: 65, precip: 0, snowfall: 0, temp: 10 }).type, "sunDark");
  assert.equal(classifyEnsembleWeather({ code: 3, cloud: 85, precip: 0, snowfall: 0, temp: 10 }).type, "cloudy");
  assert.equal(classifyEnsembleWeather({ code: 3, cloud: 98, precip: 0, snowfall: 0, temp: 10 }).type, "darkCloud");
  assert.equal(classifyEnsembleWeather({ code: 61, cloud: 100, precip: 1, snowfall: 0, temp: 10 }).type, "rain");
  assert.equal(classifyEnsembleWeather({ code: 71, cloud: 100, precip: 0.5, snowfall: 0.4, temp: 0 }).type, "snow");
  assert.equal(classifyEnsembleWeather({ code: 71, cloud: 100, precip: 0.5, snowfall: 0.4, temp: 1.5 }).type, "sleet");
  assert.equal(classifyEnsembleWeather({ code: 66, cloud: 100, precip: 0.5, snowfall: 0, temp: 1 }).type, "sleet");
  assert.equal(classifyEnsembleWeather({ code: 95, cloud: 100, precip: 2, snowfall: 0, temp: 25 }).thunder, true);
  assert.equal(classifyEnsembleWeather({ code: 61, cloud: 100, precip: 2, snowfall: 0, temp: 25, cape: 2000 }).thunder, true);
  assert.equal(classifyEnsembleWeather({ code: 61, cloud: 100, precip: 0.2, snowfall: 0, temp: 25, cape: 2000 }).thunder, false);
  assert.equal(ENSEMBLE_WEATHER_TYPES.length, 8);
  assert.equal(ensembleAgreementGrade(85), "A");
  assert.equal(ensembleAgreementGrade(50), "C");
  assert.equal(ensembleAgreementGrade(20), "E");
  assert.equal(ensembleAgreementGrade(null), null);
});

test("アンサンブル天気種類の割合集計とモデル別消費", () => {
  const hourly = { time: ["2026-12-16T00:00", "2026-12-16T01:00"] };
  // メンバー0=晴れ、1=雨、2=雪、3=欠測
  hourly.temperature_2m = [10, null];
  hourly.precipitation = [0, null];
  hourly.weather_code = [0, null];
  hourly.cloud_cover = [0, null];
  hourly.snowfall = [0, null];
  const members = [
    { temp: 10, precip: 1, code: 61, cloud: 100, snow: 0 },
    { temp: 0, precip: 0.5, code: 71, cloud: 100, snow: 0.4 },
    { temp: null, precip: null, code: null, cloud: null, snow: null },
  ];
  members.forEach((m, i) => {
    const suffix = `_member${String(i + 1).padStart(2, "0")}`;
    hourly[`temperature_2m${suffix}`] = [m.temp, null];
    hourly[`precipitation${suffix}`] = [m.precip, null];
    hourly[`weather_code${suffix}`] = [m.code, null];
    hourly[`cloud_cover${suffix}`] = [m.cloud, null];
    hourly[`snowfall${suffix}`] = [m.snow, null];
  });
  const ens = normalizeEnsemble({ hourly });
  assert.ok(Math.abs(ens.weatherShares.clear[0] - 100 / 3) < 0.01);
  assert.ok(Math.abs(ens.weatherShares.rain[0] - 100 / 3) < 0.01);
  assert.ok(Math.abs(ens.weatherShares.snow[0] - 100 / 3) < 0.01);
  assert.equal(ens.weatherShares.clear[1], null);
  assert.equal(ens.agreement[1], null);
  // モデル別消費: IFS ENS 6変数、AIFS ENS は cape なしで5変数
  const ifs = ENSEMBLE_MODELS.find((m) => m.id === "ecmwf_ifs025");
  const aifs = ENSEMBLE_MODELS.find((m) => m.id === "ecmwf_aifs025");
  const gefs = ENSEMBLE_MODELS.find((m) => m.id === "ncep_gefs025");
  assert.ok(Math.abs(ensembleApiCost(ifs) - 32.8) < 0.1);
  assert.ok(Math.abs(ensembleApiCost(aifs) - 27.3) < 0.1);
  assert.ok(Math.abs(ensembleApiCost(gefs) - 18.6) < 0.1);
});
