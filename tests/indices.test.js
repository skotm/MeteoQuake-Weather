import { test } from "node:test";
import assert from "node:assert/strict";
import { clothingAdvice, dryingIndex, moonPhase, rainCountdown } from "../src/data/indices.js";

test("乾燥指数は雨で下がる", () => {
  const dry = dryingIndex({ temperature: 25, humidity: 40, windSpeed: 3, weatherCode: 0, isDay: true });
  const wet = dryingIndex({ temperature: 25, humidity: 40, windSpeed: 3, weatherCode: 63, isDay: true });
  assert.ok(dry > wet);
  assert.ok(dry >= 0 && dry <= 100);
});

test("月相は既知の新月で月齢ほぼ0", () => {
  const moon = moonPhase(new Date(Date.UTC(2000, 0, 6, 18, 14)));
  assert.ok(moon.age < 0.1);
  assert.equal(moon.nameJa, "新月");
});

test("雨カウントダウン", () => {
  const hourly = [
    { time: "2026-12-15T09:00", precipitation: 0, precipitationProbability: 10 },
    { time: "2026-12-15T10:00", precipitation: 0, precipitationProbability: 20 },
    { time: "2026-12-15T11:00", precipitation: 1.2, precipitationProbability: 80 },
  ];
  assert.deepEqual(rainCountdown(hourly, 0), { kind: "starts", hours: 2, time: "2026-12-15T11:00" });
  assert.equal(rainCountdown(hourly, 1).kind, "stops");
});

test("服装サジェストに傘が入る", () => {
  const advice = clothingAdvice(
    { apparentTemperature: 10, weatherCode: 63, precipitationProbability: 80, windSpeed: 2, uvIndex: 1 },
    "ja",
  );
  assert.ok(advice.some((item) => item.includes("傘")));
});
