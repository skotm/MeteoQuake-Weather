import { useContext, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { ThemeContext } from "../ui/theme.js";
import { useGlassSurface } from "../ui/glass.jsx";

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

export default function MapTab({ t, settings, locationActions }) {
  const { tokens } = useContext(ThemeContext);
  const surface = useGlassSurface({ blur: 16 });
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const radarRef = useRef(null);
  const [frames, setFrames] = useState([]);
  const [frameIndex, setFrameIndex] = useState(null);
  const [radarOn, setRadarOn] = useState(true);
  const [failed, setFailed] = useState(false);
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
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: {
        version: 8,
        sources: {
          gsi: {
            type: "raster",
            tiles: ["https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"],
            tileSize: 256,
            attribution: "国土地理院",
          },
        },
        layers: [{ id: "gsi", type: "raster", source: "gsi" }],
      },
      center: location ? [location.longitude, location.latitude] : [138.25, 37.5],
      zoom: location ? 8 : 5,
      attributionControl: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    mapRef.current = map;
    let marker = null;
    if (location) {
      marker = new maplibregl.Marker({ color: "#3b82f6" })
        .setLngLat([location.longitude, location.latitude])
        .addTo(map);
    }
    return () => {
      marker?.remove();
      map.remove();
      mapRef.current = null;
    };
    // 地点変更での作り直しはしない（中心移動は下の effect）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !location) return;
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

  const frame = frameIndex != null ? frames[frameIndex] : null;

  return (
    <section className="map-page">
      <div ref={containerRef} className="map-canvas" />
      <div
        className="map-panel"
        style={{
          background: surface.background,
          backdropFilter: surface.backdropFilter,
          WebkitBackdropFilter: surface.backdropFilter,
          boxShadow: `inset 0 0 0 0.75px ${tokens.rimLight}, inset 0 1px 0 ${tokens.rimHighlight}`,
        }}
      >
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
        <div className="map-attribution" style={{ color: tokens.textTertiary }}>
          {t.map.attribution}
        </div>
      </div>
    </section>
  );
}
