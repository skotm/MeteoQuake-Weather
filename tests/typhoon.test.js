import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchTyphoons, forecastCircleRadiusKm, isWeakenedTyphoon, normalizeTyphoon,
  parseTyphoonCoord, typhoonDisplayName, typhoonRadiusKm, typhoonTimeLabel,
} from "../src/data/typhoon.js";

// 気象庁 bosai/typhoon の形を模したモック（値はすべて架空）。
const TC = { tropicalCyclone: "TC0000", typhoonNumber: "0005", category: "TY" };
const FORECAST = [
  { part: "title", typhoonNumber: "0005", name: { jp: "サンプル", en: "SAMPLE" } },
  {
    advancedHours: 0,
    center: [25.0, 130.0],
    validtime: { JST: "2026-08-01T09:00:00+09:00" },
    track: { preTyphoon: [[20.0, 135.0]], typhoon: [[22.0, 133.0], [25.0, 130.0]] },
    stormWarningArea: { arc: [[[25.1, 130.1], 90000, [0, 360]]] },
    galeWarningArea: { center: [25.0, 130.0], radius: { km: 280, nm: 150 } },
  },
  {
    advancedHours: 24,
    center: "+28.0+129.0",
    validtime: { JST: "2026-08-02T09:00:00+09:00" },
    probabilityCircleRadius: { km: 120, nm: 65 },
  },
  {
    advancedHours: 48,
    center: [31.0, 130.5],
    validtime: { JST: "2026-08-03T09:00:00+09:00" },
    probabilityCircle: { radius: 200000 },
  },
];
const SPECIFICATIONS = [
  { part: "title", typhoonNumber: "0005", name: { jp: "サンプル", en: "SAMPLE" } },
  {
    advancedHours: 0,
    category: { jp: "台風", en: "TY" },
    pressure: 960,
    maximumWind: { sustained: { "m/s": 40 }, gust: { "m/s": 55 } },
    scale: "大型",
    intensity: "強い",
    course: "北西",
    speed: { "km/h": 20 },
  },
  {
    advancedHours: 24,
    category: { jp: "台風", en: "TY" },
    pressure: 970,
    maximumWind: { sustained: { "m/s": 35 }, gust: { "m/s": 50 } },
    scale: "-",
    intensity: "強い",
    course: "北",
    speed: { "km/h": 25 },
  },
  {
    advancedHours: 48,
    category: { jp: "熱帯低気圧", en: "TD" },
    pressure: 990,
    maximumWind: { sustained: { "m/s": 18 }, gust: { "m/s": 25 } },
  },
];

test("座標・半径の形の違いを吸収する", () => {
  assert.deepEqual(parseTyphoonCoord([25, 130]), [130, 25]);
  assert.deepEqual(parseTyphoonCoord("+25.0+130.0"), [130, 25]);
  assert.equal(parseTyphoonCoord(null), null);
  assert.equal(typhoonRadiusKm(90000), 90);
  assert.equal(typhoonRadiusKm({ km: 280, nm: 150 }), 280);
  assert.equal(typhoonRadiusKm({ radius: 200000 }), 200);
  assert.equal(typhoonRadiusKm({ base: [150000] }), 150);
  assert.equal(typhoonRadiusKm(0), null);
  assert.equal(forecastCircleRadiusKm({ probabilityCircleRadius: { km: 120 } }), 120);
  assert.equal(forecastCircleRadiusKm({}), null);
});

test("normalizeTyphoon は一覧・詳細・予報タイムラインと地図 feature を作る", () => {
  const { item, features } = normalizeTyphoon(TC, FORECAST, SPECIFICATIONS);
  assert.equal(item.number, "5");
  assert.equal(item.pressure, 960);
  assert.equal(item.maxWind, 40);
  assert.equal(item.maxGust, 55);
  assert.equal(item.scale, "大型");
  assert.equal(item.intensity, "強い");
  assert.equal(item.course, "北西");
  assert.equal(item.speedKmh, 20);
  assert.equal(item.weakened, false);
  assert.equal(item.lon, 130);
  assert.equal(item.lat, 25);
  // 一覧タップ時の範囲は強風域を優先する
  assert.equal(item.areaRadiusKm, 280);
  assert.equal(item.forecasts.length, 2);
  assert.equal(item.forecasts[0].pressure, 970);
  assert.equal(item.forecasts[0].radiusKm, 120);
  assert.equal(item.forecasts[0].scale, null); // "-" は欠測扱い
  assert.equal(item.forecasts[1].radiusKm, 200);
  assert.equal(item.forecasts[1].weakened, true);
  assert.equal(item.forecasts[1].course, null);
  const kinds = features.map((feature) => feature.properties.kind);
  for (const kind of ["center", "past", "track", "circle", "point", "gale", "storm"]) {
    assert.ok(kinds.includes(kind), kind);
  }
  assert.equal(kinds.filter((kind) => kind === "circle").length, 2);
});

test("中心が無い台風は一覧に出さない", () => {
  assert.equal(normalizeTyphoon(TC, [{ part: "title" }], []), null);
  assert.equal(normalizeTyphoon(TC, [], []), null);
});

test("表示名と時刻ラベル", () => {
  const { item } = normalizeTyphoon(TC, FORECAST, SPECIFICATIONS);
  assert.equal(typhoonDisplayName(item, "ja"), "台風第5号（サンプル）");
  assert.equal(typhoonDisplayName(item, "en"), "Typhoon No.5 (SAMPLE)");
  const weakened = { ...item, category: { jp: "熱帯低気圧", en: "TD" } };
  assert.equal(typhoonDisplayName(weakened, "ja"), "熱帯低気圧（サンプル）");
  assert.equal(typhoonDisplayName(weakened, "en"), "Tropical Depression (SAMPLE)");
  assert.equal(isWeakenedTyphoon({ en: "TY" }), false);
  assert.equal(isWeakenedTyphoon({ en: "TD" }), true);
  assert.equal(isWeakenedTyphoon(null), false);
  const ms = Date.parse("2026-08-01T09:00:00+09:00");
  assert.equal(typhoonTimeLabel(ms, "ja"), "1日午前9時");
  assert.equal(typhoonTimeLabel(Date.parse("2026-08-01T00:00:00+09:00"), "ja"), "1日午前0時");
  assert.equal(typhoonTimeLabel(Date.parse("2026-08-01T15:00:00+09:00"), "ja"), "1日午後3時");
  assert.equal(typhoonTimeLabel(ms, "en"), "Aug 1, 09:00 JST");
  assert.equal(typhoonTimeLabel(null, "ja"), "");
});

test("fetchTyphoons は台風なしを空で返し、一覧の取得失敗は例外にする", async () => {
  const empty = await fetchTyphoons(async () => ({ ok: true, json: async () => [] }));
  assert.deepEqual(empty, { list: [], features: [] });
  await assert.rejects(
    fetchTyphoons(async () => ({ ok: false, status: 503, json: async () => [] })),
    /typhoon 503/,
  );
});

test("fetchTyphoons はモック応答から一覧と feature を組み立てる", async () => {
  const fetchMock = async (url) => {
    if (url.endsWith("/targetTc.json")) return { ok: true, json: async () => [TC] };
    if (url.endsWith("/forecast.json")) return { ok: true, json: async () => FORECAST };
    if (url.endsWith("/specifications.json")) return { ok: true, json: async () => SPECIFICATIONS };
    return { ok: false, status: 404, json: async () => [] };
  };
  const { list, features } = await fetchTyphoons(fetchMock);
  assert.equal(list.length, 1);
  assert.equal(list[0].pressure, 960);
  assert.ok(features.length > 0);
});
