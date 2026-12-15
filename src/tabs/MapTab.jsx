import { useContext, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { Protocol } from "pmtiles";

const pmtilesProtocol = new Protocol();
maplibregl.addProtocol("pmtiles", pmtilesProtocol.tile);
import "maplibre-gl/dist/maplibre-gl.css";
import { ThemeContext } from "../ui/theme.js";
import { useGlassSurface } from "../ui/glass.jsx";
import { fetchWarningAreaLevels, WARNING_LEVEL_COLOR, AMEDAS_ELEMENT_DEFS, amedasPick, windArrowRotation } from "../data/jma.js";

// MapLibre はこのタブを開くまで読み込まない（要件書§7）。
// レイヤーは表示中だけ source/layer を持ち、消したら外す。
const NOWCAST_INDEX = {
  observed: "https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N1.json",
  forecast: "https://www.jma.go.jp/bosai/jmatile/data/nowc/targetTimes_N2.json",
};

function tileUrl(frame) {
  return `https://www.jma.go.jp/bosai/jmatile/data/nowc/${frame.basetime}/none/${frame.validtime}/surf/hrpns/{z}/{x}/{y}.png`;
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
const RISK_INDEX = "https://www.jma.go.jp/bosai/jmatile/data/risk/targetTimes.json";
const RISK_ELEMENTS = ["land", "inund", "flood"];

async function fetchRiskTileUrl(element) {
  const response = await fetch(RISK_INDEX);
  if (!response.ok) throw new Error(`risk ${response.status}`);
  const times = await response.json();
  const latest = times.find((item) => item.elements?.includes(element)) ?? times[0];
  if (!latest) throw new Error("risk empty");
  return {
    url: `https://www.jma.go.jp/bosai/jmatile/data/risk/${latest.basetime}/${latest.member}/${latest.validtime}/surf/${element}/{z}/{x}/{y}.png`,
    validtime: latest.validtime,
  };
}

// ---- 台風 ----
const TYPHOON_BASE = "https://www.jma.go.jp/bosai/typhoon/data";

function parseCoord(coord) {
  if (!coord) return null;
  if (Array.isArray(coord) && coord.length >= 2) {
    const lat = Number(coord[0]);
    const lon = Number(coord[1]);
    return Number.isFinite(lat) && Number.isFinite(lon) ? [lon, lat] : null;
  }
  const match = String(coord).match(/([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/);
  return match ? [parseFloat(match[2]), parseFloat(match[1])] : null;
}

function radiusKm(value) {
  if (value == null) return null;
  if (typeof value === "number") return value / 1000;
  if (Array.isArray(value)) return radiusKm(value[0]);
  if (typeof value === "object") {
    if (typeof value.km === "number") return value.km;
    if (typeof value.radius === "number") return value.radius / 1000;
    if (typeof value.base === "number") return value.base / 1000;
    if (Array.isArray(value.base)) return radiusKm(value.base[0]);
  }
  return null;
}

function circlePolygon([lon, lat], km) {
  const points = [];
  const dLat = km / 111.32;
  const dLon = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= 48; i += 1) {
    const angle = (i / 48) * Math.PI * 2;
    points.push([lon + dLon * Math.cos(angle), lat + dLat * Math.sin(angle)]);
  }
  return points;
}

async function fetchTyphoons() {
  const response = await fetch(`${TYPHOON_BASE}/targetTc.json`);
  if (!response.ok) throw new Error(`typhoon ${response.status}`);
  const targets = await response.json();
  if (!Array.isArray(targets) || targets.length === 0) return { features: [], names: [] };
  const features = [];
  const names = [];
  await Promise.all(targets.map(async (tc) => {
    const id = tc.tropicalCyclone;
    const [forecast, specifications] = await Promise.all([
      fetch(`${TYPHOON_BASE}/${id}/forecast.json`).then((r) => (r.ok ? r.json() : [])),
      fetch(`${TYPHOON_BASE}/${id}/specifications.json`).then((r) => (r.ok ? r.json() : [])),
    ]);
    const title = forecast.find((item) => item.part === "title")
      ?? specifications.find((item) => item.part === "title") ?? tc;
    const name = title.name?.jp || title.name?.en || "";
    const no = String(title.typhoonNumber || tc.typhoonNumber || "").slice(-2).replace(/^0/, "");
    names.push(no ? `No.${no}${name ? ` ${name}` : ""}` : name);
    const points = forecast.filter((item) => item && item.advancedHours !== undefined && item.center);
    const current = points.find((item) => item.advancedHours === 0) ?? points[0];
    if (!current) return;
    const center = parseCoord(current.center);
    if (!center) return;
    features.push({ type: "Feature", properties: { kind: "center" }, geometry: { type: "Point", coordinates: center } });
    const past = [...(current.track?.preTyphoon ?? []), ...(current.track?.typhoon ?? [])]
      .map(parseCoord).filter(Boolean);
    if (past.length >= 2) {
      features.push({ type: "Feature", properties: { kind: "past" }, geometry: { type: "LineString", coordinates: past } });
    }
    const track = points.map((item) => parseCoord(item.center)).filter(Boolean);
    if (track.length >= 2) {
      features.push({ type: "Feature", properties: { kind: "track" }, geometry: { type: "LineString", coordinates: track } });
    }
    for (const item of points) {
      if (!item.advancedHours) continue;
      const pos = parseCoord(item.center);
      const km = radiusKm(item.probabilityCircle?.radius ?? item.probabilityCircle
        ?? item.probabilityCircleRadius ?? item.circle?.radius ?? item.circle);
      if (pos && km) {
        features.push({
          type: "Feature",
          properties: { kind: "circle" },
          geometry: { type: "Polygon", coordinates: [circlePolygon(pos, km)] },
        });
        features.push({ type: "Feature", properties: { kind: "point" }, geometry: { type: "Point", coordinates: pos } });
      }
    }
    const stormKm = radiusKm(current.stormWarningArea?.arc?.[0]?.[1]);
    if (stormKm) {
      features.push({
        type: "Feature",
        properties: { kind: "storm" },
        geometry: { type: "Polygon", coordinates: [circlePolygon(center, stormKm)] },
      });
    }
  }));
  return { features, names };
}

// ---- ひまわり（気象衛星） ----
// フルディスク（fd）は10分刻み。タイルは JPEG（不透明）で z3〜z5 のみ
// 実在を確認済み（z2以下・z6以上は404）。maxzoom 超は拡大表示になる。
const HIMAWARI_INDEX = "https://www.jma.go.jp/bosai/himawari/data/satimg/targetTimes_fd.json";
const HIMAWARI_TYPES = {
  infrared: { band: "B13", kind: "TBB" },
  truecolor: { band: "REP", kind: "ETC" },
};

async function fetchHimawariTileUrl(type) {
  const response = await fetch(HIMAWARI_INDEX);
  if (!response.ok) throw new Error(`himawari ${response.status}`);
  const times = await response.json();
  const latest = Array.isArray(times) ? times[times.length - 1] : null;
  if (!latest?.basetime || !latest?.validtime) throw new Error("himawari empty");
  const { band, kind } = HIMAWARI_TYPES[type];
  return {
    url: `https://www.jma.go.jp/bosai/himawari/data/satimg/${latest.basetime}/fd/${latest.validtime}/${band}/${kind}/{z}/{x}/{y}.jpg`,
    validtime: latest.validtime,
  };
}

// ---- アメダス ----
const AMEDAS_ELEMENTS = Object.keys(AMEDAS_ELEMENT_DEFS);

async function fetchAmedas() {
  const [table, latestText] = await Promise.all([
    fetch("https://www.jma.go.jp/bosai/amedas/const/amedastable.json").then((r) => {
      if (!r.ok) throw new Error(`amedas table ${r.status}`);
      return r.json();
    }),
    fetch("https://www.jma.go.jp/bosai/amedas/data/latest_time.txt").then((r) => {
      if (!r.ok) throw new Error(`amedas time ${r.status}`);
      return r.text();
    }),
  ]);
  const stamp = latestText.trim().replace(/[-:T]/g, "").slice(0, 14).padEnd(14, "0");
  const response = await fetch(`https://www.jma.go.jp/bosai/amedas/data/map/${stamp}.json`);
  if (!response.ok) throw new Error(`amedas map ${response.status}`);
  const data = await response.json();
  const features = [];
  for (const [id, obs] of Object.entries(data)) {
    const station = table[id];
    if (!station?.lat || !station?.lon) continue;
    const lat = station.lat[0] + station.lat[1] / 60;
    const lon = station.lon[0] + station.lon[1] / 60;
    const value = (key) => amedasPick(obs, key);
    features.push({
      type: "Feature",
      properties: {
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
  return { features, time: latestText.trim() };
}

// ---- 降水短時間予報（rasrf） ----
async function fetchShortForecastFrames() {
  const response = await fetch("https://www.jma.go.jp/bosai/jmatile/data/rasrf/targetTimes.json");
  if (!response.ok) throw new Error(`rasrf ${response.status}`);
  const times = await response.json();
  return times
    .filter((item) => item.elements?.includes("rasrf"))
    .sort((a, b) => a.validtime.localeCompare(b.validtime))
    .map((item) => ({
      validtime: item.validtime,
      url: `https://www.jma.go.jp/bosai/jmatile/data/rasrf/${item.basetime}/${item.member}/${item.validtime}/surf/rasrf/{z}/{x}/{y}.png`,
    }));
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

export default function MapTab({ t, settings, locationActions, visible = true }) {
  const { tokens, mode } = useContext(ThemeContext);
  const surface = useGlassSurface({ blur: 16 });
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const radarRef = useRef(null);
  const markerRef = useRef(null);
  const [frames, setFrames] = useState([]);
  const [frameIndex, setFrameIndex] = useState(null);
  const [radarOn, setRadarOn] = useState(true);
  const [riskOn, setRiskOn] = useState(false);
  const [riskElement, setRiskElement] = useState("land");
  const [riskState, setRiskState] = useState("idle");
  const [typhoonOn, setTyphoonOn] = useState(false);
  const [typhoonState, setTyphoonState] = useState("idle");
  const [typhoonNames, setTyphoonNames] = useState([]);
  const [himawariOn, setHimawariOn] = useState(false);
  const [himawariType, setHimawariType] = useState("infrared");
  const [himawariState, setHimawariState] = useState("idle");
  const [himawariTime, setHimawariTime] = useState("");
  const [amedasOn, setAmedasOn] = useState(false);
  const [amedasElement, setAmedasElement] = useState("temp");
  const [amedasState, setAmedasState] = useState("idle");
  const [amedasTime, setAmedasTime] = useState("");
  const [failed, setFailed] = useState(false);
  const [warningOn, setWarningOn] = useState(false);
  const [warningState, setWarningState] = useState("idle");
  const [shortOn, setShortOn] = useState(false);
  const [shortFrames, setShortFrames] = useState([]);
  const [shortIndex, setShortIndex] = useState(0);
  const [shortState, setShortState] = useState("idle");
  const [globalOn, setGlobalOn] = useState(false);
  const [globalState, setGlobalState] = useState("idle");
  const [sheetHeight, setSheetHeight] = useState(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [mapAttempt, setMapAttempt] = useState(0);
  const sheetDragRef = useRef(null);
  const location =
    locationActions.locations.find((item) => item.id === locationActions.selectedId) ??
    locationActions.locations[0] ??
    null;

  useEffect(() => {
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
  }, []);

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
        center: location ? [location.longitude, location.latitude] : [138.25, 37.5],
        zoom: location ? 8 : 5,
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
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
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
      if (!map.getLayer("sea")) return;
      const dark = mode === "dark";
      map.setPaintProperty("sea", "background-color", settings?.seaColor ?? (dark ? "#10141a" : "#e8edf1"));
      map.setPaintProperty("world-fill", "fill-color", dark ? "#1d232a" : "#ffffff");
      map.setPaintProperty("pref-fill", "fill-color", dark ? "#1d232a" : "#ffffff");
      map.setPaintProperty("world-line", "line-color", dark ? "#ffffff" : "#a7b4bf");
      map.setPaintProperty("pref-line", "line-color", dark ? "#ffffff" : "#93a5b3");
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
  }, [mode, settings?.seaColor]);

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
      const next = frames[frameIndex + 1];
      radarRef.current.show(tileUrl(frames[frameIndex]), next ? tileUrl(next) : null);
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
    return undefined;
  }, [frames, frameIndex, radarOn]);


  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => removeLayerAndSource(map, "risk", "risk");
    if (!riskOn) {
      if (map.isStyleLoaded()) clear();
      setRiskState("idle");
      return undefined;
    }
    const load = () => {
      fetchRiskTileUrl(riskElement)
        .then(({ url }) => {
          if (!alive) return;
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
          if (map.isStyleLoaded()) apply();
          else map.once("load", apply);
          setRiskState("ok");
        })
        .catch(() => {
          if (alive) setRiskState("failed");
        });
    };
    load();
    const timer = setInterval(load, 10 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [riskOn, riskElement]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const ids = ["typhoon-circle", "typhoon-storm", "typhoon-past", "typhoon-track", "typhoon-point", "typhoon-center"];
    const clear = () => {
      for (const id of ids) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource("typhoon")) map.removeSource("typhoon");
    };
    if (!typhoonOn) {
      if (map.isStyleLoaded()) clear();
      setTyphoonState("idle");
      return undefined;
    }
    const load = () => {
      fetchTyphoons()
        .then(({ features, names }) => {
          if (!alive) return;
          setTyphoonNames(names);
          setTyphoonState(names.length === 0 ? "none" : "ok");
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
          if (map.isStyleLoaded()) apply();
          else map.once("load", apply);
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
  }, [typhoonOn]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => removeLayerAndSource(map, "himawari", "himawari");
    if (!himawariOn) {
      if (map.isStyleLoaded()) clear();
      setHimawariState("idle");
      return undefined;
    }
    const load = () => {
      fetchHimawariTileUrl(himawariType)
        .then(({ url, validtime }) => {
          if (!alive) return;
          setHimawariTime(validtime);
          const apply = () => {
            clear();
            map.addSource("himawari", {
              type: "raster",
              tiles: [url],
              tileSize: 256,
              minzoom: 3,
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
          if (map.isStyleLoaded()) apply();
          else map.once("load", apply);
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
  }, [himawariOn, himawariType]);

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
      if (map.isStyleLoaded()) clear();
      setAmedasState("idle");
      return undefined;
    }
    const def = AMEDAS_ELEMENT_DEFS[amedasElement];
    const colorExpr = ["interpolate", ["linear"], ["get", amedasElement],
      ...def.stops.flatMap(([v, c]) => [v, c])];
    const load = () => {
      fetchAmedas()
        .then(({ features, time }) => {
          if (!alive) return;
          setAmedasTime(time);
          setAmedasState("ok");
          const apply = () => {
            clear();
            map.addSource("amedas", {
              type: "geojson",
              data: {
                type: "FeatureCollection",
                features: features.filter((feature) => feature.properties[amedasElement] != null),
              },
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
                "text-field": ["number-format", ["get", amedasElement], { "min-fraction-digits": def.decimals, "max-fraction-digits": def.decimals }],
                "text-size": 11, "text-offset": [0, 1.1], "text-allow-overlap": true,
              },
              paint: { "text-color": tokens.text, "text-halo-color": "rgba(128,128,128,0.6)", "text-halo-width": 1 },
            });
            if (amedasElement === "wind") {
              map.addLayer({
                id: "amedas-arrow", type: "symbol", source: "amedas",
                filter: [">=", ["get", "rot"], 0],
                layout: {
                  "text-field": "▲", "text-size": 13,
                  "text-rotate": ["get", "rot"], "text-rotation-alignment": "map",
                  "text-allow-overlap": true,
                },
                paint: { "text-color": tokens.text, "text-halo-color": "rgba(128,128,128,0.6)", "text-halo-width": 1 },
              });
            }
          };
          if (map.isStyleLoaded()) apply();
          else map.once("load", apply);
        })
        .catch(() => {
          if (alive) setAmedasState("failed");
        });
    };
    load();
    const timer = setInterval(load, 10 * 60 * 1000);
    const onClick = (event) => {
      const features = map.queryRenderedFeatures(event.point, { layers: ["amedas"] });
      const feature = features[0];
      if (!feature) return;
      const name = settings.locale === "ja" ? feature.properties.nameJa : feature.properties.nameEn;
      const units = Object.fromEntries(Object.entries(AMEDAS_ELEMENT_DEFS).map(([k, d]) => [k, d.unit]));
      new maplibregl.Popup({ closeButton: false })
        .setLngLat(feature.geometry.coordinates)
        .setText(`${name} ${feature.properties[amedasElement]}${units[amedasElement]}`)
        .addTo(map);
    };
    map.on("click", onClick);
    return () => {
      alive = false;
      clearInterval(timer);
      map.off("click", onClick);
    };
  }, [amedasOn, amedasElement, settings.locale]);


  // 警報区域（市区町村の面塗り、feature-state で色分け）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => {
      removeLayerAndSource(map, "warning-areas-line", "warning-areas");
      removeLayerAndSource(map, "warning-areas", "warning-areas");
    };
    if (!warningOn) {
      if (map.isStyleLoaded()) clear();
      setWarningState("idle");
      return undefined;
    }
    const load = () => {
      fetchWarningAreaLevels()
        .then((levels) => {
          if (!alive) return;
          setWarningState("ok");
          const apply = () => {
            if (!map.getSource("warning-areas")) {
              map.addSource("warning-areas", {
                type: "vector",
                url: `pmtiles://${import.meta.env.BASE_URL}map/cities.pmtiles`,
                promoteId: "code",
                attribution: "気象庁",
              });
              map.addLayer({
                id: "warning-areas", type: "fill", source: "warning-areas", "source-layer": "cities",
                paint: {
                  "fill-color": ["match", ["feature-state", "level"], 4, WARNING_LEVEL_COLOR[4], 3, WARNING_LEVEL_COLOR[3], 2, WARNING_LEVEL_COLOR[2], 1, WARNING_LEVEL_COLOR[1], "rgba(0,0,0,0)"],
                  "fill-opacity": ["match", ["feature-state", "level"], 4, 0.6, 3, 0.55, 2, 0.45, 1, 0.35, 0],
                },
              });
              map.addLayer({
                id: "warning-areas-line", type: "line", source: "warning-areas", "source-layer": "cities",
                paint: {
                  "line-color": ["match", ["feature-state", "level"], 4, WARNING_LEVEL_COLOR[4], 3, WARNING_LEVEL_COLOR[3], 2, WARNING_LEVEL_COLOR[2], 1, WARNING_LEVEL_COLOR[1], "rgba(0,0,0,0)"],
                  "line-width": 1,
                  "line-opacity": ["match", ["feature-state", "level"], 4, 0.9, 3, 0.9, 2, 0.9, 1, 0.9, 0],
                },
              });
            }
            map.removeFeatureState({ source: "warning-areas", sourceLayer: "cities" });
            for (const [code, level] of Object.entries(levels)) {
              map.setFeatureState({ source: "warning-areas", sourceLayer: "cities", id: code }, { level });
            }
          };
          if (map.isStyleLoaded()) apply();
          else map.once("load", apply);
        })
        .catch(() => { if (alive) setWarningState("failed"); });
    };
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [warningOn]);

  // 降水短時間予報
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => removeLayerAndSource(map, "short-forecast", "short-forecast");
    if (!shortOn) {
      if (map.isStyleLoaded()) clear();
      setShortState("idle");
      return undefined;
    }
    fetchShortForecastFrames()
      .then((frames) => {
        if (!alive) return;
        setShortFrames(frames);
        setShortIndex(0);
        setShortState(frames.length ? "ok" : "failed");
      })
      .catch(() => { if (alive) setShortState("failed"); });
    return () => { alive = false; };
  }, [shortOn]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !shortOn) return undefined;
    const frame = shortFrames[shortIndex];
    if (!frame) return undefined;
    const apply = () => {
      removeLayerAndSource(map, "short-forecast", "short-forecast");
      map.addSource("short-forecast", {
        type: "raster", tiles: [frame.url], tileSize: 128, maxzoom: 10,
        bounds: RADAR_BOUNDS, attribution: "気象庁",
      });
      map.addLayer({
        id: "short-forecast", type: "raster", source: "short-forecast",
        paint: { "raster-opacity": 0.72, "raster-fade-duration": 0, "raster-resampling": "nearest" },
      });
    };
    if (map.isStyleLoaded()) apply();
    else map.once("load", apply);
    return undefined;
  }, [shortOn, shortFrames, shortIndex]);

  // 全球レーダー（RainViewer）
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    let alive = true;
    const clear = () => removeLayerAndSource(map, "global-radar", "global-radar");
    if (!globalOn) {
      if (map.isStyleLoaded()) clear();
      setGlobalState("idle");
      return undefined;
    }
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
          if (map.isStyleLoaded()) apply();
          else map.once("load", apply);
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
  }, [globalOn]);

  const frame = frameIndex != null ? frames[frameIndex] : null;

  return (
    <section className="map-page">
      <div ref={containerRef} className="map-canvas" />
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
      <div
        className="map-panel"
        style={{
          maxHeight: sheetHeight ? `${sheetHeight}px` : "62dvh",
          background: surface.background,
          backdropFilter: surface.backdropFilter,
          WebkitBackdropFilter: surface.backdropFilter,
          boxShadow: `inset 0 0 0 0.75px ${tokens.rimLight}, inset 0 1px 0 ${tokens.rimHighlight}`,
        }}
      >
        <div
          className="map-sheet-handle"
          role="separator"
          aria-label="sheet"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture?.(event.pointerId);
            sheetDragRef.current = { startY: event.clientY, startHeight: sheetHeight ?? event.currentTarget.parentElement.getBoundingClientRect().height };
          }}
          onPointerMove={(event) => {
            if (!sheetDragRef.current) return;
            const next = sheetDragRef.current.startHeight + (sheetDragRef.current.startY - event.clientY);
            setSheetHeight(Math.max(120, Math.min(window.innerHeight * 0.85, next)));
          }}
          onPointerUp={() => {
            if (!sheetDragRef.current) return;
            sheetDragRef.current = null;
            setSheetHeight((prev) => {
              if (prev == null) return prev;
              const snaps = [150, window.innerHeight * 0.45, window.innerHeight * 0.8];
              return snaps.reduce((best, snap) => (Math.abs(snap - prev) < Math.abs(best - prev) ? snap : best), snaps[0]);
            });
          }}
          onPointerCancel={() => { sheetDragRef.current = null; }}
        >
          <span />
        </div>
        <div className="map-panel-head">
          <strong>{t.map.radar}</strong>
          <span style={{ color: tokens.textSecondary }}>
            {failed && frames.length === 0
              ? t.map.unconfirmed
              : frame
                ? `${frameTimeLabel(frame, settings.locale)} · ${frame.kind === "forecast" ? t.map.forecast : t.map.observed}`
                : t.weather.loading}
          </span>
          <button
            type="button"
            className="map-toggle"
            style={{ color: radarOn ? tokens.text : tokens.textSecondary, borderColor: tokens.cardBorder }}
            onClick={() => setRadarOn((prev) => !prev)}
          >
            {radarOn ? t.map.radar : t.map.off}
          </button>
        </div>
        {frames.length > 0 && (
          <input
            type="range"
            min={0}
            max={frames.length - 1}
            step={1}
            value={frameIndex ?? 0}
            onChange={(event) => setFrameIndex(Number(event.target.value))}
            aria-label={t.map.radar}
          />
        )}
        <div className="map-layers">
          {[
            ["risk", t.map.risk, riskOn, setRiskOn],
            ["typhoon", t.map.typhoon, typhoonOn, setTyphoonOn],
            ["amedas", t.map.amedas, amedasOn, setAmedasOn],
            ["himawari", t.map.himawari, himawariOn, setHimawariOn],
            ["warning", t.map.warningFill, warningOn, setWarningOn],
            ["short", t.map.shortForecast, shortOn, setShortOn],
            ["global", t.map.globalRadar, globalOn, setGlobalOn],
          ].map(([key, label, on, setOn]) => (
            <button
              key={key}
              type="button"
              className="map-toggle"
              aria-pressed={on}
              style={{
                color: on ? tokens.text : tokens.textSecondary,
                borderColor: tokens.cardBorder,
                background: on ? tokens.cardBackground : "transparent",
                fontWeight: on ? 600 : 400,
              }}
              onClick={() => { if (key === "global" && !on) setRadarOn(false); setOn((prev) => !prev); }}
            >
              {label}
            </button>
          ))}
          {riskOn && RISK_ELEMENTS.map((element) => (
            <button
              key={element}
              type="button"
              className="map-toggle"
              aria-pressed={riskElement === element}
              style={{
                color: riskElement === element ? tokens.text : tokens.textSecondary,
                borderColor: tokens.cardBorder,
                fontWeight: riskElement === element ? 600 : 400,
              }}
              onClick={() => setRiskElement(element)}
            >
              {t.map.riskElements[element]}
            </button>
          ))}
          {himawariOn && Object.keys(HIMAWARI_TYPES).map((type) => (
            <button
              key={type}
              type="button"
              className="map-toggle"
              aria-pressed={himawariType === type}
              style={{
                color: himawariType === type ? tokens.text : tokens.textSecondary,
                borderColor: tokens.cardBorder,
                fontWeight: himawariType === type ? 600 : 400,
              }}
              onClick={() => setHimawariType(type)}
            >
              {t.map.himawariTypes[type]}
            </button>
          ))}
          {amedasOn && AMEDAS_ELEMENTS.map((element) => (
            <button
              key={element}
              type="button"
              className="map-toggle"
              aria-pressed={amedasElement === element}
              style={{
                color: amedasElement === element ? tokens.text : tokens.textSecondary,
                borderColor: tokens.cardBorder,
                fontWeight: amedasElement === element ? 600 : 400,
              }}
              onClick={() => setAmedasElement(element)}
            >
              {t.map.amedasElements[element]}
            </button>
          ))}
        </div>
        {(riskOn || typhoonOn || amedasOn || himawariOn || warningOn || shortOn || globalOn) && (
          <div className="map-legend" style={{ color: tokens.textSecondary }}>
            {riskOn && (
              <div>
                {t.map.risk}: {riskState === "failed" ? t.map.layerUnconfirmed : t.map.riskLegend}
              </div>
            )}
            {typhoonOn && (
              <div>
                {t.map.typhoon}: {typhoonState === "failed"
                  ? t.map.layerUnconfirmed
                  : typhoonState === "none"
                    ? t.map.typhoonNone
                    : typhoonNames.join(" / ") || t.weather.loading}
                {typhoonState === "ok" && ` · ${t.map.typhoonLegend}`}
              </div>
            )}
            {himawariOn && (
              <div>
                {t.map.himawari}: {himawariState === "failed"
                  ? t.map.layerUnconfirmed
                  : himawariTime
                    ? `${frameTimeLabel({ validtime: himawariTime }, settings.locale)} · ${t.map.himawariLegend[himawariType]}`
                    : t.weather.loading}
              </div>
            )}
            {warningOn && (
              <div>{t.map.warningFill}: {warningState === "failed" ? t.map.layerUnconfirmed : t.map.warningFillLegend}</div>
            )}
            {shortOn && (
              <div>
                {t.map.shortForecast}: {shortState === "failed" ? t.map.layerUnconfirmed
                  : shortFrames[shortIndex] ? `${frameTimeLabel(shortFrames[shortIndex], settings.locale)} · ${t.map.shortForecastLegend}` : t.weather.loading}
                {shortFrames.length > 1 && (
                  <input type="range" min={0} max={shortFrames.length - 1} step={1} value={shortIndex}
                    onChange={(event) => setShortIndex(Number(event.target.value))} aria-label={t.map.shortForecast} />
                )}
              </div>
            )}
            {globalOn && (
              <div>
                {t.map.globalRadar}: {globalState === "failed" ? t.map.layerUnconfirmed : t.map.globalRadarLegend}{" "}
                <a href="https://www.rainviewer.com/" target="_blank" rel="noreferrer">RainViewer</a>
              </div>
            )}
            {amedasOn && (
              <div>
                {t.map.amedas}: {amedasState === "failed"
                  ? t.map.layerUnconfirmed
                  : amedasTime
                    ? `${amedasTime.slice(11, 16)} · ${t.map.amedasLegend[amedasElement]}`
                    : t.weather.loading}
              </div>
            )}
          </div>
        )}
        <div className="map-attribution" style={{ color: tokens.textTertiary }}>
          {t.map.attribution}
        </div>
      </div>
    </section>
  );
}
