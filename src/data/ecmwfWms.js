// ECMWF ecCharts WMS（公式描画の天気図レイヤー）。
// 公開レイヤーは鍵なし（token=public）で取得でき、出典は CC BY 4.0。
// PM2.5 は CAMS 提供で、Copernicus のクレジットが別途必要（DATA_SOURCES.md）。
// 時刻一覧は GetCapabilities（約465KB）をレイヤーを初めてオンにした
// ときだけ取得してキャッシュし、タイルは表示中だけ地図側が取得する。

export const ECMWF_WMS_ENDPOINT = "https://eccharts.ecmwf.int/wms/?token=public";
export const ECMWF_CAPS_TTL_MS = 60 * 60 * 1000;

export const ECMWF_VAR_IDS = ["msl", "z500", "t850", "ws850", "genesis", "pm25"];
export const ECMWF_KIND_IDS = ["hres", "mean", "spread"];
export const ECMWF_GENESIS_MODEL_IDS = ["ifs", "aifs"];

// 変数×種別 → WMS レイヤー名。気圧・500hPa・850気温・850風は
// HRES / ENS平均 / ENSスプレッド、台風発生確率は IFS ENS / AIFS ENS。
const ECMWF_LAYER_NAMES = {
  msl: { hres: "msl_public", mean: "msl_mean_public", spread: "msl_spread_public" },
  z500: { hres: "z500_public", mean: "z500_mean_public", spread: "z500_spread_public" },
  t850: { hres: "t850_public", mean: "t850_mean_public", spread: "t850_spread_public" },
  ws850: { hres: "ws850_public", mean: "ws850_mean_public", spread: "ws850_spread_public" },
  genesis: { ifs: "genesis_ts", aifs: "aifs_ens_genesis_ts" },
  pm25: { hres: "composition_pm2p5" },
};

export function resolveEcmwfLayer(varId, kind = "hres", genesisModel = "ifs") {
  const def = ECMWF_LAYER_NAMES[varId] ?? ECMWF_LAYER_NAMES.msl;
  if (varId === "genesis") return def[genesisModel] ?? def.ifs;
  return def[kind] ?? def.hres;
}

// GetCapabilities で対象にする全レイヤー名（解析はこの分だけ保持する）。
export const ECMWF_ALL_LAYER_NAMES = Object.values(ECMWF_LAYER_NAMES)
  .flatMap((def) => Object.values(def));

// スタイルはライト/ダークで切り替える。等値線はライトで黒、ダークで
// 読める色（気圧・500hPa・ENS平均気圧は赤、850気温/風のENS平均は青）。
// 気圧 HRES のライトは H/L と値ラベル付き。ダークの赤には H/L が無いため
// 読みやすさを優先する。台風発生確率の light/dark は色の明暗を指すので、
// ライト背景には dark、ダーク背景には light を使う。
export function ecmwfStyleFor(varId, kind = "hres", mode = "light") {
  const dark = mode === "dark";
  if (varId === "genesis") return dark ? "genesis_prob_light" : "genesis_prob_dark";
  if (varId === "pm25") return "sh_all_pm2p5_defra_daqi";
  if (kind === "spread") {
    return {
      msl: "sh_blu_f02t50",
      z500: "sh_blu_f02t50",
      t850: "sh_blu_f008t25",
      ws850: "sh_blu_f02t30",
    }[varId] ?? "sh_blu_f02t50";
  }
  if (kind === "mean") {
    if (!dark) return "ct_blk_i5_t2";
    return varId === "msl" || varId === "z500" ? "ct_red_i5_t2" : "ct_blue_i5_t2";
  }
  switch (varId) {
    case "msl": return dark ? "ct_red_i5_t2" : "ct_blk_i5_t1_hilo_label";
    case "z500": return dark ? "ct_red_i5_t2" : "ct_blk_i5_t2";
    case "t850": return dark ? "sh_all_fM52t48i4_light" : "sh_all_fM52t48i4";
    case "ws850": return "sh_red_f5t70lst";
    default: return "";
  }
}

// 面塗りは不透明に近いタイルのため、境界線が透ける程度に抑える。
// 等値線は細いのでそのまま出す。
export function ecmwfRasterOpacity(varId, kind = "hres") {
  if (kind === "spread" || varId === "genesis" || varId === "pm25") return 0.9;
  if (kind === "hres" && (varId === "t850" || varId === "ws850")) return 0.85;
  return 1;
}

// 凡例画像（GetLegend）を使う変数かどうか。面塗りの色スケールは
// 公式凡例が正確なため画像を使い、等値線は刻みのテキストで足りる。
export function ecmwfUsesLegendImage(varId, kind = "hres") {
  if (varId === "genesis" || varId === "pm25") return true;
  if (kind === "spread") return true;
  return kind === "hres" && (varId === "t850" || varId === "ws850");
}

function wmsUrl(params) {
  const query = Object.entries(params)
    .map(([key, value]) => `${key}=${value === "{bbox-epsg-3857}" ? value : encodeURIComponent(value)}`)
    .join("&");
  return `${ECMWF_WMS_ENDPOINT}&${query}`;
}

