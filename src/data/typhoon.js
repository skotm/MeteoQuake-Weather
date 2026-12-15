// 台風情報（気象庁 bosai/typhoon）の取得と正規化。
// 表示するのは気象庁の発表そのままで、独自の予報は行わない。
// targetTc.json（一覧）→ 各台風の forecast.json（進路・予報円・暴風域等）と
// specifications.json（中心気圧・風速・大きさ・強さ・移動方向速度）を
// 一覧・詳細カード・地図描画で共通に使える形へまとめる。

export const TYPHOON_BASE = "https://www.jma.go.jp/bosai/typhoon/data";

// 座標は [緯度, 経度] 配列か "+25.0+130.0" 形式の文字列で来る。
export function parseTyphoonCoord(coord) {
  if (!coord) return null;
  if (Array.isArray(coord) && coord.length >= 2) {
    const lat = Number(coord[0]);
    const lon = Number(coord[1]);
    return Number.isFinite(lat) && Number.isFinite(lon) ? [lon, lat] : null;
  }
  const match = String(coord).match(/([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/);
  return match ? [parseFloat(match[2]), parseFloat(match[1])] : null;
}

// 半径は数値（m）、{ km, nm }、{ radius: m }、{ base: m }、配列の先頭など
// 場所によって形が違う。すべて km にそろえる。
export function typhoonRadiusKm(value) {
  if (value == null) return null;
  if (typeof value === "number") return value > 0 ? value / 1000 : null;
  if (Array.isArray(value)) return typhoonRadiusKm(value[0]);
  if (typeof value === "object") {
    if (typeof value.km === "number") return value.km > 0 ? value.km : null;
    if (typeof value.radius === "number") return typhoonRadiusKm(value.radius);
    if (typeof value.base === "number" || Array.isArray(value.base)) {
      return typhoonRadiusKm(value.base);
    }
  }
  return null;
}

// 予報円の半径はキー名が一定しないため、候補を順に試す。
export function forecastCircleRadiusKm(item) {
  const candidates = [
    item?.probabilityCircle?.radius,
    item?.probabilityCircle,
    item?.probabilityCircleRadius,
    item?.circle?.radius,
    item?.circle,
  ];
  for (const candidate of candidates) {
    const km = typhoonRadiusKm(candidate);
    if (km) return km;
  }
  return null;
}

const TYPHOON_CLASS_CODES = new Set(["TY", "STS", "TS"]);

// 種別が台風の階級でなければ、熱帯低気圧・温帯低気圧等へ弱まったもの。
export function isWeakenedTyphoon(category) {
  if (!category?.en) return false;
  return !TYPHOON_CLASS_CODES.has(category.en);
}

const CATEGORY_EN = {
  TY: "Typhoon",
  STS: "Severe Tropical Storm",
  TS: "Tropical Storm",
  TD: "Tropical Depression",
  L: "Low",
  LOW: "Low",
};

// 一覧・詳細の見出し。番号と名前は気象庁の発表どおりに出す。
export function typhoonDisplayName(item, locale) {
  const name = locale === "ja" ? (item.nameJp || item.nameEn) : (item.nameEn || item.nameJp);
  const suffix = name ? (locale === "ja" ? `（${name}）` : ` (${name})`) : "";
  if (locale === "ja") {
    const jp = item.category?.jp;
    if (jp && jp !== "台風") return `${jp}${suffix}`;
    return `${item.number ? `台風第${item.number}号` : "台風"}${suffix}`;
  }
  const en = item.category?.en;
  if (en && en !== "TY") return `${CATEGORY_EN[en] ?? en}${suffix}`;
  return `${item.number ? `Typhoon No.${item.number}` : "Typhoon"}${suffix}`;
}

// 予報・実況時刻の表示（日本時間）。ja は「16日午前9時」形式。
export function typhoonTimeLabel(timeMs, locale) {
  if (!Number.isFinite(timeMs)) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Tokyo", month: "short", day: "numeric", hour: "numeric", hourCycle: "h23",
  }).formatToParts(new Date(timeMs));
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const day = Number(get("day"));
  const hour = Number(get("hour")) % 24;
  if (locale === "ja") {
    if (hour === 0) return `${day}日午前0時`;
    if (hour < 12) return `${day}日午前${hour}時`;
    if (hour === 12) return `${day}日午後0時`;
    return `${day}日午後${hour - 12}時`;
  }
  return `${get("month")} ${day}, ${String(hour).padStart(2, "0")}:00 JST`;
}

