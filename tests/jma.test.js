import test from "node:test";
import assert from "node:assert/strict";
import { matchCityCode, nearestStation, normalizeWarnings, officeForLocation, parseExtremeCsv, warningAreaLevels } from "../src/data/jma.js";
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
