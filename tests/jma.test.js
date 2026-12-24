import test from "node:test";
import assert from "node:assert/strict";
import {
  forecastAreaFromCityCode, forecastFetchOfficeCode, groupWarningKinds, jmaWeatherIconCode,
  JMA_WEATHER_LABELS, jmaWeatherLabel, jmaWeatherLabelEn,
  matchCityCode, nearestStation, normalizeForecast, normalizeTimeSeries, normalizeWarnings,
  normalizeWarningTimeline, officeForLocation, parseExtremeCsv, prefectureForCityCode,
  timeSeriesWeatherIconCode, timelineLevel,
  warningAreaLevels, warningAreas,
} from "../src/data/jma.js";
import { aqiLabel } from "../src/data/openMeteo.js";

test("officeForLocation matches admin1 and nearest office", () => {
  assert.equal(officeForLocation({ admin1: "東京都", latitude: 35.7, longitude: 139.7 }).code, "130000");
  assert.equal(officeForLocation({ admin1: "", latitude: 35.7, longitude: 139.7 }).code, "130000");
  assert.equal(officeForLocation({ admin1: "", latitude: 51.5, longitude: -0.12 }), null);
});

test("normalizeWarnings reads r8 entries, drops cleared and none, sorts by level", () => {
  const data = [
    { reportDatetime: "2026-12-15T11:45:00+09:00", headlineText: "強風に注意。",
      warning: { class10Items: [
        { areaCode: "1", kinds: [{ status: "発表警報・注意報はなし" }] },
        { areaCode: "2", kinds: [{ code: "15", status: "継続" }, { code: "20", status: "解除" }] },
      ] } },
    { reportDatetime: "2026-12-15T10:00:00+09:00", headlineText: "大雨警報。",
      warning: { class10Items: [
        { areaCode: "2", kinds: [{ code: "03", status: "発表" }, { code: "43", status: "発表" }] },
      ] } },
  ];
  const result = normalizeWarnings(data);
  assert.deepEqual(result.warnings.map((w) => w.code), ["43", "03", "15"]);
  assert.equal(result.reportDatetime, "2026-12-15T11:45:00+09:00");
});

test("nearestStation picks closest", () => {
  const stations = [
    { nameJa: "A", latitude: 35.0, longitude: 139.0 },
    { nameJa: "B", latitude: 36.0, longitude: 140.0 },
  ];
  assert.equal(nearestStation(stations, { latitude: 35.1, longitude: 139.1 }).nameJa, "A");
});

test("aqiLabel bands", () => {
  assert.equal(aqiLabel(30, "ja"), "良い");
  assert.equal(aqiLabel(80, "en"), "Moderate");
  assert.equal(aqiLabel(null, "ja"), "");
});

test("warningAreaLevels maps class20 area codes to max level", () => {
  const data = [{ warning: { class20Items: [
    { areaCode: "1310100", kinds: [{ code: "15", status: "継続" }] },
    { areaCode: "1310200", kinds: [{ code: "03", status: "発表" }, { code: "20", status: "解除" }] },
    { areaCode: "1310300", kinds: [{ status: "発表警報・注意報はなし" }] },
  ] } }];
  assert.deepEqual(warningAreaLevels(data), { "1310100": 1, "1310200": 2 });
});

test("warningAreas collects kinds per municipality, merges flood, sorts by level", () => {
  const data = [
    { warning: { class20Items: [
      { areaCode: "9900100", kinds: [{ code: "15", status: "継続" }, { code: "03", status: "発表" }] },
      { areaCode: "9900200", kinds: [{ code: "14", status: "発表" }, { code: "20", status: "解除" }] },
      { areaCode: "9900300", kinds: [{ status: "発表警報・注意報はなし" }] },
    ] } },
    // 同じ市区町村・同じ種別の重複は1件にまとめる
    { warning: { class20Items: [
      { areaCode: "9900100", kinds: [{ code: "03", status: "継続" }] },
    ] } },
  ];
  const flood = [
    { item: { code: "41" }, class20Codes: ["9900200", "9900400"] },
    { item: { code: "11" }, class20Codes: ["9900100"] }, // 解除相当は除く
  ];
  const areas = warningAreas(data, flood);
  assert.deepEqual(areas.map((a) => [a.code, a.level]), [
    ["9900200", 3], ["9900400", 3], ["9900100", 2],
  ]);
  assert.deepEqual(areas[2].kinds.map((k) => k.code), ["03", "15"]);
  assert.deepEqual(areas[0].kinds.map((k) => k.code), ["flood-41", "14"]);
  assert.deepEqual(warningAreas(null), []);
  assert.deepEqual(warningAreas([], null), []);
});

