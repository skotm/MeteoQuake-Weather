import { useContext, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Protocol } from "pmtiles";

const pmtilesProtocol = new Protocol();
maplibregl.addProtocol("pmtiles", pmtilesProtocol.tile);
import "maplibre-gl/dist/maplibre-gl.css";
import { ThemeContext } from "../ui/theme.js";
import { useGlassSurface } from "../ui/glass.jsx";
import { fetchWarningAreas, loadAmedasTable, prefectureForCityCode, WARNING_LEVEL_COLOR, WARNING_LEVEL_TEXT, AMEDAS_ELEMENT_DEFS, amedasPick, windArrowRotation } from "../data/jma.js";
import { loadMunicipalities } from "../data/municipalities.js";
import { buildPlaceLabels } from "../ui/mapLabels.js";
import { WarningPanel } from "../ui/warningPanel.jsx";
import {
  amedasEffectiveTimeMs, buildAmedasFrames, fetchAmedasFrame,
  fetchAmedasLatestMs, normalizeAmedasEntry,
} from "../data/amedas.js";
import { AmedasDetailPanel, AmedasTimeSlider } from "../ui/amedasDetail.jsx";
import { fetchTyphoons } from "../data/typhoon.js";
import { TyphoonPanel } from "../ui/typhoonPanel.jsx";
import {
  RAIN_BOUNDS, RAIN_COLOR_SCHEMES, RAIN_UNIT, advanceFrameIndex, nextPlaySpeed,
  playIntervalMs, rainLegendColors, rainTileUrl, remapRainColors, resolveRainTileUrl, rgbCss,
} from "../data/rainColors.js";
import { settings as storedSettings } from "../state/settings.js";
import {
  PRECIP_MODE_IDS, PRECIP_MODES, TEMP_LEGEND_BOUNDS, TEMP_LEGEND_COLORS,
  LIGHTNING_LEVEL_COLORS, SST_ANOM_LEGEND_STOPS, SST_LEGEND_STOPS,
  SUIKEI_MODE_IDS, WEATHER_CATEGORIES, WDIST_MODE_IDS, fetchLightning,
  fetchPrecipFrames, fetchSnowFrames, fetchSuikeiFrames, fetchWdistFrames,
  nearestFrameIndex, validtimeMs,
} from "../data/distForecast.js";
import { RISK_ELEMENTS, RISK_LEGEND_LEVELS, fetchRiskTileUrl, riskLevelForPixel, riskTilePixel } from "../data/risk.js";
import { normalizeMapMaxZoom, resolveMapColors } from "../ui/mapDisplay.js";
import {
  MODEL_FIELD_API_COST, MODEL_FIELD_IDS, MODEL_FIELD_VARS, MODEL_FILL_BOUNDS,
  PARTICLE_DENSITIES, PARTICLE_DENSITY_IDS, contourFeatures, fetchModelField,
  fetchTapWeather, fieldAtTime, modelFieldHasOutput, modelFieldValuesAtTime,
  modelFillFeatures, modelFillImageData,
  nearestTimeIndex, nextParticleBudget, particleCountForArea,
  particleSpawnBounds, randomParticlePoint, scaleBar, sampleWind,
  windArrowFeatures,
} from "../data/mapPlus.js";
import { convertTemp, tempUnitLabel, windUnitLabel } from "../data/units.js";
import {
  ECMWF_GENESIS_MODEL_IDS, ECMWF_KIND_IDS, ECMWF_VAR_IDS,
  ecmwfLegendUrl, ecmwfRasterOpacity, ecmwfStyleFor, ecmwfTileUrl,
  ecmwfUsesLegendImage, fetchEcmwfCapabilities, nearestEcmwfTimeIndex,
  resolveEcmwfLayer,
} from "../data/ecmwfWms.js";
import { MODELS } from "../data/models.js";
import { weatherCodeLabel } from "../data/weatherCodes.js";
import { WeatherIcon } from "../ui/weatherIcon.jsx";
import { focusMapBounds, focusMapPoint } from "../ui/mapFocus.js";
import { createGifEncoder, gifOutputSize } from "../ui/gifExport.js";
import { PERMIT_REVIEW_HOLD } from "../state/featureFlags.js";

// 代替配色のタイル変換用プロトコル。標準配色では使わない（元のURLを
// そのまま地図へ渡す）。取得したタイルの色だけを置き換えるので、
// 取得枚数・取得先は標準配色と同じ。
let rainProtocolRegistered = false;
function registerRainProtocol() {
  if (rainProtocolRegistered) return;
  rainProtocolRegistered = true;
  maplibregl.addProtocol("mqwrain", async (params, abortController) => {
    const resolved = resolveRainTileUrl(params.url);
    if (!resolved) return { data: null };
    try {
      const response = await fetch(resolved.url, { signal: abortController.signal });
      if (!response.ok) return { data: null };
      const bitmap = await createImageBitmap(await response.blob());
      const size = 256;
      const canvas = typeof OffscreenCanvas !== "undefined"
        ? new OffscreenCanvas(size, size)
        : Object.assign(document.createElement("canvas"), { width: size, height: size });
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0, size, size);
      bitmap.close?.();
      const imageData = ctx.getImageData(0, 0, size, size);
      remapRainColors(imageData.data, RAIN_COLOR_SCHEMES[resolved.schemeId].palette);
      ctx.putImageData(imageData, 0, 0);
      const blob = canvas.convertToBlob
        ? await canvas.convertToBlob({ type: "image/png" })
        : await new Promise((resolve, reject) => {
          canvas.toBlob((value) => (value ? resolve(value) : reject(new Error("canvas"))), "image/png");
        });
      return { data: await blob.arrayBuffer() };
    } catch {
      // 中断・取得失敗は空タイルとして扱う（地図全体は止めない）
      return { data: null };
    }
  });
}
registerRainProtocol();

// MapLibre はこのタブを開くまで読み込まない（要件書§7）。
// レイヤーは表示中だけ source/layer を持ち、消したら外す。
const NOWCAST_INDEX = {
  observed: "https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N1.json",
  forecast: "https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N2.json",
};

function tileUrl(frame, schemeId) {
  return rainTileUrl(
    `https://www.jma.go.jp/bosai/jmatile/data/nowc/${frame.basetime}/none/${frame.validtime}/surf/hrpns/{z}/{x}/{y}.png`,
    schemeId,
  );
}

function frameTimeLabel(frame, locale) {
  const text = frame.validtime;
  const date = new Date(Date.UTC(
    Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8)),
    Number(text.slice(8, 10)), Number(text.slice(10, 12)),
  ));
  return date.toLocaleTimeString(locale === "ja" ? "ja-JP" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function fetchFrames() {
  const [observed, forecast] = await Promise.all([
    fetch(NOWCAST_INDEX.observed).then((response) => {
      if (!response.ok) throw new Error(`nowc ${response.status}`);
      return response.json();
    }),
    fetch(NOWCAST_INDEX.forecast).then((response) => {
      if (!response.ok) throw new Error(`nowc ${response.status}`);
      return response.json();
    }),
  ]);
  const byValid = new Map();
  for (const frame of observed) byValid.set(frame.validtime, { ...frame, kind: "observed" });
  for (const frame of forecast) {
    if (!byValid.has(frame.validtime)) byValid.set(frame.validtime, { ...frame, kind: "forecast" });
  }
  return [...byValid.values()].sort((a, b) => a.validtime.localeCompare(b.validtime));
}


// ズーム帯ごとの取得ズームとタイルサイズ。小さい tileSize は粗いタイルを
// 拡大表示する指定で、画面あたりの取得枚数が減る。
const RADAR_LEVELS = [
  { id: "a", z: 4, minzoom: 0, maxzoom: 3, tileSize: 64 },
  { id: "b", z: 6, minzoom: 3, maxzoom: 6, tileSize: 64 },
  { id: "c", z: 8, minzoom: 6, maxzoom: 8, tileSize: 128 },
  { id: "d", z: 10, minzoom: 8, maxzoom: 22, tileSize: 128 },
];
const RADAR_BOUNDS = [118, 20, 150, 48];

// 偶数ズームのタイルしか実在しない製品（雷 z4/6/8、雪 z4/6/8/10）用。
// {z} をそのまま渡すと奇数ズームで透明タイルになり消えるため、
// ズーム帯ごとに固定zのソースを分ける。
function addFixedZoomRaster(map, id, url, levels, opacity = 0.75) {
  for (const level of levels) {
    const source = `${id}-${level.z}`;
    map.addSource(source, {
      type: "raster",
      tiles: [url.replace("{z}", String(level.urlZ ?? level.z))],
      tileSize: level.tileSize,
      minzoom: 0,
      maxzoom: level.z,
      bounds: level.bounds ?? RADAR_BOUNDS,
      attribution: "気象庁",
    });
    map.addLayer({
      id: source, type: "raster", source,
      minzoom: level.minzoom, maxzoom: level.maxzoom,
      paint: { "raster-opacity": opacity, "raster-fade-duration": 0, "raster-resampling": "nearest" },
    });
  }
}
function removeFixedZoomRaster(map, id, levels) {
  for (const level of levels) removeLayerAndSource(map, `${id}-${level.z}`, `${id}-${level.z}`);
}
const LIGHTNING_LEVELS = [
  { z: 4, minzoom: 0, maxzoom: 5, tileSize: 128 },
  { z: 6, minzoom: 5, maxzoom: 7, tileSize: 128 },
  { z: 8, minzoom: 7, maxzoom: 22, tileSize: 128 },
];
// 推計気象分布。URLのzは偶数（4/6/8/10）、x/yは1つ下のズーム座標で
// 画像は512px（実測）。ソース側はタイルズーム3/5/7/9に固定する。
const SUIKEI_LEVELS = [
  { z: 3, urlZ: 4, minzoom: 0, maxzoom: 5, tileSize: 256 },
  { z: 5, urlZ: 6, minzoom: 5, maxzoom: 7, tileSize: 256 },
  { z: 7, urlZ: 8, minzoom: 7, maxzoom: 9, tileSize: 256 },
  { z: 9, urlZ: 10, minzoom: 9, maxzoom: 22, tileSize: 256 },
];
const SNOW_LEVELS = [
  { z: 4, minzoom: 0, maxzoom: 5, tileSize: 128 },
  { z: 6, minzoom: 5, maxzoom: 7, tileSize: 128 },
  { z: 8, minzoom: 7, maxzoom: 9, tileSize: 128 },
  { z: 10, minzoom: 9, maxzoom: 22, tileSize: 128 },
];

function createRadarRenderer(map) {
  const buffers = new Map(); // url -> { sources: [], layers: [] }
  let currentUrl = null;
  let nextSlot = 0;

  const drop = (url) => {
    const buffer = buffers.get(url);
    if (!buffer) return;
    for (const layer of buffer.layers) if (map.getLayer(layer)) map.removeLayer(layer);
    for (const source of buffer.sources) if (map.getSource(source)) map.removeSource(source);
    buffers.delete(url);
  };

  const ensure = (url) => {
    if (buffers.has(url)) return buffers.get(url);
    const slot = nextSlot;
    nextSlot += 1;
    const buffer = { sources: [], layers: [] };
    for (const level of RADAR_LEVELS) {
      const source = `radar-${slot}-${level.id}`;
      const layer = `radar-${slot}-${level.id}`;
      map.addSource(source, {
        type: "raster",
        tiles: [url.replace("{z}", String(level.z))],
        tileSize: level.tileSize,
        minzoom: 0,
        maxzoom: level.z,
        bounds: RADAR_BOUNDS,
        attribution: "気象庁",
      });
      map.addLayer({
        id: layer,
        type: "raster",
        source,
        minzoom: level.minzoom,
        maxzoom: level.maxzoom,
        paint: {
          "raster-opacity": 0,
          "raster-opacity-transition": { duration: 0 },
          "raster-fade-duration": 0,
          "raster-resampling": "nearest",
        },
      });
      buffer.sources.push(source);
      buffer.layers.push(layer);
    }
    buffers.set(url, buffer);
    return buffer;
  };

  const setOpacity = (buffer, value) => {
    for (const layer of buffer.layers) {
      if (map.getLayer(layer)) map.setPaintProperty(layer, "raster-opacity", value);
    }
  };

  return {
    show(url, nextUrl) {
      if (!url) {
        for (const key of [...buffers.keys()]) drop(key);
        currentUrl = null;
        return;
      }
      const buffer = ensure(url);
      if (currentUrl !== url) {
        for (const [key, other] of buffers) {
          if (key !== url && key !== nextUrl) drop(key);
          else if (key !== url) setOpacity(other, 0);
        }
        setOpacity(buffer, 0.72);
        currentUrl = url;
      }
      // 次コマだけ先読みする。データセーバーや低速回線ではしない。
      const connection = navigator.connection;
      const saveData = connection?.saveData || /2g/.test(connection?.effectiveType ?? "");
      if (nextUrl && nextUrl !== url && !saveData) ensure(nextUrl);
      for (const key of [...buffers.keys()]) {
        if (key !== url && key !== nextUrl) drop(key);
      }
    },
    destroy() {
      for (const key of [...buffers.keys()]) drop(key);
      currentUrl = null;
    },
  };
}


// ---- キキクル（危険度分布） ----
// 要素（土砂／大雨）と時刻一覧の解釈は data/risk.js。

// ---- 台風 ----
// 取得・正規化は data/typhoon.js、一覧・詳細は ui/typhoonPanel.jsx。

// ---- ひまわり（気象衛星） ----
// フルディスク（fd）は10分刻み。タイルは JPEG（不透明）で z3〜z5 のみ
// 実在を確認済み（z2以下・z6以上は404）。maxzoom 超は拡大表示になる。
const HIMAWARI_INDEX = "https://www.jma.go.jp/bosai/himawari/data/satimg/targetTimes_fd.json";
const HIMAWARI_TYPES = {
  infrared: { band: "B13", kind: "TBB" },
  truecolor: { band: "REP", kind: "ETC" },
  visible: { band: "B03", kind: "ALBD" },
  vapor: { band: "B08", kind: "TBB" },
  cloudtop: { band: "SND", kind: "ETC" },
};

// ECMWF公式図とモデル場で同じ場を二重に描く組み合わせ。片方を選んだら
// もう片方を自動でオフにする（台風発生確率×気象庁台風は補完関係なので
// 重ね表示を許す）。
const ECMWF_MODEL_DUPLICATES = { msl: "isobar", z500: "height500", t850: "temp850" };

// 選択中の時刻（レーダー等のスライダー）に最も近いコマを選ぶ。
// 未来コマを現在として見せないため、実時刻は呼び出し側で明示する。
async function fetchHimawariTileUrl(type, targetMs = null) {
  const response = await fetch(HIMAWARI_INDEX);
  if (!response.ok) throw new Error(`himawari ${response.status}`);
  const times = await response.json();
  const entries = Array.isArray(times)
    ? times.filter((item) => item?.basetime && item?.validtime)
    : [];
  if (entries.length === 0) throw new Error("himawari empty");
  let chosen = entries[entries.length - 1];
  if (targetMs != null) {
    let bestDiff = Infinity;
    for (const entry of entries) {
      const ms = validtimeMs(entry.validtime);
      if (ms == null) continue;
      const diff = Math.abs(ms - targetMs);
      if (diff < bestDiff) { bestDiff = diff; chosen = entry; }
    }
  }
  // 可視は夜間に写らないため、夜間（日本時間おおむね18時〜6時）は
  // 赤外へ自動切替し、その旨を呼び出し側で表示する。
  let effectiveType = type;
  let nightFallback = false;
  if (type === "visible") {
    const ms = validtimeMs(chosen.validtime);
    const jstHour = ms == null ? 12 : new Date(ms + 9 * 3600000).getUTCHours();
    if (jstHour < 6 || jstHour >= 18) {
      effectiveType = "infrared";
      nightFallback = true;
    }
  }
  const { band, kind } = HIMAWARI_TYPES[effectiveType];
  return {
    url: `https://www.jma.go.jp/bosai/himawari/data/satimg/${chosen.basetime}/fd/${chosen.validtime}/${band}/${kind}/{z}/{x}/{y}.jpg`,
    validtime: chosen.validtime,
    nightFallback,
  };
}

// ---- アメダス ----
// 全国コマ（全観測点の10分値）を地図用 feature と詳細用の値に変換する。
// 取得は data/amedas.js のキャッシュ付き取得に任せ、ここでは変換だけ行う。
const AMEDAS_ELEMENTS = Object.keys(AMEDAS_ELEMENT_DEFS);

function buildAmedasFeatures(table, data) {
  const features = [];
  const entries = new Map();
  for (const [id, obs] of Object.entries(data)) {
    const station = table[id];
    if (!station?.lat || !station?.lon) continue;
    const lat = station.lat[0] + station.lat[1] / 60;
    const lon = station.lon[0] + station.lon[1] / 60;
    const value = (key) => amedasPick(obs, key);
    entries.set(id, normalizeAmedasEntry(obs));
    features.push({
      type: "Feature",
      properties: {
        code: id,
        nameJa: station.kjName ?? "",
        nameEn: station.enName ?? station.kjName ?? "",
        temp: value("temp"),
        precipitation1h: value("precipitation1h"),
        wind: value("wind"),
        humidity: value("humidity"),
        snow: value("snow"),
        sun1h: value("sun1h"),
        rot: windArrowRotation(value("windDirection")) ?? -1,
      },
      geometry: { type: "Point", coordinates: [lon, lat] },
    });
  }
  return { features, entries };
}

// ---- 全球レーダー（RainViewer） ----
async function fetchGlobalRadar() {
  const response = await fetch("https://api.rainviewer.com/public/weather-maps.json");
  if (!response.ok) throw new Error(`rainviewer ${response.status}`);
  const data = await response.json();
  const past = data.radar?.past ?? [];
  const latest = past[past.length - 1];
  if (!latest) throw new Error("rainviewer empty");
  return {
    url: `${data.host}${latest.path}/256/{z}/{x}/{y}/2/1_1.png`,
    time: latest.time,
  };
}

// 現在地マーカー: 白フチ付きの青丸（半径7px・フチ3px）＋薄いハロー（半径16px・不透明度0.2）
function createLocationMarkerElement() {
  const el = document.createElement("div");
  el.style.cssText = "width:32px;height:32px;border-radius:50%;background:rgba(10,132,255,0.2);display:flex;align-items:center;justify-content:center;pointer-events:none";
  const dot = document.createElement("div");
  dot.style.cssText = "width:14px;height:14px;border-radius:50%;background:#0A84FF;border:3px solid #ffffff;box-sizing:content-box";
  el.appendChild(dot);
  return el;
}

function removeLayerAndSource(map, layerId, sourceId) {
  if (map.getLayer(layerId)) map.removeLayer(layerId);
  if (map.getSource(sourceId)) map.removeSource(sourceId);
}

// レイヤーの追加・除去を isStyleLoaded() で門番しないこと。あれは
// タイル読み込み中も false になるため、オフにした瞬間に読み込み中だと
// 除去が飛ばされてレイヤーが残り続け、代わりの once("load") も
// 発火済みで二度と来ない（「消そうとしても消せない」の原因）。
// 追加・除去はそのまま実行し、スタイル未構築で例外になった時だけ
// styledata で再試行する。isAlive が落ちたら再試行も止める。
function applyToMap(map, apply, isAlive = () => true) {
  let tries = 0;
  const tryApply = () => {
    if (!isAlive()) return;
    try {
      apply();
    } catch {
      tries += 1;
      if (tries <= 30) map.once("styledata", tryApply);
    }
  };
  tryApply();
}

function clearFromMap(clear) {
  try {
    clear();
  } catch { /* スタイル未構築なら足されたレイヤーも無い */ }
}

// 市区町村ポリゴン。警報面塗りと地図タップ判定で共有する。
// タップ判定だけなら面は見せない（不透明度0）ので、通常は読まない。
function ensureCitySource(map) {
  if (!map.getSource("cities")) {
    map.addSource("cities", {
      type: "vector",
      url: `pmtiles://${import.meta.env.BASE_URL}map/cities.pmtiles`,
      promoteId: "code",
      attribution: "気象庁",
    });
  }
  if (!map.getLayer("city-hit")) {
    map.addLayer({
      id: "city-hit", type: "fill", source: "cities", "source-layer": "cities",
      paint: { "fill-color": "#000000", "fill-opacity": 0 },
    });
  }
}

// 地図スタイルに glyphs（フォント配信）が無いため symbol の文字は描けない。
// 外部フォント配信に依存せず、アメダスの数値ラベルと風矢印は canvas で
// 画像に焼いて登録する。地図が未登録の画像idを要求した時点で生成する
// （styleimagemissing）ので、実際に表示される値の分だけ作られる。
const LABEL_IMAGE_PREFIX = "mqw-label|";
const PLACE_IMAGE_PREFIX = "mqw-place|";
const ARROW_IMAGE_PREFIX = "mqw-arrow|";
const LABEL_SCALE = 2; // 高解像度端末用に2倍で焼く

function addLabelImage(map, id) {
  const [, label, color] = id.split("|");
  if (!label || !color || map.hasImage(id)) return;
  const fontPx = 11 * LABEL_SCALE;
  const font = `600 ${fontPx}px "Inter Variable", Inter, system-ui, sans-serif`;
  const probe = document.createElement("canvas").getContext("2d");
  probe.font = font;
  const pad = 4 * LABEL_SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(probe.measureText(label).width) + pad * 2;
  canvas.height = fontPx + pad * 2;
  const ctx = canvas.getContext("2d");
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3 * LABEL_SCALE;
  ctx.strokeStyle = "rgba(128,128,128,0.65)";
  ctx.strokeText(label, canvas.width / 2, canvas.height / 2);
  ctx.fillStyle = color;
  ctx.fillText(label, canvas.width / 2, canvas.height / 2);
  map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: LABEL_SCALE });
}

