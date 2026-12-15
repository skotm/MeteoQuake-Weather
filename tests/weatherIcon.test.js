import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { weatherIconName } from "../src/ui/weatherIconName.js";

const CODES = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67,
  71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99];

test("全WMOコード・昼夜で記号ファイルが存在する", () => {
  for (const code of CODES) {
    for (const isDay of [true, false]) {
      const name = weatherIconName(code, isDay);
      assert.ok(
        existsSync(new URL(`../public/weather-icons/${name}.svg`, import.meta.url)),
        `${code}/${isDay} -> ${name}`,
      );
    }
  }
});

test("昼夜と強度の対応", () => {
  assert.equal(weatherIconName(0, true), "clearsky_day");
  assert.equal(weatherIconName(0, false), "clearsky_night");
  assert.equal(weatherIconName(61), "lightrain");
  assert.equal(weatherIconName(65), "heavyrain");
  assert.equal(weatherIconName(82, false), "heavyrainshowers_night");
  assert.equal(weatherIconName(95), "rainandthunder");
});
