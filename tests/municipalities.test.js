import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PREFECTURES, municipalitiesInPrefecture, municipalityToLocation,
  parseMunicipalities, prefectureByCode,
} from "../src/data/municipalities.js";
import { sanitizeLocation } from "../src/state/locations.js";

test("PREFECTURES covers 47 prefectures in code order", () => {
  assert.equal(PREFECTURES.length, 47);
  assert.equal(PREFECTURES[0].code, "01");
  assert.equal(PREFECTURES[46].code, "47");
  assert.equal(prefectureByCode("13").nameJa, "東京都");
  assert.equal(prefectureByCode("99"), null);
});

test("parseMunicipalities validates rows", () => {
  const parsed = parseMunicipalities([
    ["1310100", "あいう区", "あいうく", 35.6, 139.7],
    ["bad", "x", "x", 35, 139],
    ["1310200", "", "x", 35, 139],
    ["1310300", "x", "", 35, 139],
    ["1310400", "x", "x", 999, 139],
    "not-a-row",
  ]);
  assert.deepEqual(parsed, [
    { code: "1310100", name: "あいう区", kana: "あいうく", latitude: 35.6, longitude: 139.7 },
  ]);
  assert.deepEqual(parseMunicipalities(null), []);
});

test("municipalitiesInPrefecture filters by code prefix", () => {
  const list = [{ code: "1310100" }, { code: "1410100" }, { code: "1310200" }];
  assert.deepEqual(municipalitiesInPrefecture(list, "13").map((m) => m.code), ["1310100", "1310200"]);
});

test("municipalityToLocation makes a registrable location with city code", () => {
  const municipality = { code: "1310100", name: "あいう区", kana: "あいうく", latitude: 35.6, longitude: 139.7 };
  const location = municipalityToLocation(municipality, prefectureByCode("13"), "ja");
  assert.equal(location.id, "city:1310100");
  assert.equal(location.admin1, "東京都");
  assert.equal(location.country, "日本");
  assert.equal(location.timezone, "Asia/Tokyo");
  assert.equal(location.cityCode, "1310100");
  assert.equal(location.cityNameJa, "あいう区");
  // 登録地点の検証を通り、市区町村コードが保持される
  assert.equal(sanitizeLocation(location).cityCode, "1310100");
  const en = municipalityToLocation(municipality, prefectureByCode("13"), "en");
  assert.equal(en.admin1, "Tokyo");
  assert.equal(en.country, "Japan");
});

test("bundled dictionary covers every prefecture", () => {
  const rows = JSON.parse(readFileSync(new URL("../public/municipalities.json", import.meta.url), "utf8"));
  const list = parseMunicipalities(rows);
  assert.equal(list.length, rows.length);
  assert.ok(list.length > 1700);
  for (const pref of PREFECTURES) {
    assert.ok(municipalitiesInPrefecture(list, pref.code).length > 0, pref.code);
  }
});