function addArrowImage(map, id) {
  const [, color] = id.split("|");
  if (!color || map.hasImage(id)) return;
  const size = 15 * LABEL_SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.translate(size / 2, size / 2);
  // 上向き（北向き）の三角。icon-rotate で風の吹いていく向きへ回す
  ctx.beginPath();
  ctx.moveTo(0, -size * 0.42);
  ctx.lineTo(size * 0.3, size * 0.34);
  ctx.lineTo(0, size * 0.16);
  ctx.lineTo(-size * 0.3, size * 0.34);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.4 * LABEL_SCALE;
  ctx.strokeStyle = "rgba(128,128,128,0.65)";
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  map.addImage(id, ctx.getImageData(0, 0, size, size), { pixelRatio: LABEL_SCALE });
}

// 地名ラベル。雨・警報の色面の上でも読めるよう、縁取りは太く濃くする。
// id は mqw-place|文字サイズ|文字色|縁色|地名（地名に | は入らない）。
function addPlaceImage(map, id) {
  const [, sizeText, color, halo, ...rest] = id.split("|");
  const label = rest.join("|");
  const size = Number(sizeText);
  if (!label || !color || !halo || !Number.isFinite(size) || map.hasImage(id)) return;
  const fontPx = size * LABEL_SCALE;
  const font = `600 ${fontPx}px "Noto Sans JP Variable", "Inter Variable", system-ui, sans-serif`;
  const probe = document.createElement("canvas").getContext("2d");
  probe.font = font;
  const pad = 5 * LABEL_SCALE;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(probe.measureText(label).width) + pad * 2;
  canvas.height = fontPx + pad * 2;
  const ctx = canvas.getContext("2d");
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4 * LABEL_SCALE;
  ctx.strokeStyle = halo;
  ctx.strokeText(label, canvas.width / 2, canvas.height / 2);
  ctx.fillStyle = color;
  ctx.fillText(label, canvas.width / 2, canvas.height / 2);
  map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height), { pixelRatio: LABEL_SCALE });
}

function registerLabelImages(map) {
  map.on("styleimagemissing", (event) => {
    if (event.id.startsWith(PLACE_IMAGE_PREFIX)) addPlaceImage(map, event.id);
    else if (event.id.startsWith(LABEL_IMAGE_PREFIX)) addLabelImage(map, event.id);
    else if (event.id.startsWith(ARROW_IMAGE_PREFIX)) addArrowImage(map, event.id);
  });
}

// 表示しなくなったラベル画像を落とす（時刻を巻き戻すたびに溜めない）。
function pruneLabelImages(map, neededIds) {
  for (const id of map.listImages()) {
    if ((id.startsWith(LABEL_IMAGE_PREFIX) || id.startsWith(ARROW_IMAGE_PREFIX))
      && !neededIds.has(id)) {
      map.removeImage(id);
    }
  }
}

