import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  KANA_ROWS, PREFECTURES, classifyKanaChar, groupMunicipalitiesByKana,
  municipalitiesInPrefecture, municipalityToLocation, parseMunicipalities,
  prefectureByCode,
} from "../src/data/municipalities.js";
import { sanitizeLocation } from "../src/state/locations.js";

test("PREFECTURES covers 47 prefectures in code order", () => {
  assert.equal(PREFECTURES.length, 47);
  assert.equal(PREFECTURES[0].code, "01");
  assert.equal(PREFECTURES[46].code, "47");
  assert.equal(prefectureByCode("13").nameJa, "東京都");
  assert.equal(prefectureByCode("99"), null);
});

test("classifyKanaChar normalizes dakuten and small kana", () => {
  assert.deepEqual(classifyKanaChar("が"), { rowKey: "か", colChar: "か" });
  assert.deepEqual(classifyKanaChar("ぴ"), { rowKey: "は", colChar: "ひ" });
  assert.deepEqual(classifyKanaChar("ゃ"), { rowKey: "や", colChar: "や" });
  assert.deepEqual(classifyKanaChar("っ"), { rowKey: "た", colChar: "つ" });
  assert.deepEqual(classifyKanaChar("ん"), { rowKey: "わ", colChar: "ん" });
  assert.equal(classifyKanaChar(""), null);
  assert.equal(classifyKanaChar("A"), null);
});

test("groupMunicipalitiesByKana groups by row/column and sorts by kana", () => {
  const list = [
    { code: "1300002", name: "あいう市", kana: "あいうし" },
    { code: "1300001", name: "あおい市", kana: "あおいし" },
    { code: "1300003", name: "がく市", kana: "がくし" },
    { code: "1300004", name: "読みなし市", kana: "" },
  ];
  const grouped = groupMunicipalitiesByKana(list);
  assert.deepEqual(grouped["あ"]["あ"].map((m) => m.code), ["1300002", "1300001"]);
  assert.deepEqual(grouped["か"]["か"].map((m) => m.code), ["1300003"]);
  assert.equal(KANA_ROWS.length, 10);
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

test("bundled dictionary covers every prefecture and kana row", () => {
  const rows = JSON.parse(readFileSync(new URL("../public/municipalities.json", import.meta.url), "utf8"));
  const list = parseMunicipalities(rows);
  assert.equal(list.length, rows.length);
  assert.ok(list.length > 1700);
  for (const pref of PREFECTURES) {
    assert.ok(municipalitiesInPrefecture(list, pref.code).length > 0, pref.code);
  }
  const grouped = groupMunicipalitiesByKana(list);
  const groupedCount = Object.values(grouped)
    .flatMap((cols) => Object.values(cols))
    .reduce((sum, arr) => sum + arr.length, 0);
  assert.equal(groupedCount, list.length);
});
