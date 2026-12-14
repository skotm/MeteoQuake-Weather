import { test } from "node:test";
import assert from "node:assert/strict";
import { agreementScore, normalizeModelSeries } from "../src/data/models.js";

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
