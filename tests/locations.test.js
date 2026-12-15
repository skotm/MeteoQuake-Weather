import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_LOCATIONS, addLocation, removeLocation, sanitizeLocation } from "../src/state/locations.js";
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