test("groupWarningKinds groups by kind then prefecture, level first", () => {
  const areas = warningAreas([
    { warning: { class20Items: [
      { areaCode: "9900200", kinds: [{ code: "15", status: "発表" }] },
      { areaCode: "0100100", kinds: [{ code: "15", status: "発表" }, { code: "03", status: "発表" }] },
      { areaCode: "0100200", kinds: [{ code: "15", status: "発表" }] },
    ] } },
  ]);
  const groups = groupWarningKinds(areas);
  assert.deepEqual(groups.map((g) => g.code), ["03", "15"]);
  assert.deepEqual(groups[1].areas.map((a) => a.code), ["0100100", "0100200", "9900200"]);
  assert.deepEqual(groups[1].prefGroups.map((p) => p.prefCode), ["01", "99"]);
  assert.equal(groups[1].prefGroups[1].prefJa, null); // 不明な県コードは「その他」行き
  assert.deepEqual(groupWarningKinds([]), []);
});

test("prefectureForCityCode returns prefecture centre for map fly-to", () => {
  const multi = prefectureForCityCode("0100100");
  assert.equal(multi.prefCode, "01");
  assert.ok(multi.officeCount > 1);
  assert.ok(multi.latitude > 40 && multi.latitude < 46);
  assert.ok(multi.longitude > 139 && multi.longitude < 147);
  const single = prefectureForCityCode("1300100");
  assert.equal(single.officeCount, 1);
  assert.equal(prefectureForCityCode("9900100"), null);
  assert.equal(prefectureForCityCode(""), null);
});

test("normalizeWarnings filters to the municipality when cityCode given", () => {
  const data = [{ warning: { class20Items: [
    { areaCode: "1310100", kinds: [{ code: "15", status: "継続" }] },
    { areaCode: "1310200", kinds: [{ code: "03", status: "発表" }] },
  ], class10Items: [{ areaCode: "130010", kinds: [{ code: "03", status: "発表" }] }] } }];
  assert.deepEqual(normalizeWarnings(data, "1310100").warnings.map((w) => w.code), ["15"]);
});

test("matchCityCode matches name within prefecture", () => {
  const class20s = { "1310100": { name: "千代田区", enName: "Chiyoda City" }, "2712800": { name: "中央区", enName: "Chuo City" }, "1310200": { name: "中央区", enName: "Chuo City" } };
  assert.equal(matchCityCode(class20s, { name: "千代田区" }, "13").code, "1310100");
  assert.equal(matchCityCode(class20s, { name: "中央区" }, "13").code, "1310200");
  assert.equal(matchCityCode(class20s, { name: "東京" }, "13"), null);
});

test("officeForLocation absorbs admin1 suffix variants", () => {
  // 代表座標は隣県の方が近くても、admin1 が合えばその県の官署を選ぶ
  assert.equal(officeForLocation({ admin1: "Saitama Prefecture", latitude: 35.7, longitude: 139.7 }).code, "110000");
  assert.equal(officeForLocation({ admin1: "埼玉", latitude: 35.7, longitude: 139.7 }).code, "110000");
  assert.equal(officeForLocation({ admin1: "Tokyo Metropolis", latitude: 35.9, longitude: 139.6 }).code, "130000");
  assert.equal(officeForLocation({ admin1: "京都", latitude: 34.7, longitude: 135.5 }).code, "260000");
});