function validTimeMs(item) {
  const text = item?.validtime?.JST || item?.validtime?.UTC;
  const ms = text ? Date.parse(text) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

function numberOrNull(value) {
  const num = Number(value);
  return value == null || value === "" || !Number.isFinite(num) ? null : num;
}

function textOrNull(value) {
  return typeof value === "string" && value && value !== "-" ? value : null;
}

// specifications.json の1時点分から、詳細カードに必要な値を取り出す。
function specFields(spec) {
  return {
    category: spec?.category ?? null,
    pressure: numberOrNull(spec?.pressure),
    maxWind: numberOrNull(spec?.maximumWind?.sustained?.["m/s"] ?? spec?.maximumWind?.sustained?.mps),
    maxGust: numberOrNull(spec?.maximumWind?.gust?.["m/s"] ?? spec?.maximumWind?.gust?.mps),
    scale: textOrNull(spec?.scale),
    intensity: textOrNull(spec?.intensity),
    course: textOrNull(spec?.course),
    speedKmh: numberOrNull(spec?.speed?.["km/h"]),
  };
}

function circlePolygon([lon, lat], km) {
  const points = [];
  const dLat = km / 111.32;
  const dLon = km / (111.32 * Math.max(0.1, Math.cos((lat * Math.PI) / 180)));
  for (let i = 0; i <= 48; i += 1) {
    const angle = (i / 48) * Math.PI * 2;
    points.push([lon + dLon * Math.cos(angle), lat + dLat * Math.sin(angle)]);
  }
  return points;
}

function feature(kind, geometry) {
  return { type: "Feature", properties: { kind }, geometry };
}

// 1つの台風分（targetTc の1件＋forecast＋specifications）を
// 一覧項目と地図用 feature 群へ変換する。中心位置が無ければ null。
export function normalizeTyphoon(tc, forecast, specifications) {
  const forecastItems = Array.isArray(forecast) ? forecast : [];
  const specItems = Array.isArray(specifications) ? specifications : [];
  const title = forecastItems.find((item) => item?.part === "title")
    ?? specItems.find((item) => item?.part === "title") ?? tc ?? {};
  const points = forecastItems
    .filter((item) => item && item.advancedHours !== undefined && item.center)
    .sort((a, b) => a.advancedHours - b.advancedHours);
  const current = points.find((item) => item.advancedHours === 0) ?? points[0];
  if (!current) return null;
  const center = parseTyphoonCoord(current.center);
  if (!center) return null;

  const specNow = specItems.find((item) => item?.advancedHours === 0) ?? {};
  const now = specFields(specNow);
  const category = now.category ?? (tc?.category ? { jp: null, en: tc.category } : null);
  const number = String(title.typhoonNumber || tc?.typhoonNumber || "")
    .slice(-2).replace(/^0/, "") || null;

  // 現在の暴風域は実況の stormWarningArea 先頭の円だけから取る
  // （予報側の暴風警戒域で代用すると将来位置に赤い円が出てしまう）。
  const stormArc = current.advancedHours === 0 ? current.stormWarningArea?.arc?.[0] : null;
  const stormCenter = parseTyphoonCoord(stormArc?.[0]) ?? center;
  const stormRadiusKm = typhoonRadiusKm(stormArc?.[1]);
  const galeCenter = parseTyphoonCoord(current.galeWarningArea?.center) ?? center;
  const galeRadiusKm = typhoonRadiusKm(current.galeWarningArea?.radius);

  const forecasts = points
    .filter((item) => item.advancedHours > 0)
    .map((item) => {
      const spec = specItems.find((entry) => entry?.advancedHours === item.advancedHours) ?? {};
      const fields = specFields(spec);
      const pos = parseTyphoonCoord(item.center);
      const radiusKm = forecastCircleRadiusKm(item);
      return {
        advancedHours: item.advancedHours,
        timeMs: validTimeMs(item),
        ...fields,
        category: fields.category ?? category,
        weakened: isWeakenedTyphoon(fields.category ?? category),
        radiusKm: radiusKm ? Math.round(radiusKm) : null,
        lon: pos?.[0] ?? null,
        lat: pos?.[1] ?? null,
      };
    });

  const item = {
    id: tc?.tropicalCyclone ?? title.tropicalCyclone ?? number ?? center.join(","),
    number,
    nameJp: title.name?.jp || "",
    nameEn: title.name?.en || "",
    category,
    weakened: isWeakenedTyphoon(category),
    pressure: now.pressure,
    maxWind: now.maxWind,
    maxGust: now.maxGust,
    scale: now.scale,
    intensity: now.intensity,
    course: now.course,
    speedKmh: now.speedKmh,
    timeMs: validTimeMs(current),
    lon: center[0],
    lat: center[1],
    // 一覧タップ時に強風域（無ければ暴風域）が収まる範囲へ寄せるため。
    areaRadiusKm: galeRadiusKm ?? stormRadiusKm ?? null,
    areaLon: galeRadiusKm ? galeCenter[0] : stormRadiusKm ? stormCenter[0] : center[0],
    areaLat: galeRadiusKm ? galeCenter[1] : stormRadiusKm ? stormCenter[1] : center[1],
    forecasts,
  };

  const features = [feature("center", { type: "Point", coordinates: center })];
  const past = [...(current.track?.preTyphoon ?? []), ...(current.track?.typhoon ?? [])]
    .map(parseTyphoonCoord).filter(Boolean);
  if (past.length >= 2) {
    features.push(feature("past", { type: "LineString", coordinates: past }));
  }
  const track = points.map((point) => parseTyphoonCoord(point.center)).filter(Boolean);
  if (track.length >= 2) {
    features.push(feature("track", { type: "LineString", coordinates: track }));
  }
  for (const point of points) {
    if (!point.advancedHours) continue;
    const pos = parseTyphoonCoord(point.center);
    const km = forecastCircleRadiusKm(point);
    if (pos && km) {
      features.push(feature("circle", { type: "Polygon", coordinates: [circlePolygon(pos, km)] }));
      features.push(feature("point", { type: "Point", coordinates: pos }));
    }
  }
  if (galeRadiusKm) {
    features.push(feature("gale", { type: "Polygon", coordinates: [circlePolygon(galeCenter, galeRadiusKm)] }));
  }
  if (stormRadiusKm) {
    features.push(feature("storm", { type: "Polygon", coordinates: [circlePolygon(stormCenter, stormRadiusKm)] }));
  }
  return { item, features };
}

// 発生中の台風一覧と地図用 feature 群を取得する。
// 台風が無ければ { list: [], features: [] }。一覧自体の取得失敗は例外にする
// （「台風なし」と「取得失敗」を混同しないため）。
export async function fetchTyphoons(fetchImpl = fetch) {
  const response = await fetchImpl(`${TYPHOON_BASE}/targetTc.json`);
  if (!response.ok) throw new Error(`typhoon ${response.status}`);
  const targets = await response.json();
  if (!Array.isArray(targets) || targets.length === 0) return { list: [], features: [] };
  const results = await Promise.all(targets.map(async (tc) => {
    const id = tc.tropicalCyclone;
    const [forecast, specifications] = await Promise.all([
      fetchImpl(`${TYPHOON_BASE}/${id}/forecast.json`)
        .then((r) => (r.ok ? r.json() : [])).catch(() => []),
      fetchImpl(`${TYPHOON_BASE}/${id}/specifications.json`)
        .then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ]);
    return normalizeTyphoon(tc, forecast, specifications);
  }));
  const valid = results.filter(Boolean);
  return {
    list: valid.map((entry) => entry.item),
    features: valid.flatMap((entry) => entry.features),
  };
}
