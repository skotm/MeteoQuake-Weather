import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAP_COLOR_DEFAULTS,
  MAP_MAX_ZOOM_DEFAULT,
  MAP_MAX_ZOOM_OPTIONS,
  isMapColor,
  normalizeMapMaxZoom,
  resolveMapColors,
} from "../src/ui/mapDisplay.js";

test("未設定の色はテーマの既定色になる", () => {
  assert.deepEqual(resolveMapColors("light", {}), MAP_COLOR_DEFAULTS.light);
  assert.deepEqual(resolveMapColors("dark", { seaColor: null, landColor: null, boundaryColor: null }),
    MAP_COLOR_DEFAULTS.dark);
});

test("上書きはテーマ共通で、境界線は国境にも適用される", () => {
  const overrides = { seaColor: "#112233", landColor: "#445566", boundaryColor: "#778899" };
  for (const mode of ["light", "dark"]) {
    assert.deepEqual(resolveMapColors(mode, overrides), {
      sea: "#112233", land: "#445566", boundary: "#778899", worldBoundary: "#778899",
    });
  }
});

test("項目ごとに独立して上書き・リセットできる", () => {
  const colors = resolveMapColors("light", { landColor: "#445566" });
  assert.equal(colors.land, "#445566");
  assert.equal(colors.sea, MAP_COLOR_DEFAULTS.light.sea);
  assert.equal(colors.boundary, MAP_COLOR_DEFAULTS.light.boundary);
  assert.equal(colors.worldBoundary, MAP_COLOR_DEFAULTS.light.worldBoundary);
});

test("壊れた色は既定色へ戻る", () => {
  assert.equal(isMapColor("#a1b2c3"), true);
  assert.equal(isMapColor("red"), false);
  assert.equal(resolveMapColors("dark", { seaColor: "red" }).sea, MAP_COLOR_DEFAULTS.dark.sea);
});

test("最大ズームは選択肢の値だけを受け付ける", () => {
  for (const zoom of MAP_MAX_ZOOM_OPTIONS) assert.equal(normalizeMapMaxZoom(zoom), zoom);
  assert.equal(normalizeMapMaxZoom(10), MAP_MAX_ZOOM_DEFAULT);
  assert.equal(normalizeMapMaxZoom(null), MAP_MAX_ZOOM_DEFAULT);
  assert.equal(normalizeMapMaxZoom("13"), MAP_MAX_ZOOM_DEFAULT);
});