test("matchCityCode falls back across prefecture border", () => {
  const class20s = { "1400100": { name: "青空市", enName: "Aozora City" }, "1300100": { name: "白雲区", enName: "Shirokumo Ward" } };
  // 官署が隣県（13）でも、市区町村（14）を特定できる
  assert.equal(matchCityCode(class20s, { name: "青空市", latitude: 35.5, longitude: 139.6 }, "13").code, "1400100");
  // 同名市区町村は admin1 が合う県を優先する
  const sameName = { "1300100": { name: "青空市", enName: "Aozora City" }, "1400100": { name: "青空市", enName: "Aozora City" } };
  assert.equal(matchCityCode(sameName, { name: "青空市", admin1: "Kanagawa Prefecture", latitude: 35.7, longitude: 139.7 }, null).code, "1400100");
  // admin1 が無ければ代表座標の近い県を優先する
  assert.equal(matchCityCode(sameName, { name: "青空市", latitude: 35.4, longitude: 139.6 }, null).code, "1400100");
});

test("matchCityCode matches English name without suffix and saved Japanese name", () => {
  const class20s = { "9900100": { name: "青空市", enName: "Aozora City" }, "9900200": { name: "白雲区", enName: "Shirokumo Ward" } };
  assert.equal(matchCityCode(class20s, { name: "Aozora" }, "99").code, "9900100");
  assert.equal(matchCityCode(class20s, { name: "Shirokumo" }, "99").code, "9900200");
  assert.equal(matchCityCode(class20s, { name: "Aozora", cityNameJa: "白雲区" }, "99").code, "9900200");
  assert.equal(matchCityCode(class20s, { name: "Nowhere" }, "99"), null);
});

test("parseExtremeCsv picks national extreme and flagged records by column position", () => {
  const header = ["観測所番号", "都道府県", "地点", "国際地点番号", "現在時刻(年)", "現在時刻(月)", "現在時刻(日)", "現在時刻(時)", "現在時刻(分)",
    "15日の最高気温(℃)", "品質", "起時（時）", "起時（分）", "品質", "平年差", "前日差", "旬（月）", "旬", "極値更新"];
  const row = (pref, name, value, flag) => ["1", pref, name, "", "2026", "12", "15", "19", "00", value, "4", "11", "44", "4", "", "", "12", "1", flag].join(",");
  const text = [header.join(","), row("沖縄県", "南大東（ミナミダイトウ）", "26.7", ""), row("東京都", "青ヶ島（アオガシマ）", "25.0", "12"), row("北海道", "欠測（ケッソク）", "///", "")].join("\n");
  const { best, flagged, time } = parseExtremeCsv(text, "maxTemp");
  assert.equal(best.value, 26.7);
  assert.equal(best.name, "南大東");
  assert.equal(best.time, "11:44");
  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].name, "青ヶ島");
  assert.equal(time, "2026-12-15 19:00");
  assert.throws(() => parseExtremeCsv("a,b,c\n1,2,3", "maxTemp"));
});

