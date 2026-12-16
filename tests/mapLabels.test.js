import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseMunicipalities } from "../src/data/municipalities.js";
import { buildPlaceLabels } from "../src/ui/mapLabels.js";

const municipalities = parseMunicipalities(
  JSON.parse(readFileSync(new URL("../public/municipalities.json", import.meta.url), "utf8")),
);

test("都道府県ラベルは47件で、英語表示では英語名になる", () => {
  const ja = buildPlaceLabels(municipalities, "ja");
  assert.equal(ja.prefectures.features.length, 47);
  const tokyo = ja.prefectures.features.find((f) => f.properties.name === "東京都");
  assert.ok(tokyo);
  // 中央値は本土側（小笠原に引っ張られない）
  assert.ok(tokyo.geometry.coordinates[1] > 35 && tokyo.geometry.coordinates[1] < 36);
  const en = buildPlaceLabels(municipalities, "en");
  assert.ok(en.prefectures.features.some((f) => f.properties.name === "Tokyo"));
});

test("政令指定都市は区をまとめて市名1つ、優先度順に並ぶ", () => {
  const { cities } = buildPlaceLabels(municipalities, "ja");
  const names = cities.features.map((f) => f.properties.name);
  assert.equal(names.filter((name) => name === "横浜市").length, 1);
  assert.ok(!names.some((name) => name.startsWith("横浜市") && name.endsWith("区")));
  assert.ok(names.includes("札幌市"));
  assert.ok(names.includes("千代田区"));
  const ranks = cities.features.map((f) => f.properties.rank);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
  const sapporo = cities.features.find((f) => f.properties.name === "札幌市");
  assert.equal(sapporo.properties.rank, 0);
  const aomori = cities.features.find((f) => f.properties.name === "青森市");
  assert.equal(aomori.properties.rank, 1);
});

test("辞書が空でも落ちない", () => {
  const labels = buildPlaceLabels([], "ja");
  assert.equal(labels.prefectures.features.length, 0);
  assert.equal(labels.cities.features.length, 0);
  assert.equal(buildPlaceLabels(null).cities.features.length, 0);
});
