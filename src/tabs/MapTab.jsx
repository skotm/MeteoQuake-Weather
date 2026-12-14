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

export default function MapTab({ t, settings, locationActions }) {
  const { tokens } = useContext(ThemeContext);
  const surface = useGlassSurface({ blur: 16 });
  const containerRef = useRef(null);
  const mapRef = useRef(null);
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
      if (map.getLayer("radar")) map.removeLayer("radar");
      if (map.getSource("radar")) map.removeSource("radar");
      if (!radarOn || frameIndex == null || !frames[frameIndex]) return;
      map.addSource("radar", {
        type: "raster",
        tiles: [tileUrl(frames[frameIndex])],
        tileSize: 256,
        attribution: "気象庁",
      });
      map.addLayer({
        id: "radar",
        type: "raster",
        source: "radar",
        paint: { "raster-opacity": 0.72 },
      });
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
