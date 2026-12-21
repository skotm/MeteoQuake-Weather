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

import {
  isDegradedPlaceName, localizeAdminCountry, needsNameLocalization,
  renameLocation, shouldAcceptRename,
} from "../src/state/locations.js";

test("admin1 と country は表示言語に寄せる", () => {
  const ja = { name: "横浜市", admin1: "神奈川県", country: "日本" };
  assert.deepEqual(localizeAdminCountry(ja, "en"),
    { name: "横浜市", admin1: "Kanagawa", country: "Japan" });
  assert.deepEqual(localizeAdminCountry(
    { name: "Yokohama City", admin1: "Kanagawa", country: "Japan" }, "ja"),
  { name: "Yokohama City", admin1: "神奈川県", country: "日本" });
  // 都道府県でない admin1 はそのまま
  assert.equal(localizeAdminCountry({ admin1: "California", country: "United States" }, "ja").admin1,
    "California");
});

test("劣化リネーム（市区町村名→都道府県名）は採用しない", () => {
  const city = {
    id: "city:1410000", name: "横浜市", admin1: "神奈川県", country: "日本",
    cityCode: "1410000", cityNameJa: "横浜市",
  };
  assert.equal(shouldAcceptRename(city, { name: "Kanagawa", admin1: "Kanagawa" }, "en"), false);
  assert.equal(shouldAcceptRename(city, { name: "神奈川", admin1: "神奈川県" }, "ja"), false);
  assert.equal(shouldAcceptRename(city, { name: "Yokohama City", admin1: "Kanagawa" }, "en"), true);
  // 英語指定で日本語名が返る結果も採用しない
  assert.equal(shouldAcceptRename(city, { name: "横浜", admin1: "神奈川県" }, "en"), false);
  // 都道府県そのものの地点は県名でよい
  const pref = { id: "1", name: "神奈川県", admin1: "神奈川県", country: "日本" };
  assert.equal(shouldAcceptRename(pref, { name: "Kanagawa", admin1: "Kanagawa" }, "en"), true);
});

test("劣化済みの保存名は言語追従の対象になる", () => {
  const degraded = {
    id: "city:1410000", name: "神奈川", admin1: "神奈川県", country: "日本",
    nameLocale: "en", cityCode: "1410000", cityNameJa: "横浜市",
  };
  assert.equal(isDegradedPlaceName(degraded), true);
  assert.equal(needsNameLocalization(degraded, "en"), true);
  // 文字種が表示言語と合わない保存名も対象
  assert.equal(needsNameLocalization(
    { name: "横浜市", admin1: "Kanagawa", country: "Japan", nameLocale: "en" }, "en"), true);
  // 正常な英語名は対象外
  assert.equal(needsNameLocalization(
    { name: "Yokohama City", admin1: "Kanagawa", country: "Japan", nameLocale: "en" }, "en"), false);
  // admin1 だけ日本語でも対象
  assert.equal(needsNameLocalization(
    { name: "Yokohama City", admin1: "神奈川県", country: "日本", nameLocale: "en" }, "en"), true);
});

test("都と区は表示名が同じでも統合せず、リネーム後の真の重複だけ統合する", () => {
  const tokyo = sanitizeLocation({
    id: "1", name: "Tokyo", admin1: "Tokyo", country: "Japan",
    latitude: 35.69, longitude: 139.69, nameLocale: "en",
  });
  const ward = sanitizeLocation({
    id: "city:1310100", name: "Tokyo", admin1: "Tokyo", country: "Japan",
    latitude: 35.69, longitude: 139.75, nameLocale: "en",
    cityCode: "1310100", cityNameJa: "千代田区",
  });
  assert.equal(isSamePlace(tokyo, ward), false);
  assert.equal(dedupeLocations([tokyo, ward]).locations.length, 2);
  // 区名へ直せば表示も分かれる
  const renamed = renameLocation([tokyo, ward], "city:1310100", { name: "Chiyoda City" });
  assert.deepEqual(renamed.locations.map((item) => item.name), ["Tokyo", "Chiyoda City"]);

  // 同一市区町村が言語追従で同じ名前になったら統合し、IDを付け替える
  const searched = sanitizeLocation({
    id: "2", name: "横浜", admin1: "神奈川県", country: "日本",
    latitude: 35.44, longitude: 139.64, nameLocale: "ja",
  });
  const postal = sanitizeLocation({
    id: "city:1410000", name: "Yokohama City", admin1: "Kanagawa", country: "Japan",
    latitude: 35.45, longitude: 139.65, nameLocale: "en",
    cityCode: "1410000", cityNameJa: "横浜市",
  });
  const merged = renameLocation([searched, postal], "2", {
    name: "Yokohama City", admin1: "Kanagawa", country: "Japan", nameLocale: "en",
  });
  assert.equal(merged.locations.length, 1);
  assert.equal(merged.locations[0].id, "city:1410000");
  assert.equal(merged.remappedIds["2"], "city:1410000");
});

test("選択中地点は統合で消えず、付随情報の更新では統合しない", () => {
  const searched = sanitizeLocation({
    id: "2", name: "横浜", admin1: "神奈川県", country: "日本",
    latitude: 35.44, longitude: 139.64, nameLocale: "ja",
  });
  const postal = sanitizeLocation({
    id: "city:1410000", name: "横浜市", admin1: "神奈川県", country: "日本",
    latitude: 35.45, longitude: 139.65, nameLocale: "ja",
    cityCode: "1410000", cityNameJa: "横浜市",
  });
  // 選択中の "2" をリネームして統合されても、残るIDは "2" のまま
  const merged = renameLocation([postal, searched], "2",
    { name: "横浜市", cityCode: "1410000", cityNameJa: "横浜市" },
    { preferredId: "2" });
  assert.equal(merged.locations.length, 1);
  assert.equal(merged.locations[0].id, "2");
  assert.equal(merged.remappedIds["city:1410000"], "2");
  // 警報の市区町村コード保存（dedupe: false）では地点が消えない
  const enriched = renameLocation([postal, searched], "2",
    { cityCode: "1410000", cityNameJa: "横浜市" }, { dedupe: false });
  assert.equal(enriched.locations.length, 2);
  assert.equal(enriched.locations[1].cityCode, "1410000");
});

test("政令市の区と市全体は別地点として残る", () => {
  const city = sanitizeLocation({
    id: "city:1110000", name: "さいたま市", admin1: "埼玉県", country: "日本",
    latitude: 35.86, longitude: 139.65, cityCode: "1110000", cityNameJa: "さいたま市",
  });
  const ward = sanitizeLocation({
    id: "ward:11103", name: "さいたま市大宮区", admin1: "埼玉県", country: "日本",
    latitude: 35.90, longitude: 139.62, cityCode: "1110000",
    cityNameJa: "さいたま市大宮区", wardCode: "11103",
  });
  const ward2 = sanitizeLocation({ ...ward, id: "ward:11107", name: "さいたま市浦和区",
    cityNameJa: "さいたま市浦和区", wardCode: "11107" });
  assert.equal(isSamePlace(city, ward), false);
  assert.equal(isSamePlace(ward, ward2), false);
  assert.equal(isSamePlace(ward, { ...ward, id: "other" }), true);
  assert.equal(dedupeLocations([city, ward, ward2]).locations.length, 3);
});
