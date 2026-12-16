// 白地図用の地名ラベル（都道府県名・主要都市名）。
// 位置は市区町村辞書の代表座標から作る（PMTilesの再生成は不要）。
// 都道府県は所属市区町村の座標中央値、都市は「市」と東京23区等の「区」。
// 政令指定都市は区ごとの区域しか辞書に無い場合があるため、区の座標を
// 平均して市名1つにまとめる。
import { PREFECTURES } from "../data/municipalities.js";

const DESIGNATED_CITIES = [
  "札幌市", "仙台市", "さいたま市", "千葉市", "横浜市", "川崎市", "相模原市",
  "新潟市", "静岡市", "浜松市", "名古屋市", "京都市", "大阪市", "堺市",
  "神戸市", "岡山市", "広島市", "北九州市", "福岡市", "熊本市",
];

// 県庁所在地（政令指定都市と重なるものは除く）。衝突時に先に残す。
const PREFECTURE_CAPITALS = [
  "青森市", "盛岡市", "秋田市", "山形市", "福島市", "水戸市", "宇都宮市",
  "前橋市", "富山市", "金沢市", "福井市", "甲府市", "長野市", "岐阜市",
  "津市", "大津市", "奈良市", "和歌山市", "鳥取市", "松江市", "山口市",
  "徳島市", "高松市", "松山市", "高知市", "佐賀市", "長崎市", "大分市",
  "宮崎市", "鹿児島市", "那覇市",
];

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function pointFeature(name, latitude, longitude, rank) {
  return {
    type: "Feature",
    properties: { name, rank },
    geometry: { type: "Point", coordinates: [longitude, latitude] },
  };
}

// municipalities: parseMunicipalities 済みの配列。locale "en" では
// 都道府県名だけ英語（市区町村の英語名は辞書に無いため日本語のまま）。
export function buildPlaceLabels(municipalities, locale = "ja") {
  const list = Array.isArray(municipalities) ? municipalities : [];

  const prefectures = [];
  for (const pref of PREFECTURES) {
    const members = list.filter((m) => m.code.startsWith(pref.code));
    if (members.length === 0) continue;
    prefectures.push(pointFeature(
      locale === "en" ? pref.nameEn : pref.nameJa,
      median(members.map((m) => m.latitude)),
      median(members.map((m) => m.longitude)),
      0,
    ));
  }

  const designated = new Map(); // 市名 -> {latSum, lonSum, count}
  const cities = [];
  for (const m of list) {
    // 警報区域では政令指定都市が「横浜市北部」のように分割されている
    const base = DESIGNATED_CITIES.find(
      (city) => m.name.startsWith(city) && m.name !== city,
    );
    if (base) {
      const entry = designated.get(base) ?? { latSum: 0, lonSum: 0, count: 0 };
      entry.latSum += m.latitude;
      entry.lonSum += m.longitude;
      entry.count += 1;
      designated.set(base, entry);
      continue;
    }
    if (m.name.endsWith("市")) {
      const rank = DESIGNATED_CITIES.includes(m.name)
        ? 0
        : PREFECTURE_CAPITALS.includes(m.name) ? 1 : 2;
      cities.push(pointFeature(m.name, m.latitude, m.longitude, rank));
    } else if (m.name.endsWith("区")) {
      // 東京23区など。都市名より優先度を下げ、拡大時に出す。
      cities.push(pointFeature(m.name, m.latitude, m.longitude, 3));
    }
  }
  for (const [name, entry] of designated) {
    if (cities.some((feature) => feature.properties.name === name)) continue;
    cities.push(pointFeature(
      name, entry.latSum / entry.count, entry.lonSum / entry.count, 0,
    ));
  }
  // 衝突解決で優先度の高いものから残るよう、rank順に並べておく。
  cities.sort((a, b) => a.properties.rank - b.properties.rank);

  return {
    prefectures: { type: "FeatureCollection", features: prefectures },
    cities: { type: "FeatureCollection", features: cities },
  };
}
