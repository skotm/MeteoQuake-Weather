import { test } from "node:test";
import assert from "node:assert/strict";
import { bandSkyColor, skyGradient, skyScene, sunPhase } from "../src/data/sky.js";

const daily = [{ sunrise: "2026-12-15T06:45", sunset: "2026-12-15T16:30" }];

test("日の出・日の入りの前後45分で朝焼け・夕焼け判定になる", () => {
  assert.equal(sunPhase("2026-12-15T06:00", daily), "sunrise");
  assert.equal(sunPhase("2026-12-15T07:30", daily), "sunrise");
  assert.equal(sunPhase("2026-12-15T15:45", daily), "sunset");
  assert.equal(sunPhase("2026-12-15T17:15", daily), "sunset");
  assert.equal(sunPhase("2026-12-15T07:31", daily), null);
  assert.equal(sunPhase("2026-12-15T12:00", daily), null);
  assert.equal(sunPhase(null, daily), null);
  assert.equal(sunPhase("2026-12-15T06:45", null), null);
});

test("朝焼け・夕焼けは晴れ・一部曇りだけに適用し、夜判定より優先する", () => {
  const dawn = skyGradient(0, false, "sunrise");
  const dusk = skyGradient(2, true, "sunset");
  assert.notEqual(dawn, skyGradient(0, false));
  assert.notEqual(dusk, skyGradient(2, true));
  assert.notEqual(dawn, dusk);
  // 曇り・雨・雪・雷では従来の空のまま
  for (const code of [3, 45, 61, 71, 95]) {
    assert.equal(skyGradient(code, true, "sunset"), skyGradient(code, true));
  }
  assert.equal(skyGradient(null, true, "sunrise"), skyGradient(null, true));
});

test("一日の帯の空の色は時刻と天気で変わる", () => {
  assert.equal(bandSkyColor(0, false), "#142344"); // 夜
  assert.equal(bandSkyColor(0, true), "#2b66ad"); // 晴れ昼
  assert.equal(bandSkyColor(3, true), "#525f6a"); // 曇り
  assert.equal(bandSkyColor(61, true), "#3d4f5c"); // 雨
  assert.notEqual(bandSkyColor(0, false, "sunrise"), bandSkyColor(0, false));
  assert.notEqual(bandSkyColor(0, true, "sunset"), bandSkyColor(0, true));
  // 雨・曇りでは朝焼け・夕焼けを適用しない
  assert.equal(bandSkyColor(61, true, "sunset"), bandSkyColor(61, true));
});

test("背景アニメーションの場面は天気・昼夜・朝夕で出し分ける", () => {
  assert.equal(skyScene(0, true).kind, "sun");
  assert.equal(skyScene(2, true).clouds, true);
  assert.equal(skyScene(0, false).kind, "moon");
  assert.equal(skyScene(0, false).stars, true);
  assert.equal(skyScene(2, false).clouds, true);
  assert.equal(skyScene(3, true).kind, "clouds");
  assert.equal(skyScene(3, false).night, true);
  assert.equal(skyScene(61, true).kind, "rain");
  assert.equal(skyScene(61, false).kind, "rain");
  assert.ok(skyScene(65, true).intensity > skyScene(51, true).intensity);
  assert.equal(skyScene(71, true).kind, "snow");
  assert.equal(skyScene(95, true).kind, "thunder");
  assert.equal(skyScene(45, true).kind, "fog");
  assert.equal(skyScene(0, false, "sunrise").kind, "dawn");
  assert.equal(skyScene(2, true, "sunset").kind, "dusk");
  // 降水・曇りでは朝夕を適用しない
  assert.equal(skyScene(61, true, "sunset").kind, "rain");
  assert.equal(skyScene(3, true, "sunset").kind, "clouds");
  assert.equal(skyScene(null, true).kind, "none");
});
