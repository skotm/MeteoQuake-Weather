import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RISK_ELEMENTS, RISK_INDEX_URL, RISK_LEGEND_LEVELS, pickRiskEntry, riskTileUrl,
} from "../src/data/risk.js";

const BASE = "https://www.jma.go.jp/bosai/jmatile/data/risk";

test("要素は土砂と大雨の2つで、旧・浸水/洪水は含まない", () => {
  assert.deepEqual(RISK_ELEMENTS, ["land", "rain_mesh"]);
  assert.equal(RISK_INDEX_URL, `${BASE}/targetTimes.json`);
});

test("凡例は黄→赤→紫→黒の4段階（警戒レベル2〜5）", () => {
  assert.deepEqual(RISK_LEGEND_LEVELS.map((item) => item.level), [2, 3, 4, 5]);
  assert.deepEqual(
    RISK_LEGEND_LEVELS.map((item) => item.color),
    ["#f2e700", "#ff2800", "#aa00aa", "#0c000c"],
  );
  assert.equal(new Set(RISK_LEGEND_LEVELS.map((item) => item.id)).size, 4);
});

test("最新コマを選び、memberはエントリの値をそのまま使う", () => {
  // 実測した形: 直近のコマは member が immed0 等、古いコマは none。
  // 並び順に頼らないよう、わざと時系列を崩して渡す。
  const times = [
    { basetime: "20260101001000", validtime: "20260101001000", member: "none", elements: ["land", "rain_mesh"] },
    { basetime: "20260101003000", validtime: "20260101003000", member: "immed0", elements: ["land", "rain_mesh"] },
    { basetime: "20260101002000", validtime: "20260101002000", member: "immed1", elements: ["land", "rain_mesh"] },
  ];
  const entry = pickRiskEntry(times, "rain_mesh");
  assert.equal(entry.validtime, "20260101003000");
  assert.equal(
    riskTileUrl(entry, "rain_mesh"),
    `${BASE}/20260101003000/immed0/20260101003000/surf/rain_mesh/{z}/{x}/{y}.png`,
  );
  const land = pickRiskEntry(times, "land");
  assert.equal(
    riskTileUrl(land, "land"),
    `${BASE}/20260101003000/immed0/20260101003000/surf/land/{z}/{x}/{y}.png`,
  );
});

test("該当要素が無い・形式が違う場合は代用せず null", () => {
  const times = [
    { basetime: "20260101000000", validtime: "20260101000000", member: "none", elements: ["land"] },
    { validtime: "20260101001000", elements: ["rain_mesh"] },
    null,
  ];
  assert.equal(pickRiskEntry(times, "rain_mesh"), null);
  assert.equal(pickRiskEntry(times, "inund"), null);
  assert.equal(pickRiskEntry(null, "land"), null);
  assert.equal(pickRiskEntry([], "land"), null);
});

test("member が無いエントリは none に落とす", () => {
  const entry = { basetime: "20260101000000", validtime: "20260101000000" };
  assert.ok(riskTileUrl(entry, "land").includes("/none/20260101000000/surf/land/"));
});