test("normalizeForecast reads short, weekly, pops and temps by date", () => {
  const json = [
    {
      publishingOffice: "気象庁", reportDatetime: "2026-12-15T17:00:00+09:00",
      timeSeries: [
        {
          timeDefines: ["2026-12-15T17:00:00+09:00", "2026-12-16T00:00:00+09:00", "2026-12-17T00:00:00+09:00"],
          areas: [
            { area: { name: "青空地方", code: "130010" }, weatherCodes: ["200", "203", "101"],
              weathers: ["くもり", "くもり　時々　雨", "晴れ　時々　くもり"],
              winds: ["北の風", "北東の風", "南の風"], waves: ["０．５メートル", "１メートル", "０．５メートル"] },
            { area: { name: "白雲地方", code: "130020" }, weatherCodes: ["300", "300", "300"],
              weathers: ["雨", "雨", "雨"], winds: ["南の風", "南の風", "南の風"], waves: ["２メートル", "２メートル", "２メートル"] },
          ],
        },
        {
          timeDefines: ["2026-12-15T18:00:00+09:00", "2026-12-16T00:00:00+09:00", "2026-12-16T06:00:00+09:00"],
          areas: [{ area: { name: "青空地方", code: "130010" }, pops: ["10", "20", ""] }],
        },
        {
          timeDefines: ["2026-12-16T00:00:00+09:00", "2026-12-16T09:00:00+09:00"],
          areas: [{ area: { name: "東京", code: "44132" }, temps: ["5", "10"] }],
        },
      ],
    },
    {
      publishingOffice: "気象庁", reportDatetime: "2026-12-15T17:00:00+09:00",
      timeSeries: [
        {
          timeDefines: ["2026-12-16T00:00:00+09:00", "2026-12-17T00:00:00+09:00", "2026-12-18T00:00:00+09:00"],
          areas: [{ area: { name: "青空地方", code: "130010" }, weatherCodes: ["203", "101", "200"],
            pops: ["", "20", "40"], reliabilities: ["", "", "B"] }],
        },
        {
          timeDefines: ["2026-12-16T00:00:00+09:00", "2026-12-17T00:00:00+09:00", "2026-12-18T00:00:00+09:00"],
          areas: [{ area: { name: "東京", code: "44132" }, tempsMin: ["", "6", "4"], tempsMax: ["", "14", "11"] }],
        },
      ],
    },
  ];
  const result = normalizeForecast(json, "130010", "44132");
  assert.equal(result.publishingOffice, "気象庁");
  assert.equal(result.areaName, "青空地方");
  assert.equal(result.shortDays.length, 3);
  assert.equal(result.shortDays[0].weather, "くもり");
  assert.equal(result.shortDays[0].tempMax, null); // 夕方発表では当日の気温は無い
  assert.deepEqual(result.shortDays[0].pops, [{ dateTime: "2026-12-15T18:00:00+09:00", pop: 10 }]);
  assert.equal(result.shortDays[1].weather, "くもり 時々 雨");
  assert.equal(result.shortDays[1].tempMin, 5);
  assert.equal(result.shortDays[1].tempMax, 10);
  // 明後日の気温は週間予報で補う
  assert.equal(result.shortDays[2].tempMin, 6);
  assert.equal(result.shortDays[2].tempMax, 14);
  assert.equal(result.weeklyDays[2].reliability, "B");
  // 週間初日の降水確率は空。短期の6時間降水確率の最大で補う
  assert.equal(result.weeklyDays[0].pop, 20);
  // 週間初日（明日）の気温は仕様で空。短期予報の明日の気温で補完する
  assert.equal(result.weeklyDays[0].tempMin, 5);
  assert.equal(result.weeklyDays[0].tempMax, 10);
  assert.equal(result.weeklyDays[0].tempFromShort, true);
  assert.equal(result.weeklyDays[1].tempFromShort, undefined);
  assert.equal(normalizeForecast(null, "130010", "44132"), null);
  assert.equal(normalizeForecast([], "130010", "44132"), null);
});

