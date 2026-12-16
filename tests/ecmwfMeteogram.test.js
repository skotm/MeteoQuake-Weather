import { test } from "node:test";
import assert from "node:assert/strict";
import {
  latestBaseTimeFromSchema,
  meteogramCacheKey,
  meteogramImageUrl,
  meteogramProductUrl,
  meteogramSchemaUrl,
  roundToGrid,
} from "../src/data/ecmwfMeteogram.js";

test("座標を0.25°格子へ丸める", () => {
  assert.deepEqual(roundToGrid(35.68, 139.69), { lat: 35.75, lon: 139.75 });
  assert.deepEqual(roundToGrid(35.62, 139.62), { lat: 35.5, lon: 139.5 });
  assert.deepEqual(roundToGrid(-33.87, 151.21), { lat: -33.75, lon: 151.25 });
  // 端と -0 の正規化
  assert.deepEqual(roundToGrid(89.99, 179.99), { lat: 90, lon: -180 });
  assert.deepEqual(roundToGrid(-0.01, -0.01), { lat: 0, lon: 0 });
});

test("スキーマURLと製品URLを構築する", () => {
  assert.equal(
    meteogramSchemaUrl(),
    "https://charts.ecmwf.int/opencharts-api/v1/schema/?package=openchart&product=opencharts_meteogram",
  );
  const url = meteogramProductUrl({ lat: 35.75, lon: 139.75 }, "classical_15d", "2026-12-16T00:00:00Z");
  assert.ok(url.startsWith("https://charts.ecmwf.int/opencharts-api/v1/products/opencharts_meteogram/?"));
  assert.ok(url.includes("lat=35.75"));
  assert.ok(url.includes("lon=139.75"));
  assert.ok(url.includes("base_time=2026-12-16T00%3A00%3A00Z"));
  assert.ok(url.includes("epsgram=classical_15d"));
  assert.ok(url.includes("format=png"));
});

function schemaWith(baseTimeSchema) {
  return {
    paths: {
      "/products/opencharts_meteogram/": {
        get: { parameters: [{ name: "base_time", schema: baseTimeSchema }] },
      },
    },
  };
}

test("スキーマから最新base_timeを選ぶ", () => {
  const values = ["2026-12-16T00:00:00Z", "2026-12-15T12:00:00Z", "2026-12-15T00:00:00Z"];
  // default が enum 内にあればそれが最新
  assert.equal(
    latestBaseTimeFromSchema(schemaWith({ enum: values, default: values[0] })),
    "2026-12-16T00:00:00Z",
  );
  // default が enum 外・欠落なら enum の最大値
  assert.equal(
    latestBaseTimeFromSchema(schemaWith({ enum: values, default: "2026-12-17T00:00:00Z" })),
    "2026-12-16T00:00:00Z",
  );
  assert.equal(latestBaseTimeFromSchema(schemaWith({ enum: values })), "2026-12-16T00:00:00Z");
  // 壊れたスキーマは null（呼び出し側で未確認表示）
  assert.equal(latestBaseTimeFromSchema(schemaWith({ enum: [] })), null);
  assert.equal(latestBaseTimeFromSchema(schemaWith({ enum: ["not-a-date"] })), null);
  assert.equal(latestBaseTimeFromSchema(null), null);
  assert.equal(latestBaseTimeFromSchema({}), null);
});

test("キャッシュキーは格子・レイアウト・base_timeで変わる", () => {
  const grid = { lat: 35.75, lon: 139.75 };
  const key = meteogramCacheKey(grid, "classical_10d", "2026-12-16T00:00:00Z");
  assert.equal(key, "35.75,139.75,classical_10d,2026-12-16T00:00:00Z");
  assert.notEqual(meteogramCacheKey(grid, "classical_15d", "2026-12-16T00:00:00Z"), key);
  assert.notEqual(meteogramCacheKey(grid, "classical_10d", "2026-12-15T12:00:00Z"), key);
  assert.notEqual(
    meteogramCacheKey({ lat: 35.5, lon: 139.75 }, "classical_10d", "2026-12-16T00:00:00Z"),
    key,
  );
});

test("製品応答から画像URLを取り出し、想定外ホストを弾く", () => {
  const href = "https://charts.ecmwf.int/content/20261216153337-abc.png";
  assert.equal(meteogramImageUrl({ data: { link: { href } } }), href);
  assert.equal(meteogramImageUrl({ data: { link: { href: "https://example.com/x.png" } } }), null);
  assert.equal(meteogramImageUrl({ data: { link: { href: "http://charts.ecmwf.int/x.png" } } }), null);
  assert.equal(meteogramImageUrl({ data: {} }), null);
  assert.equal(meteogramImageUrl(null), null);
});
