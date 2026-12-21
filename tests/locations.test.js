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

import { dedupeLocations, isSamePlace, normalizePlaceName } from "../src/state/locations.js";

test("地名の幹は接尾辞を1つだけ落とす", () => {
  assert.equal(normalizePlaceName("横浜市"), "横浜");
  assert.equal(normalizePlaceName("千代田区"), "千代田");
  assert.equal(normalizePlaceName("東京都"), "東京");
  assert.equal(normalizePlaceName("千葉県"), "千葉");
  assert.equal(normalizePlaceName("北海道"), "北海道");
  assert.equal(normalizePlaceName("市川市"), "市川");
  assert.equal(normalizePlaceName("Yokohama City"), "yokohama");
});

test("同一地点判定は接尾辞違いを統合し、都道府県違い・区と都は分ける", () => {
  const yokohama = { id: "1", name: "横浜", admin1: "神奈川県", country: "日本" };
  const yokohamaCity = {
    id: "city:1499900", name: "横浜市", admin1: "神奈川県", country: "日本",
    cityCode: "1499900", cityNameJa: "横浜市",
  };
  assert.equal(isSamePlace(yokohama, yokohamaCity), true);
  assert.equal(isSamePlace(
    { id: "2", name: "鴨川", admin1: "千葉県", country: "日本" },
    { id: "3", name: "鴨川市", admin1: "千葉県", country: "日本" },
  ), true);
  assert.equal(isSamePlace(
    { id: "4", name: "東京", admin1: "東京都", country: "日本" },
    { id: "5", name: "東京都", admin1: "東京都", country: "日本" },
  ), true);
  // 区と都は別地点
  assert.equal(isSamePlace(
    { id: "6", name: "千代田区", admin1: "東京都", country: "日本", cityCode: "1310100" },
    { id: "7", name: "東京都", admin1: "東京都", country: "日本" },
  ), false);
  // 同名でも都道府県が違えば別地点
  assert.equal(isSamePlace(
    { id: "8", name: "府中", admin1: "東京都", country: "日本" },
    { id: "9", name: "府中市", admin1: "広島県", country: "日本" },
  ), false);
  // 市区町村コードが両方あって違えば、名前が同じでも別地点（分割区域など）
  assert.equal(isSamePlace(
    { id: "city:1499901", name: "横浜市", admin1: "神奈川県", cityCode: "1499901" },
    { id: "city:1499902", name: "横浜市", admin1: "神奈川県", cityCode: "1499902" },
  ), false);
  // 都道府県が分からない接尾辞違いは統合しない
  assert.equal(isSamePlace(
    { id: "10", name: "横浜" },
    { id: "11", name: "横浜市", admin1: "神奈川県" },
  ), false);
});

test("addLocation は同一地点を追加せず正式名・コード付きへ寄せる", () => {
  const searched = {
    id: "123", name: "横浜", admin1: "神奈川県", country: "日本",
    latitude: 35.44, longitude: 139.64,
  };
  const postal = {
    id: "city:1499900", name: "横浜市", admin1: "神奈川県", country: "日本",
    latitude: 35.45, longitude: 139.65, cityCode: "1499900", cityNameJa: "横浜市",
  };
  let list = addLocation([sanitizeLocation(searched)], postal);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, "city:1499900");
  assert.equal(list[0].name, "横浜市");
  assert.equal(list[0].cityCode, "1499900");
  // 逆順でも増えず、正式名側が残る
  list = addLocation(list, searched);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "横浜市");
  // 上限に達していても統合はできる
  const full = [sanitizeLocation(searched)];
  for (let i = 2; i <= MAX_LOCATIONS; i += 1) {
    full.push(sanitizeLocation({ id: `x${i}`, name: `地点${i}`, latitude: 35, longitude: 139 }));
  }
  const merged = addLocation(full, postal);
  assert.equal(merged.length, MAX_LOCATIONS);
  assert.equal(merged[0].name, "横浜市");
});

test("既存の重複は読み込み時に統合し、選択中IDを付け替える（移行）", () => {
  const stored = JSON.stringify([
    { id: "123", name: "横浜", admin1: "神奈川県", country: "日本",
      latitude: 35.44, longitude: 139.64 },
    { id: "city:1499900", name: "横浜市", admin1: "神奈川県", country: "日本",
      latitude: 35.45, longitude: 139.65, cityCode: "1499900", cityNameJa: "横浜市" },
    { id: "456", name: "札幌", admin1: "北海道", country: "日本",
      latitude: 43.06, longitude: 141.35 },
  ]);
  const map = new Map([
    ["mqw.locations", stored],
    ["mqw.selectedLocationId", "123"],
  ]);
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
  const locations = loadLocations(storage);
  assert.equal(locations.length, 2);
  assert.equal(locations[0].id, "city:1499900");
  assert.equal(locations[0].name, "横浜市");
  assert.equal(map.get("mqw.selectedLocationId"), "city:1499900");
  assert.equal(JSON.parse(map.get("mqw.locations")).length, 2);
});

test("現在地と同一市区町村は現在地として統合し正式名を残す", () => {
  const { locations, remappedIds } = dedupeLocations([
    sanitizeLocation({
      id: "current", name: "横浜", admin1: "神奈川県", country: "日本",
      latitude: 35.441, longitude: 139.641,
    }),
    sanitizeLocation({
      id: "city:1499900", name: "横浜市", admin1: "神奈川県", country: "日本",
      latitude: 35.45, longitude: 139.65, cityCode: "1499900", cityNameJa: "横浜市",
    }),
  ]);
  assert.equal(locations.length, 1);
  assert.equal(locations[0].id, "current");
  assert.equal(locations[0].name, "横浜市");
  assert.equal(locations[0].cityCode, "1499900");
  assert.equal(locations[0].latitude, 35.44);
  assert.equal(remappedIds["city:1499900"], "current");
});