test("normalizeForecast at 05:00 issue does not duplicate today's max as min", () => {
  // 05時発表の実データ形: 短期気温は [今日09時=最高, 今日00時=最高の複製,
  // 明日00時=最低, 明日09時=最高]。週間は前日17時発表で初日=今日、
  // 気温観測点は県代表1地点のみ（区域対応観測点とは別地点）。
  const json = [
    {
      publishingOffice: "気象台", reportDatetime: "2026-12-19T05:00:00+09:00",
      timeSeries: [
        {
          timeDefines: ["2026-12-19T05:00:00+09:00", "2026-12-20T00:00:00+09:00"],
          areas: [{ area: { name: "南部", code: "110010" }, weatherCodes: ["200", "218"],
            weathers: ["くもり", "くもり　昼前　から　雨か雪"], winds: ["北の風", "北の風"], waves: [] }],
        },
        {
          timeDefines: ["2026-12-19T06:00:00+09:00", "2026-12-19T12:00:00+09:00",
            "2026-12-20T00:00:00+09:00", "2026-12-20T06:00:00+09:00"],
          areas: [{ area: { name: "南部", code: "110010" }, pops: ["10", "10", "20", "60"] }],
        },
        {
          timeDefines: ["2026-12-19T09:00:00+09:00", "2026-12-19T00:00:00+09:00",
            "2026-12-20T00:00:00+09:00", "2026-12-20T09:00:00+09:00"],
          areas: [
            { area: { name: "代表地点", code: "43056" }, temps: ["13", "13", "7", "8"] },
            { area: { name: "区域地点", code: "43241" }, temps: ["14", "14", "6", "7"] },
          ],
        },
      ],
    },
    {
      publishingOffice: "気象台", reportDatetime: "2026-12-18T17:00:00+09:00",
      timeSeries: [
        {
          timeDefines: ["2026-12-19T00:00:00+09:00", "2026-12-20T00:00:00+09:00", "2026-12-21T00:00:00+09:00"],
          areas: [{ area: { name: "県全域", code: "110000" }, weatherCodes: ["201", "218", "260"],
            pops: ["", "70", "60"], reliabilities: ["", "", "C"] }],
        },
        {
          timeDefines: ["2026-12-19T00:00:00+09:00", "2026-12-20T00:00:00+09:00", "2026-12-21T00:00:00+09:00"],
          areas: [{ area: { name: "代表地点", code: "43056" },
            tempsMin: ["", "3", "1"], tempsMax: ["", "9", "8"] }],
        },
      ],
    },
  ];
  const result = normalizeForecast(json, "110010", "43241");
  // 今日: 天気は短期の200、最低は無し（14を複製しない）、最高14、降水確率は短期の最大
  assert.equal(result.weeklyDays[0].weatherCode, "200");
  assert.equal(result.weeklyDays[0].tempMin, null);
  assert.equal(result.weeklyDays[0].tempMax, 14);
  assert.equal(result.weeklyDays[0].pop, 10);
  assert.equal(result.shortDays[0].tempMin, null);
  assert.equal(result.shortDays[0].tempMax, 14);
  // 明日: 週間の代表地点気温（3/9）でなく短期の区域地点気温（6/7）
  assert.equal(result.weeklyDays[1].weatherCode, "218");
  assert.equal(result.weeklyDays[1].weather, "くもり 昼前 から 雨か雪");
  assert.equal(result.weeklyDays[1].tempMin, 6);
  assert.equal(result.weeklyDays[1].tempMax, 7);
  assert.equal(result.weeklyDays[1].pop, 70);
  // 明後日以降は週間のまま（天気文はコードから引く）
  assert.equal(result.weeklyDays[2].weatherCode, "260");
  assert.equal(result.weeklyDays[2].weather, "曇一時雪か雨");
  assert.equal(result.weeklyDays[2].tempMin, 1);
  assert.equal(result.weeklyDays[2].tempMax, 8);
});

test("normalizeForecast at 11:00 issue keeps today's max only", () => {
  const json = [
    {
      publishingOffice: "気象台", reportDatetime: "2026-12-19T11:00:00+09:00",
      timeSeries: [
        {
          timeDefines: ["2026-12-19T11:00:00+09:00", "2026-12-20T00:00:00+09:00"],
          areas: [{ area: { name: "南部", code: "110010" }, weatherCodes: ["200", "218"],
            weathers: ["くもり", "くもり　雨か雪"], winds: [], waves: [] }],
        },
        { timeDefines: [], areas: [] },
        {
          timeDefines: ["2026-12-19T00:00:00+09:00", "2026-12-19T09:00:00+09:00",
            "2026-12-20T00:00:00+09:00", "2026-12-20T09:00:00+09:00"],
          areas: [{ area: { name: "区域地点", code: "43241" }, temps: ["14", "14", "6", "7"] }],
        },
      ],
    },
    {
      publishingOffice: "気象台", reportDatetime: "2026-12-18T17:00:00+09:00",
      timeSeries: [
        {
          timeDefines: ["2026-12-19T00:00:00+09:00", "2026-12-20T00:00:00+09:00"],
          areas: [{ area: { name: "県全域", code: "110000" }, weatherCodes: ["201", "218"],
            pops: ["", "70"], reliabilities: ["", ""] }],
        },
        {
          timeDefines: ["2026-12-19T00:00:00+09:00", "2026-12-20T00:00:00+09:00"],
          areas: [{ area: { name: "代表地点", code: "43056" }, tempsMin: ["", "3"], tempsMax: ["", "9"] }],
        },
      ],
    },
  ];
  const result = normalizeForecast(json, "110010", "43241");
  assert.equal(result.weeklyDays[0].tempMin, null);
  assert.equal(result.weeklyDays[0].tempMax, 14);
  assert.equal(result.weeklyDays[1].tempMin, 6);
  assert.equal(result.weeklyDays[1].tempMax, 7);
});

