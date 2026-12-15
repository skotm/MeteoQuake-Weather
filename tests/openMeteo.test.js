import { test } from "node:test";
import assert from "node:assert/strict";
import { isJapanLocation, normalizeHomeWeather } from "../src/data/openMeteo.js";
import { weatherCodeLabel } from "../src/data/weatherCodes.js";

test("日本判定は緯度経度の範囲で行う", () => {
  assert.equal(isJapanLocation({ latitude: 35.68, longitude: 139.69 }), true);
  assert.equal(isJapanLocation({ latitude: 51.5, longitude: -0.12 }), false);
});

test("ホーム用に正規化できる", () => {
  const value = normalizeHomeWeather({
    timezone: "Asia/Tokyo",
    current: { time: "2026-12-15T09:00", temperature_2m: 8.4, weather_code: 1, is_day: 1 },
    hourly: {
      time: ["2026-12-15T08:00", "2026-12-15T09:00", "2026-12-15T10:00"],
      temperature_2m: [7, 8.4, 9.5],
      precipitation_probability: [0, 10, 20],
      precipitation: [0, 0, 0.1],
      weather_code: [0, 1, 2],
      wind_speed_10m: [2, 3, 4],
    },
    daily: {
      time: ["2026-12-15"],
      weather_code: [1],
      temperature_2m_max: [12],
      temperature_2m_min: [4],
      precipitation_probability_max: [20],
      sunrise: ["2026-12-15T06:45"],
      sunset: ["2026-12-15T16:30"],
    },
  }, 123);
  assert.equal(value.current.temperature, 8.4);
  assert.equal(value.hourly.length, 2);
  assert.equal(value.hourly[0].time, "2026-12-15T09:00");
  // 一日の帯用に今日の分は0時から残る
  assert.equal(value.todayHourly.length, 3);
  assert.equal(value.todayHourly[0].time, "2026-12-15T08:00");
  assert.equal(value.daily[0].tempMax, 12);
  assert.equal(value.fetchedAt, 123);
});

test("天気コード文言", () => {
  assert.equal(weatherCodeLabel(61, "ja"), "弱い雨");
  assert.equal(weatherCodeLabel(61, "en"), "Light rain");
  assert.equal(weatherCodeLabel(999, "ja"), "不明");
});