// MapLibre raster source 用タイルURLテンプレート。
export function ecmwfTileUrl(layerName, style, timeIso) {
  return wmsUrl({
    service: "WMS",
    version: "1.3.0",
    request: "GetMap",
    layers: layerName,
    styles: style,
    format: "image/png",
    transparent: "true",
    crs: "EPSG:3857",
    width: "512",
    height: "512",
    bbox: "{bbox-epsg-3857}",
    time: timeIso,
  });
}

export function ecmwfLegendUrl(layerName, style) {
  return wmsUrl({
    request: "GetLegend",
    layers: layerName,
    styles: style,
    width: "350",
    height: "50",
  });
}

export function ecmwfCapabilitiesUrl() {
  return wmsUrl({ service: "WMS", version: "1.3.0", request: "GetCapabilities" });
}

// 時刻次元の展開。"start/end/PT6H" 形式の区間と単独時刻の混在に対応する。
function parseDurationMs(text) {
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text ?? "");
  if (!match) return null;
  const [, days, hours, minutes, seconds] = match;
  const ms = (((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60
    + Number(minutes ?? 0)) * 60 + Number(seconds ?? 0)) * 1000;
  return ms > 0 ? ms : null;
}

export function expandTimeDimension(text) {
  const times = [];
  for (const part of String(text ?? "").split(",")) {
    const entry = part.trim();
    if (!entry) continue;
    const segments = entry.split("/");
    if (segments.length === 3) {
      const start = Date.parse(segments[0]);
      const end = Date.parse(segments[1]);
      const step = parseDurationMs(segments[2]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || !step || end < start) continue;
      // 壊れた次元で無限に展開しない上限（6時間刻み10日で約54件）。
      for (let ms = start; ms <= end && times.length < 1000; ms += step) {
        times.push(new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z"));
      }
    } else if (Number.isFinite(Date.parse(entry))) {
      times.push(new Date(Date.parse(entry)).toISOString().replace(/\.\d{3}Z$/, "Z"));
    }
  }
  return [...new Set(times)].sort();
}

// GetCapabilities XML から対象レイヤーの時刻次元だけを抜く。
// DOMParser はテスト環境（Node）に無いため文字列解析で済ませる。
// 対象は葉レイヤーで、Dimension と Style は次の <Layer> より前に現れる。
export function parseEcmwfCapabilities(xml, layerNames = ECMWF_ALL_LAYER_NAMES) {
  const layers = {};
  const text = String(xml ?? "");
  for (const name of layerNames) {
    const nameIndex = text.indexOf(`<Name>${name}</Name>`);
    if (nameIndex === -1) continue;
    const nextLayer = text.indexOf("<Layer", nameIndex + 1);
    const segment = text.slice(nameIndex, nextLayer === -1 ? undefined : nextLayer);
    const dimension = /<Dimension name="time"([^>]*)>([^<]*)<\/Dimension>/.exec(segment);
    if (!dimension) continue;
    const defaultMatch = /default="([^"]*)"/.exec(dimension[1]);
    const times = expandTimeDimension(dimension[2]);
    if (times.length === 0) continue;
    layers[name] = {
      times,
      defaultTime: defaultMatch?.[1] ?? null,
    };
  }
  return layers;
}

// 目標時刻に最も近いコマの index。未来コマを現在として見せないため、
// 実時刻は呼び出し側で明示する（既存レイヤーと同じ規律）。
export function nearestEcmwfTimeIndex(times, targetMs = Date.now()) {
  if (!Array.isArray(times) || times.length === 0) return 0;
  let best = 0;
  let bestDiff = Infinity;
  times.forEach((time, index) => {
    const diff = Math.abs(Date.parse(time) - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = index;
    }
  });
  return best;
}

let capsCache = null; // { fetchedAt, layers }
let capsInflight = null;

// GetCapabilities の取得。1時間キャッシュし、更新失敗時は古い一覧を
// stale として返す（初回失敗だけ例外にして「未確認」表示に回す）。
// エラーは HTTP 200 の ServiceExceptionReport で返ることがあるため、
// 本文も確認する。
export async function fetchEcmwfCapabilities({ force = false, signal } = {}) {
  if (!force && capsCache && Date.now() - capsCache.fetchedAt < ECMWF_CAPS_TTL_MS) {
    return { ...capsCache, stale: false };
  }
  if (capsInflight && !force) return capsInflight;
  const request = (async () => {
    try {
      const response = await fetch(ecmwfCapabilitiesUrl(), { signal });
      const body = await response.text();
      if (!response.ok || body.includes("ServiceExceptionReport")) {
        throw new Error(`ecmwf wms ${response.status}`);
      }
      const layers = parseEcmwfCapabilities(body);
      if (Object.keys(layers).length === 0) throw new Error("ecmwf wms empty");
      capsCache = { fetchedAt: Date.now(), layers };
      return { ...capsCache, stale: false };
    } catch (error) {
      if (capsCache) return { ...capsCache, stale: true };
      throw error;
    } finally {
      if (capsInflight === request) capsInflight = null;
    }
  })();
  capsInflight = request;
  return request;
}
