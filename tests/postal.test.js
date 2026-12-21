import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  looksLikePostalCode, matchPostalMunicipalities, parsePostalCode, parsePostalResults,
} from "../src/data/postal.js";
import { parseMunicipalities } from "../src/data/municipalities.js";
import ja from "../src/i18n/ja.js";
import en from "../src/i18n/en.js";

const municipalities = parseMunicipalities(
  JSON.parse(readFileSync(new URL("../public/municipalities.json", import.meta.url), "utf8")),
);
const match = (prefCode, municipality) =>
  matchPostalMunicipalities(municipalities, { prefCode, prefecture: "", municipality })
    .map((m) => m.name);

test("郵便番号の正規化（ハイフン・全角・空白）", () => {
  assert.equal(parsePostalCode("1000001"), "1000001");
  assert.equal(parsePostalCode("100-0001"), "1000001");
  assert.equal(parsePostalCode(" １００ー０００１ "), "1000001");
  assert.equal(parsePostalCode("100-001"), null);
  assert.equal(parsePostalCode("東京"), null);
  assert.equal(parsePostalCode("10000012"), null);
  assert.equal(looksLikePostalCode("100-00"), true);
  assert.equal(looksLikePostalCode("東京"), false);
});

test("zipcloud応答は市区町村までで重複を除く（町域は捨てる）", () => {
  const results = parsePostalResults({
    status: 200,
    results: [
      { address1: "埼玉県", address2: "さいたま市中央区", address3: "新都心", prefcode: "11" },
      { address1: "埼玉県", address2: "さいたま市浦和区", address3: "", prefcode: "11" },
      { address1: "埼玉県", address2: "さいたま市中央区", address3: "上落合", prefcode: "11" },
    ],
  });
  assert.deepEqual(results, [
    { prefCode: "11", prefecture: "埼玉県", municipality: "さいたま市中央区" },
    { prefCode: "11", prefecture: "埼玉県", municipality: "さいたま市浦和区" },
  ]);
  assert.deepEqual(parsePostalResults({ status: 200, results: null }), []);
  assert.deepEqual(parsePostalResults(null), []);
});

test("市区町村辞書との照合（実データ）", () => {
  // 完全一致
  assert.deepEqual(match("13", "千代田区"), ["千代田区"]);
  assert.deepEqual(match("28", "神戸市中央区"), ["神戸市中央区"]);
  assert.deepEqual(match("34", "広島市中区"), ["広島市中区"]);
  // 政令指定都市の区 → 市全体の区域
  assert.deepEqual(match("01", "札幌市中央区"), ["札幌市"]);
  assert.deepEqual(match("11", "さいたま市中央区"), ["さいたま市"]);
  assert.deepEqual(match("27", "大阪市北区"), ["大阪市"]);
  assert.deepEqual(match("40", "福岡市博多区"), ["福岡市"]);
  // 政令指定都市の区 → 分割区域が候補として並ぶ
  assert.deepEqual(match("14", "横浜市中区"), ["横浜市北部", "横浜市南部"]);
  assert.deepEqual(match("04", "仙台市青葉区"), ["仙台市東部", "仙台市西部"]);
  assert.deepEqual(match("22", "静岡市葵区"), ["静岡市南部", "静岡市北部"]);
  // 郡名を除く
  assert.deepEqual(match("14", "足柄下郡箱根町"), ["箱根町"]);
  assert.deepEqual(match("01", "上磯郡知内町"), ["知内町"]);
  // 分割区域のみの市は候補一覧
  assert.deepEqual(match("04", "栗原市"), ["栗原市東部", "栗原市西部"]);
  // 同名の町は都道府県で絞る
  assert.equal(match("01", "池田町").length, 1);
  assert.equal(match("20", "池田町").length, 1);
  // 照合できないものは空
  assert.deepEqual(match("13", "存在しない区"), []);
});

test("地点登録まわりの日英文言が揃っている", () => {
  assert.deepEqual(Object.keys(ja.home).sort(), Object.keys(en.home).sort());
  assert.ok(ja.home.noLocationNote.includes("位置情報を許可しなくても"));
  assert.ok(en.home.noLocationNote.includes("without granting location access"));
});