test("normalizeForecast does not substitute another area when code mismatches", () => {
  const json = [{
    publishingOffice: "気象庁", reportDatetime: "2026-12-15T17:00:00+09:00",
    timeSeries: [{
      timeDefines: ["2026-12-15T17:00:00+09:00"],
      areas: [
        { area: { name: "青空地方", code: "130010" }, weatherCodes: ["100"], weathers: ["晴れ"], winds: [], waves: [] },
        { area: { name: "白雲地方", code: "130020" }, weatherCodes: ["300"], weathers: ["雨"], winds: [], waves: [] },
      ],
    }],
  }];
  assert.equal(normalizeForecast(json, "999990", "44132"), null);
});

test("normalizeTimeSeries merges temperature, wind and 6-hourly pop", () => {
  const json = {
    publishingOffice: "気象庁", reportDateTime: "2026-12-15T17:00:00+09:00",
    areaTimeSeries: {
      timeDefines: [
        { dateTime: "2026-12-15T18:00:00+09:00", duration: "PT3H" },
        { dateTime: "2026-12-15T21:00:00+09:00", duration: "PT3H" },
        { dateTime: "2026-12-16T00:00:00+09:00", duration: "PT3H" },
      ],
      weather: ["くもり", "雨", "晴れ"],
      wind: [
        { direction: "北", speed: 2, range: "3 5" },
        { direction: "北東", speed: 4, range: "5 7" },
        { direction: "南", speed: 1, range: "2 3" },
      ],
    },
    pointTimeSeries: {
      pointNameJP: "東京", pointNameEN: "Tokyo",
      timeDefines: [
        { dateTime: "2026-12-15T18:00:00+09:00" },
        { dateTime: "2026-12-15T21:00:00+09:00" },
        { dateTime: "2026-12-16T00:00:00+09:00" },
      ],
      temperature: [7, 6, 5],
    },
  };
  const pops6h = [
    { dateTime: "2026-12-15T18:00:00+09:00", pop: 10 },
    { dateTime: "2026-12-16T00:00:00+09:00", pop: 20 },
  ];
  const result = normalizeTimeSeries(json, pops6h);
  assert.equal(result.pointNameJa, "東京");
  assert.deepEqual(result.entries.map((e) => e.temp), [7, 6, 5]);
  assert.deepEqual(result.entries.map((e) => e.pop), [10, 10, 20]);
  assert.equal(result.entries[1].windDirection, "北東");
  assert.equal(result.entries[1].windSpeed, 4);
  assert.equal(normalizeTimeSeries({}, pops6h), null);
});

test("forecastAreaFromCityCode walks the area hierarchy", () => {
  const hierarchy = {
    offices: { "130000": { name: "東京都" } },
    class10s: { "130010": { name: "青空地方", enName: "Aozora Region", parent: "130000" } },
    class15s: { "130011": { parent: "130010" } },
    class20s: { "1310100": { parent: "130011" } },
  };
  assert.deepEqual(forecastAreaFromCityCode(hierarchy, "1310100"), {
    officeCode: "130000", class10Code: "130010", areaNameJa: "青空地方", areaNameEn: "Aozora Region",
  });
  assert.equal(forecastAreaFromCityCode(hierarchy, "9999999"), null);
  assert.equal(forecastAreaFromCityCode(null, "1310100"), null);
});

