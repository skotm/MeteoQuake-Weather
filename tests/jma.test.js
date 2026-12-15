import test from "node:test";
import assert from "node:assert/strict";
import { matchCityCode, nearestStation, normalizeWarnings, officeForLocation, warningAreaLevels } from "../src/data/jma.js";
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

test("matchCityCode matches English name without suffix and saved Japanese name", () => {
  const class20s = { "9900100": { name: "青空市", enName: "Aozora City" }, "9900200": { name: "白雲区", enName: "Shirokumo Ward" } };
  assert.equal(matchCityCode(class20s, { name: "Aozora" }, "99").code, "9900100");
  assert.equal(matchCityCode(class20s, { name: "Shirokumo" }, "99").code, "9900200");
  assert.equal(matchCityCode(class20s, { name: "Aozora", cityNameJa: "白雲区" }, "99").code, "9900200");
  assert.equal(matchCityCode(class20s, { name: "Nowhere" }, "99"), null);
});