// 分布予報（降水量・天気分布）のコマ取得。表示中だけ取得し、定期的に
// 取り直す。取り直しでは選択中の時刻を保ち、要素切替では現在に最も
// 近いコマへ戻す。
function useDistFrames({ on, modeId, fetcher, refreshMs, active = true, retryNonce = 0 }) {
  const [frames, setFrames] = useState([]);
  const [index, setIndex] = useState(0);
  const [state, setState] = useState("idle"); // idle|loading|ok|failed
  const [stale, setStale] = useState(false);
  const [fetchedAt, setFetchedAt] = useState(null);
  const framesRef = useRef([]);
  const indexRef = useRef(0);
  framesRef.current = frames;
  indexRef.current = index;
  const resetKeyRef = useRef(null);
  useEffect(() => {
    if (!on) {
      setState("idle");
      resetKeyRef.current = null;
      return undefined;
    }
    // 地図タブ非表示・画面非表示の間は取得を止める（表示中のコマは残す）。
    // 戻ったらこの effect が再実行されて即1回取り直す。
    if (!active) return undefined;
    let alive = true;
    // 要素切替で前の要素のコマを新しい凡例の下に残さない。
    // 表示復帰だけではコマを捨てない（ちらつき防止）。
    const resetKey = `${on}:${modeId}`;
    let first = resetKeyRef.current !== resetKey;
    if (first) {
      resetKeyRef.current = resetKey;
      setFrames([]);
      setIndex(0);
    }
    const load = () => {
      if (first) setState("loading");
      fetcher(modeId)
        .then((next) => {
          if (!alive) return;
          const current = framesRef.current[indexRef.current];
          const kept = first ? -1 : next.findIndex((frame) => frame.validtime === current?.validtime);
          setFrames(next);
          setIndex(kept >= 0 ? kept : Math.max(0, nearestFrameIndex(next)));
          setState(next.length ? "ok" : "failed");
          setStale(false);
          setFetchedAt(Date.now());
          first = false;
        })
        .catch(() => {
          if (!alive) return;
          // 更新失敗時は前のコマを残して「古いデータ」と明示する。
          if (framesRef.current.length === 0) setState("failed");
          else setStale(true);
        });
    };
    load();
    const timer = setInterval(load, refreshMs);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [on, modeId, fetcher, refreshMs, active, retryNonce]);
  return { frames, index, setIndex, state, stale, fetchedAt };
}

// 時刻スライダーの再生。表示中（active）だけ刻み、非表示・レイヤーオフで
// 止める。末尾の次は先頭へ戻るループ再生で、取得は既存のフレーム
// バッファ（表示中＋次コマ）の範囲に収める。
function useFramePlayback({ playing, setPlaying, active, length, setIndex, speed }) {
  useEffect(() => {
    if (!active && playing) setPlaying(false);
  }, [active, playing, setPlaying]);
  useEffect(() => {
    if (!playing || !active || length < 2) return undefined;
    const id = setInterval(() => {
      setIndex((prev) => advanceFrameIndex(prev, length));
    }, playIntervalMs(speed));
    return () => clearInterval(id);
  }, [playing, active, length, setIndex, speed]);
}

// 再生/一時停止＋速度切替つきの時刻スライダー。nowIndex の目盛りだけ
// 目立たせる（実況と予測の境目、または現在に最も近いコマ）。
function FrameSlider({ t, length, index, onChange, playing, onTogglePlay, speed, onCycleSpeed, nowIndex, ariaLabel }) {
  const { tokens } = useContext(ThemeContext);
  if (length < 1) return null;
  return (
    <div className="map-frame-slider">
      <button
        type="button"
        className="map-play-button"
        aria-label={playing ? t.map.pause : t.map.play}
        aria-pressed={playing}
        disabled={length < 2}
        style={{ color: tokens.text, borderColor: tokens.cardBorder, background: tokens.cardBackground }}
        onClick={onTogglePlay}
      >
        {playing ? (
          <svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true">
            <rect x="5" y="4" width="5" height="16" rx="1.2" />
            <rect x="14" y="4" width="5" height="16" rx="1.2" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
            <path d="M6 4.2c0-1 1.1-1.7 2-1.1l12 7.8c.8.5.8 1.7 0 2.2l-12 7.8c-.9.6-2-.1-2-1.1z" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="map-step-button"
        aria-label={t.map.prevFrame}
        disabled={length < 2 || (index ?? 0) <= 0}
        style={{ color: tokens.text, borderColor: tokens.cardBorder }}
        onClick={() => onChange(Math.max(0, (index ?? 0) - 1))}
      >‹</button>
      <div className="map-frame-track">
        <input
          type="range"
          min={0}
          max={length - 1}
          step={1}
          value={index ?? 0}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-label={ariaLabel}
        />
        <div className="map-frame-ticks" aria-hidden="true">
          {Array.from({ length }, (_, i) => (
            <span
              key={i}
              className={i === nowIndex ? "is-now" : undefined}
              style={{ left: `${length > 1 ? (i / (length - 1)) * 100 : 0}%` }}
            />
          ))}
        </div>
      </div>
      <button
        type="button"
        className="map-step-button"
        aria-label={t.map.nextFrame}
        disabled={length < 2 || (index ?? 0) >= length - 1}
        style={{ color: tokens.text, borderColor: tokens.cardBorder }}
        onClick={() => onChange(Math.min(length - 1, (index ?? 0) + 1))}
      >›</button>
      <button
        type="button"
        className="map-speed-button"
        aria-label={`${t.map.playSpeed} ${speed}×`}
        style={{ color: tokens.textSecondary, borderColor: tokens.cardBorder }}
        onClick={onCycleSpeed}
      >
        {speed}×
      </button>
    </div>
  );
}

// 降水の色スケール。区分の下限値を各色の左端に揃える。区分は
// レーダー（mm/h）と降水量予報（積算時間ごと）で違う。
function RainLegendBar({ schemeId, bounds = RAIN_BOUNDS }) {
  const { tokens } = useContext(ThemeContext);
  const colors = rainLegendColors(schemeId);
  return (
    <div className="map-rain-legend" aria-hidden="true">
      <div className="map-rain-legend-bar">
        {colors.map((rgb, i) => (
          <span key={i} style={{ background: rgbCss(rgb) }} />
        ))}
      </div>
      <div className="map-rain-legend-labels" style={{ color: tokens.textSecondary }}>
        {bounds.map((bound, i) => (
          <span key={i}>{bound}</span>
        ))}
      </div>
    </div>
  );
}

// 気温分布の色スケール（℃）。区分の下限を各色の左端に揃える。
function TempLegendBar() {
  const { tokens } = useContext(ThemeContext);
  return (
    <div className="map-rain-legend" aria-hidden="true">
      <div className="map-rain-legend-bar">
        {TEMP_LEGEND_COLORS.map((rgb, i) => (
          <span key={i} style={{ background: rgbCss(rgb) }} />
        ))}
      </div>
      <div className="map-rain-legend-labels map-temp-legend-labels" style={{ color: tokens.textSecondary }}>
        {TEMP_LEGEND_BOUNDS.map((bound, i) => (
          <span key={i}>{bound}</span>
        ))}
      </div>
    </div>
  );
}

// 天気5分類の色見本。雪は白に近いため枠線で輪郭を出す。
function WeatherCategoryLegend({ t }) {
  const { tokens } = useContext(ThemeContext);
  return (
    <span className="map-warning-legend">
      {WEATHER_CATEGORIES.map((category) => (
        <span key={category.id} className="map-warning-legend-item">
          <span
            className="map-warning-legend-swatch"
            style={{ background: category.color, borderColor: tokens.cardBorder }}
          />
          {t.map.weatherCategories[category.id]}
        </span>
      ))}
    </span>
  );
}

// 分布予報のコマ時刻。翌日まで及ぶため日付も出す。
function frameDateTimeLabel(frame, locale) {
  const ms = validtimeMs(frame.validtime);
  if (ms == null) return "";
  return new Date(ms).toLocaleString(locale === "ja" ? "ja-JP" : "en-GB", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// 連続量（アメダス各要素）の色スケール。既存の色定義の勾配をそのまま出す。
function GradientLegendBar({ stops, unit }) {
  const { tokens } = useContext(ThemeContext);
  const min = stops[0][0];
  const max = stops[stops.length - 1][0];
  const gradient = stops
    .map(([value, color]) => `${color} ${max > min ? ((value - min) / (max - min)) * 100 : 0}%`)
    .join(", ");
  return (
    <div className="map-gradient-legend" aria-hidden="true">
      <div className="map-gradient-legend-bar" style={{ background: `linear-gradient(to right, ${gradient})` }} />
      <div className="map-gradient-legend-labels" style={{ color: tokens.textSecondary }}>
        <span>{min}{unit}</span>
        <span>{max}{unit}</span>
      </div>
    </div>
  );
}

export default function MapTab({ t, settings, locationActions, visible = true, onAttachedChange }) {
  const { tokens, mode } = useContext(ThemeContext);
  // 前回のレイヤー・要素・シート高さ・地図位置を復元する（初回は既定値）。
  const [restored] = useState(() => storedSettings.mapState.load());
  // 地図タブ表示中かつ画面表示中のときだけ定期取得する。
  const [docVisible, setDocVisible] = useState(
    () => typeof document === "undefined" || !document.hidden,
  );
  useEffect(() => {
    const onVisibility = () => setDocVisible(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);
  const active = visible && docVisible;
  const surface = useGlassSurface({ blur: 16 });
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const radarRef = useRef(null);
  const markerRef = useRef(null);
  const [frames, setFrames] = useState([]);
  const [frameIndex, setFrameIndex] = useState(null);
  const [radarOn, setRadarOn] = useState(restored.layers.radar);
  const [riskOn, setRiskOn] = useState(restored.layers.risk);
  const [riskElement, setRiskElement] = useState(restored.elements.riskElement);
  const [riskState, setRiskState] = useState("idle");
  const [riskTime, setRiskTime] = useState("");
  const [typhoonOn, setTyphoonOn] = useState(restored.layers.typhoon);
  const [typhoonState, setTyphoonState] = useState("idle"); // idle|loading|ok|none|failed
  const [typhoons, setTyphoons] = useState([]);
  const [selectedTyphoonId, setSelectedTyphoonId] = useState(null);
  const [himawariOn, setHimawariOn] = useState(restored.layers.himawari);
  const [himawariType, setHimawariType] = useState(restored.elements.himawariType);
  const [himawariState, setHimawariState] = useState("idle");
  const [himawariTime, setHimawariTime] = useState("");
  const [himawariNight, setHimawariNight] = useState(false);
  const [amedasOn, setAmedasOn] = useState(restored.layers.amedas);
  const [amedasElement, setAmedasElement] = useState(restored.elements.amedasElement);
  const [amedasState, setAmedasState] = useState("idle"); // idle|loading|ok|failed
  const [amedasLatestMs, setAmedasLatestMs] = useState(null);
  const [amedasTimeMs, setAmedasTimeMs] = useState(null); // 選択中の観測時刻
  const [amedasShownMs, setAmedasShownMs] = useState(null); // 地図に表示中のコマ時刻
  const [amedasPendingIndex, setAmedasPendingIndex] = useState(null); // スライダー操作中
  const [amedasSelected, setAmedasSelected] = useState(null); // 詳細表示中の観測点
  const [amedasDetailEntry, setAmedasDetailEntry] = useState(null);
  const amedasEntriesRef = useRef(new Map());
  const amedasSelectedRef = useRef(null);
  const amedasSliderTimerRef = useRef(null);
  const amedasLatestRef = useRef(null);
  const [failed, setFailed] = useState(false);
  const [warningOn, setWarningOn] = useState(restored.layers.warning);
  const [warningState, setWarningState] = useState("idle"); // idle|loading|ok|failed
  const [warningAreasList, setWarningAreasList] = useState([]);
  const [warningStale, setWarningStale] = useState(false);
  const [selectedWarningCode, setSelectedWarningCode] = useState(null);
  const warningFlyTokenRef = useRef(0);
  const warningLoadedRef = useRef(false);
  // レイヤーごとの再取得カウンタ。失敗・古さ表示の再取得ボタンで進める。
  const [retryNonce, setRetryNonce] = useState({});
  const retryLayer = (key) => setRetryNonce((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
  const [precipOn, setPrecipOn] = useState(restored.layers.precip);
  const [precipMode, setPrecipMode] = useState(restored.elements.precipMode);
  const precip = useDistFrames({
    on: precipOn, modeId: precipMode, fetcher: fetchPrecipFrames, refreshMs: 10 * 60 * 1000, active, retryNonce: retryNonce.precip ?? 0,
  });
  const [wdistOn, setWdistOn] = useState(restored.layers.wdist);
  const [wdistMode, setWdistMode] = useState(restored.elements.wdistMode);
  const wdist = useDistFrames({
    on: wdistOn, modeId: wdistMode, fetcher: fetchWdistFrames, refreshMs: 30 * 60 * 1000, active, retryNonce: retryNonce.wdist ?? 0,
  });
  const [globalOn, setGlobalOn] = useState(restored.layers.global);
  const [lightningOn, setLightningOn] = useState(restored.layers.lightning);
  const [snowOn, setSnowOn] = useState(restored.layers.snow);
  const [snowMode, setSnowMode] = useState(restored.elements.snowMode);
  const [modelOn, setModelOn] = useState(restored.layers.model);
  const [modelVar, setModelVar] = useState(restored.elements.modelVar);
  const [modelId, setModelId] = useState(restored.elements.modelId);
  const [particleMode, setParticleMode] = useState(restored.elements.particleMode);
  const [particleDensity, setParticleDensity] = useState(restored.elements.particleDensity);
  const [modelInterp, setModelInterp] = useState(restored.elements.modelInterp);
  // 一時停止中は保存済み設定がオンでも格子セル表示に固定する（設定自体は保持）。
  const effectiveModelInterp = PERMIT_REVIEW_HOLD ? "off" : modelInterp;
  const [ecmwfOn, setEcmwfOn] = useState(restored.layers.ecmwf);
  const [ecmwfVar, setEcmwfVar] = useState(restored.elements.ecmwfVar);
  const [ecmwfKind, setEcmwfKind] = useState(restored.elements.ecmwfKind);
  const [ecmwfGenesisModel, setEcmwfGenesisModel] = useState(restored.elements.ecmwfGenesisModel);
  const [ecmwfCaps, setEcmwfCaps] = useState(null); // { fetchedAt, layers, stale }
  const [ecmwfState, setEcmwfState] = useState("idle"); // idle|loading|ok|failed
  const [ecmwfIndex, setEcmwfIndex] = useState(0);
  const [ecmwfPlaying, setEcmwfPlaying] = useState(false);
  const ecmwfLayerName = resolveEcmwfLayer(ecmwfVar, ecmwfKind, ecmwfGenesisModel);
  const ecmwfTimes = ecmwfCaps?.layers[ecmwfLayerName]?.times ?? [];
  const ecmwfTimeIso = ecmwfTimes[ecmwfIndex] ?? null;
  const ecmwfStyle = ecmwfStyleFor(ecmwfVar, ecmwfKind, mode);
  const ecmwfLayerMissing = Boolean(ecmwfCaps && !ecmwfCaps.layers[ecmwfLayerName]);
  // 変数切替で選択中の実時刻を保つための控え（レイヤー名つき）。
  const ecmwfTimeRef = useRef(null);
  const [tapWeather, setTapWeather] = useState(null); // 任意地点の天気
  const [shareOpen, setShareOpen] = useState(false);
  const [shareExcludeMarker, setShareExcludeMarker] = useState(true);
  const [shareState, setShareState] = useState("idle"); // idle|working|ready|failed
  const [shareProgress, setShareProgress] = useState(null); // GIF作成中の { done, total }
  const [shareError, setShareError] = useState(null); // 失敗時のエラー名（診断用）
  const [readyGifMb, setReadyGifMb] = useState(null); // 作成済みGIFのサイズ表示用
  const readyGifRef = useRef(null); // 作成済みGIF Blob（タップで共有する）
  const [scale, setScale] = useState(null);
  const particleCanvasRef = useRef(null);
  const [modelData, setModelData] = useState(null);
  const [modelState, setModelState] = useState("idle"); // idle|loading|ok|failed
  const [modelIndex, setModelIndex] = useState(0);
  const [modelPlaying, setModelPlaying] = useState(false);
  const modelWindRef = useRef(null); // 粒子用の風場 {speedField, directionField}
  const snow = useDistFrames({
    on: snowOn, modeId: snowMode, fetcher: fetchSnowFrames, refreshMs: 30 * 60 * 1000,
    active, retryNonce: retryNonce.snow ?? 0,
  });
  const [snowPlaying, setSnowPlaying] = useState(false);
  const [suikeiOn, setSuikeiOn] = useState(restored.layers.suikei);
  const [suikeiMode, setSuikeiMode] = useState(restored.elements.suikeiMode);
  const suikei = useDistFrames({
    on: suikeiOn, modeId: suikeiMode, fetcher: fetchSuikeiFrames,
    refreshMs: 30 * 60 * 1000, active, retryNonce: retryNonce.suikei ?? 0,
  });
  const [suikeiPlaying, setSuikeiPlaying] = useState(false);
  const [lightningFrames, setLightningFrames] = useState([]);
  const [lightningIndex, setLightningIndex] = useState(0);
  const [lightningState, setLightningState] = useState("idle");
  const [lightningStrikes, setLightningStrikes] = useState(null);
  const [lightningPlaying, setLightningPlaying] = useState(false);
  const lightningFrame = lightningFrames[lightningIndex] ?? null;
  const lightningNowIndex = nearestFrameIndex(lightningFrames);
  const [globalState, setGlobalState] = useState("idle");
  const [rainScheme, setRainScheme] = useState(() => storedSettings.rainColorScheme.load());
  const [radarPlaying, setRadarPlaying] = useState(false);
  const [precipPlaying, setPrecipPlaying] = useState(false);
  const [wdistPlaying, setWdistPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(restored.playSpeed);
  const [sheetHeight, setSheetHeight] = useState(() => (
    restored.sheetHeight == null
      ? null
      : Math.max(120, Math.min(window.innerHeight * 0.85, restored.sheetHeight))
  ));
  const [sheetDragging, setSheetDragging] = useState(false);
  // レイヤーチップの要素選択（展開中のレイヤー）。表示選択は上部チップ行に
  // 置き、フローティングパネルには入れない。
  const [expandedLayer, setExpandedLayer] = useState(null);
  // 上部チップ行と下部時刻バーの実測高さ。HUD・ズームボタン・詳細パネルの
  // 位置をこれに追従させる。
  const [chromeHeights, setChromeHeights] = useState({ top: 52, time: 0 });
  const layerBarRef = useRef(null);
  const timeBarRef = useRef(null);
  useEffect(() => {
    const measure = () => {
      setChromeHeights((prev) => {
        const top = layerBarRef.current?.offsetHeight ?? prev.top;
        // 時刻バーは該当レイヤーが全部オフだと出さないので、その時は0。
        const time = timeBarRef.current?.offsetHeight ?? 0;
        return top === prev.top && time === prev.time ? prev : { top, time };
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    if (layerBarRef.current) observer.observe(layerBarRef.current);
    if (timeBarRef.current) observer.observe(timeBarRef.current);
    return () => observer.disconnect();
  });
  const [mapFailed, setMapFailed] = useState(false);
  const [municipalities, setMunicipalities] = useState(null);
  const [tapInfo, setTapInfo] = useState(null); // 地図タップした市区町村の情報
  const tapTokenRef = useRef(0);
  const riskTileUrlRef = useRef(null);
  const warningCacheRef = useRef(null); // { at, areas } タップ用に取得した警報
  const cityHitRef = useRef(false); // 市区町村ポリゴンをタップ判定用に読んだか
  const [mapAttempt, setMapAttempt] = useState(0);
  const sheetDragRef = useRef(null);
  const panelRef = useRef(null);
  const panelScrollRef = useRef(null); // 詳細パネル側のスクロール部
  const location =
    locationActions.locations.find((item) => item.id === locationActions.selectedId) ??
    locationActions.locations[0] ??
    null;

  // 状態保存。地図位置とシート高さは操作の区切り（moveend・ドラッグ終了）で
  // refへ入れて保存し、レイヤー・要素は変わるたびに保存する。
  const viewRef = useRef(restored.view);
  const sheetHeightRef = useRef(sheetHeight);
  sheetHeightRef.current = sheetHeight;
  const persistMapState = () => {
    storedSettings.mapState.save({
      layers: {
        radar: radarOn, risk: riskOn, typhoon: typhoonOn, amedas: amedasOn,
        himawari: himawariOn, warning: warningOn, precip: precipOn,
        wdist: wdistOn, global: globalOn,
        lightning: lightningOn, snow: snowOn, model: modelOn, ecmwf: ecmwfOn, suikei: suikeiOn,
      },
      elements: {
        riskElement, himawariType, amedasElement, precipMode, wdistMode,
        snowMode, modelVar, modelId, particleMode, particleDensity, modelInterp,
        ecmwfVar, ecmwfKind, ecmwfGenesisModel, suikeiMode,
      },
      playSpeed,
      sheetHeight: sheetHeightRef.current,
      view: viewRef.current,
    });
  };
  const persistRef = useRef(persistMapState);
  persistRef.current = persistMapState;
  useEffect(() => {
    if (sheetHeight == null) return undefined;
    const id = setTimeout(() => persistRef.current(), 400);
    return () => clearTimeout(id);
  }, [sheetHeight]);
  useEffect(() => {
    persistRef.current();
  }, [radarOn, riskOn, typhoonOn, amedasOn, himawariOn, warningOn, precipOn,
    wdistOn, globalOn, lightningOn, snowOn, modelOn, ecmwfOn, suikeiOn, riskElement, himawariType,
    amedasElement, precipMode, wdistMode, snowMode, modelVar, modelId,
    particleMode, particleDensity, modelInterp, ecmwfVar, ecmwfKind,
    ecmwfGenesisModel, suikeiMode, playSpeed]);

  // 観測点をタップしたら詳細パネル先頭で見せる。畳んだパネルのままだと
  // 主要数値が見えないため、縦画面では50%まで開いて先頭へスクロールする。
  useEffect(() => {
    if (!amedasSelected) return;
    if (window.innerHeight > window.innerWidth) {
      setSheetHeight((prev) => {
        const target = window.innerHeight * 0.5;
        return prev == null || prev >= target ? prev : target;
      });
    }
    requestAnimationFrame(() => {
      if (panelScrollRef.current) panelScrollRef.current.scrollTop = 0;
    });
  }, [amedasSelected]);

  // 再生は地図タブ表示中だけ。タブ離脱・画面非表示で止める。
  useFramePlayback({
    playing: radarPlaying, setPlaying: setRadarPlaying,
    active: visible && radarOn, length: frames.length, setIndex: setFrameIndex, speed: playSpeed,
  });
  useFramePlayback({
    playing: precipPlaying, setPlaying: setPrecipPlaying,
    active: visible && precipOn, length: precip.frames.length, setIndex: precip.setIndex, speed: playSpeed,
  });
  useFramePlayback({
    playing: wdistPlaying, setPlaying: setWdistPlaying,
    active: visible && wdistOn, length: wdist.frames.length, setIndex: wdist.setIndex, speed: playSpeed,
  });
  useFramePlayback({
    playing: lightningPlaying, setPlaying: setLightningPlaying,
    active: visible && lightningOn, length: lightningFrames.length,
    setIndex: setLightningIndex, speed: playSpeed,
  });
  useFramePlayback({
    playing: snowPlaying, setPlaying: setSnowPlaying,
    active: visible && snowOn, length: snow.frames.length, setIndex: snow.setIndex, speed: playSpeed,
  });
  useFramePlayback({
    playing: suikeiPlaying, setPlaying: setSuikeiPlaying,
    active: visible && suikeiOn, length: suikei.frames.length, setIndex: suikei.setIndex, speed: playSpeed,
  });
  useFramePlayback({
    playing: modelPlaying, setPlaying: setModelPlaying,
    active: visible && modelOn, length: modelData?.times.length ?? 0,
    setIndex: setModelIndex, speed: playSpeed,
  });
  // ECMWF公式図はタイル生成に数秒かかるため、再生間隔を他より長く取る。
  useEffect(() => {
    if (!ecmwfPlaying) return undefined;
    if (!visible || !ecmwfOn || ecmwfTimes.length < 2) {
      setEcmwfPlaying(false);
      return undefined;
    }
    const id = setInterval(() => {
      setEcmwfIndex((prev) => advanceFrameIndex(prev, ecmwfTimes.length));
    }, Math.round(3000 / playSpeed));
    return () => clearInterval(id);
  }, [ecmwfPlaying, visible, ecmwfOn, ecmwfTimes.length, playSpeed]);
  useEffect(() => {
    if (!visible) {
      setRadarPlaying(false);
      setPrecipPlaying(false);
      setWdistPlaying(false);
      setModelPlaying(false);
      setSnowPlaying(false);
      setEcmwfPlaying(false);
    }
  }, [visible]);
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        setRadarPlaying(false);
        setPrecipPlaying(false);
        setWdistPlaying(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // 同時に再生するのは1つだけ（取得が重ならないようにする）。
  // 末尾で再生を押したら先頭から始める。
  const toggleRadarPlay = () => {
    if (radarPlaying) {
      setRadarPlaying(false);
      return;
    }
    setPrecipPlaying(false);
    setWdistPlaying(false); setEcmwfPlaying(false);
    if (frameIndex != null && frameIndex >= frames.length - 1) setFrameIndex(0);
    setRadarPlaying(true);
  };
  const togglePrecipPlay = () => {
    if (precipPlaying) {
      setPrecipPlaying(false);
      return;
    }
    setRadarPlaying(false);
    setWdistPlaying(false); setEcmwfPlaying(false);
    if (precip.index >= precip.frames.length - 1) precip.setIndex(0);
    setPrecipPlaying(true);
  };
  const toggleWdistPlay = () => {
    if (wdistPlaying) {
      setWdistPlaying(false); setEcmwfPlaying(false);
      return;
    }
    setRadarPlaying(false);
    setPrecipPlaying(false);
    if (wdist.index >= wdist.frames.length - 1) wdist.setIndex(0);
    setWdistPlaying(true);
  };
  const cyclePlaySpeed = () => setPlaySpeed((prev) => nextPlaySpeed(prev));
  const toggleLightningPlay = () => {
    if (lightningPlaying) { setLightningPlaying(false); return; }
    setRadarPlaying(false); setPrecipPlaying(false); setWdistPlaying(false); setEcmwfPlaying(false);
    setModelPlaying(false); setSnowPlaying(false);
    if (lightningIndex >= lightningFrames.length - 1) setLightningIndex(0);
    setLightningPlaying(true);
  };
  const toggleSnowPlay = () => {
    if (snowPlaying) { setSnowPlaying(false); return; }
    setRadarPlaying(false); setPrecipPlaying(false); setWdistPlaying(false); setEcmwfPlaying(false); setModelPlaying(false);
    if (snow.index >= snow.frames.length - 1) snow.setIndex(0);
    setSnowPlaying(true);
  };
  const toggleSuikeiPlay = () => {
    if (suikeiPlaying) { setSuikeiPlaying(false); return; }
    setRadarPlaying(false); setPrecipPlaying(false); setWdistPlaying(false);
    setEcmwfPlaying(false); setModelPlaying(false); setSnowPlaying(false);
    setLightningPlaying(false);
    if (suikei.index >= suikei.frames.length - 1) suikei.setIndex(0);
    setSuikeiPlaying(true);
  };
  const toggleModelPlay = () => {
    if (modelPlaying) {
      setModelPlaying(false);
      return;
    }
    setRadarPlaying(false);
    setPrecipPlaying(false);
    setWdistPlaying(false); setEcmwfPlaying(false);
    if (modelData && modelIndex >= modelData.times.length - 1) setModelIndex(0);
    setModelPlaying(true);
  };
  const toggleEcmwfPlay = () => {
    if (ecmwfPlaying) {
      setEcmwfPlaying(false);
      return;
    }
    setRadarPlaying(false);
    setPrecipPlaying(false);
    setWdistPlaying(false);
    setModelPlaying(false);
    setSnowPlaying(false);
    setLightningPlaying(false);
    if (ecmwfTimes.length > 0 && ecmwfIndex >= ecmwfTimes.length - 1) setEcmwfIndex(0);
    setEcmwfPlaying(true);
  };
  const changeRainScheme = (schemeId) => {
    setRainScheme(schemeId);
    storedSettings.rainColorScheme.save(schemeId);
  };
  // 台風一覧タップ: 選択して、強風域（無ければ暴風域）が収まる範囲へ寄せる。
  // 半径が無い弱い熱帯低気圧等は中心へ通常の移動にフォールバックする。
  const selectTyphoon = (item) => {
    setSelectedTyphoonId(item.id);
    const map = mapRef.current;
    if (!map) return;
    if (item.areaRadiusKm) {
      const latDelta = item.areaRadiusKm / 111.32;
      const lonDelta = item.areaRadiusKm
        / (111.32 * Math.max(0.1, Math.cos((item.areaLat * Math.PI) / 180)));
      focusMapBounds(
        map,
        [[item.areaLon - lonDelta, item.areaLat - latDelta],
          [item.areaLon + lonDelta, item.areaLat + latDelta]],
        { maxZoom: 9, duration: 800 },
      );
    } else {
      focusMapPoint(map, [item.lon, item.lat], { zoom: 6, duration: 800 });
    }
  };

  // 警報区域一覧タップ: 市区町村の形は cities.pmtiles の feature から取る
  // （全国GeoJSONは常駐させない）。読込済みタイルにあればその範囲へ寄せ、
  // 無ければまず都道府県の範囲へ移動してタイルを読ませてから寄せ直す。
  // それでも取れなければ一段引いて再試行する（最大2回）。
  const selectWarningArea = (area) => {
    setSelectedWarningCode(area.code);
    const map = mapRef.current;
    if (!map) return;
    const token = ++warningFlyTokenRef.current;
    const loadedBbox = () => {
      if (!map.getSource("cities")) return null;
      let features;
      try {
        features = map.querySourceFeatures("cities", {
          sourceLayer: "cities",
          filter: ["==", ["get", "code"], area.code],
        });
      } catch {
        return null;
      }
      let minLon = Infinity;
      let minLat = Infinity;
      let maxLon = -Infinity;
      let maxLat = -Infinity;
      const visit = (coords) => {
        if (typeof coords[0] === "number") {
          minLon = Math.min(minLon, coords[0]);
          maxLon = Math.max(maxLon, coords[0]);
          minLat = Math.min(minLat, coords[1]);
          maxLat = Math.max(maxLat, coords[1]);
        } else {
          for (const child of coords) visit(child);
        }
      };
      for (const feature of features) {
        if (feature.geometry?.coordinates) visit(feature.geometry.coordinates);
      }
      return Number.isFinite(minLon) ? [minLon, minLat, maxLon, maxLat] : null;
    };
    const fitToBbox = (bbox) => {
      // 小さな区域でも潰れないよう最小の広がりを持たせる
      const padLon = Math.max(0, 0.02 - (bbox[2] - bbox[0])) / 2;
      const padLat = Math.max(0, 0.02 - (bbox[3] - bbox[1])) / 2;
      focusMapBounds(
        map,
        [[bbox[0] - padLon, bbox[1] - padLat], [bbox[2] + padLon, bbox[3] + padLat]],
        { maxZoom: 10.5, duration: 800 },
      );
    };
    const bbox = loadedBbox();
    if (bbox) {
      fitToBbox(bbox);
      return;
    }
    const pref = prefectureForCityCode(area.code);
    const flyToMunicipality = () => {
      if (token !== warningFlyTokenRef.current) return;
      const known = municipalities?.find((m) => m.code === area.code);
      if (known) {
        focusMapPoint(map, [known.longitude, known.latitude], { zoom: 9.5, duration: 800 });
        return;
      }
      loadMunicipalities()
        .then((list) => {
          if (token !== warningFlyTokenRef.current) return;
          const found = list.find((m) => m.code === area.code);
          if (found) {
            focusMapPoint(map, [found.longitude, found.latitude], { zoom: 9.5, duration: 800 });
          }
        })
        .catch(() => { /* 代表座標も取れなければ移動しない */ });
    };
    if (!pref) {
      flyToMunicipality();
      return;
    }
    const attempt = (zoom, retriesLeft) => {
      if (token !== warningFlyTokenRef.current) return;
      const onDragStart = () => { warningFlyTokenRef.current += 1; };
      map.once("dragstart", onDragStart);
      map.once("idle", () => {
        map.off("dragstart", onDragStart);
        if (token !== warningFlyTokenRef.current) return;
        const found = loadedBbox();
        if (found) fitToBbox(found);
        else if (retriesLeft > 0) attempt(Math.max(3, zoom - 1.2), retriesLeft - 1);
        else flyToMunicipality();
      });
      focusMapPoint(map, [pref.longitude, pref.latitude], { zoom, duration: 700 });
    };
    attempt(pref.officeCount > 1 ? 5.5 : 6.5, 2);
  };

  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const load = () => {
      fetchFrames()
        .then((value) => {
          if (!alive) return;
          setFrames(value);
          setFailed(false);
          setFrameIndex((prev) => {
            if (prev != null && prev < value.length) return prev;
            const now = Date.now();
            let best = value.length - 1;
            let bestDiff = Infinity;
            value.forEach((frame, index) => {
              const text = frame.validtime;
              const ms = Date.UTC(
                Number(text.slice(0, 4)), Number(text.slice(4, 6)) - 1, Number(text.slice(6, 8)),
                Number(text.slice(8, 10)), Number(text.slice(10, 12)),
              );
              const diff = Math.abs(ms - now);
              if (diff < bestDiff) {
                bestDiff = diff;
                best = index;
              }
            });
            return best;
          });
        })
        .catch(() => {
          if (alive) setFailed(true);
        });
    };
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active, retryNonce.radar ?? 0]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return undefined;
    let map;
    try {
      map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          world: {
            type: "vector",
            url: `pmtiles://${import.meta.env.BASE_URL}map/world.pmtiles`,
          },
          prefectures: {
            type: "vector",
            url: `pmtiles://${import.meta.env.BASE_URL}map/prefectures.pmtiles`,
            maxzoom: 12,
          },
        },
        layers: [
          { id: "sea", type: "background", paint: { "background-color": "#e8edf1" } },
          {
            id: "world-fill",
            type: "fill",
            source: "world",
            "source-layer": "world",
            paint: { "fill-color": "#ffffff" },
          },
          {
            id: "world-line",
            type: "line",
            source: "world",
            "source-layer": "world-line",
            paint: { "line-color": "#c3ccd4", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.5, 6, 0.9, 10, 1.2] },
          },
          {
            id: "pref-fill",
            type: "fill",
            source: "prefectures",
            "source-layer": "prefectures",
            paint: { "fill-color": "#ffffff" },
          },
          {
            id: "pref-line",
            type: "line",
            source: "prefectures",
            "source-layer": "prefectures-line",
            paint: { "line-color": "#b9c4ce", "line-width": ["interpolate", ["linear"], ["zoom"], 2, 0.5, 6, 0.9, 10, 1.2] },
          },
        ],
      },
        center: restored.view
          ? [restored.view.longitude, restored.view.latitude]
          : location ? [location.longitude, location.latitude] : [138.25, 37.5],
        zoom: restored.view ? restored.view.zoom : location ? 8 : 5,
        maxZoom: normalizeMapMaxZoom(settings?.mapMaxZoom),
        attributionControl: false,
        // 高解像度端末で描画バッファが膨らまないよう上限を付ける
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
        maxTileCacheSize: 48,
      });
    } catch {
      setMapFailed(true);
      return undefined;
    }
    setMapFailed(false);
    const canvas = map.getCanvas();
    const onContextLost = (event) => {
      event.preventDefault();
      setMapFailed(true);
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    registerLabelImages(map);
    // 地名ラベルは後から足されるレイヤー（レーダー等）の下に沈まないよう、
    // スタイル変更のたびに最上位へ戻す。
    map.on("styledata", () => {
      const layers = map.getStyle()?.layers ?? [];
      const ids = layers.map((layer) => layer.id);
      for (const id of ["place-label-pref", "place-label-city"]) {
        if (ids.includes(id) && ids[ids.length - 1] !== id
          && !(id === "place-label-pref" && ids[ids.length - 1] === "place-label-city")) {
          try { map.moveLayer(id); } catch { /* 読み込み途中は次回に回す */ }
        }
      }
    });
    // 地図位置は操作の区切りで保存し、再起動後に復元する。
    let viewSaveTimer = null;
    const updateScale = () => {
      const center = map.getCenter();
      setScale(scaleBar(center.lat, map.getZoom()));
    };
    map.on("move", updateScale);
    map.once("load", updateScale);
    map.on("moveend", () => {
      const center = map.getCenter();
      viewRef.current = { longitude: center.lng, latitude: center.lat, zoom: map.getZoom() };
      if (viewSaveTimer) clearTimeout(viewSaveTimer);
      viewSaveTimer = setTimeout(() => persistRef.current(), 400);
    });
    mapRef.current = map;
    if (location) {
      markerRef.current = new maplibregl.Marker({ element: createLocationMarkerElement(), anchor: "center" })
        .setLngLat([location.longitude, location.latitude])
        .addTo(map);
    }
    return () => {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
      radarRef.current = null;
    };
    // 地点変更での作り直しはしない（中心移動は下の effect）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapAttempt]);

  // 非表示（他タブ）から戻ったらサイズを取り直す
  useEffect(() => {
    if (!visible) return undefined;
    const map = mapRef.current;
    if (!map) return undefined;
    const id = requestAnimationFrame(() => {
      map.resize();
      map.triggerRepaint();
    });
    return () => cancelAnimationFrame(id);
  }, [visible]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      // スタイル構築前は throw して applyToMap の再試行に回す
      // （黙って戻るとダーク開始時に明るい白地図のままになる）。
      if (!map.getLayer("sea")) throw new Error("style not ready");
      const colors = resolveMapColors(mode, settings ?? {});
      map.setPaintProperty("sea", "background-color", colors.sea);
      map.setPaintProperty("world-fill", "fill-color", colors.land);
      map.setPaintProperty("pref-fill", "fill-color", colors.land);
      map.setPaintProperty("world-line", "line-color", colors.worldBoundary);
      map.setPaintProperty("pref-line", "line-color", colors.boundary);
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [mode, settings?.seaColor, settings?.landColor, settings?.boundaryColor, mapAttempt]);

  // 拡大上限の変更を既存の地図へ即時反映する。現在のズームが上限を
  // 超えていたら上限まで引く。
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const maxZoom = normalizeMapMaxZoom(settings?.mapMaxZoom);
    map.setMaxZoom(maxZoom);
    if (map.getZoom() > maxZoom) map.easeTo({ zoom: maxZoom, duration: 300 });
  }, [settings?.mapMaxZoom, mapAttempt]);

  const locationMovedRef = useRef(false);
  // 地名ラベル用の市区町村辞書。ラベル表示中だけ取得し、以後は保持する。
  useEffect(() => {
    if (settings?.mapLabels === false || municipalities) return undefined;
    let alive = true;
    loadMunicipalities()
      .then((list) => { if (alive) setMunicipalities(list); })
      .catch(() => { /* ラベルが出ないだけにする */ });
    return () => { alive = false; };
  }, [settings?.mapLabels, municipalities]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const clear = () => {
      removeLayerAndSource(map, "place-label-city", "place-label-city");
      removeLayerAndSource(map, "place-label-pref", "place-label-pref");
    };
    if (settings?.mapLabels === false || !municipalities) {
      clearFromMap(clear);
      return undefined;
    }
    const labels = buildPlaceLabels(municipalities, settings?.locale);
    const textColor = mode === "dark" ? "#eef3f8" : "#26313c";
    const haloColor = mode === "dark" ? "rgba(8,12,18,0.72)" : "rgba(255,255,255,0.85)";
    const withIcons = (collection, size) => ({
      type: "FeatureCollection",
      features: collection.features.map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          iconId: `${PLACE_IMAGE_PREFIX}${size}|${textColor}|${haloColor}|${feature.properties.name}`,
        },
      })),
    });
    const apply = () => {
      const specs = [
        {
          id: "place-label-pref", data: withIcons(labels.prefectures, 12),
          minzoom: 4.8, maxzoom: 9.2,
          opacity: ["interpolate", ["linear"], ["zoom"], 4.8, 0, 5.4, 1, 8.6, 1, 9.2, 0],
        },
        {
          id: "place-label-city", data: withIcons(labels.cities, 11),
          minzoom: 7, maxzoom: 22,
          opacity: ["interpolate", ["linear"], ["zoom"], 7, 0, 7.6, 1],
        },
      ];
      for (const spec of specs) {
        if (map.getSource(spec.id)) {
          map.getSource(spec.id).setData(spec.data);
          continue;
        }
        map.addSource(spec.id, { type: "geojson", data: spec.data });
        map.addLayer({
          id: spec.id, type: "symbol", source: spec.id,
          minzoom: spec.minzoom, maxzoom: spec.maxzoom,
          layout: {
            "icon-image": ["get", "iconId"],
            "icon-allow-overlap": false,
            "icon-ignore-placement": false,
            "icon-padding": spec.id === "place-label-pref" ? 0 : 2,
            "symbol-sort-key": ["get", "rank"],
          },
          paint: { "icon-opacity": spec.opacity },
        });
      }
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [municipalities, settings?.mapLabels, settings?.locale, mode, mapAttempt]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!location) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      markerRef.current = new maplibregl.Marker({ element: createLocationMarkerElement(), anchor: "center" })
        .setLngLat([location.longitude, location.latitude])
        .addTo(map);
    } else {
      markerRef.current.setLngLat([location.longitude, location.latitude]);
    }
    // 復元した地図位置がある初回は、登録地点へ飛ばさずそのまま出す。
    // 地点を切り替えたときだけ移動する。
    if (!locationMovedRef.current) {
      locationMovedRef.current = true;
      if (restored.view) return;
    }
    map.easeTo({ center: [location.longitude, location.latitude], zoom: Math.max(map.getZoom(), 8) });
  }, [location]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const apply = () => {
      if (!radarRef.current) radarRef.current = createRadarRenderer(map);
      if (!radarOn || frameIndex == null || !frames[frameIndex]) {
        radarRef.current.show(null);
        return;
      }
      // 再生中は末尾の次（先頭コマ）も先読み対象にする。バッファは
      // 表示中＋次コマの2枚までという上限はそのまま。
      const next = frames[frameIndex + 1] ?? (radarPlaying ? frames[0] : null);
      radarRef.current.show(
        tileUrl(frames[frameIndex], rainScheme),
        next && next !== frames[frameIndex] ? tileUrl(next, rainScheme) : null,
      );
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [frames, frameIndex, radarOn, rainScheme, radarPlaying]);


  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => removeLayerAndSource(map, "risk", "risk");
    if (!riskOn) {
      clearFromMap(clear);
      setRiskState("idle");
      return undefined;
    }
    if (!active) return undefined;
    const load = () => {
      fetchRiskTileUrl(riskElement)
        .then(({ url, validtime }) => {
          if (!alive) return;
          riskTileUrlRef.current = url;
          setRiskTime(validtime);
          const apply = () => {
            clear();
            map.addSource("risk", {
              type: "raster",
              tiles: [url],
              tileSize: 128,
              maxzoom: 10,
              bounds: RADAR_BOUNDS,
              attribution: "気象庁",
            });
            map.addLayer({
              id: "risk",
              type: "raster",
              source: "risk",
              paint: { "raster-opacity": 0.75, "raster-fade-duration": 0, "raster-resampling": "nearest" },
            });
          };
          applyToMap(map, apply, () => alive);
          setRiskState("ok");
        })
        .catch(() => {
          if (alive) setRiskState("failed");
        });
    };
    load();
    // 更新は10分ごとだが、URL中の member がコマの経過で付け替わり
    // 古いURLは404になるため、時刻一覧は5分ごとに取り直す。
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [riskOn, riskElement, active, retryNonce.risk ?? 0]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const ids = ["typhoon-circle", "typhoon-gale", "typhoon-storm", "typhoon-past", "typhoon-track", "typhoon-point", "typhoon-center"];
    const clear = () => {
      for (const id of ids) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource("typhoon")) map.removeSource("typhoon");
    };
    if (!typhoonOn) {
      clearFromMap(clear);
      setTyphoonState("idle");
      setTyphoons([]);
      setSelectedTyphoonId(null);
      return undefined;
    }
    if (!active) return undefined;
    setTyphoonState((prev) => (prev === "ok" || prev === "none" ? prev : "loading"));
    const load = () => {
      fetchTyphoons()
        .then(({ features, list }) => {
          if (!alive) return;
          setTyphoons(list);
          setSelectedTyphoonId((prev) => (
            list.some((item) => item.id === prev) ? prev : (list[0]?.id ?? null)
          ));
          setTyphoonState(list.length === 0 ? "none" : "ok");
          const apply = () => {
            clear();
            if (features.length === 0) return;
            map.addSource("typhoon", {
              type: "geojson",
              data: { type: "FeatureCollection", features },
              attribution: "気象庁",
            });
            map.addLayer({
              id: "typhoon-circle", type: "fill", source: "typhoon",
              filter: ["==", ["get", "kind"], "circle"],
              paint: { "fill-color": "#f59e0b", "fill-opacity": 0.12 },
            });
            map.addLayer({
              id: "typhoon-gale", type: "fill", source: "typhoon",
              filter: ["==", ["get", "kind"], "gale"],
              paint: { "fill-color": "#facc15", "fill-opacity": 0.18 },
            });
            map.addLayer({
              id: "typhoon-storm", type: "fill", source: "typhoon",
              filter: ["==", ["get", "kind"], "storm"],
              paint: { "fill-color": "#ef4444", "fill-opacity": 0.25 },
            });
            map.addLayer({
              id: "typhoon-past", type: "line", source: "typhoon",
              filter: ["==", ["get", "kind"], "past"],
              paint: { "line-color": "#64748b", "line-width": 2 },
            });
            map.addLayer({
              id: "typhoon-track", type: "line", source: "typhoon",
              filter: ["==", ["get", "kind"], "track"],
              paint: { "line-color": "#dc2626", "line-width": 2, "line-dasharray": [2, 1.5] },
            });
            map.addLayer({
              id: "typhoon-point", type: "circle", source: "typhoon",
              filter: ["==", ["get", "kind"], "point"],
              paint: { "circle-radius": 4, "circle-color": "#ffffff", "circle-stroke-color": "#dc2626", "circle-stroke-width": 2 },
            });
            map.addLayer({
              id: "typhoon-center", type: "circle", source: "typhoon",
              filter: ["==", ["get", "kind"], "center"],
              paint: { "circle-radius": 7, "circle-color": "#dc2626", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 },
            });
          };
          applyToMap(map, apply, () => alive);
        })
        .catch(() => {
          if (alive) setTyphoonState("failed");
        });
    };
    load();
    const timer = setInterval(load, 30 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [typhoonOn, active, retryNonce.typhoon ?? 0]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => removeLayerAndSource(map, "himawari", "himawari");
    if (!himawariOn) {
      clearFromMap(clear);
      setHimawariState("idle");
      return undefined;
    }
    if (!active) return undefined;
    const load = () => {
      const targetFrame = radarOn ? frames[frameIndex]
        : precipOn ? precip.frames[precip.index]
          : wdistOn ? wdist.frames[wdist.index] : null;
      const targetMs = targetFrame ? validtimeMs(targetFrame.validtime) : null;
      fetchHimawariTileUrl(himawariType, targetMs)
        .then(({ url, validtime, nightFallback }) => {
          if (!alive) return;
          setHimawariTime(validtime);
          setHimawariNight(Boolean(nightFallback));
          const apply = () => {
            clear();
            map.addSource("himawari", {
              type: "raster",
              tiles: [url],
              tileSize: 256,
              minzoom: 3,
              maxzoom: 5,
              attribution: "気象庁",
            });
            map.addLayer({
              id: "himawari",
              type: "raster",
              source: "himawari",
              // JPEG は不透明なので、地図の海岸線が透ける程度に抑える
              paint: { "raster-opacity": 0.8, "raster-fade-duration": 0 },
            });
          };
          applyToMap(map, apply, () => alive);
          setHimawariState("ok");
        })
        .catch(() => {
          if (alive) setHimawariState("failed");
        });
    };
    load();
    const timer = setInterval(load, 10 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [himawariOn, himawariType, active, retryNonce.himawari ?? 0,
    radarOn, frames, frameIndex, precipOn, precip.frames, precip.index,
    wdistOn, wdist.frames, wdist.index]);

  // アメダス: 最新時刻の取得（10分ごと）。最新を見ている間は追従し、
  // 過去へ巻き戻している間は選択中の時刻を保つ。
  useEffect(() => {
    if (!amedasOn || !active) return undefined;
    let alive = true;
    const loadLatest = () => {
      fetchAmedasLatestMs()
        .then((latestMs) => {
          if (!alive) return;
          const prevLatest = amedasLatestRef.current;
          amedasLatestRef.current = latestMs;
          setAmedasLatestMs(latestMs);
          setAmedasTimeMs((prevTime) => (
            prevTime == null || prevTime === prevLatest || prevTime < latestMs - 3 * 3600000
              ? latestMs
              : prevTime
          ));
        })
        .catch(() => {
          if (alive) setAmedasState((prev) => (prev === "ok" ? prev : "failed"));
        });
    };
    loadLatest();
    const timer = setInterval(loadLatest, 10 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [amedasOn, active, retryNonce.amedas ?? 0]);

  // アメダス: 選択中の時刻のコマを表示する。全国コマは大きいため取得は
  // キャッシュ付き（data/amedas.js）で、要素切替では取り直さない。
  // 取得に失敗したら前のコマを残したまま「未確認」と表示する。
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => {
      if (map.getLayer("amedas-arrow")) map.removeLayer("amedas-arrow");
      if (map.getLayer("amedas-label")) map.removeLayer("amedas-label");
      removeLayerAndSource(map, "amedas", "amedas");
    };
    if (!amedasOn) {
      clearFromMap(clear);
      setAmedasState("idle");
      setAmedasSelected(null);
      amedasSelectedRef.current = null;
      return undefined;
    }
    if (amedasTimeMs == null) return undefined;
    const def = AMEDAS_ELEMENT_DEFS[amedasElement];
    const colorExpr = ["interpolate", ["linear"], ["get", amedasElement],
      ...def.stops.flatMap(([v, c]) => [v, c])];
    const effectiveMs = amedasEffectiveTimeMs(amedasElement, amedasTimeMs);
    setAmedasState("loading");
    Promise.all([loadAmedasTable(), fetchAmedasFrame(effectiveMs)])
      .then(([table, data]) => {
        if (!alive) return;
        const { features, entries } = buildAmedasFeatures(table, data);
        amedasEntriesRef.current = entries;
        setAmedasShownMs(effectiveMs);
        setAmedasState("ok");
        if (amedasSelectedRef.current) {
          setAmedasDetailEntry(entries.get(amedasSelectedRef.current.code) ?? null);
        }
        const shown = features
          .filter((feature) => feature.properties[amedasElement] != null)
          .map((feature) => ({
            ...feature,
            properties: {
              ...feature.properties,
              // 数値ラベルは画像として焼く（glyphs が無いため文字は描けない）
              labelIconId: `${LABEL_IMAGE_PREFIX}${feature.properties[amedasElement].toFixed(def.decimals)}|${tokens.text}`,
            },
          }));
        const apply = () => {
          clear();
          map.addSource("amedas", {
            type: "geojson",
            data: { type: "FeatureCollection", features: shown },
            attribution: "気象庁",
          });
          map.addLayer({
            id: "amedas",
            type: "circle",
            source: "amedas",
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 5, 3, 9, 6, 12, 9],
              "circle-color": colorExpr,
              "circle-stroke-color": "rgba(255,255,255,0.85)",
              "circle-stroke-width": 1,
              "circle-opacity": 0.9,
            },
          });
          map.addLayer({
            id: "amedas-label", type: "symbol", source: "amedas", minzoom: 8,
            layout: {
              "icon-image": ["get", "labelIconId"],
              "icon-offset": [0, 16], "icon-allow-overlap": true,
            },
          });
          const neededImages = new Set(shown.map((feature) => feature.properties.labelIconId));
          if (amedasElement === "wind") {
            const arrowId = `${ARROW_IMAGE_PREFIX}${tokens.text}`;
            neededImages.add(arrowId);
            map.addLayer({
              id: "amedas-arrow", type: "symbol", source: "amedas",
              filter: [">=", ["get", "rot"], 0],
              layout: {
                "icon-image": arrowId,
                "icon-rotate": ["get", "rot"], "icon-rotation-alignment": "map",
                "icon-allow-overlap": true,
              },
            });
          }
          pruneLabelImages(map, neededImages);
        };
        // スタイル読み込み中は追加できない。'load' は一度きりのため、
        // 追加できるまで styledata で再試行する（タイル取得失敗時も拾える）。
        const tryApply = () => {
          if (!alive) return;
          try {
            apply();
          } catch {
            map.once("styledata", tryApply);
          }
        };
        tryApply();
      })
      .catch(() => {
        if (alive) setAmedasState("failed");
      });
    return () => {
      alive = false;
    };
  }, [amedasOn, amedasElement, amedasTimeMs, tokens.text]);

  // 地図タップ: アメダス観測点（周囲12px）を最優先し、次に市区町村の
  // 警報・注意報（キキクル表示中はその場所の危険度も）を出す。
  const tapContextRef = useRef({});
  tapContextRef.current = {
    amedasOn, warningOn, warningAreasList, warningState, riskOn, riskElement, municipalities,
  };
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const sampleRisk = async (lngLat, element) => {
      const template = riskTileUrlRef.current;
      if (!template) return { element, levelId: null, failed: true };
      try {
        const tile = riskTilePixel(lngLat.lng, lngLat.lat, 10);
        const url = template
          .replace("{z}", String(tile.z))
          .replace("{x}", String(tile.x))
          .replace("{y}", String(tile.y));
        const response = await fetch(url);
        if (!response.ok) {
          // タイルが無い場所は色なしとして扱う
          return { element, levelId: null, failed: false };
        }
        const bitmap = await createImageBitmap(await response.blob());
        const canvas = document.createElement("canvas");
        canvas.width = 1;
        canvas.height = 1;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(
          bitmap,
          (tile.px / 256) * bitmap.width, (tile.py / 256) * bitmap.height, 1, 1,
          0, 0, 1, 1,
        );
        bitmap.close?.();
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        const level = riskLevelForPixel(r, g, b, a);
        return { element, levelId: level?.id ?? null, failed: false };
      } catch {
        return { element, levelId: null, failed: true };
      }
    };
    const onClick = async (event) => {
      const ctx = tapContextRef.current;
      const token = ++tapTokenRef.current;
      if (ctx.amedasOn && map.getLayer("amedas")) {
        // 点は小さいため、タップ位置の周囲12pxまで拾う
        const { x, y } = event.point;
        const feature = map.queryRenderedFeatures(
          [[x - 12, y - 12], [x + 12, y + 12]], { layers: ["amedas"] },
        )[0];
        if (feature) {
          const station = {
            code: feature.properties.code,
            nameJa: feature.properties.nameJa,
            nameEn: feature.properties.nameEn,
          };
          amedasSelectedRef.current = station;
          setAmedasSelected(station);
          setAmedasDetailEntry(amedasEntriesRef.current.get(station.code) ?? null);
          setTapInfo(null);
          setTapWeather(null);
          return;
        }
      }
      // 優先順位: アメダス観測点 > 市区町村警報（警報区域オン時）>
      // 任意地点の天気。警報区域オフ時や海など市区町村が無い場所では
      // その地点の天気を出す。閉じるボタンで閉じ、別の場所をタップ
      // すれば置き換わる。
      const showPointWeather = async () => {
        if (PERMIT_REVIEW_HOLD) { setTapInfo(null); setTapWeather(null); return; }
        setTapInfo(null);
        setTapWeather({ status: "loading", latitude: event.lngLat.lat, longitude: event.lngLat.lng });
        try {
          const value = await fetchTapWeather(event.lngLat.lat, event.lngLat.lng);
          if (token !== tapTokenRef.current) return;
          setTapWeather({ status: "ok", ...value });
        } catch {
          if (token !== tapTokenRef.current) return;
          setTapWeather({
            status: "failed", latitude: event.lngLat.lat, longitude: event.lngLat.lng,
          });
        }
      };
      if (!ctx.warningOn) {
        await showPointWeather();
        return;
      }
      // 市区町村ポリゴンはタップされて初めて読む（通常時の通信を増やさない）
      const queryCity = () => (map.getLayer("city-hit")
        ? map.queryRenderedFeatures(event.point, { layers: ["city-hit"] })[0]
        : null);
      let cityFeature = queryCity();
      if (!cityFeature) {
        cityHitRef.current = true;
        try {
          ensureCitySource(map);
        } catch {
          await showPointWeather();
          return;
        }
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 3000);
          map.once("idle", () => { clearTimeout(timer); resolve(); });
        });
        if (token !== tapTokenRef.current) return;
        cityFeature = queryCity();
      }
      if (!cityFeature) {
        await showPointWeather();
        return;
      }
      const code = String(cityFeature.properties?.code ?? cityFeature.id ?? "");
      if (!code) {
        await showPointWeather();
        return;
      }
      setTapWeather(null);
      setTapInfo({ status: "loading", code });
      const municipality = ctx.municipalities?.find((m) => m.code === code) ?? null;
      const pref = prefectureForCityCode(code);
      // 警報は面塗り表示中の取得分を優先し、無ければタップ時に1回だけ取る
      // （5分キャッシュ）。失敗したら「未確認」として分ける。
      let areas = null;
      if (ctx.warningState === "ok") {
        areas = ctx.warningAreasList;
      } else if (warningCacheRef.current
        && Date.now() - warningCacheRef.current.at < 5 * 60 * 1000) {
        areas = warningCacheRef.current.areas;
      } else {
        try {
          areas = (await fetchWarningAreas()).areas;
          warningCacheRef.current = { at: Date.now(), areas };
        } catch {
          areas = null;
        }
      }
      const area = areas?.find((item) => item.code === code) ?? null;
      const risk = ctx.riskOn
        ? await sampleRisk(event.lngLat, ctx.riskElement)
        : null;
      if (token !== tapTokenRef.current) return;
      setTapInfo({
        status: "ok",
        code,
        nameJa: municipality?.name ?? area?.nameJa ?? code,
        nameEn: area?.nameEn ?? municipality?.name ?? code,
        prefJa: pref?.nameJa ?? area?.prefJa ?? "",
        prefEn: pref?.nameEn ?? area?.prefEn ?? "",
        kinds: areas == null ? null : (area?.kinds ?? []),
        risk,
      });
    };
    map.on("click", onClick);
    return () => map.off("click", onClick);
  }, [mapAttempt]);

  // スライダーは操作が落ち着いてから取得する（全国コマを連続取得しない）。
  const amedasFrames = buildAmedasFrames(amedasLatestMs);
  const amedasSliderIndex = amedasPendingIndex
    ?? (amedasTimeMs != null && amedasFrames.length > 0
      ? Math.min(amedasFrames.length - 1, Math.max(0,
        Math.round((amedasTimeMs - amedasFrames[0]) / (10 * 60 * 1000))))
      : amedasFrames.length - 1);
  const changeAmedasFrame = (index) => {
    setAmedasPendingIndex(index);
    if (amedasSliderTimerRef.current) clearTimeout(amedasSliderTimerRef.current);
    amedasSliderTimerRef.current = setTimeout(() => {
      setAmedasPendingIndex(null);
      setAmedasTimeMs(amedasFrames[index] ?? null);
    }, 300);
  };


  // 警報区域（市区町村の面塗り、feature-state で色分け）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => {
      if (map.getLayer("warning-areas-line")) map.removeLayer("warning-areas-line");
      if (map.getLayer("warning-areas")) map.removeLayer("warning-areas");
      // タップ判定用に読んだ市区町村ポリゴンは残す
      if (!cityHitRef.current) removeLayerAndSource(map, "city-hit", "cities");
    };
    if (!warningOn) {
      clearFromMap(clear);
      warningFlyTokenRef.current += 1;
      warningLoadedRef.current = false;
      setWarningState("idle");
      setSelectedWarningCode(null);
      // 表示中の市区町村情報も閉じ、進行中のタップ処理で開き直さない
      tapTokenRef.current += 1;
      setTapInfo(null);
      return undefined;
    }
    if (!active) return undefined;
    const load = () => {
      // 面塗りのレベルと区域一覧は同じ1回の取得から作る
      setWarningState((prev) => (prev === "ok" ? prev : "loading"));
      fetchWarningAreas()
        .then(({ areas, levels }) => {
          if (!alive) return;
          warningLoadedRef.current = true;
          setWarningAreasList(areas);
          setWarningStale(false);
          setWarningState("ok");
          const apply = () => {
            ensureCitySource(map);
            if (!map.getLayer("warning-areas")) {
              map.addLayer({
                id: "warning-areas", type: "fill", source: "cities", "source-layer": "cities",
                paint: {
                  "fill-color": ["match", ["feature-state", "level"], 4, WARNING_LEVEL_COLOR[4], 3, WARNING_LEVEL_COLOR[3], 2, WARNING_LEVEL_COLOR[2], 1, WARNING_LEVEL_COLOR[1], "rgba(0,0,0,0)"],
                  "fill-opacity": ["match", ["feature-state", "level"], 4, 0.6, 3, 0.55, 2, 0.45, 1, 0.35, 0],
                },
              });
              map.addLayer({
                id: "warning-areas-line", type: "line", source: "cities", "source-layer": "cities",
                paint: {
                  "line-color": ["match", ["feature-state", "level"], 4, WARNING_LEVEL_COLOR[4], 3, WARNING_LEVEL_COLOR[3], 2, WARNING_LEVEL_COLOR[2], 1, WARNING_LEVEL_COLOR[1], "rgba(0,0,0,0)"],
                  "line-width": 1,
                  "line-opacity": ["match", ["feature-state", "level"], 4, 0.9, 3, 0.9, 2, 0.9, 1, 0.9, 0],
                },
              });
            }
            map.removeFeatureState({ source: "cities", sourceLayer: "cities" });
            for (const [code, level] of Object.entries(levels)) {
              map.setFeatureState({ source: "cities", sourceLayer: "cities", id: code }, { level });
            }
          };
          applyToMap(map, apply, () => alive);
        })
        .catch(() => {
          if (!alive) return;
          // 更新失敗時は古い一覧・面塗りを残して「古いデータ」と明示する。
          // 初回から失敗したときだけ取得失敗（未確認）として分ける。
          if (warningLoadedRef.current) setWarningStale(true);
          else setWarningState("failed");
        });
    };
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [warningOn, active, retryNonce.warning ?? 0]);

  // 降水量予報（1時間・3時間・24時間積算）。配色はレーダーと共通で、
  // 代替配色の変換も同じ経路を通す。
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const frame = precipOn ? precip.frames[precip.index] : null;
    const apply = () => {
      removeLayerAndSource(map, "precip-forecast", "precip-forecast");
      if (!frame) return;
      map.addSource("precip-forecast", {
        type: "raster", tiles: [rainTileUrl(frame.url, rainScheme)], tileSize: 128, maxzoom: 10,
        bounds: RADAR_BOUNDS, attribution: "気象庁",
      });
      map.addLayer({
        id: "precip-forecast", type: "raster", source: "precip-forecast",
        paint: { "raster-opacity": 0.72, "raster-fade-duration": 0, "raster-resampling": "nearest" },
      });
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [precipOn, precip.frames, precip.index, rainScheme, mapAttempt]);

  // 天気分布予報（天気5分類・気温分布）。5kmメッシュのため拡大時は
  // nearest で格子の輪郭を保つ。
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const frame = wdistOn ? wdist.frames[wdist.index] : null;
    const apply = () => {
      removeLayerAndSource(map, "wdist", "wdist");
      if (!frame) return;
      map.addSource("wdist", {
        type: "raster", tiles: [frame.url], tileSize: 128, maxzoom: 10,
        bounds: RADAR_BOUNDS, attribution: "気象庁",
      });
      map.addLayer({
        id: "wdist", type: "raster", source: "wdist",
        paint: { "raster-opacity": 0.72, "raster-fade-duration": 0, "raster-resampling": "nearest" },
      });
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [wdistOn, wdist.frames, wdist.index, mapAttempt]);


  // モデル場（等圧線・500hPa高度・風矢印）。選択モデル1つ・表示中
  // 変数だけ・オンのときだけ取得し、1時間キャッシュする。
  // 粒子がオンのときは風データも併せて取る（風表示中は同じ取得）。
  useEffect(() => {
    if (!modelOn || !active) {
      if (!modelOn) { setModelState("idle"); setModelData(null); modelWindRef.current = null; }
      return undefined;
    }
    let alive = true;
    setModelState((prev) => (prev === "ok" ? prev : "loading"));
    fetchModelField(modelId)
      .then((field) => {
        if (!alive) return;
        setModelData(field);
        setModelState("ok");
        modelWindRef.current = field;
        setModelIndex((prev) => {
          if (prev > 0 && prev < field.times.length) return prev;
          const now = Date.now();
          let best = 0;
          let bestDiff = Infinity;
          field.times.forEach((time, index) => {
            const diff = Math.abs(new Date(time).getTime() - now);
            if (diff < bestDiff) { bestDiff = diff; best = index; }
          });
          return best;
        });
      })
      .catch(() => { if (alive) setModelState("failed"); });
    return () => { alive = false; };
  }, [modelOn, modelId, active, retryNonce.model ?? 0]);

  // モデル場の描画。面塗り（格子セル）・等値線＋値ラベル・風矢印。
  // 面塗りは警報・キキクル・レーダー系の下（境界線の下）に描き、
  // 等値線・矢印・ラベルはその上、地名ラベルは最上位（styledataで維持）。
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const clear = () => {
      for (const id of ["model-label", "model-line-emphasis", "model-line-major", "model-line", "model-arrow",
        "model-fill-line", "model-fill", "model-fill-img"]) {
        if (map.getLayer(id)) map.removeLayer(id);
      }
      for (const id of ["model-field", "model-labels", "model-wind", "model-cells",
        "model-fill-image"]) {
        if (map.getSource(id)) map.removeSource(id);
      }
    };
    if (!modelOn || !modelData || !modelFieldHasOutput(modelData, modelVar)) {
      clearFromMap(clear);
      return undefined;
    }
    const apply = () => {
      clear();
      const lineColor = mode === "dark" ? "#e8eef4" : "#334155";
      const def = MODEL_FIELD_VARS[modelVar];
      if (def.kind === "wind") {
        const features = windArrowFeatures(
          modelData.byVariable.wind_speed_10m,
          modelData.byVariable.wind_direction_10m,
          modelIndex,
        );
        const arrowId = `${ARROW_IMAGE_PREFIX}${lineColor}`;
        map.addSource("model-wind", {
          type: "geojson",
          data: { type: "FeatureCollection", features },
          attribution: "Open-Meteo",
        });
        map.addLayer({
          id: "model-arrow", type: "symbol", source: "model-wind",
          layout: {
            "icon-image": arrowId,
            "icon-rotate": ["get", "rot"], "icon-rotation-alignment": "map",
            "icon-size": ["get", "size"],
            "icon-allow-overlap": true,
          },
        });
        return;
      }
      if (def.kind === "fill") {
        const values = modelFieldValuesAtTime(modelData, modelVar, modelIndex);
        const beforeId = ["pref-line", "world-line", "place-label-pref"]
          .find((id) => map.getLayer(id));
        if (effectiveModelInterp === "on") {
          // 補間表示: 双線形補間の画素列を画像ソースで重ねる。
          // 自前生成のdata URLなので共有時のcanvas汚染もない。
          const image = modelFillImageData(values, modelVar);
          const canvas = document.createElement("canvas");
          canvas.width = image.width;
          canvas.height = image.height;
          canvas.getContext("2d").putImageData(
            new ImageData(image.data, image.width, image.height), 0, 0,
          );
          const { west, east, south, north } = MODEL_FILL_BOUNDS;
          map.addSource("model-fill-image", {
            type: "image",
            url: canvas.toDataURL("image/png"),
            coordinates: [[west, north], [east, north], [east, south], [west, south]],
            // imageソースは attribution を受け付けない（出典は地図下の
            // 出典文にモデル場として既に含まれる）。
          });
          map.addLayer({
            id: "model-fill-img", type: "raster", source: "model-fill-image",
            paint: {
              "raster-opacity": 1,
              "raster-fade-duration": 0,
              "raster-resampling": "linear",
            },
          }, beforeId);
          return;
        }
        map.addSource("model-cells", {
          type: "geojson",
          data: { type: "FeatureCollection", features: modelFillFeatures(values, modelVar) },
          attribution: "Open-Meteo",
        });
        map.addLayer({
          id: "model-fill", type: "fill", source: "model-cells",
          paint: {
            "fill-color": ["get", "color"],
            "fill-opacity": ["get", "opacity"],
          },
        }, beforeId);
        map.addLayer({
          id: "model-fill-line", type: "line", source: "model-cells",
          paint: {
            "line-color": mode === "dark" ? "rgba(232,238,244,0.25)" : "rgba(51,65,85,0.25)",
            "line-width": 0.5,
          },
        }, beforeId);
        return;
      }
      const variable = def.hourly[0];
      const field = fieldAtTime(modelData.byVariable[variable], modelIndex);
      const labelFor = def.temperature
        ? (level) => String(Math.round(convertTemp(level, settings.tempUnit)))
        : undefined;
      const { lines, labels } = contourFeatures(field, modelVar, { labelFor });
      map.addSource("model-field", {
        type: "geojson",
        data: { type: "FeatureCollection", features: lines },
        attribution: "Open-Meteo",
      });
      map.addLayer({
        id: "model-line", type: "line", source: "model-field",
        filter: ["==", ["get", "major"], 0],
        paint: { "line-color": lineColor, "line-width": 0.8, "line-opacity": 0.75 },
      });
      map.addLayer({
        id: "model-line-major", type: "line", source: "model-field",
        filter: ["==", ["get", "major"], 1],
        paint: { "line-color": lineColor, "line-width": 1.6, "line-opacity": 0.9 },
      });
      // 強調線（850hPa気温の-6℃）。ライト/ダーク両方で読める橙。
      const emphasisColor = mode === "dark" ? "#fbbf24" : "#b45309";
      if (def.emphasisLevel != null) {
        map.addLayer({
          id: "model-line-emphasis", type: "line", source: "model-field",
          filter: ["==", ["get", "emphasis"], 1],
          paint: { "line-color": emphasisColor, "line-width": 2.4, "line-opacity": 0.95 },
        });
      }
      const labelFeatures = labels.map((feature) => ({
        ...feature,
        properties: {
          ...feature.properties,
          labelIconId: `${LABEL_IMAGE_PREFIX}${feature.properties.label}|${
            def.emphasisLevel != null && feature.properties.level === def.emphasisLevel
              ? emphasisColor : lineColor
          }`,
        },
      }));
      map.addSource("model-labels", {
        type: "geojson",
        data: { type: "FeatureCollection", features: labelFeatures },
      });
      map.addLayer({
        id: "model-label", type: "symbol", source: "model-labels", minzoom: 5,
        layout: { "icon-image": ["get", "labelIconId"], "icon-allow-overlap": false },
      });
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [modelOn, modelData, modelVar, modelIndex, effectiveModelInterp, mode, mapAttempt, settings.tempUnit]);

  // 風パーティクル。任意オン・画面範囲＋余白で発生・密度4段階・
  // フレーム時間が目標を超え続けたら自動で間引く。非表示/
  // reduced-motionで即停止しcanvasを消す。残像方式にはしない。
  useEffect(() => {
    const canvas = particleCanvasRef.current;
    const map = mapRef.current;
    if (!canvas || !map || !modelOn || particleMode !== "on" || !active) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const windData = modelWindRef.current;
    if (!windData) return undefined;
    const speedField = fieldAtTime(windData.byVariable.wind_speed_10m, modelIndex);
    const directionField = fieldAtTime(windData.byVariable.wind_direction_10m, modelIndex);
    const ctx = canvas.getContext("2d");
    const density = PARTICLE_DENSITIES[particleDensity] ?? PARTICLE_DENSITIES.medium;
    let budget = 0; // 現在の粒子数上限（自動間引きでだけ減る）
    let particles = [];
    const spawnBounds = () => {
      const bounds = map.getBounds();
      return particleSpawnBounds({
        west: bounds.getWest(), east: bounds.getEast(),
        south: bounds.getSouth(), north: bounds.getNorth(),
      });
    };
    const respawn = (particle, bounds) => {
      const point = randomParticlePoint(bounds);
      particle.lon = point.lon;
      particle.lat = point.lat;
      particle.age = 0;
    };
    const resize = () => {
      const rect = canvas.parentElement.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
      budget = particleCountForArea(particleDensity, canvas.width, canvas.height);
      const bounds = spawnBounds();
      particles = bounds
        ? Array.from({ length: budget }, () => {
          const particle = { lon: 0, lat: 0, age: Math.random() * 90 };
          respawn(particle, bounds);
          particle.age = Math.random() * 90;
          return particle;
        })
        : [];
    };
    resize();
    let resizeObserver = null;
    if (typeof ResizeObserver !== "undefined" && canvas.parentElement) {
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(canvas.parentElement);
    }
    let raf = 0;
    let last = performance.now();
    let frameMsTotal = 0;
    let frameCount = 0;
    const step = (now) => {
      raf = requestAnimationFrame(step);
      if (now - last < 33) return; // 30fps上限
      const frameStart = performance.now();
      last = now;
      const bounds = spawnBounds();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!bounds) return;
      if (particles.length === 0) resize();
      const rgb = mode === "dark" ? "220,235,250" : "40,70,110";
      ctx.strokeStyle = `rgba(${rgb},${density.alpha})`;
      ctx.lineWidth = density.lineWidth;
      ctx.beginPath();
      const activeCount = Math.min(budget, particles.length);
      for (let i = 0; i < activeCount; i += 1) {
        const particle = particles[i];
        const wind = sampleWind(speedField, directionField, particle.lat, particle.lon);
        particle.age += 1;
        const outside = particle.lon < bounds.west || particle.lon > bounds.east
          || particle.lat < bounds.south || particle.lat > bounds.north;
        if (!wind || particle.age > 110 || outside) {
          respawn(particle, bounds);
          continue;
        }
        const scale = 0.004;
        const nextLon = particle.lon + wind.u * scale;
        const nextLat = particle.lat + wind.v * scale;
        const from = map.project([particle.lon, particle.lat]);
        const to = map.project([nextLon, nextLat]);
        if (to.x >= -20 && to.x <= canvas.width + 20 && to.y >= -20 && to.y <= canvas.height + 20) {
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
        }
        particle.lon = nextLon;
        particle.lat = nextLat;
      }
      ctx.stroke();
      // 描画時間の平均で自動間引きを判定する（選択密度は上限）。
      frameMsTotal += performance.now() - frameStart;
      frameCount += 1;
      if (frameCount >= 30) {
        budget = nextParticleBudget(budget, frameMsTotal / frameCount);
        frameMsTotal = 0;
        frameCount = 0;
      }
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      resizeObserver?.disconnect();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [modelOn, particleMode, particleDensity, active, modelData, modelIndex, mode, mapAttempt]);

  // ECMWF公式図の時刻一覧。初めてオンにしたときだけ GetCapabilities を
  // 取得し（1時間キャッシュ）、30分ごとに鮮度を確認する。更新失敗時は
  // 古い一覧を stale として残し、初回失敗だけ「未確認」にする。
  useEffect(() => {
    if (!ecmwfOn) {
      setEcmwfState("idle");
      setEcmwfPlaying(false);
      return undefined;
    }
    if (!active) return undefined;
    let alive = true;
    const load = (force) => {
      setEcmwfState((prev) => (prev === "ok" ? prev : "loading"));
      fetchEcmwfCapabilities({ force })
        .then((caps) => {
          if (!alive) return;
          setEcmwfCaps(caps);
          setEcmwfState("ok");
        })
        .catch(() => { if (alive) setEcmwfState("failed"); });
    };
    load((retryNonce.ecmwf ?? 0) > 0);
    const timer = setInterval(() => load(false), 30 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [ecmwfOn, active, retryNonce.ecmwf ?? 0]);

  // 変数・種別切替や時刻一覧の更新では、選択中の実時刻に最も近いコマへ
  // 寄せる（初回は現在に最も近いコマ）。6時間刻みのため実時刻は
  // 時刻バーと凡例に明示する。
  useEffect(() => {
    if (ecmwfTimes.length === 0) return;
    const kept = ecmwfTimeRef.current?.iso;
    const targetMs = kept ? Date.parse(kept) : Date.now();
    setEcmwfIndex(nearestEcmwfTimeIndex(ecmwfTimes, targetMs));
    // ecmwfTimes は caps とレイヤー名から決まるため、その2つで十分
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ecmwfCaps, ecmwfLayerName]);
  useEffect(() => {
    if (!ecmwfTimeIso) return;
    if (!ecmwfTimeRef.current || ecmwfTimeRef.current.layerName === ecmwfLayerName) {
      ecmwfTimeRef.current = { layerName: ecmwfLayerName, iso: ecmwfTimeIso };
    }
  }, [ecmwfTimeIso, ecmwfLayerName]);

  // ECMWF公式図の描画。表示中だけ source を持ち、オフで外す。
  // 時刻・スタイル切替では既存 source のタイルURLだけ差し替える。
  // 警報区域・台風・アメダス・地名ラベルより下に描く。
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const clear = () => removeLayerAndSource(map, "ecmwf-wms", "ecmwf-wms");
    if (!ecmwfOn || !ecmwfTimeIso) {
      clearFromMap(clear);
      return undefined;
    }
    const apply = () => {
      const url = ecmwfTileUrl(ecmwfLayerName, ecmwfStyle, ecmwfTimeIso);
      const opacity = ecmwfRasterOpacity(ecmwfVar, ecmwfKind);
      const source = map.getSource("ecmwf-wms");
      if (source && map.getLayer("ecmwf-wms")) {
        source.setTiles([url]);
        map.setPaintProperty("ecmwf-wms", "raster-opacity", opacity);
        return;
      }
      clear();
      map.addSource("ecmwf-wms", {
        type: "raster",
        tiles: [url],
        tileSize: 512,
        // 格子0.25°に見合う上限（512pxタイルで既存ラスタのz10相当）
        maxzoom: 9,
        attribution: "© ECMWF, CC BY 4.0",
      });
      const beforeId = ["typhoon-circle", "warning-areas", "amedas",
        "place-label-pref", "place-label-city"].find((id) => map.getLayer(id));
      map.addLayer({
        id: "ecmwf-wms", type: "raster", source: "ecmwf-wms",
        paint: { "raster-opacity": opacity, "raster-fade-duration": 0 },
      }, beforeId);
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [ecmwfOn, ecmwfLayerName, ecmwfStyle, ecmwfTimeIso, ecmwfVar, ecmwfKind, mapAttempt]);

  // 雷ナウキャスト（活動度タイル＋落雷点）。失敗時は「未確認」とし、
  // 雷なしに見せない。
  useEffect(() => {
    if (!lightningOn || !active) {
      if (!lightningOn) setLightningState("idle");
      return undefined;
    }
    let alive = true;
    const load = () => {
      fetchLightning()
        .then(({ frames: next, strikes }) => {
          if (!alive) return;
          setLightningFrames(next);
          setLightningStrikes(strikes);
          setLightningState("ok");
          setLightningIndex((prev) => (
            prev > 0 && prev < next.length ? prev : Math.max(0, nearestFrameIndex(next))
          ));
        })
        .catch(() => { if (alive) setLightningState("failed"); });
    };
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [lightningOn, active, retryNonce.lightning ?? 0]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const clear = () => {
      removeLayerAndSource(map, "lightning-strikes", "lightning-strikes");
      removeFixedZoomRaster(map, "lightning", LIGHTNING_LEVELS);
    };
    if (!lightningOn || !lightningFrame) {
      clearFromMap(clear);
      return undefined;
    }
    const apply = () => {
      clear();
      addFixedZoomRaster(map, "lightning", lightningFrame.url, LIGHTNING_LEVELS);
      if (lightningStrikes?.features?.length) {
        map.addSource("lightning-strikes", { type: "geojson", data: lightningStrikes });
        map.addLayer({
          id: "lightning-strikes", type: "circle", source: "lightning-strikes",
          paint: {
            "circle-radius": 4, "circle-color": "#facc15",
            "circle-stroke-color": "#7c2d12", "circle-stroke-width": 1.2,
          },
        });
      }
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [lightningOn, lightningFrame, lightningStrikes, mapAttempt]);

  // 積雪・降雪分布
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const frame = snowOn ? snow.frames[snow.index] : null;
    const apply = () => {
      removeFixedZoomRaster(map, "snow", SNOW_LEVELS);
      if (!frame) return;
      addFixedZoomRaster(map, "snow", frame.url, SNOW_LEVELS);
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [snowOn, snow.frames, snow.index, mapAttempt]);

  // 推計気象分布＋海面水温。海（海面水温）を先に敷き、陸の推計分布を
  // 重ねる。気温の数値ラベルは z10 のベクタータイル（grid）から出す。
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const frame = suikeiOn ? suikei.frames[suikei.index] : null;
    const apply = () => {
      removeFixedZoomRaster(map, "suikei", SUIKEI_LEVELS);
      for (const band of ["a", "b", "c"]) {
        if (map.getLayer(`suikei-label-${band}`)) map.removeLayer(`suikei-label-${band}`);
      }
      if (map.getSource("suikei-label")) map.removeSource("suikei-label");
      removeLayerAndSource(map, "sst", "sst");
      if (!frame) return;
      const sstUrl = suikeiMode === "sstAnom" ? frame.url : frame.sstUrl;
      if (sstUrl) {
        map.addSource("sst", {
          type: "raster", tiles: [sstUrl], tileSize: 256,
          minzoom: 3, maxzoom: 7, attribution: "気象庁",
        });
        map.addLayer({
          id: "sst", type: "raster", source: "sst",
          paint: { "raster-opacity": 0.9, "raster-fade-duration": 0 },
        });
      }
      if (suikeiMode === "sstAnom") return;
      addFixedZoomRaster(map, "suikei", frame.url, SUIKEI_LEVELS, 0.85);
      if (frame.labelUrl) {
        map.addSource("suikei-label", {
          type: "vector", tiles: [frame.labelUrl],
          minzoom: 10, maxzoom: 10, attribution: "気象庁",
        });
        // vzoom は表示ズーム帯（"[10,11,12]" 等）。フィルタ内の zoom は
        // タイルズーム基準で評価されるため、帯ごとにレイヤーを分ける。
        const labelBands = [
          { band: "a", minzoom: 8, maxzoom: 10.5, filter: ["in", "10", ["get", "vzoom"]] },
          { band: "b", minzoom: 10.5, maxzoom: 11.5, filter: ["in", "11", ["get", "vzoom"]] },
          { band: "c", minzoom: 11.5, maxzoom: 22, filter: true },
        ];
        for (const { band, minzoom, maxzoom, filter } of labelBands) {
          map.addLayer({
            id: `suikei-label-${band}`, type: "symbol", source: "suikei-label",
            "source-layer": "grid", minzoom, maxzoom, filter,
            layout: {
              "icon-image": ["concat", LABEL_IMAGE_PREFIX,
                ["to-string", ["round", ["get", "temp"]]], "|",
                ["step", ["get", "temp"], "#111111",
                  -20, "#ffffff", 0, "#111111", 30, "#ffffff"]],
              // 間引きは vzoom 側で済んでいるため衝突判定では落とさない
              "icon-allow-overlap": true,
              "icon-ignore-placement": true,
            },
          });
        }
      }
    };
    let alive = true;
    applyToMap(map, apply, () => alive);
    return () => { alive = false; };
  }, [suikeiOn, suikeiMode, suikei.frames, suikei.index, mapAttempt]);

  // 全球レーダー（RainViewer）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => removeLayerAndSource(map, "global-radar", "global-radar");
    if (!globalOn) {
      clearFromMap(clear);
      setGlobalState("idle");
      return undefined;
    }
    if (!active) return undefined;
    const load = () => {
      fetchGlobalRadar()
        .then(({ url }) => {
          if (!alive) return;
          setGlobalState("ok");
          const apply = () => {
            clear();
            map.addSource("global-radar", {
              type: "raster", tiles: [url], tileSize: 256, maxzoom: 10,
              attribution: "RainViewer",
            });
            map.addLayer({
              id: "global-radar", type: "raster", source: "global-radar",
              paint: { "raster-opacity": 0.85, "raster-fade-duration": 0 },
            });
          };
          applyToMap(map, apply, () => alive);
        })
        .catch(() => { if (alive) setGlobalState("failed"); });
    };
    const onError = (event) => {
      if (alive && event.sourceId === "global-radar") setGlobalState("failed");
    };
    map.on("error", onError);
    load();
    const timer = setInterval(load, 10 * 60 * 1000);
    return () => { alive = false; clearInterval(timer); map.off("error", onError); };
  }, [globalOn, active, retryNonce.global ?? 0]);


  const returnToPlace = () => {
    const map = mapRef.current;
    if (!map || !location) return;
    map.easeTo({
      center: [location.longitude, location.latitude],
      zoom: Math.max(map.getZoom(), 8),
      duration: 700,
    });
  };

  // フッター行を画像幅に収まるよう折り返す（出典文は長く、そのままだと
  // 右端で切れる）。日本語は空白が少ないため文字単位で詰める。
  const wrapFooterLines = (lines, maxWidth) => {
    const measure = document.createElement("canvas").getContext("2d");
    measure.font = "13px system-ui, sans-serif";
    const wrapped = [];
    for (const line of lines) {
      let rest = line;
      while (measure.measureText(rest).width > maxWidth && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && measure.measureText(rest.slice(0, cut)).width > maxWidth) cut -= 1;
        // 区切りの近くで折れるならそちらを優先する。
        const breakAt = Math.max(
          rest.lastIndexOf(" / ", cut), rest.lastIndexOf("・", cut), rest.lastIndexOf(" ", cut),
        );
        if (breakAt > cut * 0.6) cut = breakAt + 1;
        wrapped.push(rest.slice(0, cut).trimEnd());
        rest = rest.slice(cut).trimStart();
      }
      wrapped.push(rest);
    }
    return wrapped;
  };

  // 共有画像・GIF共通のフッター（タイトル＋凡例・出典行）。
  const drawShareFooter = (ctx, mapHeight, legendLines, title) => {
    ctx.fillStyle = mode === "dark" ? "#e8eef4" : "#1c2733";
    ctx.font = "600 15px system-ui, sans-serif";
    ctx.fillText(title, 14, mapHeight + 24);
    ctx.font = "13px system-ui, sans-serif";
    legendLines.forEach((line, i) => {
      ctx.fillText(line, 14, mapHeight + 48 + i * 20);
    });
  };

  // 共有シートが使えれば共有、使えなければダウンロードに落とす。
  const shareOrDownload = async (blob, filename, type) => {
    const file = new File([blob], filename, { type });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "MeteoQuake-Weather" });
        return;
      } catch (error) {
        // 共有シートを閉じただけならそのまま。権限切れ等はダウンロードへ落とす。
        if (error?.name === "AbortError") throw error;
      }
    }
    {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  };

  // 地図画像の共有・保存。canvas を描画直後に取り（preserveDrawingBuffer
  // は常時有効化しない）、凡例・時刻・出典を下部に合成する。外部タイルの
  // CORS で汚染された場合は失敗として「未確認」を出す。
  const shareMapImage = async (legendLines) => {
    const map = mapRef.current;
    if (!map || shareState === "working") return;
    setShareState("working");
    const markerEl = markerRef.current?.getElement();
    const prevVisibility = markerEl?.style.visibility;
    try {
      if (shareExcludeMarker && markerEl) markerEl.style.visibility = "hidden";
      const blob = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("capture timeout")), 5000);
        map.once("render", () => {
          clearTimeout(timer);
          try {
            const source = map.getCanvas();
            const wrappedLines = wrapFooterLines(legendLines, source.width - 28);
            const footerH = 34 + wrappedLines.length * 20;
            const out = document.createElement("canvas");
            out.width = source.width;
            out.height = source.height + footerH;
            const ctx = out.getContext("2d");
            ctx.fillStyle = mode === "dark" ? "#141a21" : "#ffffff";
            ctx.fillRect(0, 0, out.width, out.height);
            ctx.drawImage(source, 0, 0);
            drawShareFooter(
              ctx, source.height, wrappedLines,
              `MeteoQuake-Weather ${new Date().toLocaleString(settings.locale === "ja" ? "ja-JP" : "en-GB")}`,
            );
            out.toBlob((value) => (value ? resolve(value) : reject(new Error("toBlob"))), "image/png");
          } catch (error) {
            reject(error);
          }
        });
        map.triggerRepaint();
      });
      await shareOrDownload(blob, "meteoquake-weather-map.png", "image/png");
      setShareState("idle");
      setShareOpen(false);
    } catch (error) {
      // 共有シートを閉じただけ（AbortError）は失敗にしない
      if (error?.name === "AbortError") setShareState("idle");
      else { setShareError(error?.name ?? "Error"); setShareState("failed"); }
    } finally {
      if (markerEl) markerEl.style.visibility = prevVisibility ?? "";
    }
  };

  // 雨雲レーダー全コマのGIF共有・保存。コマを順に表示してcanvasを取り、
  // gifenc（遅延読み込み）で1コマずつ符号化する。タイル待ちはコマごとに
  // 上限を設け、間に合わなくてもそのまま撮る（固まらせない代わりに、
  // 低速回線では一部のコマで雨雲が欠けることがある）。
  const shareMapGif = async (legendLines) => {
    const map = mapRef.current;
    if (!map || shareState === "working" || !radarOn || frames.length < 2) return;
    readyGifRef.current = null;
    setReadyGifMb(null);
    setShareError(null);
    setShareState("working");
    setRadarPlaying(false);
    const markerEl = markerRef.current?.getElement();
    const prevVisibility = markerEl?.style.visibility;
    const originalIndex = frameIndex;
    const locale = settings.locale === "ja" ? "ja-JP" : "en-GB";
    // Reactのeffectでレンダラーへ反映されるのを待ってからタイル完了を見る。
    // areTilesLoadedだけでは新規ソースのタイル要求前にも真になるため、
    // レーダー用ソース自体の読み込み完了も確認する（1コマ目で雨雲が
    // 写らない問題への対策）。先読みが効く2コマ目以降は短めでよい。
    const waitTiles = async (timeoutMs) => {
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      const deadline = Date.now() + timeoutMs;
      let loadedStreak = 0;
      while (Date.now() < deadline) {
        const radarSources = Object.keys(map.getStyle()?.sources ?? {})
          .filter((id) => id.startsWith("radar-"));
        const loaded = radarSources.length > 0
          && radarSources.every((id) => map.isSourceLoaded?.(id))
          && (map.areTilesLoaded?.() ?? true);
        loadedStreak = loaded ? loadedStreak + 1 : 0;
        if (loadedStreak >= 2) return;
        await new Promise((resolve) => { setTimeout(resolve, 80); });
      }
    };
    // 描画直後のcanvasを最大幅まで縮小し、フッターを合成して返す。
    const captureFrame = (title) => new Promise((resolve, reject) => {
      let done = false;
      const capture = () => {
        if (done) return;
        done = true;
        try {
          const source = map.getCanvas();
          const probe = gifOutputSize(source.width, source.height, 0);
          const wrappedLines = wrapFooterLines(legendLines, probe.width - 28);
          const size = gifOutputSize(source.width, source.height, wrappedLines.length);
          const out = document.createElement("canvas");
          out.width = size.width;
          out.height = size.height;
          const ctx = out.getContext("2d");
          ctx.fillStyle = mode === "dark" ? "#141a21" : "#ffffff";
          ctx.fillRect(0, 0, out.width, out.height);
          ctx.drawImage(source, 0, 0, size.width, size.mapHeight);
          drawShareFooter(ctx, size.mapHeight, wrappedLines, title);
          resolve(ctx.getImageData(0, 0, size.width, size.height));
        } catch (error) {
          reject(error);
        }
      };
      map.once("render", capture);
      // renderが来なくても固まらせず、そのまま撮る。
      setTimeout(capture, 1500);
      map.triggerRepaint();
    });
    try {
      if (shareExcludeMarker && markerEl) markerEl.style.visibility = "hidden";
      const encoder = await createGifEncoder();
      const delayMs = playIntervalMs(playSpeed);
      for (let i = 0; i < frames.length; i += 1) {
        setShareProgress({ done: i, total: frames.length });
        setFrameIndex(i);
        await waitTiles(i === 0 ? 8000 : 2500);
        const frame = frames[i];
        const validMs = validtimeMs(frame.validtime);
        const dateLabel = validMs != null
          ? new Date(validMs).toLocaleDateString(locale)
          : new Date().toLocaleDateString(locale);
        const title = `MeteoQuake-Weather ${dateLabel} ${frameTimeLabel(frame, settings.locale)}`
          + ` · ${frame.kind === "forecast" ? t.map.forecast : t.map.observed}`;
        encoder.addFrame(await captureFrame(title), delayMs);
        setShareProgress({ done: i + 1, total: frames.length });
        // 進捗表示を描かせるため、コマごとにUIへ譲る。
        await new Promise((resolve) => { setTimeout(resolve, 0); });
      }
      const blob = new Blob([encoder.finish()], { type: "image/gif" });
      // 符号化に数秒かかるため、最初のタップの操作権限は切れている。
      // iOSでは共有シートは新しいタップからしか開けないので、ここでは
      // 保持だけして、もう一度タップしてもらう。
      readyGifRef.current = blob;
      setReadyGifMb((blob.size / 1024 / 1024).toFixed(1));
      setShareState("ready");
    } catch (error) {
      setShareError(error?.name ?? "Error");
      setShareState("failed");
    } finally {
      setShareProgress(null);
      setFrameIndex(originalIndex);
      if (markerEl) markerEl.style.visibility = prevVisibility ?? "";
    }
  };

  // 作成済みGIFを、タップ直後の操作権限が生きている間に共有する。
  const shareReadyGif = async () => {
    const blob = readyGifRef.current;
    if (!blob) return;
    try {
      await shareOrDownload(blob, "meteoquake-weather-radar.gif", "image/gif");
      readyGifRef.current = null;
      setReadyGifMb(null);
      setShareState("idle");
      setShareOpen(false);
    } catch (error) {
      // 共有シートを閉じただけなら、もう一度タップできる状態に戻す。
      if (error?.name === "AbortError") setShareState("ready");
      else { setShareError(error?.name ?? "Error"); setShareState("failed"); }
    }
  };

  const frame = frameIndex != null ? frames[frameIndex] : null;
  // 目盛りで目立たせる「現在」: レーダーは最後の実況コマ、
  // 分布予報は現在時刻に最も近いコマ。
  const firstForecastIndex = frames.findIndex((item) => item.kind === "forecast");
  const radarNowIndex = frames.length === 0
    ? -1
    : firstForecastIndex === -1 ? frames.length - 1 : Math.max(0, firstForecastIndex - 1);
  const precipNowIndex = nearestFrameIndex(precip.frames);
  const wdistNowIndex = nearestFrameIndex(wdist.frames);
  const precipFrame = precip.frames[precip.index] ?? null;
  const wdistFrame = wdist.frames[wdist.index] ?? null;

  // 凡例は地図上の固定表示（HUD）に出す。
  // 時刻の表示と操作はタブバー上の時刻バーに集約するので、HUDには
  // 時刻行を重ねて出さない（時刻操作できないレイヤーの時刻だけ出す）。

  // 失敗・古さ・再取得の統一表示。レイヤーごとに文言や導線が
  // ばらつかないよう、ここで一括して出す。
  const statusRows = [];
  const addStatus = (key, label, state, stale, fetchedAt) => {
    if (state === "failed") {
      statusRows.push({ key, label, text: t.map.layerUnconfirmed, retry: true });
    } else if (stale) {
      statusRows.push({
        key, label,
        text: fetchedAt
          ? `${t.map.staleData}（${t.map.fetchedAt(new Date(fetchedAt).toLocaleTimeString(settings.locale === "ja" ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" }))}）`
          : t.map.staleData,
        retry: true,
      });
    }
  };
  if (radarOn) addStatus("radar", t.map.radar, failed && frames.length === 0 ? "failed" : "ok", failed && frames.length > 0, null);
  if (riskOn) addStatus("risk", t.map.risk, riskState, false, null);
  if (typhoonOn) addStatus("typhoon", t.map.typhoon, typhoonState, false, null);
  if (amedasOn) addStatus("amedas", t.map.amedas, amedasState, false, null);
  if (himawariOn) addStatus("himawari", t.map.himawari, himawariState, false, null);
  if (warningOn) addStatus("warning", t.map.warningFill, warningState, warningStale, null);
  if (precipOn) addStatus("precip", t.map.precipForecast, precip.state, precip.stale, precip.fetchedAt);
  if (wdistOn) addStatus("wdist", t.map.wdist, wdist.state, wdist.stale, wdist.fetchedAt);
  if (globalOn) addStatus("global", t.map.globalRadar, globalState, false, null);
  if (modelOn) addStatus("model", t.map.modelField, modelState, Boolean(modelData?.stale), modelData?.fetchedAt);
  if (ecmwfOn) {
    addStatus(
      "ecmwf", t.map.ecmwf,
      ecmwfLayerMissing ? "failed" : ecmwfState,
      Boolean(ecmwfCaps?.stale), ecmwfCaps?.fetchedAt,
    );
  }
  if (snowOn) addStatus("snow", t.map.snow, snow.state, snow.stale, snow.fetchedAt);
  if (suikeiOn) addStatus("suikei", t.map.suikei, suikei.state, suikei.stale, suikei.fetchedAt);
  if (lightningOn) addStatus("lightning", t.map.lightning, lightningState, false, null);

  const hudItems = [];
  for (const row of statusRows) {
    hudItems.push(
      <div key={`status-${row.key}`} className="map-hud-line map-status-line">
        <strong>{row.label}</strong>
        <span style={{ color: tokens.textSecondary }}>{row.text}</span>
        {row.retry && (
          <button
            type="button"
            className="map-retry-button"
            style={{ color: tokens.text, borderColor: tokens.cardBorder }}
            onClick={() => retryLayer(row.key)}
          >
            {t.map.retryLayer}
          </button>
        )}
      </div>,
    );
  }
  if (radarOn || precipOn) {
    hudItems.push(
      <div key="rain-legend" className="map-hud-legend">
        <div className="map-hud-legend-head" style={{ color: tokens.textSecondary }}>
          <span>{precipOn ? t.map.precipAmount : t.map.rainIntensity}</span>
          <span>{precipOn ? PRECIP_MODES[precipMode].unit : RAIN_UNIT}</span>
        </div>
        <RainLegendBar
          schemeId={rainScheme}
          bounds={precipOn ? PRECIP_MODES[precipMode].bounds : RAIN_BOUNDS}
        />
      </div>,
    );
  }
  if (wdistOn && wdist.state !== "failed") {
    hudItems.push(
      <div key="wdist-legend" className="map-hud-legend">
        <div className="map-hud-legend-head" style={{ color: tokens.textSecondary }}>
          <span>{t.map.wdistModes[wdistMode]}</span>
          {wdistMode === "temperature" && <span>℃</span>}
        </div>
        {wdistMode === "temperature"
          ? <TempLegendBar />
          : <WeatherCategoryLegend t={t} />}
      </div>,
    );
  }
  if (riskOn) {
    hudItems.push(
      <div key="risk" className="map-hud-legend">
        <div className="map-hud-legend-head">
          <strong>{t.map.risk}（{t.map.riskElements[riskElement]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {riskState === "failed"
              ? t.map.layerUnconfirmed
              : riskTime
                ? frameTimeLabel({ validtime: riskTime }, settings.locale)
                : t.weather.loading}
          </span>
        </div>
        {riskState !== "failed" && (
          <span className="map-warning-legend">
            {RISK_LEGEND_LEVELS.map((item) => (
              <span key={item.id} className="map-warning-legend-item">
                <span
                  className="map-warning-legend-swatch"
                  style={{ background: item.color, borderColor: tokens.cardBorder }}
                />
                {t.map.riskLegendLevels[item.id]}
              </span>
            ))}
          </span>
        )}
      </div>,
    );
  }
  if (warningOn) {
    hudItems.push(
      <div key="warning" className="map-hud-legend">
        <div className="map-hud-legend-head">
          <strong>{t.map.warningFill}</strong>
          {warningState === "failed" && (
            <span style={{ color: tokens.textSecondary }}>{t.map.layerUnconfirmed}</span>
          )}
        </div>
        {warningState !== "failed" && (
          <span className="map-warning-legend">
            {[1, 2, 3, 4].map((level) => (
              <span key={level} className="map-warning-legend-item">
                <span
                  className="map-warning-legend-swatch"
                  style={{ background: WARNING_LEVEL_COLOR[level], borderColor: tokens.cardBorder }}
                />
                {t.map.warningLevels[level - 1]}
              </span>
            ))}
          </span>
        )}
      </div>,
    );
  }
  if (amedasOn && amedasState !== "failed") {
    hudItems.push(
      <div key="amedas-legend" className="map-hud-legend">
        <div className="map-hud-legend-head" style={{ color: tokens.textSecondary }}>
          <span>{t.map.amedas}・{t.map.amedasElements[amedasElement]}</span>
        </div>
        <GradientLegendBar
          stops={AMEDAS_ELEMENT_DEFS[amedasElement].stops}
          unit={AMEDAS_ELEMENT_DEFS[amedasElement].unit}
        />
      </div>,
    );
  }
  if (himawariOn) {
    hudItems.push(
      <div key="himawari" className="map-hud-line">
        <strong>{t.map.himawari}</strong>
        <span>
          {himawariState === "failed"
            ? t.map.layerUnconfirmed
            : himawariTime
              ? `${t.map.himawariTypes[himawariType]} ${frameTimeLabel({ validtime: himawariTime }, settings.locale)}`
              : t.weather.loading}
        </span>
        {himawariNight && (
          <span style={{ color: tokens.textSecondary }}>{t.map.himawariNight}</span>
        )}
      </div>,
    );
  }
  if (snowOn && snow.state !== "failed") {
    hudItems.push(
      <div key="snow" className="map-hud-legend">
        <div className="map-hud-legend-head">
          <strong>{t.map.snow}（{t.map.snowModes[snowMode]}）</strong>
          <span style={{ color: tokens.textSecondary }}>{t.map.snowUnit}</span>
        </div>
        <div style={{ color: tokens.textSecondary, fontSize: 11 }}>{t.map.snowNote}</div>
      </div>,
    );
  }
  if (suikeiOn && suikei.state !== "failed") {
    const suikeiFrame = suikei.frames[suikei.index] ?? null;
    hudItems.push(
      <div key="suikei" className="map-hud-legend">
        <div className="map-hud-legend-head">
          <strong>{t.map.suikei}（{t.map.suikeiModes[suikeiMode]}）</strong>
          <span style={{ color: tokens.textSecondary }}>℃</span>
        </div>
        {suikeiMode === "tempSst" && (
          <>
            <div style={{ color: tokens.textSecondary, fontSize: 11 }}>{t.map.suikeiLand}</div>
            <TempLegendBar />
            <div style={{ color: tokens.textSecondary, fontSize: 11 }}>{t.map.suikeiSea}</div>
            <GradientLegendBar stops={SST_LEGEND_STOPS} unit="℃" />
            {suikeiFrame?.sstValidtime && (
              <div style={{ color: tokens.textSecondary, fontSize: 11 }}>
                {t.map.suikeiSstNote(frameDateTimeLabel({ validtime: suikeiFrame.sstValidtime }, settings.locale))}
              </div>
            )}
          </>
        )}
        {suikeiMode === "weather" && <WeatherCategoryLegend t={t} />}
        {suikeiMode === "sstAnom" && (
          <GradientLegendBar stops={SST_ANOM_LEGEND_STOPS} unit="℃" />
        )}
        <div style={{ color: tokens.textSecondary, fontSize: 11 }}>{t.map.suikeiNote}</div>
      </div>,
    );
  }
  if (lightningOn) {
    hudItems.push(
      <div key="lightning" className="map-hud-legend">
        <div className="map-hud-legend-head">
          <strong>{t.map.lightning}</strong>
          <span style={{ color: tokens.textSecondary }}>
            {lightningState === "failed"
              ? t.map.layerUnconfirmed
              : lightningFrame
                ? frameTimeLabel(lightningFrame, settings.locale)
                : t.weather.loading}
          </span>
        </div>
        <span className="map-warning-legend">
          {LIGHTNING_LEVEL_COLORS.map((color, i) => (
            <span key={color} className="map-warning-legend-item">
              <span className="map-warning-legend-swatch" style={{ background: color, borderColor: tokens.cardBorder }} />
              {t.map.lightningLevels[i]}
            </span>
          ))}
        </span>
        <div style={{ color: tokens.textSecondary, fontSize: 11 }}>
          {t.map.lightningStrikes}。{t.map.lightningNote}
        </div>
      </div>,
    );
  }
  if (modelOn && modelState !== "failed") {
    const modelLabel = MODELS.find((item) => item.id === modelId)?.label ?? modelId;
    const def = MODEL_FIELD_VARS[modelVar];
    const noOutput = modelData && !modelFieldHasOutput(modelData, modelVar);
    const unit = def.temperature
      ? tempUnitLabel(settings.tempUnit)
      : modelVar === "wind" ? windUnitLabel(settings.windUnit) : def.unit;
    hudItems.push(
      <div key="model" className="map-hud-legend">
        <div className="map-hud-legend-head">
          <strong>{t.map.modelField}（{t.map.modelVars[modelVar]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {modelLabel}・{unit}
            {modelData?.times[modelIndex]
              ? ` ${new Date(modelData.times[modelIndex]).toLocaleString(settings.locale === "ja" ? "ja-JP" : "en-GB", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
              : ""}
          </span>
        </div>
        {noOutput ? (
          <div style={{ color: tokens.textSecondary, fontSize: 11 }}>{t.map.modelNoOutput}</div>
        ) : def.kind === "fill" ? (
          <>
            <div className="map-rain-legend" aria-hidden="true">
              <div className="map-rain-legend-bar">
                {def.stops.map(([value, color, opacity]) => (
                  <span key={value} style={{ background: color, opacity: Math.max(0.35, opacity) }} />
                ))}
              </div>
              <div className="map-rain-legend-labels" style={{ color: tokens.textSecondary }}>
                {def.stops.map(([value], i) => (
                  <span key={value}>
                    {def.stops.length <= 8 || i % 2 === 0 ? value : ""}
                  </span>
                ))}
              </div>
            </div>
            <div style={{ color: tokens.textSecondary, fontSize: 11 }}>
              {effectiveModelInterp === "on" ? t.map.modelInterpNote : t.map.modelCellNote}
            </div>
          </>
        ) : def.kind === "contour" ? (
          <div style={{ color: tokens.textSecondary, fontSize: 11 }}>
            {t.map.modelContourNote(
              def.temperature && settings.tempUnit === "f"
                ? Math.round(def.step * 9 / 5) : def.step,
              unit,
            )}
            {def.emphasisLevel != null && (
              <>
                {" · "}
                <span
                  aria-hidden="true"
                  style={{
                    display: "inline-block", width: 14, height: 3, borderRadius: 2,
                    verticalAlign: "middle", marginRight: 4,
                    background: mode === "dark" ? "#fbbf24" : "#b45309",
                  }}
                />
                {t.map.modelEmphasisNote(
                  `${Math.round(convertTemp(def.emphasisLevel, settings.tempUnit))}${unit}`,
                )}
              </>
            )}
          </div>
        ) : null}
      </div>,
    );
  }
  if (ecmwfOn && ecmwfState !== "failed" && !ecmwfLayerMissing) {
    const kindLabel = ecmwfVar === "genesis"
      ? t.map.ecmwfGenesisModels[ecmwfGenesisModel]
      : ecmwfVar === "pm25" ? "CAMS" : t.map.ecmwfKinds[ecmwfKind];
    const unit = ecmwfKind === "spread" && ecmwfVar !== "genesis" && ecmwfVar !== "pm25"
      ? ""
      : { msl: "hPa", z500: "dam", t850: "℃", ws850: "m/s", genesis: "%", pm25: "µg/m³" }[ecmwfVar];
    const contourInterval = { msl: [5, "hPa"], z500: [5, "dam"], t850: [5, "℃"], ws850: [5, "m/s"] }[ecmwfVar];
    hudItems.push(
      <div key="ecmwf" className="map-hud-legend">
        <div className="map-hud-legend-head">
          <strong>{t.map.ecmwf}（{t.map.ecmwfVars[ecmwfVar]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {kindLabel}{unit ? `・${unit}` : ""}
            {ecmwfTimeIso
              ? ` ${new Date(ecmwfTimeIso).toLocaleString(settings.locale === "ja" ? "ja-JP" : "en-GB", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
              : ""}
          </span>
        </div>
        {ecmwfUsesLegendImage(ecmwfVar, ecmwfKind) ? (
          <img
            className="map-ecmwf-legend-img"
            src={ecmwfLegendUrl(ecmwfLayerName, ecmwfStyle)}
            alt=""
            loading="lazy"
            onError={(event) => { event.currentTarget.style.display = "none"; }}
          />
        ) : contourInterval ? (
          <div style={{ color: tokens.textSecondary, fontSize: 11 }}>
            {t.map.modelContourNote(contourInterval[0], contourInterval[1])}
            {ecmwfVar === "msl" && ecmwfKind === "hres" && mode !== "dark" ? "・H/L" : ""}
          </div>
        ) : null}
        <div style={{ color: tokens.textSecondary, fontSize: 11 }}>
          {ecmwfVar === "genesis"
            ? t.map.ecmwfGenesisNote
            : ecmwfVar !== "pm25" && ecmwfKind === "spread"
              ? t.map.ecmwfSpreadNote
              : t.map.ecmwfNote}
        </div>
        {ecmwfVar === "pm25" && (
          <div style={{ color: tokens.textSecondary, fontSize: 10 }}>
            {t.map.ecmwfCamsCredit(new Date().getFullYear())}
          </div>
        )}
      </div>,
    );
  }
  if (globalOn && globalState === "failed") {
    hudItems.push(
      <div key="global" className="map-hud-line">
        <strong>{t.map.globalRadar}</strong>
        <span style={{ color: tokens.textSecondary }}>{t.map.layerUnconfirmed}</span>
      </div>,
    );
  }

  // 時刻バー: 時刻を操作できるレイヤーのスライダー＋再生を、レイヤー
  // 選択（上部チップ行）・詳細（フローティングパネル）から分離し、
  // タブバーのすぐ上の独立バーに常時出す。
  // 時刻表示もここに集約し、HUDとは重ねない。
  const timeRows = [];
  if (radarOn) {
    timeRows.push(
      <div key="radar" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.radar}</strong>
          <span style={{ color: tokens.textSecondary }}>
            {failed && frames.length === 0
              ? t.map.unconfirmed
              : frame
                ? `${frameTimeLabel(frame, settings.locale)} · ${frame.kind === "forecast" ? t.map.forecast : t.map.observed}`
                : t.weather.loading}
          </span>
        </div>
        {frames.length > 0 && (
          <FrameSlider
            t={t}
            length={frames.length}
            index={frameIndex ?? 0}
            onChange={setFrameIndex}
            playing={radarPlaying}
            onTogglePlay={toggleRadarPlay}
            speed={playSpeed}
            onCycleSpeed={cyclePlaySpeed}
            nowIndex={radarNowIndex}
            ariaLabel={t.map.radar}
          />
        )}
      </div>,
    );
  }
  if (precipOn) {
    timeRows.push(
      <div key="precip" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.precipForecast}（{t.map.precipModes[precipMode]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {precip.state === "failed"
              ? t.map.layerUnconfirmed
              : precipFrame
                ? `${frameDateTimeLabel(precipFrame, settings.locale)} · ${validtimeMs(precipFrame.validtime) > Date.now() ? t.map.forecast : t.map.observed}`
                : t.weather.loading}
          </span>
        </div>
        {precip.frames.length > 1 && (
          <FrameSlider
            t={t}
            length={precip.frames.length}
            index={precip.index}
            onChange={precip.setIndex}
            playing={precipPlaying}
            onTogglePlay={togglePrecipPlay}
            speed={playSpeed}
            onCycleSpeed={cyclePlaySpeed}
            nowIndex={precipNowIndex}
            ariaLabel={t.map.precipForecast}
          />
        )}
      </div>,
    );
  }
  if (wdistOn) {
    timeRows.push(
      <div key="wdist" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.wdist}（{t.map.wdistModes[wdistMode]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {wdist.state === "failed"
              ? t.map.layerUnconfirmed
              : wdistFrame
                ? frameDateTimeLabel(wdistFrame, settings.locale)
                : t.weather.loading}
          </span>
        </div>
        {wdist.frames.length > 1 && (
          <FrameSlider
            t={t}
            length={wdist.frames.length}
            index={wdist.index}
            onChange={wdist.setIndex}
            playing={wdistPlaying}
            onTogglePlay={toggleWdistPlay}
            speed={playSpeed}
            onCycleSpeed={cyclePlaySpeed}
            nowIndex={wdistNowIndex}
            ariaLabel={t.map.wdist}
          />
        )}
      </div>,
    );
  }
  if (snowOn) {
    const snowFrame = snow.frames[snow.index] ?? null;
    timeRows.push(
      <div key="snow" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.snow}（{t.map.snowModes[snowMode]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {snow.state === "failed"
              ? t.map.layerUnconfirmed
              : snowFrame
                ? frameDateTimeLabel(snowFrame, settings.locale)
                : t.weather.loading}
          </span>
        </div>
        {snow.frames.length > 1 && (
          <FrameSlider
            t={t} length={snow.frames.length} index={snow.index} onChange={snow.setIndex}
            playing={snowPlaying} onTogglePlay={toggleSnowPlay}
            speed={playSpeed} onCycleSpeed={cyclePlaySpeed}
            nowIndex={nearestFrameIndex(snow.frames)} ariaLabel={t.map.snow}
          />
        )}
      </div>,
    );
  }
  if (suikeiOn) {
    const suikeiFrame = suikei.frames[suikei.index] ?? null;
    timeRows.push(
      <div key="suikei" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.suikei}（{t.map.suikeiModes[suikeiMode]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {suikei.state === "failed"
              ? t.map.layerUnconfirmed
              : suikeiFrame
                ? frameDateTimeLabel(suikeiFrame, settings.locale)
                : t.weather.loading}
          </span>
        </div>
        {suikei.frames.length > 1 && (
          <FrameSlider
            t={t} length={suikei.frames.length} index={suikei.index} onChange={suikei.setIndex}
            playing={suikeiPlaying} onTogglePlay={toggleSuikeiPlay}
            speed={playSpeed} onCycleSpeed={cyclePlaySpeed}
            nowIndex={nearestFrameIndex(suikei.frames)} ariaLabel={t.map.suikei}
          />
        )}
      </div>,
    );
  }
  if (lightningOn) {
    timeRows.push(
      <div key="lightning" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.lightning}</strong>
          <span style={{ color: tokens.textSecondary }}>
            {lightningState === "failed"
              ? t.map.layerUnconfirmed
              : lightningFrame
                ? `${frameTimeLabel(lightningFrame, settings.locale)} · ${lightningFrame.kind === "forecast" ? t.map.forecast : t.map.observed}`
                : t.weather.loading}
          </span>
        </div>
        {lightningFrames.length > 1 && (
          <FrameSlider
            t={t} length={lightningFrames.length} index={lightningIndex}
            onChange={setLightningIndex}
            playing={lightningPlaying} onTogglePlay={toggleLightningPlay}
            speed={playSpeed} onCycleSpeed={cyclePlaySpeed}
            nowIndex={lightningNowIndex} ariaLabel={t.map.lightning}
          />
        )}
      </div>,
    );
  }
  if (modelOn) {
    timeRows.push(
      <div key="model" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.modelField}（{t.map.modelVars[modelVar]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {modelState === "failed"
              ? t.map.layerUnconfirmed
              : modelData?.times[modelIndex]
                ? new Date(modelData.times[modelIndex]).toLocaleString(settings.locale === "ja" ? "ja-JP" : "en-GB", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })
                : t.weather.loading}
          </span>
        </div>
        {modelData && modelData.times.length > 1 && (
          <FrameSlider
            t={t}
            length={modelData.times.length}
            index={modelIndex}
            onChange={setModelIndex}
            playing={modelPlaying}
            onTogglePlay={toggleModelPlay}
            speed={playSpeed}
            onCycleSpeed={cyclePlaySpeed}
            nowIndex={nearestTimeIndex(modelData.times)}
            ariaLabel={t.map.modelField}
          />
        )}
      </div>,
    );
  }
  if (ecmwfOn) {
    timeRows.push(
      <div key="ecmwf" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.ecmwf}（{t.map.ecmwfVars[ecmwfVar]}）</strong>
          <span style={{ color: tokens.textSecondary }}>
            {ecmwfState === "failed" || ecmwfLayerMissing
              ? t.map.layerUnconfirmed
              : ecmwfTimeIso
                ? `${new Date(ecmwfTimeIso).toLocaleString(settings.locale === "ja" ? "ja-JP" : "en-GB", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} · ${Date.parse(ecmwfTimeIso) > Date.now() ? t.map.forecast : t.map.observed}`
                : t.weather.loading}
          </span>
        </div>
        {ecmwfTimes.length > 1 && (
          <FrameSlider
            t={t}
            length={ecmwfTimes.length}
            index={ecmwfIndex}
            onChange={(index) => {
              setEcmwfIndex(index);
              ecmwfTimeRef.current = { layerName: ecmwfLayerName, iso: ecmwfTimes[index] };
            }}
            playing={ecmwfPlaying}
            onTogglePlay={toggleEcmwfPlay}
            speed={playSpeed}
            onCycleSpeed={cyclePlaySpeed}
            nowIndex={nearestEcmwfTimeIndex(ecmwfTimes)}
            ariaLabel={t.map.ecmwf}
          />
        )}
      </div>,
    );
  }
  if (amedasOn) {
    timeRows.push(
      <div key="amedas" className="map-time-row">
        <div className="map-time-head" style={{ color: tokens.text }}>
          <strong>{t.map.amedas}（{t.map.amedasElements[amedasElement]}）</strong>
          {amedasFrames.length === 0 && (
            <span style={{ color: tokens.textSecondary }}>
              {amedasState === "failed" ? t.map.layerUnconfirmed : t.weather.loading}
            </span>
          )}
        </div>
        {amedasFrames.length > 0 && (
          <AmedasTimeSlider
            t={t}
            frames={amedasFrames}
            index={amedasSliderIndex}
            onChange={changeAmedasFrame}
            state={amedasState === "failed" ? "failed" : amedasState === "loading" ? "loading" : "ok"}
            note={amedasElement === "snow" ? t.amedas.snowHourly : null}
          />
        )}
      </div>,
    );
  }

  const overlayStyle = {
    background: surface.background,
    backdropFilter: surface.backdropFilter,
    WebkitBackdropFilter: surface.backdropFilter,
    boxShadow: `inset 0 0 0 0.75px ${tokens.rimLight}, inset 0 1px 0 ${tokens.rimHighlight}`,
    color: tokens.text,
  };

  // 表示レイヤー選択は地図上部のチップ行に常時出す。チップでオン/オフ、
  // 要素を持つレイヤーは右端の展開ボタン（オンにした時も自動で開く）で
  // チップ行の下に要素選択を出す。配色切替もここに入れる。
  const layerDefs = [
    { key: "radar", label: t.map.radar, on: radarOn, setOn: setRadarOn, hasOptions: true },
    { key: "risk", label: t.map.risk, on: riskOn, setOn: setRiskOn, hasOptions: true },
    { key: "typhoon", label: t.map.typhoon, on: typhoonOn, setOn: setTyphoonOn },
    { key: "amedas", label: t.map.amedas, on: amedasOn, setOn: setAmedasOn, hasOptions: true },
    { key: "himawari", label: t.map.himawari, on: himawariOn, setOn: setHimawariOn, hasOptions: true },
    { key: "warning", label: t.map.warningFill, on: warningOn, setOn: setWarningOn },
    { key: "precip", label: t.map.precipForecast, on: precipOn, setOn: setPrecipOn, hasOptions: true },
    { key: "wdist", label: t.map.wdist, on: wdistOn, setOn: setWdistOn, hasOptions: true },
    { key: "global", label: t.map.globalRadar, on: globalOn, setOn: setGlobalOn },
    { key: "lightning", label: t.map.lightning, on: lightningOn, setOn: setLightningOn },
    { key: "snow", label: t.map.snow, on: snowOn, setOn: setSnowOn, hasOptions: true },
    { key: "suikei", label: t.map.suikei, on: suikeiOn, setOn: setSuikeiOn, hasOptions: true },
    { key: "model", label: t.map.modelField, on: modelOn, setOn: setModelOn, hasOptions: true },
    { key: "ecmwf", label: t.map.ecmwf, on: ecmwfOn, setOn: setEcmwfOn, hasOptions: true },
  ];
  const toggleLayer = (def) => {
    const next = !def.on;
    if (def.key === "global" && next) setRadarOn(false);
    // 推計気温と気温分布予報は同じ場の二重描画になるため片方に寄せる。
    if (def.key === "suikei" && next && suikeiMode === "tempSst"
      && wdistMode === "temperature") setWdistOn(false);
    if (def.key === "wdist" && next && wdistMode === "temperature"
      && suikeiMode === "tempSst") setSuikeiOn(false);
    // 同じ場の二重描画になる組み合わせはモデル場側を消す。
    if (def.key === "ecmwf" && next && modelOn
      && ECMWF_MODEL_DUPLICATES[ecmwfVar] === modelVar) setModelOn(false);
    def.setOn(next);
    if (next && def.hasOptions) setExpandedLayer(def.key);
    else if (!next && expandedLayer === def.key) setExpandedLayer(null);
  };
  const optionChip = (key, label, active, onClick) => (
    <button
      key={key}
      type="button"
      className="map-toggle map-option-chip"
      aria-pressed={active}
      style={{
        color: active ? tokens.text : tokens.textSecondary,
        borderColor: tokens.cardBorder,
        background: active ? tokens.cardBackground : "transparent",
        fontWeight: active ? 600 : 400,
      }}
      onClick={onClick}
    >
      {label}
    </button>
  );
  const rainSchemeOptions = (unitLabel) => (
    <>
      <span className="map-option-label" style={{ color: tokens.textSecondary }}>{unitLabel}</span>
      {Object.keys(RAIN_COLOR_SCHEMES).map((schemeId) => optionChip(
        schemeId, t.map.rainSchemes[schemeId], rainScheme === schemeId,
        () => changeRainScheme(schemeId),
      ))}
    </>
  );
  const expandedDef = layerDefs.find((def) => def.key === expandedLayer && def.on);
  let layerOptions = null;
  if (expandedDef?.key === "radar") {
    layerOptions = rainSchemeOptions(`${t.map.rainIntensity} ${RAIN_UNIT}`);
  } else if (expandedDef?.key === "risk") {
    layerOptions = RISK_ELEMENTS.map((element) => optionChip(
      element, t.map.riskElements[element], riskElement === element,
      () => setRiskElement(element),
    ));
  } else if (expandedDef?.key === "amedas") {
    layerOptions = AMEDAS_ELEMENTS.map((element) => optionChip(
      element, t.map.amedasElements[element], amedasElement === element,
      () => setAmedasElement(element),
    ));
  } else if (expandedDef?.key === "himawari") {
    layerOptions = Object.keys(HIMAWARI_TYPES).map((type) => optionChip(
      type, t.map.himawariTypes[type], himawariType === type,
      () => setHimawariType(type),
    ));
  } else if (expandedDef?.key === "precip") {
    layerOptions = (
      <>
        {PRECIP_MODE_IDS.map((modeId) => optionChip(
          modeId, t.map.precipModes[modeId], precipMode === modeId,
          () => setPrecipMode(modeId),
        ))}
        {rainSchemeOptions(`${t.map.precipAmount} ${PRECIP_MODES[precipMode].unit}`)}
      </>
    );
  } else if (expandedDef?.key === "wdist") {
    layerOptions = WDIST_MODE_IDS.map((modeId) => optionChip(
      modeId, t.map.wdistModes[modeId], wdistMode === modeId,
      () => setWdistMode(modeId),
    ));
  } else if (expandedDef?.key === "snow") {
    layerOptions = Object.keys(t.map.snowModes).map((modeId) => optionChip(
      modeId, t.map.snowModes[modeId], snowMode === modeId,
      () => setSnowMode(modeId),
    ));
  } else if (expandedDef?.key === "suikei") {
    layerOptions = SUIKEI_MODE_IDS.map((modeId) => optionChip(
      modeId, t.map.suikeiModes[modeId], suikeiMode === modeId,
      () => {
        setSuikeiMode(modeId);
        if (modeId === "tempSst" && wdistMode === "temperature") setWdistOn(false);
      },
    ));
  } else if (expandedDef?.key === "model") {
    const modelLabel = MODELS.find((item) => item.id === modelId)?.label ?? modelId;
    // 意味が重複する面塗り同士は読み取れないため、モデル降水量を
    // 選んだら降水系レイヤーを、モデル2m気温を選んだら気温分布を
    // 自動でオフにする（雲量×ひまわり等、比較価値のある組は残す）。
    const selectModelVar = (varId) => {
      setModelVar(varId);
      if (varId === "precip") {
        setRadarOn(false);
        setPrecipOn(false);
        setGlobalOn(false);
      }
      if (varId === "temp2m" && wdistMode === "temperature") setWdistOn(false);
      if (ecmwfOn && ECMWF_MODEL_DUPLICATES[ecmwfVar] === varId) setEcmwfOn(false);
    };
    layerOptions = (
      <div className="map-model-options">
        <div className="map-layer-options">
          {MODEL_FIELD_IDS.map((varId) => optionChip(
            varId, t.map.modelVars[varId], modelVar === varId,
            () => selectModelVar(varId),
          ))}
        </div>
        <div className="map-layer-options">
          {MODELS.map((item) => optionChip(
            item.id, item.label, modelId === item.id,
            () => setModelId(item.id),
          ))}
        </div>
        <div className="map-layer-options">
          {!PERMIT_REVIEW_HOLD && optionChip(
            "interp", t.map.modelInterp, modelInterp === "on",
            () => setModelInterp((prev) => (prev === "on" ? "off" : "on")),
          )}
          {optionChip(
            "particles", t.map.modelParticles, particleMode === "on",
            () => setParticleMode((prev) => (prev === "on" ? "off" : "on")),
          )}
          {PARTICLE_DENSITY_IDS.map((densityId) => optionChip(
            densityId, t.map.modelParticleDensities[densityId],
            particleDensity === densityId,
            () => setParticleDensity(densityId),
          ))}
          <span className="map-option-label" style={{ color: tokens.textSecondary }}>
            {t.map.modelNote(modelLabel, MODEL_FIELD_API_COST)}
          </span>
        </div>
      </div>
    );
  } else if (expandedDef?.key === "ecmwf") {
    // 同じ場をモデル場と二重に描く組み合わせはモデル場側を消す。
    // 台風発生確率×気象庁台風は補完関係なので重ね表示を許す。
    const selectEcmwfVar = (varId) => {
      setEcmwfVar(varId);
      if (modelOn && ECMWF_MODEL_DUPLICATES[varId] === modelVar) setModelOn(false);
    };
    layerOptions = (
      <div className="map-model-options">
        <div className="map-layer-options">
          {ECMWF_VAR_IDS.map((varId) => optionChip(
            varId, t.map.ecmwfVars[varId], ecmwfVar === varId,
            () => selectEcmwfVar(varId),
          ))}
        </div>
        <div className="map-layer-options">
          {ecmwfVar === "genesis"
            ? ECMWF_GENESIS_MODEL_IDS.map((model) => optionChip(
              model, t.map.ecmwfGenesisModels[model], ecmwfGenesisModel === model,
              () => setEcmwfGenesisModel(model),
            ))
            : ecmwfVar === "pm25"
              ? (
                <span className="map-option-label" style={{ color: tokens.textSecondary }}>
                  CAMS
                </span>
              )
              : ECMWF_KIND_IDS.map((kind) => optionChip(
                kind, t.map.ecmwfKinds[kind], ecmwfKind === kind,
                () => setEcmwfKind(kind),
              ))}
          <span className="map-option-label" style={{ color: tokens.textSecondary }}>
            {t.map.ecmwfNote}
          </span>
        </div>
      </div>
    );
  }

  // フローティングパネルは詳細専用。詳細があるときだけ出す。
  const hasDetail = Boolean(tapWeather || (warningOn && tapInfo) || (amedasOn && amedasSelected) || typhoonOn || warningOn);
  const hasTimeBar = timeRows.length > 0;
  // タブバーの連結形状は、時刻バーか詳細パネルが実際に表示されている
  // ときだけ。どちらも無い（レイヤー未選択など）時は通常のピルに戻す。
  // 横画面では詳細パネル表示中、タブバーと時刻バーの幅もパネルに
  // 合わせるため、詳細の有無も一緒に知らせる。
  useEffect(() => {
    onAttachedChange?.({ attached: hasDetail || hasTimeBar, detail: hasDetail });
  }, [hasDetail, hasTimeBar, onAttachedChange]);

  // 共有画像・GIFのフッターに入れる凡例・出典行。
  const shareLegendLines = [
    layerDefs.filter((def) => def.on).map((def) => def.label).join(" / ") || t.map.off,
    [
      t.map.attribution,
      globalOn ? "RainViewer" : null,
      ecmwfOn && ecmwfVar === "pm25"
        ? t.map.ecmwfCamsCredit(new Date().getFullYear())
        : null,
    ].filter(Boolean).join(" / "),
  ];

  return (
    <section
      className={`map-page${hasDetail ? " has-detail" : ""}`}
      style={{
        "--map-top-h": `${chromeHeights.top}px`,
        "--map-time-h": `${chromeHeights.time}px`,
      }}
    >
      <div ref={containerRef} className="map-canvas" />
      <canvas ref={particleCanvasRef} className="map-particles" aria-hidden="true" />
      {/* 表示レイヤー選択: 地図上部の横スクロールチップ行に常時表示 */}
      <div
        ref={layerBarRef}
        className="map-layer-bar"
        data-map-occluder="top"
        style={overlayStyle}
      >
        <div className="map-tool-row">
          <span className="map-tool-spacer" />
          {location && (
            <button
              type="button"
              className="map-tool-button"
              aria-label={t.map.returnToPlace}
              title={t.map.returnToPlace}
              style={{ color: tokens.text, borderColor: tokens.cardBorder }}
              onClick={returnToPlace}
            >
              ◎
            </button>
          )}
          <button
            type="button"
            className="map-tool-button"
            aria-label={t.map.share}
            title={t.map.share}
            aria-expanded={shareOpen}
            style={{ color: tokens.text, borderColor: tokens.cardBorder }}
            onClick={() => { setShareOpen((prev) => !prev); setShareState("idle"); }}
          >
            ⤴
          </button>
        </div>
        {shareOpen && (
          <div className="map-share-row">
            <label style={{ color: tokens.text }}>
              <input
                type="checkbox"
                checked={shareExcludeMarker}
                onChange={(event) => setShareExcludeMarker(event.target.checked)}
              />
              {t.map.shareExcludeMarker}
            </label>
            <span style={{ color: tokens.textSecondary }}>{t.map.shareNote}</span>
            <button
              type="button"
              className="map-retry-button"
              disabled={shareState === "working"}
              style={{ color: tokens.text, borderColor: tokens.cardBorder }}
              onClick={() => shareMapImage(shareLegendLines)}
            >
              {shareState === "working" && !shareProgress ? t.weather.loading : t.map.shareSave}
            </button>
            <button
              type="button"
              className="map-retry-button"
              disabled={shareState === "working" || (shareState !== "ready" && (!radarOn || frames.length < 2))}
              style={{ color: tokens.text, borderColor: tokens.cardBorder }}
              onClick={() => (shareState === "ready" ? shareReadyGif() : shareMapGif(shareLegendLines))}
            >
              {shareProgress
                ? t.map.shareGifProgress(shareProgress.done, shareProgress.total)
                : shareState === "ready"
                  ? t.map.shareGifReady(readyGifMb ?? "?")
                  : t.map.shareGif}
            </button>
            {shareState === "failed" && (
              <span role="alert" style={{ color: tokens.textSecondary }}>
                {t.map.shareFailed}{shareError ? `（${shareError}）` : ""}
              </span>
            )}
          </div>
        )}
        <div className="map-layer-chips" role="group" aria-label={t.map.layerOptions}>
          {layerDefs.map((def) => (
            <span
              key={def.key}
              className={`map-layer-chip${def.on ? " is-on" : ""}`}
              style={{
                borderColor: tokens.cardBorder,
                background: def.on ? tokens.cardBackground : "transparent",
              }}
            >
              <button
                type="button"
                className="map-layer-chip-main"
                aria-pressed={def.on}
                style={{
                  color: def.on ? tokens.text : tokens.textSecondary,
                  fontWeight: def.on ? 600 : 400,
                }}
                onClick={() => toggleLayer(def)}
              >
                {def.label}
              </button>
              {def.hasOptions && def.on && (
                <button
                  type="button"
                  className="map-layer-chip-expand"
                  aria-expanded={expandedLayer === def.key}
                  aria-label={`${def.label} ${t.map.layerOptions}`}
                  style={{ color: tokens.textSecondary }}
                  onClick={() => setExpandedLayer((prev) => (prev === def.key ? null : def.key))}
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" style={{ transform: expandedLayer === def.key ? "rotate(180deg)" : "none" }}>
                    <path d="m5 9 7 7 7-7" />
                  </svg>
                </button>
              )}
            </span>
          ))}
        </div>
        {layerOptions && (expandedDef?.key === "model" || expandedDef?.key === "ecmwf"
          ? layerOptions
          : <div className="map-layer-options">{layerOptions}</div>)}
      </div>
      {hudItems.length > 0 && (
        <div className="map-overlay">
          <div className="map-hud" style={overlayStyle}>{hudItems}</div>
        </div>
      )}
      {mapFailed && (
        <div className="map-failed" role="alert">
          <p>{t.map.failed}</p>
          <button
            type="button"
            className="primary-button"
            onClick={() => {
              mapRef.current?.remove();
              mapRef.current = null;
              radarRef.current = null;
              setMapFailed(false);
              setMapAttempt((value) => value + 1);
            }}
          >
            {t.retry}
          </button>
        </div>
      )}
      {scale && (
        <div className="map-scale" aria-hidden="true" style={{ color: tokens.textSecondary }}>
          <span className="map-scale-bar" style={{ width: `${Math.round(scale.widthPx)}px`, borderColor: tokens.textSecondary }} />
          <span>{scale.label}</span>
        </div>
      )}
      <div className="map-attribution" style={{ color: tokens.textTertiary }}>
        {t.map.attribution}
      </div>
      {/* 詳細専用フローティングパネル。詳細があるときだけ出す */}
      {hasDetail && (
        <div
          ref={panelRef}
          className="map-panel"
          data-map-occluder=""
          style={{
            maxHeight: sheetHeight ? `${sheetHeight}px` : "48dvh",
            transition: sheetDragging ? "none" : "max-height 300ms var(--ease-drawer)",
            background: surface.background,
            backdropFilter: surface.backdropFilter,
            WebkitBackdropFilter: surface.backdropFilter,
            boxShadow: `inset 0 0 0 0.75px ${tokens.rimLight}, inset 0 1px 0 ${tokens.rimHighlight}`,
            // タブバー・時刻バーと連結する時の継ぎ目処理（styles.css）で使う縁の色。
            "--mqw-rim": tokens.rimLight,
            "--mqw-rim-hi": tokens.rimHighlight,
            "--mqw-ink": tokens.ink,
          }}
        >
          <div
            className="map-sheet-handle"
            role="separator"
            aria-label="sheet"
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture?.(event.pointerId);
              setSheetDragging(true);
              sheetDragRef.current = {
                startY: event.clientY,
                startHeight: sheetHeight ?? event.currentTarget.parentElement.getBoundingClientRect().height,
                lastY: event.clientY,
                lastT: performance.now(),
                velocity: 0,
              };
            }}
            onPointerMove={(event) => {
              const drag = sheetDragRef.current;
              if (!drag) return;
              const now = performance.now();
              if (now > drag.lastT) {
                // 高さ方向の速度(px/ms)。上へ弾くほど正。
                drag.velocity = (drag.lastY - event.clientY) / (now - drag.lastT);
                drag.lastY = event.clientY;
                drag.lastT = now;
              }
              const next = drag.startHeight + (drag.startY - event.clientY);
              setSheetHeight(Math.max(120, Math.min(window.innerHeight * 0.7, next)));
            }}
            onPointerUp={() => {
              const drag = sheetDragRef.current;
              if (!drag) return;
              sheetDragRef.current = null;
              setSheetDragging(false);
              setSheetHeight((prev) => {
                if (prev == null) return prev;
                const snaps = [150, window.innerHeight * 0.4, window.innerHeight * 0.65];
                // 弾いたら距離ではなく進行方向のスナップへ送る。
                if (drag.velocity > 0.4) return snaps.find((snap) => snap > prev + 1) ?? snaps[snaps.length - 1];
                if (drag.velocity < -0.4) return [...snaps].reverse().find((snap) => snap < prev - 1) ?? snaps[0];
                return snaps.reduce((best, snap) => (Math.abs(snap - prev) < Math.abs(best - prev) ? snap : best), snaps[0]);
              });
            }}
            onPointerCancel={() => { sheetDragRef.current = null; setSheetDragging(false); }}
          >
            <span />
          </div>
          <div className="map-panel-scroll" ref={panelScrollRef}>
            {tapWeather && (
              <div className="map-tap-card" role="status">
                <button
                  type="button"
                  className="map-tap-close"
                  aria-label={t.home.close}
                  style={{ color: tokens.textSecondary }}
                  onClick={() => { tapTokenRef.current += 1; setTapWeather(null); }}
                >
                  ×
                </button>
                <div className="map-tap-name">
                  <strong>{t.map.tapWeatherTitle}</strong>
                  <span style={{ color: tokens.textSecondary }}>
                    {t.map.tapCoord(
                      Number(tapWeather.latitude).toFixed(2),
                      Number(tapWeather.longitude).toFixed(2),
                    )}
                  </span>
                </div>
                {tapWeather.status === "loading" && (
                  <div style={{ color: tokens.textSecondary }}>{t.weather.loading}</div>
                )}
                {tapWeather.status === "failed" && (
                  <div style={{ color: tokens.textSecondary }}>{t.map.tapWeatherUnconfirmed}</div>
                )}
                {tapWeather.status === "ok" && (
                  <>
                    <div className="map-tap-weather-main">
                      <WeatherIcon code={tapWeather.weatherCode} isDay={tapWeather.isDay === 1} size={34} />
                      <strong>{tapWeather.temperature != null ? `${Math.round(tapWeather.temperature)}°` : "—"}</strong>
                      <span>{weatherCodeLabel(tapWeather.weatherCode, settings.locale)}</span>
                      <span style={{ color: tokens.textSecondary }}>
                        {t.weather.feelsLike} {tapWeather.apparentTemperature != null ? `${Math.round(tapWeather.apparentTemperature)}°` : "—"}
                        {" · "}{t.weather.wind} {tapWeather.windSpeed != null ? `${tapWeather.windSpeed.toFixed(1)} m/s` : "—"}
                        {" · "}{t.weather.humidity} {tapWeather.humidity != null ? `${Math.round(tapWeather.humidity)}%` : "—"}
                      </span>
                    </div>
                    <div style={{ color: tokens.textSecondary }}>
                      {tapWeather.outlook.kind === "starts"
                        ? t.tiles.rainStarts(tapWeather.outlook.hours)
                        : tapWeather.outlook.kind === "stops"
                          ? t.tiles.rainStops(tapWeather.outlook.hours)
                          : tapWeather.outlook.kind === "continues"
                            ? t.tiles.rainContinues
                            : t.tiles.rainNone}
                      {tapWeather.stale ? ` · ${t.map.staleData}` : ""}
                    </div>
                    <div className="map-tap-hours">
                      {tapWeather.nextHours.map((hour) => (
                        <span key={hour.time}>
                          {new Date(hour.time).toLocaleTimeString(settings.locale === "ja" ? "ja-JP" : "en-GB", { hour: "2-digit", minute: "2-digit" })}
                          {" "}{hour.temperature != null ? `${Math.round(hour.temperature)}°` : "—"}
                          {hour.precipitation != null && hour.precipitation >= 0.1 ? ` ${hour.precipitation.toFixed(1)}mm` : ""}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
            {warningOn && tapInfo && (
              <div className="map-tap-card" role="status">
                <button
                  type="button"
                  className="map-tap-close"
                  aria-label={t.home.close}
                  style={{ color: tokens.textSecondary }}
                  onClick={() => { tapTokenRef.current += 1; setTapInfo(null); }}
                >
                  ×
                </button>
                {tapInfo.status === "loading" ? (
                  <span style={{ color: tokens.textSecondary }}>{t.weather.loading}</span>
                ) : (
                  <>
                    <div className="map-tap-name">
                      <strong>{settings.locale === "en" ? tapInfo.nameEn ?? tapInfo.nameJa : tapInfo.nameJa}</strong>
                      <span style={{ color: tokens.textSecondary }}>
                        {settings.locale === "en" ? tapInfo.prefEn : tapInfo.prefJa}
                      </span>
                    </div>
                    {tapInfo.kinds == null ? (
                      <div style={{ color: tokens.textSecondary }}>{t.map.tapUnconfirmed}</div>
                    ) : tapInfo.kinds.length === 0 ? (
                      <div style={{ color: tokens.textSecondary }}>{t.map.tapNoWarning}</div>
                    ) : (
                      <div className="map-tap-kinds">
                        {tapInfo.kinds.map((kind) => (
                          <span
                            key={kind.code}
                            className="map-tap-kind"
                            style={{
                              background: WARNING_LEVEL_COLOR[kind.level],
                              color: WARNING_LEVEL_TEXT[kind.level],
                            }}
                          >
                            {settings.locale === "en" ? kind.en : kind.ja}
                          </span>
                        ))}
                      </div>
                    )}
                    {tapInfo.risk && (
                      <div className="map-tap-risk" style={{ color: tokens.textSecondary }}>
                        {t.map.risk}（{t.map.riskElements[tapInfo.risk.element]}）:{" "}
                        {tapInfo.risk.failed
                          ? t.map.layerUnconfirmed
                          : tapInfo.risk.levelId
                            ? t.map.riskLegendLevels[tapInfo.risk.levelId]
                            : t.map.riskNone}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
            {amedasOn && amedasSelected && (
              <div style={{ marginBottom: 14, color: tokens.text }}>
                <AmedasDetailPanel
                  t={t}
                  locale={settings.locale}
                  settings={settings}
                  colors={{ text: tokens.text, ink: tokens.ink }}
                  station={amedasSelected}
                  entry={amedasDetailEntry}
                  timeMs={amedasShownMs}
                  latestMs={amedasLatestMs}
                  onClose={() => {
                    amedasSelectedRef.current = null;
                    setAmedasSelected(null);
                  }}
                />
              </div>
            )}
            {(typhoonOn || warningOn) && (
              <div className="map-legend" style={{ color: tokens.textSecondary }}>
                {typhoonOn && (
                  <div style={{ marginTop: 4 }}>
                    <TyphoonPanel
                      t={t}
                      locale={settings.locale}
                      colors={{ text: tokens.text, ink: tokens.ink }}
                      typhoons={typhoons}
                      state={typhoonState === "idle" ? "loading" : typhoonState}
                      selectedId={selectedTyphoonId}
                      onSelect={selectTyphoon}
                    />
                  </div>
                )}
                {warningOn && (
                  <div style={{ marginTop: 4 }}>
                    <WarningPanel
                      t={t}
                      locale={settings.locale}
                      colors={{ text: tokens.text, ink: tokens.ink }}
                      areas={warningAreasList}
                      state={warningState === "idle" ? "loading" : warningState}
                      stale={warningStale}
                      selectedCode={selectedWarningCode}
                      onSelect={selectWarningArea}
                    />
                  </div>
                )}
              </div>
            )}
            <div className="map-panel-attribution" style={{ color: tokens.textTertiary }}>
              {t.map.attribution}
            </div>
          </div>
        </div>
      )}
      {/* 時刻バー: タブバーのすぐ上に独立した細いバーとして表示。
          フローティングパネルには入れない。時刻を操作できるレイヤーが
          全部オフの時はバー自体を出さない（パネルはタブバーに直接連結）。 */}
      {hasTimeBar && (
      <div
        ref={timeBarRef}
        className={`map-time-bar${hasDetail ? " has-panel" : ""}`}
        data-map-occluder="bottom"
        style={{
          background: surface.background,
          backdropFilter: surface.backdropFilter,
          WebkitBackdropFilter: surface.backdropFilter,
          boxShadow: `inset 0 0 0 0.75px ${tokens.rimLight}, inset 0 1px 0 ${tokens.rimHighlight}`,
          "--mqw-rim": tokens.rimLight,
          "--mqw-rim-hi": tokens.rimHighlight,
          "--mqw-ink": tokens.ink,
        }}
      >
        {timeRows}
      </div>
      )}
    </section>
  );
}
