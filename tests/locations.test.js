import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_LOCATIONS, addLocation, loadLocations, removeLocation, roundCoordinate, sanitizeLocation } from "../src/state/locations.js";
import { accentPalette } from "../src/ui/accent.js";

test("不正な地点は弾く", () => {
  assert.equal(sanitizeLocation(null), null);
  assert.equal(sanitizeLocation({ name: "x", latitude: 91, longitude: 0 }), null);
  assert.equal(sanitizeLocation({ name: "", latitude: 0, longitude: 0 }), null);
});

test("地点の追加は重複と上限を守る", () => {
  const place = { id: "1", name: "東京", latitude: 35.68, longitude: 139.69 };
  let list = addLocation([], place);
  list = addLocation(list, place);
  assert.equal(list.length, 1);
  for (let i = 2; i <= MAX_LOCATIONS + 2; i += 1) {
    list = addLocation(list, { id: String(i), name: `地点${i}`, latitude: 35, longitude: 139 });
  }
  assert.equal(list.length, MAX_LOCATIONS);
  assert.equal(removeLocation(list, "1").length, MAX_LOCATIONS - 1);
});

test("アクセント配色はモードで明度が変わる", () => {
  assert.notEqual(accentPalette("#3b82f6", "dark").accent, accentPalette("#3b82f6", "light").accent);
  assert.match(accentPalette("invalid", "dark").accent, /^oklch\(/);
});

test("地点名の言語と市区町村照合結果を保持する", () => {
  const place = sanitizeLocation({
    id: "1", name: "Aozora", latitude: 35, longitude: 139,
    nameLocale: "en", cityCode: "9900100", cityNameJa: "青空市",
  });
  assert.equal(place.nameLocale, "en");
  assert.equal(place.cityCode, "9900100");
  assert.equal(place.cityNameJa, "青空市");
  const bad = sanitizeLocation({ id: "2", name: "x", latitude: 35, longitude: 139, cityCode: "abc" });
  assert.equal(bad.cityCode, "");
});

test("現在地座標は小数2桁に丸める（境界・負座標）", () => {
  assert.equal(roundCoordinate(35.681236), 35.68);
  assert.equal(roundCoordinate(35.685), 35.69);
  assert.equal(roundCoordinate(-33.8688), -33.87);
  assert.equal(roundCoordinate(-0.001), 0);
  assert.equal(roundCoordinate(139.767125), 139.77);
  const current = sanitizeLocation({
    id: "current", name: "現在地", latitude: 35.681236, longitude: 139.767125,
  });
  assert.equal(current.latitude, 35.68);
  assert.equal(current.longitude, 139.77);
  // 現在地以外は丸めない
  const place = sanitizeLocation({ id: "1", name: "東京", latitude: 35.681236, longitude: 139.767125 });
  assert.equal(place.latitude, 35.681236);
});

test("既存の現在地は読み込み時に丸めて保存し直す（移行）", () => {
  const stored = JSON.stringify([
    { id: "current", name: "千代田区", admin1: "東京都", country: "日本",
      latitude: 35.681236, longitude: 139.767125, timezone: "Asia/Tokyo",
      nameLocale: "ja", cityCode: "1310100", cityNameJa: "千代田区" },
    { id: "1", name: "東京", latitude: 35.681236, longitude: 139.767125 },
  ]);
  const map = new Map([["mqw.locations", stored]]);
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
  const locations = loadLocations(storage);
  assert.equal(locations[0].latitude, 35.68);
  assert.equal(locations[0].longitude, 139.77);
  assert.equal(locations[0].name, "千代田区");
  assert.equal(locations[0].cityCode, "1310100");
  assert.equal(locations[1].latitude, 35.681236);
  const saved = JSON.parse(map.get("mqw.locations"));
  assert.equal(saved[0].latitude, 35.68);
  assert.equal(saved[0].cityNameJa, "千代田区");
});
