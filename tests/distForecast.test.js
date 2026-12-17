import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PRECIP_MODES, TEMP_LEGEND_BOUNDS, TEMP_LEGEND_COLORS, WEATHER_CATEGORIES,
  WDIST_MODES, nearestFrameIndex, parseDistFrames, validtimeMs,
} from "../src/data/distForecast.js";
import { RAIN_SOURCE_PALETTE } from "../src/data/rainColors.js";

const RASRF = "https://www.jma.go.jp/bosai/jmatile/data/rasrf";
const WDIST = "https://www.jma.go.jp/bosai/jmatile/data/wdist";

test("降水量の区分は配色パレットと同じ段数で、積算時間ごとに違う", () => {
  for (const mode of Object.values(PRECIP_MODES)) {
    assert.equal(mode.bounds.length, RAIN_SOURCE_PALETTE.length);
    assert.deepEqual([...mode.bounds].sort((a, b) => a - b), mode.bounds);
  }
  assert.equal(PRECIP_MODES.precip1h.element, "rasrf");
  assert.equal(PRECIP_MODES.precip3h.element, "rasrf03h");
  assert.equal(PRECIP_MODES.precip24h.element, "rasrf24h");
  assert.equal(PRECIP_MODES.precip3h.unit, "mm/3h");
  assert.equal(PRECIP_MODES.precip24h.unit, "mm/24h");
});

test("天気分布は5分類、気温凡例は色と区分が同じ段数", () => {
  assert.equal(WEATHER_CATEGORIES.length, 5);
  assert.equal(new Set(WEATHER_CATEGORIES.map((cat) => cat.id)).size, 5);
  assert.equal(TEMP_LEGEND_COLORS.length, TEMP_LEGEND_BOUNDS.length);
  assert.equal(WDIST_MODES.weather.element, "wm");
  assert.equal(WDIST_MODES.temperature.element, "temp");
});

test("時刻一覧は対象要素だけを拾い、memberをそのままURLに使う", () => {
  const times = [
    { basetime: "20260101000000", member: "none", validtime: "20260101030000", elements: ["wm", "temp"] },
    { basetime: "20260101000000", member: "none", validtime: "20260101000000", elements: ["wm", "temp"] },
    { basetime: "20260101000000", member: "none", validtime: "20260101060000", elements: ["r3"] },
    { basetime: "20260101000000", validtime: "20260101090000", elements: ["temp"] },
    { member: "none", validtime: "20260101120000", elements: ["wm"] },
    null,
  ];
  const weather = parseDistFrames(times, WDIST, "wm");
  assert.deepEqual(weather.map((frame) => frame.validtime), ["20260101000000", "20260101030000"]);
  assert.equal(
    weather[0].url,
    `${WDIST}/20260101000000/none/20260101000000/surf/wm/{z}/{x}/{y}.png`,
  );
  const temp = parseDistFrames(times, WDIST, "temp");
  assert.equal(temp.length, 3);
  // member が無いエントリは none に落とす
  assert.ok(temp[2].url.includes("/none/20260101090000/surf/temp/"));
  assert.deepEqual(parseDistFrames(null, RASRF, "rasrf"), []);
  assert.deepEqual(parseDistFrames(times, RASRF, "rasrf03h"), []);
});

test("validtimeの解釈と現在に最も近いコマ", () => {
  assert.equal(validtimeMs("20260101030000"), Date.UTC(2026, 0, 1, 3, 0));
  assert.equal(validtimeMs("bad"), null);
  assert.equal(validtimeMs(null), null);
  const frames = [
    { validtime: "20260101000000" },
    { validtime: "20260101030000" },
    { validtime: "20260101060000" },
  ];
  assert.equal(nearestFrameIndex(frames, Date.UTC(2026, 0, 1, 4, 0)), 1);
  assert.equal(nearestFrameIndex(frames, Date.UTC(2026, 0, 2, 0, 0)), 2);
  assert.equal(nearestFrameIndex([], Date.now()), -1);
});

