import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ThemeContext } from "../ui/theme.js";
import { useGlassSurface } from "../ui/glass.jsx";
import { MAX_LOCATIONS, reverseGeocode, searchPlaces } from "../state/locations.js";
import { aqiLabel, fetchAirQuality, fetchHomeWeather, isJapanLocation } from "../data/openMeteo.js";
import { fetchNearestAmedas, fetchTodayRecords, fetchWarnings, WARNING_LEVEL_COLOR, WARNING_LEVEL_TEXT, windDirName } from "../data/jma.js";
import { WeatherIcon } from "../ui/weatherIcon.jsx";
import { weatherCodeLabel } from "../data/weatherCodes.js";
import { startVisiblePolling } from "../data/visiblePolling.js";
import { convertTemp, convertWind, windUnitLabel } from "../data/units.js";
import { clothingAdvice, dryingIndex, dryingLabel, moonPhase, rainCountdown } from "../data/indices.js";
import { bandSkyColor, skyGradient, sunPhase } from "../data/sky.js";

function fmt(value, unit = "", digits = 0) {
  return value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}${unit}`;
}

function usePolled(loader, deps, intervalMs) {
  const [state, setState] = useState({ value: null, failed: false });
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const value = await loader();
        if (alive) setState({ value, failed: false });
      } catch {
        if (alive) setState((prev) => ({ value: prev.value, failed: true }));
      }
    };
    load();
    const stop = startVisiblePolling(load, intervalMs);
    return () => {
      alive = false;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

// ホームのカード面。空グラデーションの上にぼかしを効かせるガラス面で、
// 白文字が読めるよう色味は濃紺に固定する。設定のガラスぼかしOFF時は
// 不透明に、パネル濃さは背景の濃さに反映する(文字は薄めない)。
function HomeGlass({ settings, className = "", style, children }) {
  const surface = useGlassSurface({ blur: 16, tintColor: "#081224" });
  const panelOpacity = settings?.panelOpacity ?? 0.82;
  const alpha = surface.glassOpaque ? Math.max(0.9, panelOpacity) : 0.2 + panelOpacity * 0.45;
  return (
    <div
      className={`home-glass ${className}`}
      style={{
        backdropFilter: surface.backdropFilter,
        WebkitBackdropFilter: surface.backdropFilter,
        background: `rgba(8, 18, 36, ${alpha.toFixed(3)})`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

function Tile({ label, value, sub, settings }) {
  return (
    <HomeGlass settings={settings} className="home-tile">
      <span className="home-tile-label">{label}</span>
      <strong className="home-tile-value">{value}</strong>
      {sub ? <span className="home-tile-sub">{sub}</span> : null}
    </HomeGlass>
  );
}

function WarningBanner({ t, locale, location, settings, onCityResolved }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    async () => (japan ? (await fetchWarnings(location)) ?? false : false),
    [location?.id, location?.latitude, location?.longitude],
    5 * 60 * 1000,
  );
  const resolvedCity = value && value !== false ? value.city : null;
  useEffect(() => {
    // 特定できた市区町村を地点に保存し、次回から再照合・再取得を避ける。
    if (resolvedCity && location && location.cityCode !== resolvedCity.code) {
      onCityResolved?.(location.id, resolvedCity);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedCity?.code, location?.id, location?.cityCode]);
  if (!japan || value === false) return null; // 日本国外・区域不明は出さない
  if (value === null) {
    // 取得中・失敗は明示し、正常に見せない。
    return <p className="home-note">{failed ? t.warnings.unconfirmed : t.warnings.loading}</p>;
  }
  const note = value.city
    ? t.warnings.cityNote(locale === "ja" ? value.city.nameJa : value.city.nameEn)
    : t.warnings.areaNote(locale === "ja" ? value.office.nameJa : value.office.nameEn);
  if (value.warnings.length === 0) {
    return (
      <p className="home-note">
        {t.warnings.none} · {note}
        {value.stale || failed ? ` · ${t.warnings.stale}` : ""}
      </p>
    );
  }
  const maxLevel = Math.max(...value.warnings.map((warning) => warning.level));
  return (
    <HomeGlass
      settings={settings}
      className="home-warning-band"
      style={{ borderLeft: `5px solid ${WARNING_LEVEL_COLOR[maxLevel]}` }}
    >
      <strong className="home-warning-title">{t.warnings.title}</strong>
      <span className="home-warning-note">
        {note}
        {value.stale || failed ? ` · ${t.warnings.stale}` : ""}
      </span>
      <span className="warning-chips">
        {value.warnings.map((warning) => (
          <span
            key={warning.code}
            className="warning-chip"
            style={{ background: WARNING_LEVEL_COLOR[warning.level], color: WARNING_LEVEL_TEXT[warning.level] }}
          >
            {locale === "ja" ? warning.ja : warning.en}
          </span>
        ))}
      </span>
    </HomeGlass>
  );
}

function AmedasCard({ t, locale, location, settings }) {
  const japan = location && isJapanLocation(location);
  const [open, setOpen] = useState(false);
  const { value, failed } = usePolled(
    () => (japan ? fetchNearestAmedas(location) : Promise.resolve(null)),
    [location?.id, location?.latitude, location?.longitude],
    10 * 60 * 1000,
  );
  if (!japan) return null;
  const windText = value
    ? `${windDirName(value.windDirection, locale) ?? ""} ${fmt(convertWind(value.wind, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}`
    : "";
  return (
    <HomeGlass settings={settings} className="home-card">
      <div className="home-card-label">{t.amedas.title}</div>
      {!value ? (
        <p className="home-note" style={{ margin: 0 }}>{failed ? t.amedas.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <div className="home-amedas-summary">
            <span>
              {locale === "ja" ? value.nameJa : value.nameEn}（{t.amedas.distance(value.distanceKm.toFixed(1))}）
            </span>
            <strong>{fmt(convertTemp(value.temp, settings.tempUnit), "°", 1)}</strong>
            <span>
              {t.amedas.precipitation1h} {fmt(value.precipitation1h, " mm", 1)} · {t.amedas.wind} {windText}
            </span>
          </div>
          {open && (
            <div className="home-amedas-grid">
              {value.precipitation10m != null && <span>{t.amedas.precipitation10m} {fmt(value.precipitation10m, " mm", 1)}</span>}
              {value.precipitation24h != null && <span>{t.amedas.precipitation24h} {fmt(value.precipitation24h, " mm", 1)}</span>}
              {value.gust != null && (
                <span>
                  {t.amedas.gust} {windDirName(value.gustDirection, locale) ?? ""}{" "}
                  {fmt(convertWind(value.gust, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}
                </span>
              )}
              {value.humidity != null && <span>{t.amedas.humidity} {fmt(value.humidity, "%")}</span>}
              {value.pressure != null && <span>{t.amedas.pressure} {fmt(value.pressure, " hPa", 1)}</span>}
              {value.sun1h != null && <span>{t.amedas.sun1h} {fmt(value.sun1h, " h", 1)}</span>}
              {value.snow != null && <span>{t.amedas.snow} {fmt(value.snow, " cm")}</span>}
              {value.maxTemp != null && <span>{t.amedas.maxTemp} {fmt(convertTemp(value.maxTemp, settings.tempUnit), "°", 1)}</span>}
              {value.minTemp != null && <span>{t.amedas.minTemp} {fmt(convertTemp(value.minTemp, settings.tempUnit), "°", 1)}</span>}
            </div>
          )}
          <div className="home-card-foot">
            <span>
              {value.time.slice(0, 16).replace("T", " ")} · {locale === "ja" ? "気象庁" : "JMA"}
              {failed ? ` · ${t.warnings.stale}` : ""}
            </span>
            <button type="button" className="home-text-button" onClick={() => setOpen(!open)}>
              {open ? t.home.showLess : t.home.showMore}
            </button>
          </div>
        </>
      )}
    </HomeGlass>
  );
}


function RecordsCard({ t, locale, location, settings }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    () => (japan ? fetchTodayRecords() : Promise.resolve(null)),
    [location?.id],
    30 * 60 * 1000,
  );
  if (!japan) return null;
  const rows = value ? [
    { label: t.records.maxTemp, entry: value.maxTemp, text: fmt(convertTemp(value.maxTemp.value, settings.tempUnit), "°", 1) },
    { label: t.records.minTemp, entry: value.minTemp, text: fmt(convertTemp(value.minTemp.value, settings.tempUnit), "°", 1) },
    { label: t.records.precip24h, entry: value.precip24h, text: fmt(value.precip24h.value, " mm", 1) },
  ] : [];
  return (
    <HomeGlass settings={settings} className="home-card">
      <div className="home-card-label">{t.records.title}</div>
      {!value ? (
        <p className="home-note" style={{ margin: 0 }}>{failed ? t.records.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <ul className="home-records">
            {rows.map(({ label, entry, text }) => (
              <li key={label}>
                <span className="home-records-label">{label}</span>
                <strong>{text}</strong>
                <span className="home-records-place">
                  {entry.pref} {entry.name}
                  {entry.time ? ` · ${entry.time}` : ""}
                  {entry.record ? <span className="home-records-badge">{t.records.recordUpdated}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          {value.flagged.length > 0 && (
            <p className="home-records-flagged">
              {value.flagged.map((entry) => (
                <span key={`${entry.kind}-${entry.name}`} className="home-records-badge">
                  {t.records[entry.kind]} {entry.pref} {entry.name} {t.records.recordUpdated}
                </span>
              ))}
            </p>
          )}
          <div className="home-card-foot">
            <span>
              {value.time ?? ""} · {locale === "ja" ? "気象庁" : "JMA"}
              {failed || value.stale ? ` · ${t.warnings.stale}` : ""}
            </span>
          </div>
        </>
      )}
    </HomeGlass>
  );
}

// "YYYY-MM-DDTHH:MM" の時刻部分を小数時間にする。
function hourOf(time) {
  if (typeof time !== "string" || time.length < 16) return null;
  const hour = Number(time.slice(11, 13));
  const minute = Number(time.slice(14, 16));
  return Number.isFinite(hour) && Number.isFinite(minute) ? hour + minute / 60 : null;
}

// 点列をなめらかな曲線パスにする（Catmull-Rom → ベジェ）。
function smoothPath(points) {
  if (points.length < 2) return "";
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

// 主役の「一日の帯」。0時〜23時の空の色・気温曲線・降水・日の出入りを1本に重ねる。
function DayBand({ t, locale, settings, weather }) {
  const hours = weather.todayHourly ?? [];
  const today = weather.daily?.[0] ?? null;
  const nowHour = hourOf(weather.current?.time);
  const [selected, setSelected] = useState(null);
  const bandRef = useRef(null);
  if (hours.length === 0) return null;

  const W = 720;
  const bandTop = 26;
  const bandBottom = 226;
  const plotLeft = 18;
  const plotWidth = W - plotLeft * 2;
  const xOf = (hour) => plotLeft + (hour / 23) * plotWidth;
  const nowInt = nowHour == null ? null : Math.min(23, Math.floor(nowHour));
  const selectedHour = selected ?? nowInt ?? 12;
  const entry =
    hours.reduce((best, hour) => {
      const h = hourOf(hour.time);
      if (h == null) return best;
      return best == null || Math.abs(h - selectedHour) < Math.abs(hourOf(best.time) - selectedHour) ? hour : best;
    }, null) ?? hours[0];

  const sunriseHour = hourOf(today?.sunrise);
  const sunsetHour = hourOf(today?.sunset);
  const isDayAt = (hour) => {
    if (hour.isDay != null) return hour.isDay;
    const h = hourOf(hour.time);
    if (h == null || sunriseHour == null || sunsetHour == null) return true;
    return h >= sunriseHour && h < sunsetHour;
  };
  const stops = hours
    .map((hour) => {
      const h = hourOf(hour.time);
      if (h == null) return null;
      return {
        offset: Math.min(100, Math.max(0, (xOf(h) / W) * 100)),
        color: bandSkyColor(hour.weatherCode, isDayAt(hour), sunPhase(hour.time, weather.daily)),
      };
    })
    .filter(Boolean);

  const temps = hours.filter((hour) => hour.temperature != null && hourOf(hour.time) != null);
  const tempMin = temps.length ? Math.min(...temps.map((hour) => hour.temperature)) : 0;
  const tempMax = temps.length ? Math.max(...temps.map((hour) => hour.temperature)) : 1;
  const span = Math.max(2, tempMax - tempMin);
  const yOf = (temp) => 196 - ((temp - tempMin) / span) * 124;
  const points = temps.map((hour) => ({ x: xOf(hourOf(hour.time)), y: yOf(hour.temperature), hour }));
  const maxPoint = points.reduce((best, p) => (best == null || p.hour.temperature > best.hour.temperature ? p : best), null);
  const minPoint = points.reduce((best, p) => (best == null || p.hour.temperature < best.hour.temperature ? p : best), null);
  const entryPoint = points.find((p) => p.hour === entry) ?? null;

  const pickFromClientX = (clientX) => {
    const rect = bandRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * W;
    setSelected(Math.min(23, Math.max(0, Math.round(((svgX - plotLeft) / plotWidth) * 23))));
  };
  const onPointerDown = (event) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pickFromClientX(event.clientX);
  };
  const onPointerMove = (event) => {
    if (event.buttons > 0) pickFromClientX(event.clientX);
  };
  const onKeyDown = (event) => {
    if (event.key === "ArrowLeft") setSelected(Math.max(0, selectedHour - 1));
    if (event.key === "ArrowRight") setSelected(Math.min(23, selectedHour + 1));
  };

  const sunMarker = (hour, label, time) => {
    if (hour == null) return null;
    const x = xOf(hour);
    const anchorEnd = x > W - 150;
    return (
      <g key={label}>
        <line x1={x} y1={bandTop} x2={x} y2={bandBottom} stroke="rgba(255,255,255,0.85)" strokeWidth="2" strokeDasharray="5 5" />
        <circle cx={x} cy={bandTop} r="6" fill="#ffd166" stroke="rgba(0,0,0,0.35)" strokeWidth="2" />
        <text
          x={anchorEnd ? x - 10 : x + 10}
          y={bandTop + 24}
          textAnchor={anchorEnd ? "end" : "start"}
          className="home-band-sun-label"
        >
          {label} {time?.slice(11, 16)}
        </text>
      </g>
    );
  };

  return (
    <HomeGlass settings={settings} className="home-card home-band-card">
      <div className="home-card-label">{t.weather.dayBand}</div>
      <div
        className="home-band"
        ref={bandRef}
        role="slider"
        tabIndex={0}
        aria-label={t.weather.dayBand}
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={selectedHour}
        aria-valuetext={`${selectedHour}:00`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
      >
        <div className="home-band-icons" aria-hidden="true">
          {hours
            .filter((hour) => hourOf(hour.time) % 3 === 0)
            .map((hour) => (
              <span
                key={hour.time}
                className="home-band-icon"
                style={{ left: `${(xOf(hourOf(hour.time)) / W) * 100}%` }}
              >
                <WeatherIcon code={hour.weatherCode} isDay={isDayAt(hour)} size={24} alt="" />
              </span>
            ))}
        </div>
        <svg className="home-band-svg" viewBox={`0 0 ${W} 262`} role="img" aria-label={t.weather.dayBand}>
          <defs>
            <linearGradient id="home-band-sky" x1="0" y1="0" x2="1" y2="0">
              {stops.length > 0 && <stop offset="0%" stopColor={stops[0].color} />}
              {stops.map((stop, i) => (
                <stop key={i} offset={`${stop.offset}%`} stopColor={stop.color} />
              ))}
              {stops.length > 0 && <stop offset="100%" stopColor={stops[stops.length - 1].color} />}
            </linearGradient>
          </defs>
          <rect x="0" y={bandTop} width={W} height={bandBottom - bandTop} rx="18" fill="url(#home-band-sky)" />
          {hours.map((hour) => {
            const h = hourOf(hour.time);
            if (h == null) return null;
            const prob = hour.precipitationProbability ?? (hour.precipitation > 0 ? 60 : 0);
            if (!prob) return null;
            const height = Math.max(4, (prob / 100) * 44);
            return (
              <rect
                key={hour.time}
                x={xOf(h) - 9}
                y={bandBottom - height}
                width="18"
                height={height}
                rx="3"
                fill="#a8dcff"
                opacity={0.45 + (prob / 100) * 0.5}
              />
            );
          })}
          {points.length > 1 && (
            <>
              <path d={smoothPath(points)} fill="none" stroke="rgba(0,0,0,0.35)" strokeWidth="7" strokeLinecap="round" />
              <path d={smoothPath(points)} fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" />
            </>
          )}
          {sunMarker(sunriseHour, t.weather.sunrise, today?.sunrise)}
          {sunMarker(sunsetHour, t.weather.sunset, today?.sunset)}
          {maxPoint && (
            <text x={Math.min(W - 24, Math.max(24, maxPoint.x))} y={Math.max(bandTop + 20, maxPoint.y - 14)} textAnchor="middle" className="home-band-temp-label">
              {fmt(convertTemp(maxPoint.hour.temperature, settings.tempUnit), "°")}
            </text>
          )}
          {minPoint && minPoint !== maxPoint && (
            <text x={Math.min(W - 24, Math.max(24, minPoint.x))} y={Math.min(bandBottom - 6, minPoint.y + 28)} textAnchor="middle" className="home-band-temp-label">
              {fmt(convertTemp(minPoint.hour.temperature, settings.tempUnit), "°")}
            </text>
          )}
          {nowHour != null && (
            <g>
              <line x1={xOf(nowHour)} y1={bandTop - 6} x2={xOf(nowHour)} y2={bandBottom} stroke="#fff" strokeWidth="3" />
              <text x={Math.min(W - 24, Math.max(24, xOf(nowHour)))} y={bandTop - 12} textAnchor="middle" className="home-band-now-label">
                {t.weather.now}
              </text>
            </g>
          )}
          <line
            x1={xOf(selectedHour)}
            y1={bandTop}
            x2={xOf(selectedHour)}
            y2={bandBottom}
            stroke="#ffd166"
            strokeWidth="3"
            strokeDasharray="7 6"
          />
          {entryPoint && <circle cx={entryPoint.x} cy={entryPoint.y} r="8" fill="#ffd166" stroke="rgba(0,0,0,0.4)" strokeWidth="2.5" />}
          {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => (
            <text
              key={h}
              x={xOf(h)}
              y={bandBottom + 28}
              textAnchor="middle"
              className="home-band-tick"
            >
              {h}
            </text>
          ))}
        </svg>
      </div>
      <div className="home-band-readout">
        <strong>
          {entry.time.slice(11, 16)}
          {selectedHour === nowInt ? ` · ${t.weather.now}` : ""}
        </strong>
        <WeatherIcon code={entry.weatherCode} isDay={isDayAt(entry)} size={26} alt={weatherCodeLabel(entry.weatherCode, locale)} />
        <span>{weatherCodeLabel(entry.weatherCode, locale)}</span>
        <strong>{fmt(convertTemp(entry.temperature, settings.tempUnit), "°")}</strong>
        <span className="home-precip">
          {t.weather.precipitationProbability} {fmt(entry.precipitationProbability, "%")}
        </span>
        <span>
          {t.weather.wind} {fmt(convertWind(entry.windSpeed, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}
        </span>
      </div>
    </HomeGlass>
  );
}

// 地名検索と現在地登録。シートと初回登録パネルで共用する。
function useLocationRegistration(t, settings, locationActions, onDone) {
  const { locations, select, add } = locationActions;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState("");
  const cacheRef = useRef(new Map());

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setStatus("");
      return;
    }
    const cacheKey = `${settings.locale}:${q.toLowerCase()}`;
    if (cacheRef.current.has(cacheKey)) {
      setResults(cacheRef.current.get(cacheKey));
      setStatus("");
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus(t.home.searching);
      try {
        const found = await searchPlaces(q, settings.locale, controller.signal);
        cacheRef.current.set(cacheKey, found);
        setResults(found);
        setStatus("");
      } catch (error) {
        if (error.name !== "AbortError") setStatus(t.home.searchFailed);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, settings.locale, t]);

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setStatus(t.home.locationFailed);
      return;
    }
    setStatus(t.home.locating);
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        setStatus("");
        const { latitude, longitude } = position.coords;
        let place = null;
        try {
          place = await reverseGeocode(latitude, longitude, settings.locale);
        } catch {
          place = null;
        }
        const existing = locations.some((item) => item.id === "current");
        const entry = {
          id: "current",
          name: place?.name ?? t.home.currentLocation,
          nameLocale: place ? settings.locale : "",
          admin1: place?.admin1 ?? "",
          country: place?.country ?? "",
          latitude,
          longitude,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
        };
        if (existing) {
          locationActions.rename("current", entry);
          select("current");
        } else {
          add(entry);
        }
        onDone?.();
      },
      () => setStatus(t.home.locationFailed),
      { timeout: 10000 },
    );
  };

  const full = locations.length >= MAX_LOCATIONS;
  const addPlace = (place) => {
    add(place);
    setQuery("");
    setResults([]);
    onDone?.();
  };
  return { query, setQuery, results, status, full, useCurrentLocation, addPlace };
}

function LocationSheet({ t, settings, locationActions, onClose }) {
  const { tokens } = useContext(ThemeContext);
  const { locations, selectedId, select, remove } = locationActions;
  const { query, setQuery, results, status, full, useCurrentLocation, addPlace } =
    useLocationRegistration(t, settings, locationActions, onClose);
  const placeName = (location) =>
    location.id === "current" && (location.name === "現在地" || location.name === "Current location")
      ? t.home.currentLocation
      : location.name;

  return createPortal(
    <div className="home-sheet-backdrop" onClick={onClose}>
      <div
        className="home-sheet"
        style={{ background: tokens.pageBg, color: tokens.text }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="home-sheet-head">
          <h2>{t.home.locations}</h2>
          <button type="button" className="home-sheet-close" style={{ color: tokens.textSecondary }} onClick={onClose}>
            {t.home.close}
          </button>
        </div>
        {locations.length === 0 ? (
          <p style={{ color: tokens.textSecondary }}>{t.home.noLocations}</p>
        ) : (
          <ul className="location-list">
            {locations.map((location) => (
              <li key={location.id} className={location.id === selectedId ? "is-selected" : ""}>
                <button
                  type="button"
                  className="location-main"
                  onClick={() => {
                    select(location.id);
                    onClose();
                  }}
                >
                  <span className="location-name">{placeName(location)}</span>
                  <span className="location-sub" style={{ color: tokens.textSecondary }}>
                    {[location.admin1, location.country].filter(Boolean).join(" / ")}
                  </span>
                </button>
                <button
                  type="button"
                  className="location-remove"
                  style={{ color: tokens.textSecondary }}
                  onClick={() => remove(location.id)}
                >
                  {t.home.remove}
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          className="search-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t.home.searchPlaceholder}
          style={{ color: tokens.text, borderColor: tokens.cardBorder, background: tokens.cardBg }}
        />
        {status && <p className="status" style={{ color: tokens.textSecondary }}>{status}</p>}
        {full && <p className="status" style={{ color: tokens.textSecondary }}>{t.home.maxReached}</p>}
        {results.length > 0 && (
          <ul className="location-list">
            {results.map((place) => (
              <li key={place.id}>
                <button
                  type="button"
                  className="location-main"
                  disabled={full}
                  onClick={() => addPlace(place)}
                >
                  <span className="location-name">{place.name}</span>
                  <span className="location-sub" style={{ color: tokens.textSecondary }}>
                    {[place.admin1, place.country].filter(Boolean).join(" / ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="primary-button" onClick={useCurrentLocation}>
          {t.home.useCurrentLocation}
        </button>
      </div>
    </div>,
    document.body,
  );
}

function FirstLocationPanel({ t, settings, locationActions }) {
  const { query, setQuery, results, status, useCurrentLocation, addPlace } =
    useLocationRegistration(t, settings, locationActions, null);
  return (
    <HomeGlass settings={settings} className="home-card home-first">
      <h2 className="home-first-title">{t.home.firstTitle}</h2>
      <p className="home-first-note">{t.home.firstNote}</p>
      <button type="button" className="home-first-current" onClick={useCurrentLocation}>
        {t.home.useCurrentLocation}
      </button>
      <div className="home-first-or" aria-hidden="true"><span>{t.home.orSearch}</span></div>
      <input
        className="search-input home-first-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t.home.searchPlaceholder}
        aria-label={t.home.searchPlaceholder}
      />
      {status && <p className="status home-first-status">{status}</p>}
      {results.length > 0 && (
        <ul className="location-list home-first-results">
          {results.map((place) => (
            <li key={place.id}>
              <button type="button" className="location-main" onClick={() => addPlace(place)}>
                <span className="location-name">{place.name}</span>
                <span className="location-sub home-first-sub">
                  {[place.admin1, place.country].filter(Boolean).join(" / ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </HomeGlass>
  );
}

export default function HomeTab({ t, settings, locationActions }) {
  const { locations, selectedId, rename } = locationActions;
  const [sheetOpen, setSheetOpen] = useState(false);
  const location = locations.find((item) => item.id === selectedId) ?? locations[0] ?? null;
  const locale = settings.locale;

  const [weather, setWeather] = useState(null);
  const [failed, setFailed] = useState(false);
  const { value: air } = usePolled(
    () => (location ? fetchAirQuality(location) : Promise.resolve(null)),
    [location?.id, location?.latitude, location?.longitude],
    30 * 60 * 1000,
  );

  useEffect(() => {
    setWeather(null);
    if (!location) return undefined;
    let alive = true;
    const load = async () => {
      try {
        const value = await fetchHomeWeather(location);
        if (alive) {
          setWeather(value);
          setFailed(false);
        }
      } catch {
        if (alive) setFailed(true);
      }
    };
    load();
    const stop = startVisiblePolling(load, 10 * 60 * 1000);
    return () => {
      alive = false;
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location?.id, location?.latitude, location?.longitude]);

  // 地点名の言語追従。現在地だけでなく検索登録地点も、保存言語と
  // 表示言語が違う場合は座標から表示言語で逆ジオコーディングして更新する。
  const nameAttemptedRef = useRef(new Set());
  useEffect(() => {
    const targets = locations.filter((item) => {
      const generic = item.name === "現在地" || item.name === "Current location";
      if (!generic && item.nameLocale === settings.locale) return false;
      const key = `${item.id}:${settings.locale}:${item.latitude},${item.longitude}`;
      if (nameAttemptedRef.current.has(key)) return false;
      nameAttemptedRef.current.add(key);
      return true;
    });
    if (targets.length === 0) return undefined;
    let alive = true;
    (async () => {
      for (const item of targets) {
        try {
          const place = await reverseGeocode(item.latitude, item.longitude, settings.locale);
          if (alive && place) rename(item.id, { ...place, nameLocale: settings.locale });
        } catch {
          // 失敗したら従来の名前のまま（次回起動時に再試行）
        }
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locations, settings.locale]);

  const current = weather?.current ?? null;
  const today = weather?.daily?.[0] ?? null;
  const placeName = location
    ? location.id === "current" && (location.name === "現在地" || location.name === "Current location")
      ? t.home.currentLocation
      : location.name
    : t.home.chooseLocation;

  const drying = current ? dryingIndex(current) : null;
  const moon = moonPhase();
  const rain = weather ? rainCountdown(weather.hourly, current.precipitation) : null;
  const rainText = !rain
    ? ""
    : rain.kind === "starts"
      ? t.tiles.rainStarts(Math.max(1, rain.hours))
      : rain.kind === "stops"
        ? t.tiles.rainStops(Math.max(1, rain.hours))
        : rain.kind === "continues"
          ? t.tiles.rainContinues
          : t.tiles.rainNone;
  const advice = current
    ? clothingAdvice(
        { ...current, precipitationProbability: weather.hourly[0]?.precipitationProbability, uvIndex: weather.hourly[0]?.uvIndex },
        locale,
      )
    : [];
  const fetched = weather
    ? new Date(weather.fetchedAt).toLocaleTimeString(locale === "ja" ? "ja-JP" : "en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const weekMin = weather ? Math.min(...weather.daily.map((day) => day.tempMin ?? Infinity)) : 0;
  const weekMax = weather ? Math.max(...weather.daily.map((day) => day.tempMax ?? -Infinity)) : 1;
  const weekSpan = Math.max(1, weekMax - weekMin);

  const sky = skyGradient(current?.weatherCode, current?.isDay, sunPhase(current?.time, weather?.daily));
  // PWA standaloneで画面最下部（ホームインジケータ領域）に白帯が出ないよう、
  // 文書背景を空グラデーションの最下色に合わせる。離脱時はテーマ素地に戻る。
  useEffect(() => {
    const bottom = sky.match(/#[0-9a-f]{6}(?=[^#]*$)/i)?.[0];
    if (bottom) document.documentElement.style.setProperty("--mqw-doc-bg", bottom);
    return () => document.documentElement.style.removeProperty("--mqw-doc-bg");
  }, [sky]);

  return (
    <section className="home-page">
      <div
        className="home-sky"
        style={{ background: sky }}
        aria-hidden="true"
      />
      <button type="button" className="home-place" onClick={() => setSheetOpen(true)}>
        {placeName}
        <span className="home-place-chevron" aria-hidden="true">▾</span>
      </button>

      <WarningBanner
        t={t}
        locale={locale}
        location={location}
        settings={settings}
        onCityResolved={(id, city) => rename(id, { cityCode: city.code, cityNameJa: city.nameJa })}
      />

      {!location ? (
        <FirstLocationPanel t={t} settings={settings} locationActions={locationActions} />
      ) : !weather ? (
        <p className="home-note">{failed ? t.weather.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <div className="home-hero">
            <div className="home-hero-main">
              <WeatherIcon code={current.weatherCode} isDay={current.isDay} size={54} alt={weatherCodeLabel(current.weatherCode, locale)} />
              <div className="home-hero-temp">{fmt(convertTemp(current.temperature, settings.tempUnit), "°")}</div>
            </div>
            <div className="home-hero-label">{weatherCodeLabel(current.weatherCode, locale)}</div>
            <div className="home-hero-sub">
              {t.weather.high} {fmt(convertTemp(today?.tempMax, settings.tempUnit), "°")} · {t.weather.low}{" "}
              {fmt(convertTemp(today?.tempMin, settings.tempUnit), "°")} · {t.weather.feelsLike}{" "}
              {fmt(convertTemp(current.apparentTemperature, settings.tempUnit), "°")}
            </div>
          </div>

          <DayBand
            key={`${location.id}:${weather.todayHourly?.[0]?.time?.slice(0, 10) ?? ""}`}
            t={t}
            locale={locale}
            settings={settings}
            weather={weather}
          />

          <p className="home-conclusion">
            {rainText}
            {advice.length > 0 && (
              <>
                <br />
                {t.tiles.advice}: {advice.join(locale === "ja" ? "、" : "; ")}
              </>
            )}
          </p>

          <HomeGlass settings={settings} className="home-card">
            <div className="home-card-label">{t.weather.daily}</div>
            <ul className="home-daily">
              {weather.daily.map((day) => (
                <li key={day.date}>
                  <span className="home-daily-date">{day.date.slice(5).replace("-", "/")}</span>
                  <WeatherIcon code={day.weatherCode} size={26} alt={weatherCodeLabel(day.weatherCode, locale)} />
                  <span className="home-precip">{fmt(day.precipitationProbability, "%")}</span>
                  <span className="home-daily-low">{fmt(convertTemp(day.tempMin, settings.tempUnit), "°")}</span>
                  <span className="home-temp-track">
                    <span
                      className="home-temp-bar"
                      style={{
                        left: `${(((day.tempMin ?? weekMin) - weekMin) / weekSpan) * 100}%`,
                        width: `${Math.max(4, (((day.tempMax ?? weekMax) - (day.tempMin ?? weekMin)) / weekSpan) * 100)}%`,
                      }}
                    />
                  </span>
                  <span className="home-daily-high">{fmt(convertTemp(day.tempMax, settings.tempUnit), "°")}</span>
                </li>
              ))}
            </ul>
          </HomeGlass>

          <div className="home-tiles">
            <Tile
              settings={settings}
              label={t.weather.wind}
              value={fmt(convertWind(current.windSpeed, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}
            />
            <Tile settings={settings} label={t.weather.humidity} value={fmt(current.humidity, "%")} />
            <Tile settings={settings} label={t.weather.pressure} value={fmt(current.pressure, " hPa")} />
            <Tile settings={settings} label={t.tiles.uv} value={fmt(weather.hourly[0]?.uvIndex, "", 1)} />
            <Tile
              settings={settings}
              label={t.tiles.visibility}
              value={weather.hourly[0]?.visibility == null ? "—" : `${(weather.hourly[0].visibility / 1000).toFixed(1)} km`}
            />
            <Tile
              settings={settings}
              label={t.tiles.aqi}
              value={air?.usAqi == null ? "—" : `${Math.round(air.usAqi)}`}
              sub={air?.usAqi == null ? "" : `${aqiLabel(air.usAqi, locale)}${air.pm25 == null ? "" : ` · PM2.5 ${air.pm25.toFixed(1)}`}`}
            />
            <Tile settings={settings} label={t.tiles.drying} value={dryingLabel(drying, locale)} sub={drying == null ? "" : `${drying} / 100`} />
            <Tile
              settings={settings}
              label={t.tiles.moon}
              value={locale === "ja" ? moon.nameJa : `${Math.round(moon.illumination * 100)}%`}
              sub={`${t.tiles.moonAge} ${moon.age.toFixed(1)}`}
            />
            <Tile
              settings={settings}
              label={t.tiles.sun}
              value={today ? `${today.sunrise?.slice(11, 16) ?? "—"} / ${today.sunset?.slice(11, 16) ?? "—"}` : "—"}
            />
          </div>

          <AmedasCard t={t} locale={locale} location={location} settings={settings} />

          <RecordsCard t={t} locale={locale} location={location} settings={settings} />

          <p className="home-source">
            {t.weather.source} · {t.weather.fetchedAt} {fetched}
            {weather.stale || failed ? ` · ${t.weather.stale}` : ""}
          </p>
        </>
      )}

      {sheetOpen && (
        <LocationSheet t={t} settings={settings} locationActions={locationActions} onClose={() => setSheetOpen(false)} />
      )}
    </section>
  );
}
