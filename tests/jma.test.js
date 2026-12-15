import test from "node:test";
import assert from "node:assert/strict";
import { nearestStation, normalizeWarnings, officeForLocation } from "../src/data/jma.js";
import { aqiLabel } from "../src/data/openMeteo.js";

test("officeForLocation matches admin1 and nearest office", () => {
  assert.equal(officeForLocation({ admin1: "東京都", latitude: 35.7, longitude: 139.7 }).code, "130000");
  assert.equal(officeForLocation({ admin1: "", latitude: 35.7, longitude: 139.7 }).code, "130000");
  assert.equal(officeForLocation({ admin1: "", latitude: 51.5, longitude: -0.12 }), null);
});

test("normalizeWarnings drops cleared and none, sorts by level", () => {
  const data = {
    reportDatetime: "2026-01-01T00:00:00+09:00",
    areaTypes: [{ areas: [
      { code: "1", warnings: [{ status: "発表警報・注意報はなし" }] },
      { code: "2", warnings: [{ code: "14", status: "継続" }, { code: "03", status: "発表" }, { code: "20", status: "解除" }] },
    ] }],
  };
  const result = normalizeWarnings(data);
  assert.deepEqual(result.warnings.map((w) => w.code), ["03", "14"]);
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