import { LIGHTNING_LEVEL_COLORS, parseLightningFrames, pickLidenEntry } from "../src/data/distForecast.js";

test("雷コマは thns だけを時系列に並べ実況/予測を分ける", () => {
  const frames = parseLightningFrames([
    { basetime: "20261216114000", validtime: "20261216124000", elements: ["thns", "trns"] },
    { basetime: "20261216114000", validtime: "20261216114000", elements: ["thns", "liden"] },
    { basetime: "20261216113500", validtime: "20261216113500", elements: ["liden"] },
  ]);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].kind, "observed");
  assert.equal(frames[1].kind, "forecast");
  assert.match(frames[0].url, /surf\/thns\/\{z\}\/\{x\}\/\{y\}\.png$/);
  assert.equal(LIGHTNING_LEVEL_COLORS.length, 4);
});

test("落雷点は liden を含む最新エントリを選ぶ", () => {
  const entry = pickLidenEntry([
    { basetime: "20261216113500", validtime: "20261216113500", elements: ["liden"] },
    { basetime: "20261216114000", validtime: "20261216124000", elements: ["thns"] },
    { basetime: "20261216114000", validtime: "20261216114000", elements: ["thns", "liden"] },
  ]);
  assert.equal(entry.validtime, "20261216114000");
  assert.equal(pickLidenEntry([]), null);
});

import {
  SST_ANOM_LEGEND_STOPS, SST_LEGEND_STOPS, SUIKEI_MODES,
  attachSstFrames, parseSstFrames, parseSuikeiFrames,
} from "../src/data/distForecast.js";

test("推計分布コマは要素ごとに拾い、気温だけ数値ラベルURLを持つ", () => {
  const times = [
    { basetime: "20261217020000", validtime: "20261217020000", elements: ["temp", "wthr", "suns1h"] },
    { basetime: "20261217010000", validtime: "20261217010000", elements: ["temp", "wthr", "suns1h"] },
  ];
  const temp = parseSuikeiFrames(times, "tempSst");
  assert.deepEqual(temp.map((f) => f.validtime), ["20261217010000", "20261217020000"]);
  assert.match(temp[0].url, /suikeikishou\/20261217010000\/none\/20261217010000\/surf\/temp\/\{z\}\/\{x\}\/\{y\}\.png$/);
  assert.match(temp[0].labelUrl, /surf\/temp_pbfs\/\{z\}\/\{x\}\/\{y\}\.pbf$/);
  const weather = parseSuikeiFrames(times, "weather");
  assert.match(weather[0].url, /surf\/wthr\//);
  assert.equal(weather[0].labelUrl, undefined);
  assert.deepEqual(parseSuikeiFrames(times, "sstAnom"), []);
  assert.equal(SUIKEI_MODES.tempSst.sst, "sst");
});

test("海面水温は同時刻以前で最新の日単位コマを対応付ける", () => {
  const sst = parseSstFrames([
    { basetime: "20261216000000", validtime: "20261216000000" },
    { basetime: "20261215000000", validtime: "20261215000000" },
  ]);
  assert.match(sst[0].url, /sst_anl\/20261215000000\/none\/20261215000000\/surf\/sst\//);
  const attached = attachSstFrames([
    { validtime: "20261214120000" },
    { validtime: "20261216120000" },
    { validtime: "20261217020000" },
  ], sst);
  assert.equal(attached[0].sstUrl, undefined);
  assert.equal(attached[1].sstValidtime, "20261216000000");
  assert.equal(attached[2].sstValidtime, "20261216000000");
  assert.deepEqual(parseSstFrames(null), []);
  // 凡例は単調増加
  for (const stops of [SST_LEGEND_STOPS, SST_ANOM_LEGEND_STOPS]) {
    assert.deepEqual(stops.map(([v]) => v), [...stops.map(([v]) => v)].sort((a, b) => a - b));
  }
});