test("forecast office redirects and weather icon codes", () => {
  assert.equal(forecastFetchOfficeCode("014030"), "014100");
  assert.equal(forecastFetchOfficeCode("460040"), "460100");
  assert.equal(forecastFetchOfficeCode("130000"), "130000");
  assert.equal(jmaWeatherIconCode("100"), 0);
  assert.equal(jmaWeatherIconCode("200"), 3);
  // 遷移コードは先頭の数字でなく遷移先の天気で記号を選ぶ
  assert.equal(jmaWeatherIconCode("201"), 2); // 曇時々晴
  assert.equal(jmaWeatherIconCode("203"), 61); // 曇時々雨
  assert.equal(jmaWeatherIconCode("218"), 66); // 曇後雨か雪
  assert.equal(jmaWeatherIconCode("260"), 66); // 曇一時雪か雨
  assert.equal(jmaWeatherIconCode("202"), 61); // 曇一時雨
  assert.equal(jmaWeatherIconCode("215"), 71); // 曇後一時雪
  assert.equal(jmaWeatherIconCode("101"), 2); // 晴時々曇
  assert.equal(jmaWeatherIconCode("112"), 61); // 晴後一時雨
  assert.equal(jmaWeatherIconCode("306"), 65);
  assert.equal(jmaWeatherIconCode("407"), 75);
  assert.equal(jmaWeatherIconCode("209"), 45);
  assert.equal(jmaWeatherLabel("218"), "曇後雨か雪");
  assert.equal(jmaWeatherLabel("999"), null);
  // 英語文言はアイコン用コード経由にせず、遷移を残してコード単位で訳す
  assert.equal(jmaWeatherLabelEn("212"), "Cloudy → brief rain");
  assert.equal(jmaWeatherLabelEn("212", true), "Cloudy, later brief rain");
  assert.equal(jmaWeatherLabelEn("218"), "Cloudy → rain or snow");
  assert.equal(jmaWeatherLabelEn("101"), "Sunny · occasional clouds");
  assert.equal(
    jmaWeatherLabelEn("231", true),
    "Cloudy, fog or drizzle offshore and along the coast",
  );
  assert.equal(jmaWeatherLabelEn("999"), null);
  assert.equal(jmaWeatherLabelEn(null), null);
  // 日本語ラベルのある全コードに英語（短縮・忠実文）がある
  for (const code of Object.keys(JMA_WEATHER_LABELS)) {
    assert.ok(jmaWeatherLabelEn(code), `missing short EN label for ${code}`);
    assert.ok(jmaWeatherLabelEn(code, true), `missing full EN label for ${code}`);
  }
  assert.equal(timeSeriesWeatherIconCode("雨"), 61);
  assert.equal(timeSeriesWeatherIconCode("雪"), 71);
  assert.equal(timeSeriesWeatherIconCode("くもり"), 3);
  assert.equal(timeSeriesWeatherIconCode("晴れ"), 1);
});

test("timelineLevel maps significancy codes to warning levels", () => {
  assert.equal(timelineLevel("00"), 0);
  assert.equal(timelineLevel("01"), 0);
  assert.equal(timelineLevel("11"), 0);
  assert.equal(timelineLevel("20"), 1);
  assert.equal(timelineLevel("22"), 1);
  assert.equal(timelineLevel("30"), 2);
  assert.equal(timelineLevel("41"), 3);
  assert.equal(timelineLevel("50"), 4);
  assert.equal(timelineLevel("51"), 4);
  assert.equal(timelineLevel(undefined), 0);
});

