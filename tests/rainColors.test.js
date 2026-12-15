import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RAIN_BOUNDS, RAIN_COLOR_SCHEMES, RAIN_SOURCE_PALETTE, advanceFrameIndex,
  isRainColorScheme, nextPlaySpeed, playIntervalMs, rainLegendColors,
  rainTileUrl, remapRainColors, resolveRainTileUrl,
} from "../src/data/rainColors.js";

test("凡例の色数は区分と一致し、標準配色は元の色そのまま", () => {
  assert.equal(RAIN_SOURCE_PALETTE.length, RAIN_BOUNDS.length);
  assert.deepEqual(rainLegendColors("standard"), RAIN_SOURCE_PALETTE);
  assert.equal(rainLegendColors("vivid").length, RAIN_BOUNDS.length);
  assert.deepEqual(rainLegendColors("unknown"), RAIN_SOURCE_PALETTE);
  assert.equal(isRainColorScheme("standard"), true);
  assert.equal(isRainColorScheme("vivid"), true);
  assert.equal(isRainColorScheme("other"), false);
});

test("代替配色への置換: 近い色は対応色へ、透明と遠い色はそのまま", () => {
  const palette = RAIN_COLOR_SCHEMES.vivid.palette;
  const data = new Uint8ClampedArray([
    0, 65, 255, 255, // 標準の10-20区分 → 代替の同区分
    255, 0, 0, 0, // 透明 → そのまま
    10, 200, 10, 128, // 標準色から遠い → そのまま（透明度も維持）
  ]);
  remapRainColors(data, palette);
  assert.deepEqual([...data.slice(0, 4)], [...palette[3], 255]);
  assert.deepEqual([...data.slice(4, 8)], [255, 0, 0, 0]);
  assert.deepEqual([...data.slice(8, 12)], [10, 200, 10, 128]);
});

test("標準配色ではタイルURLを変えず、代替配色は変換用URLになる", () => {
  const template = "https://www.jma.go.jp/bosai/jmatile/data/nowc/20260101000000/none/20260101001000/surf/hrpns/{z}/{x}/{y}.png";
  assert.equal(rainTileUrl(template, "standard"), template);
  assert.equal(rainTileUrl(template, "unknown"), template);
  const vivid = rainTileUrl(template, "vivid");
  assert.ok(vivid.startsWith("mqwrain://vivid/{z}/{x}/{y}?u="));
  // 地図側で {z}/{x}/{y} が置き換わった後のURLから元タイルへ戻せる
  const resolved = resolveRainTileUrl(vivid.replace("{z}", "8").replace("{x}", "227").replace("{y}", "100"));
  assert.equal(resolved.schemeId, "vivid");
  assert.equal(
    resolved.url,
    "https://www.jma.go.jp/bosai/jmatile/data/nowc/20260101000000/none/20260101001000/surf/hrpns/8/227/100.png",
  );
});

test("変換用URLは想定外の取得先・配色を弾く", () => {
  const evil = `mqwrain://vivid/8/1/2?u=${encodeURIComponent("https://example.com/{z}/{x}/{y}.png")}`;
  assert.equal(resolveRainTileUrl(evil), null);
  const standard = `mqwrain://standard/8/1/2?u=${encodeURIComponent("https://www.jma.go.jp/bosai/jmatile/data/x/{z}/{x}/{y}.png")}`;
  assert.equal(resolveRainTileUrl(standard), null);
  assert.equal(resolveRainTileUrl("https://www.jma.go.jp/bosai/jmatile/data/x/8/1/2.png"), null);
});

test("再生: 末尾の次は先頭へ戻り、速度は決められた範囲だけ", () => {
  assert.equal(advanceFrameIndex(0, 3), 1);
  assert.equal(advanceFrameIndex(2, 3), 0);
  assert.equal(advanceFrameIndex(null, 3), 1);
  assert.equal(advanceFrameIndex(0, 0), 0);
  assert.equal(playIntervalMs(1), 700);
  assert.equal(playIntervalMs(2), 350);
  assert.equal(playIntervalMs(0.5), 1400);
  assert.equal(playIntervalMs(99), 700);
  assert.equal(nextPlaySpeed(0.5), 1);
  assert.equal(nextPlaySpeed(1), 2);
  assert.equal(nextPlaySpeed(2), 0.5);
});
