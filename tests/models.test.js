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

test("8モデル・7変数を正規化できる", () => {
  assert.equal(MODELS.length, 8);
  assert.equal(MODEL_VARIABLES.length, 7);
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
