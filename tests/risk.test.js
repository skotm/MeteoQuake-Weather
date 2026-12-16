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

import { riskLevelForPixel, riskTilePixel } from "../src/data/risk.js";

test("タップ位置のタイルとピクセルが求まる", () => {
  const tile = riskTilePixel(139.7, 35.7, 10);
  assert.equal(tile.z, 10);
  assert.ok(tile.x >= 0 && tile.x < 1024 && tile.y >= 0 && tile.y < 1024);
  assert.ok(tile.px >= 0 && tile.px <= 255 && tile.py >= 0 && tile.py <= 255);
  // 経度が増えればタイルも東へ進む
  assert.ok(riskTilePixel(140.7, 35.7, 10).x > tile.x);
});

test("ピクセル色から危険度を読む。透明は色なし", () => {
  assert.equal(riskLevelForPixel(255, 40, 0, 255).id, "alert");
  assert.equal(riskLevelForPixel(242, 231, 0, 255).id, "caution");
  assert.equal(riskLevelForPixel(12, 0, 12, 255).id, "imminent");
  assert.equal(riskLevelForPixel(0, 0, 0, 0), null);
  assert.equal(riskLevelForPixel(0, 200, 255, 255), null);
});