test("normalizeWarningTimeline reads municipality rows, values and daily rain", () => {
  const defines = (duration, count) => Array.from({ length: count }, (_, i) => ({
    dateTime: `2026-12-16T${String(6 + i * 3).padStart(2, "0")}:00:00+09:00`, duration,
  }));
  const data = {
    reportDatetime: "2026-12-16T05:00:00+09:00",
    publishingOffice: "テスト気象台",
    timeSeries: [
      {
        timeDefines: defines("PT3H", 4),
        class10Items: [{ areaCode: "990010", kinds: [
          { significancyParts: [{ type: "波危険度", locals: [{ codes: ["30", "30", "01", "01"] }] }] },
        ] }],
        class20Items: [
          { areaCode: "9910100", kinds: [
            { significancyParts: [{ type: "波危険度", locals: [{ codes: ["20", "20", "01", "01"] }] }] },
            { forecastParts: [{ type: "波高", locals: [{ values: [
              { unit: "m", value: "2.5" }, { unit: "m", value: "2" },
              { unit: "m", value: "1.5" }, { unit: "m", value: "1" }] }] }] },
            { significancyParts: [{ type: "雷危険度", locals: [{ codes: ["01", "01", "01", "01"] }] }] },
            { significancyParts: [{ type: "大雨浸水危険度", locals: [{ codes: ["11", "21", "31", "11"] }] }] },
            { forecastParts: [{ type: "１時間最大雨量", locals: [{ values: [
              { unit: "mm", value: "1" }, { unit: "mm", value: "10" },
              { unit: "mm", value: "30" }, { unit: "mm", value: "5" }] }] }] },
          ] },
          { areaCode: "9910200", kinds: [
            { significancyParts: [{ type: "波危険度", locals: [{ codes: ["01", "01", "01", "01"] }] }] },
          ] },
        ],
      },
      {
        timeDefines: [
          { dateTime: "2026-12-16T06:00:00+09:00", duration: "PT24H" },
          { dateTime: "2026-12-17T00:00:00+09:00", duration: "PT24H" },
        ],
        class20Items: [{ areaCode: "9910100", kinds: [
          { forecastParts: [{ type: "２４時間最大雨量", locals: [{ values: [
            { unit: "mm", value: "10" }, { unit: "mm", value: "40" }] }] }] },
        ] }],
      },
    ],
  };
  const city = normalizeWarningTimeline(data, "9910100");
  assert.equal(city.scope, "city");
  assert.equal(city.slots.length, 4);
  // レベル順（大雨=警報級が先）、注意報級未満の雷は出ない
  assert.deepEqual(city.rows.map((r) => r.key), ["rain", "wave"]);
  assert.deepEqual(city.rows[0].levels, [0, 1, 2, 0]);
  assert.deepEqual(city.rows[0].values, [1, 10, 30, 5]);
  assert.deepEqual(city.rows[1].levels, [1, 1, 0, 0]);
  assert.deepEqual(city.dailyValues[0].periods.map((p) => p.value), [10, 40]);
  // 市区町村不明時は一次細分区域の最大で集約
  const area = normalizeWarningTimeline(data, null);
  assert.equal(area.scope, "area");
  assert.deepEqual(area.rows.map((r) => [r.key, r.maxLevel]), [["wave", 2]]);
  // 存在しない市区町村は行なし（正常に見せない側で扱う）
  assert.equal(normalizeWarningTimeline(data, "9999999").rows.length, 0);
});

import { officialWaveEn, officialWindEn, recordPlaceEn } from "../src/data/jma.js";

test("matchCityCode matches a suffix-less searched name to the formal city", () => {
  const class20s = { "1220500": { name: "館山市", enName: "Tateyama City" } };
  const matched = matchCityCode(class20s, { name: "館山", admin1: "千葉県" }, "12");
  assert.equal(matched.code, "1220500");
  assert.equal(matched.nameEn, "Tateyama City");
});

test("recordPlaceEn resolves station and prefecture English names", () => {
  const table = {
    "44132": { kjName: "東京", enName: "Tokyo" },
    "19406": { kjName: "陸別", enName: "Rikubetsu" },
  };
  assert.deepEqual(
    recordPlaceEn({ code: "44132", pref: "東京都", name: "東京" }, table),
    { prefEn: "Tokyo", nameEn: "Tokyo" });
  // 地方名は落として都道府県＋観測点名にする。番号が無ければ日本語名で引く
  assert.deepEqual(
    recordPlaceEn({ code: "", pref: "北海道十勝地方", name: "陸別" }, table),
    { prefEn: "Hokkaido", nameEn: "Rikubetsu" });
  // 引けない観測点は日本語名のまま、都道府県だけ英語にする
  assert.deepEqual(
    recordPlaceEn({ code: "99999", pref: "千葉県", name: "未知" }, table),
    { prefEn: "Chiba", nameEn: "未知" });
});

test("official wind and wave text localize for English display", () => {
  assert.equal(officialWindEn("北東の風　やや強く"), "NE wind");
  assert.equal(officialWindEn("南の風"), "S wind");
  assert.equal(officialWindEn(""), "");
  assert.equal(officialWaveEn("０．５メートル"), "0.5 m");
  assert.equal(officialWaveEn("１メートル　後　０．５メートル"), "1 m");
  assert.equal(officialWaveEn(""), "");
});
