import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ThemeContext } from "../ui/theme.js";
import { MAX_LOCATIONS, reverseGeocode, searchPlaces } from "../state/locations.js";
import { aqiLabel, fetchAirQuality, fetchHomeWeather, isJapanLocation } from "../data/openMeteo.js";
import { fetchNearestAmedas, fetchTodayRecords, fetchWarnings, WARNING_LEVEL_COLOR, windDirName } from "../data/jma.js";
import { WeatherIcon } from "../ui/weatherIcon.jsx";
import { weatherCodeLabel } from "../data/weatherCodes.js";
import { startVisiblePolling } from "../data/visiblePolling.js";
import { convertTemp, convertWind, tempUnitLabel, windUnitLabel } from "../data/units.js";
import { clothingAdvice, dryingIndex, dryingLabel, moonPhase, rainCountdown } from "../data/indices.js";
import { bandSkyColor, sunPhase } from "../data/sky.js";

function fmt(value, unit = "", digits = 0) {
  return value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(digits)}${unit}`;
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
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

// ホームの面。計器盤として、不透明寄りの面＋細い罫線＋小さな角丸に統一する。
// 色はテーマ別のCSS変数（.home-page側で設定）から取る。
function Panel({ className = "", style, children }) {
  return (
    <div className={`home-panel ${className}`} style={style}>
      {children}
    </div>
  );
}

// 英字キャップスの小ラベル＋日本語ラベル（英語表示ではキャップスのみ）。
function CapsLabel({ caps, label, locale }) {
  return (
    <div className="home-label">
      {caps}
      {locale === "ja" && label ? <span className="home-label-jp">{label}</span> : null}
    </div>
  );
}

// 目盛り刻み付きの横ゲージ。
function GaugeRow({ name, valueText, ratio, tone = "" }) {
  return (
    <div className="home-gauge">
      <div className="home-gauge-row">
        <span className="home-gauge-name">{name}</span>
        <span className="home-gauge-value mono">{valueText}</span>
      </div>
      <div className="home-gauge-track">
        {ratio != null && (
          <div className={`home-gauge-fill ${tone}`} style={{ width: `${clamp01(ratio) * 100}%` }} />
        )}
      </div>
    </div>
  );
}

// 風の方位盤。direction は風の吹いてくる向き（度、北=0）。矢印は吹いていく向きを指す。
function Compass({ direction }) {
  const ticks = [];
  for (let i = 0; i < 8; i += 1) {
    const angle = (i * 45 * Math.PI) / 180;
    const inner = i % 2 === 0 ? 24 : 26;
    ticks.push(
      <line
        key={i}
        x1={36 + inner * Math.sin(angle)}
        y1={36 - inner * Math.cos(angle)}
        x2={36 + 30 * Math.sin(angle)}
        y2={36 - 30 * Math.cos(angle)}
      />,
    );
  }
  let arrow = null;
  if (direction != null && Number.isFinite(direction)) {
    const toward = ((direction + 180) % 360) * (Math.PI / 180);
    const dx = Math.sin(toward);
    const dy = -Math.cos(toward);
    const tipX = 36 + 17 * dx;
    const tipY = 36 + 17 * dy;
    const tailX = 36 - 15 * dx;
    const tailY = 36 - 15 * dy;
    const px = -dy;
    const py = dx;
    arrow = (
      <g className="home-compass-arrow">
        <line x1={tailX} y1={tailY} x2={tipX} y2={tipY} strokeWidth="2" />
        <path
          d={`M ${tipX} ${tipY} L ${tipX - 8 * dx + 3.5 * px} ${tipY - 8 * dy + 3.5 * py} L ${tipX - 8 * dx - 3.5 * px} ${tipY - 8 * dy - 3.5 * py} Z`}
        />
      </g>
    );
  }
  return (
    <svg className="home-compass" viewBox="0 0 72 72" aria-hidden="true">
      <circle cx="36" cy="36" r="30" className="home-compass-ring" />
      <circle cx="36" cy="36" r="21" className="home-compass-ring-sub" />
      <g className="home-compass-ticks">{ticks}</g>
      <g className="home-compass-cardinal">
        <text x="36" y="15">N</text>
        <text x="62" y="39">E</text>
        <text x="36" y="66">S</text>
        <text x="10" y="39">W</text>
      </g>
      {arrow}
      <circle cx="36" cy="36" r="2.2" className="home-compass-center" />
    </svg>
  );
}

// 気圧計（980〜1040 hPa の半円針ゲージ）。
function PressureGauge({ pressure }) {
  const ratio = pressure == null ? null : clamp01((pressure - 980) / 60);
  const angle = ratio == null ? null : Math.PI * (1 - ratio);
  const needle =
    angle == null ? null : (
      <line
        x1="36"
        y1="46"
        x2={36 + 24 * Math.cos(angle)}
        y2={46 - 24 * Math.sin(angle)}
        className="home-pressure-needle"
        strokeWidth="2"
      />
    );
  return (
    <svg className="home-pressure-gauge" viewBox="0 0 72 54" aria-hidden="true">
      <path d="M8 46 A30 30 0 0 1 64 46" className="home-pressure-arc" strokeWidth="5" />
      <g className="home-compass-ticks">
        <path d="M8 46h6M14 26l5 3M36 16v6M58 26l-5 3M64 46h-6" />
      </g>
      {needle}
      <circle cx="36" cy="46" r="2.6" className="home-compass-center" />
      <g className="home-gauge-scale">
        <text x="0" y="53">980</text>
        <text x="48" y="53">1040</text>
      </g>
    </svg>
  );
}

// 太陽の弧。日の出〜日の入りのうち現在位置までを橙で描く。
function SunArc({ sunriseHour, sunsetHour, nowHour }) {
  const cx = 75;
  const cy = 52;
  const r = 46;
  const pointAt = (ratio) => {
    const angle = Math.PI * (1 - clamp01(ratio));
    return { x: cx + r * Math.cos(angle), y: cy - r * Math.sin(angle) };
  };
  const ratio =
    sunriseHour != null && sunsetHour != null && nowHour != null && sunsetHour > sunriseHour
      ? (nowHour - sunriseHour) / (sunsetHour - sunriseHour)
      : null;
  const sun = ratio == null ? null : pointAt(ratio);
  const arcPath = (from, to) => {
    const a = pointAt(from);
    const b = pointAt(to);
    return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} A ${r} ${r} 0 0 1 ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  };
  return (
    <svg className="home-sun-arc" viewBox="0 0 150 58" aria-hidden="true">
      <path d={arcPath(0, 1)} className="home-sun-arc-track" strokeDasharray="3 3" />
      {ratio != null && ratio > 0 && <path d={arcPath(0, Math.min(1, ratio))} className="home-sun-arc-done" />}
      <line x1="2" y1={cy} x2="148" y2={cy} className="home-sun-horizon" />
      {sun && <circle cx={sun.x} cy={sun.y} r="4" className="home-sun-dot" />}
    </svg>
  );
}

function WarningBanner({ t, locale, location, onCityResolved }) {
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
    <Panel
      className="home-warning-band"
      style={{ borderLeft: `5px solid ${WARNING_LEVEL_COLOR[maxLevel]}` }}
    >
      <strong className="home-warning-title">{t.warnings.title}</strong>
      <span className="home-warning-note">
        {note}
        {value.stale || failed ? ` · ${t.warnings.stale}` : ""}
      </span>
      <span className="home-warning-items">
        {value.warnings.map((warning) => (
          <span key={warning.code} className="home-warning-item">
            <span
              className="home-warning-dot"
              style={{ background: WARNING_LEVEL_COLOR[warning.level] }}
              aria-hidden="true"
            />
            {locale === "ja" ? warning.ja : warning.en}
          </span>
        ))}
      </span>
    </Panel>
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
    <Panel className="home-card">
      <CapsLabel caps="AMEDAS" label={t.amedas.title} locale={locale} />
      {!value ? (
        <p className="home-note home-note-left">{failed ? t.amedas.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <div className="home-amedas-summary">
            <span>
              {locale === "ja" ? value.nameJa : value.nameEn}（{t.amedas.distance(value.distanceKm.toFixed(1))}）
            </span>
            <strong className="mono">{fmt(convertTemp(value.temp, settings.tempUnit), "°", 1)}</strong>
            <span>
              {t.amedas.precipitation1h} <span className="mono">{fmt(value.precipitation1h, " mm", 1)}</span> · {t.amedas.wind}{" "}
              <span className="mono">{windText}</span>
            </span>
          </div>
          {open && (
            <div className="home-amedas-grid mono">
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
            <span className="mono">
              {value.time.slice(0, 16).replace("T", " ")} · {locale === "ja" ? "気象庁" : "JMA"}
              {failed ? ` · ${t.warnings.stale}` : ""}
            </span>
            <button type="button" className="home-text-button" onClick={() => setOpen(!open)}>
              {open ? t.home.showLess : t.home.showMore}
            </button>
          </div>
        </>
      )}
    </Panel>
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
    <Panel className="home-card">
      <CapsLabel caps="RECORDS" label={t.records.title} locale={locale} />
      {!value ? (
        <p className="home-note home-note-left">{failed ? t.records.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <ul className="home-records">
            {rows.map(({ label, entry, text }) => (
              <li key={label}>
                <span className="home-records-label">{label}</span>
                <strong className="mono">{text}</strong>
                <span className="home-records-place">
                  {entry.pref} {entry.name}
                  {entry.time ? <span className="mono"> · {entry.time}</span> : ""}
                  {entry.record ? (
                    <span className="home-records-flag">
                      <span className="home-records-dot" aria-hidden="true" />
                      {t.records.recordUpdated}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
          {value.flagged.length > 0 && (
            <p className="home-records-flagged">
              {value.flagged.map((entry) => (
                <span key={`${entry.kind}-${entry.name}`} className="home-records-flag">
                  <span className="home-records-dot" aria-hidden="true" />
                  {t.records[entry.kind]} {entry.pref} {entry.name} {t.records.recordUpdated}
                </span>
              ))}
            </p>
          )}
          <div className="home-card-foot">
            <span className="mono">
              {value.time ?? ""} · {locale === "ja" ? "気象庁" : "JMA"}
              {failed || value.stale ? ` · ${t.warnings.stale}` : ""}
            </span>
          </div>
        </>
      )}
    </Panel>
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
        <line x1={x} y1={bandTop} x2={x} y2={bandBottom} stroke="rgba(255,255,255,0.8)" strokeWidth="2" strokeDasharray="5 5" />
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
    <Panel className="home-card home-band-card">
      <CapsLabel caps="TODAY" label={t.weather.dayBand} locale={locale} />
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
          <rect x="0" y={bandTop} width={W} height={bandBottom - bandTop} rx="6" fill="url(#home-band-sky)" />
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
                rx="2"
                fill="#7fb2d9"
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
              <line x1={xOf(nowHour)} y1={bandTop - 6} x2={xOf(nowHour)} y2={bandBottom} className="home-band-now-line" strokeWidth="3" />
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
            className="home-band-cursor-line"
            strokeWidth="3"
            strokeDasharray="7 6"
          />
          {entryPoint && <circle cx={entryPoint.x} cy={entryPoint.y} r="8" className="home-band-cursor-dot" strokeWidth="2.5" />}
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
        <strong className="mono">
          {entry.time.slice(11, 16)}
          {selectedHour === nowInt ? ` · ${t.weather.now}` : ""}
        </strong>
        <WeatherIcon code={entry.weatherCode} isDay={isDayAt(entry)} size={26} alt={weatherCodeLabel(entry.weatherCode, locale)} />
        <span>{weatherCodeLabel(entry.weatherCode, locale)}</span>
        <strong className="mono">{fmt(convertTemp(entry.temperature, settings.tempUnit), "°")}</strong>
        <span className="home-precip">
          {t.weather.precipitationProbability} <span className="mono">{fmt(entry.precipitationProbability, "%")}</span>
        </span>
        <span>
          {t.weather.wind} <span className="mono">{fmt(convertWind(entry.windSpeed, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}</span>
        </span>
      </div>
    </Panel>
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
    <Panel className="home-card home-first">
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
    </Panel>
  );
}

// 計器盤の色。テーマ素地の上に、不透明寄りの面と細い罫線を置く。
const INSTRUMENT_VARS = {
  dark: {
    "--h-surface": "#171c22",
    "--h-border": "#2a323c",
    "--h-text": "#e8ecef",
    "--h-dim": "#93a0ad",
    "--h-track": "#232b34",
    "--h-accent": "#e8a33d",
    "--h-steel": "#7fa6c4",
    "--h-bar": "#3d5a73",
    "--h-precip": "#8fc3e8",
    "--h-green": "#6fa287",
  },
  light: {
    "--h-surface": "#ffffff",
    "--h-border": "#d3dae2",
    "--h-text": "#15161a",
    "--h-dim": "#5b6572",
    "--h-track": "#e6eaef",
    "--h-accent": "#b96f12",
    "--h-steel": "#2f6ea3",
    "--h-bar": "#7fa6c4",
    "--h-precip": "#2f6ea3",
    "--h-green": "#3d7a5c",
  },
};

// 風向（度、吹いてくる向き）→ 16方位の名前。
function windNameFromDegrees(degrees, locale) {
  if (degrees == null || !Number.isFinite(degrees)) return "";
  let idx = ((Math.round(degrees / 22.5) % 16) + 16) % 16;
  if (idx === 0) idx = 16; // 北
  return windDirName(idx, locale) ?? "";
}

function formatClock(hour) {
  if (hour == null || !Number.isFinite(hour)) return "—";
  const total = Math.round(hour * 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export default function HomeTab({ t, settings, locationActions }) {
  const { mode } = useContext(ThemeContext);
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

  // ヒーローの温度スケール（今日の最低〜最高の中の現在位置）。
  const scaleRatio =
    current?.temperature != null && today?.tempMin != null && today?.tempMax != null && today.tempMax > today.tempMin
      ? clamp01((current.temperature - today.tempMin) / (today.tempMax - today.tempMin))
      : null;
  const skyStrip = bandSkyColor(current?.weatherCode, current?.isDay, sunPhase(current?.time, weather?.daily));

  // 露点・UV・視程は現在時刻に最も近い時間値を使う（hourly[0]は次の正時）。
  const nowHour = hourOf(current?.time);
  const hourNow =
    nowHour == null
      ? weather?.hourly[0] ?? null
      : (weather?.todayHourly ?? []).reduce(
          (best, hour) =>
            best == null || Math.abs((hourOf(hour.time) ?? 99) - nowHour) < Math.abs((hourOf(best.time) ?? 99) - nowHour)
              ? hour
              : best,
          null,
        ) ?? weather?.hourly[0] ?? null;
  const dewPoint = hourNow?.dewPoint ?? null;

  // 気圧の3時間変化（今日の時間値から3時間前を引く）。
  const pressure3hAgo =
    nowHour == null
      ? null
      : (weather?.todayHourly ?? []).find((hour) => Math.abs((hourOf(hour.time) ?? -99) - (nowHour - 3)) < 0.51)?.pressure ?? null;
  const pressureTrend =
    current?.pressure != null && pressure3hAgo != null ? current.pressure - pressure3hAgo : null;

  const sunriseHour = hourOf(today?.sunrise);
  const sunsetHour = hourOf(today?.sunset);
  const dayLength =
    sunriseHour != null && sunsetHour != null && sunsetHour > sunriseHour ? sunsetHour - sunriseHour : null;
  const solarNoon = dayLength == null ? null : sunriseHour + dayLength / 2;

  const uv = hourNow?.uvIndex ?? null;
  const visibilityKm = hourNow?.visibility == null ? null : hourNow.visibility / 1000;
  const coordText = location
    ? `${Math.abs(location.latitude).toFixed(2)}${location.latitude >= 0 ? "N" : "S"} ${Math.abs(location.longitude).toFixed(2)}${location.longitude >= 0 ? "E" : "W"}`
    : "";
  const obsText = current?.time ? `${current.time.slice(5, 10).replace("-", "/")} ${current.time.slice(11, 16)}` : "";

  return (
    <section className="home-page" style={INSTRUMENT_VARS[mode] ?? INSTRUMENT_VARS.dark}>
      <div className="home-header">
        <button type="button" className="home-place" onClick={() => setSheetOpen(true)}>
          {placeName}
          <span className="home-place-chevron" aria-hidden="true">▾</span>
          {coordText && <span className="home-coord mono">{coordText}</span>}
        </button>
        {obsText && <span className="home-obs mono">{obsText}</span>}
      </div>

      <WarningBanner
        t={t}
        locale={locale}
        location={location}
        onCityResolved={(id, city) => rename(id, { cityCode: city.code, cityNameJa: city.nameJa })}
      />

      {!location ? (
        <FirstLocationPanel t={t} settings={settings} locationActions={locationActions} />
      ) : !weather ? (
        <p className="home-note">{failed ? t.weather.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <Panel className="home-hero-panel">
            <div className="home-sky-strip" style={{ background: skyStrip }} aria-hidden="true" />
            <div className="home-hero-body">
              <CapsLabel caps="TEMP" label={locale === "ja" ? "気温" : ""} locale={locale} />
              <div className="home-hero">
                <div className="home-hero-temp mono">
                  {fmt(convertTemp(current.temperature, settings.tempUnit), "", 1)}
                  <span className="home-hero-unit">{tempUnitLabel(settings.tempUnit)}</span>
                </div>
                <div className="home-hero-cond">
                  <div className="home-hero-label">
                    <WeatherIcon code={current.weatherCode} isDay={current.isDay} size={30} alt={weatherCodeLabel(current.weatherCode, locale)} />
                    {weatherCodeLabel(current.weatherCode, locale)}
                  </div>
                  <div className="home-hero-sub mono">
                    {t.weather.feelsLike} {fmt(convertTemp(current.apparentTemperature, settings.tempUnit), "°", 1)}
                    {dewPoint != null && (
                      <>
                        <br />
                        {t.weather.dewPoint} {fmt(convertTemp(dewPoint, settings.tempUnit), "°", 1)}
                      </>
                    )}
                  </div>
                </div>
              </div>
              {scaleRatio != null && (
                <div className="home-scale">
                  <div className="home-scale-track">
                    <div className="home-scale-fill" style={{ width: `${scaleRatio * 100}%` }} />
                    <div className="home-scale-marker" style={{ left: `${scaleRatio * 100}%` }} />
                  </div>
                  <div className="home-scale-ticks mono">
                    <span>{t.weather.low} {fmt(convertTemp(today.tempMin, settings.tempUnit), "°", 1)}</span>
                    <span className="home-scale-now">
                      {t.weather.currentTemp} {fmt(convertTemp(current.temperature, settings.tempUnit), "°", 1)}
                    </span>
                    <span>{t.weather.high} {fmt(convertTemp(today.tempMax, settings.tempUnit), "°", 1)}</span>
                  </div>
                </div>
              )}
            </div>
          </Panel>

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

          <div className="home-instruments">
            <Panel className="home-inst">
              <CapsLabel caps="WIND" label={t.weather.wind} locale={locale} />
              <div className="home-inst-body">
                <Compass direction={current.windDirection} />
                <div>
                  <div className="home-inst-value mono">
                    {fmt(convertWind(current.windSpeed, settings.windUnit), "", 1)}
                    <span className="home-unit"> {windUnitLabel(settings.windUnit)}</span>
                  </div>
                  <div className="home-inst-sub">
                    {windNameFromDegrees(current.windDirection, locale)}
                    {current.windGusts != null && (
                      <>
                        <br />
                        {t.tiles.gustShort}{" "}
                        <span className="mono">
                          {fmt(convertWind(current.windGusts, settings.windUnit), "", 1)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </Panel>

            <Panel className="home-inst">
              <CapsLabel caps="PRESSURE" label={t.weather.pressure} locale={locale} />
              <div className="home-inst-body">
                <PressureGauge pressure={current.pressure} />
                <div>
                  <div className="home-inst-value mono">{fmt(current.pressure, "", 1)}</div>
                  <div className="home-inst-sub">
                    hPa
                    {pressureTrend != null && (
                      <>
                        <br />
                        {t.tiles.trend3h}{" "}
                        <span className="mono">
                          {pressureTrend >= 0 ? "+" : ""}{pressureTrend.toFixed(1)} {pressureTrend > 0.2 ? "↑" : pressureTrend < -0.2 ? "↓" : "→"}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </Panel>

            <Panel className="home-inst">
              <CapsLabel caps="GAUGES" label={t.tiles.gauges} locale={locale} />
              <GaugeRow
                name={locale === "ja" ? "湿度 HUM" : "HUM"}
                valueText={fmt(current.humidity, " %")}
                ratio={current.humidity == null ? null : current.humidity / 100}
              />
              <GaugeRow
                name="UV"
                valueText={fmt(uv, "", 1)}
                ratio={uv == null ? null : uv / 11}
                tone="is-accent"
              />
              <GaugeRow
                name="AQI"
                valueText={air?.usAqi == null ? "—" : `${Math.round(air.usAqi)}`}
                ratio={air?.usAqi == null ? null : air.usAqi / 200}
                tone="is-green"
              />
              {air?.usAqi != null && (
                <div className="home-inst-sub">
                  {aqiLabel(air.usAqi, locale)}
                  {air.pm25 == null ? "" : <span className="mono"> · PM2.5 {air.pm25.toFixed(1)}</span>}
                </div>
              )}
            </Panel>

            <Panel className="home-inst">
              <CapsLabel caps="SUN" label={t.tiles.sun} locale={locale} />
              <SunArc sunriseHour={sunriseHour} sunsetHour={sunsetHour} nowHour={nowHour} />
              <div className="home-sun-times mono">
                <span>{today?.sunrise?.slice(11, 16) ?? "—"}</span>
                <span>{today?.sunset?.slice(11, 16) ?? "—"}</span>
              </div>
              <div className="home-inst-sub">
                {t.tiles.dayLength} <span className="mono">{formatClock(dayLength)}</span>
                {solarNoon != null && (
                  <>
                    {"　"}{t.tiles.solarNoon} <span className="mono">{formatClock(solarNoon)}</span>
                  </>
                )}
              </div>
            </Panel>
          </div>

          <div className="home-mini-row">
            <Panel className="home-mini">
              <CapsLabel caps="VISIBILITY" label={t.tiles.visibility} locale={locale} />
              <div className="home-mini-value mono">
                {visibilityKm == null ? "—" : visibilityKm.toFixed(1)}
                <span className="home-unit"> km</span>
              </div>
              <div className="home-gauge-track">
                {visibilityKm != null && (
                  <div className="home-gauge-fill" style={{ width: `${clamp01(visibilityKm / 24) * 100}%` }} />
                )}
              </div>
            </Panel>
            <Panel className="home-mini">
              <CapsLabel caps="DRYING" label={t.tiles.drying} locale={locale} />
              <div className="home-mini-value">
                {dryingLabel(drying, locale)}
                {drying != null && <span className="home-unit mono"> {drying}/100</span>}
              </div>
              <div className="home-gauge-track">
                {drying != null && (
                  <div className="home-gauge-fill is-accent" style={{ width: `${clamp01(drying / 100) * 100}%` }} />
                )}
              </div>
            </Panel>
            <Panel className="home-mini">
              <CapsLabel caps="MOON" label={t.tiles.moon} locale={locale} />
              <div className="home-mini-value">
                {locale === "ja" ? moon.nameJa : `${Math.round(moon.illumination * 100)}%`}
              </div>
              <div className="home-inst-sub mono">{t.tiles.moonAge} {moon.age.toFixed(1)}</div>
              <div className="home-gauge-track">
                <div className="home-gauge-fill" style={{ width: `${clamp01(moon.illumination) * 100}%` }} />
              </div>
            </Panel>
          </div>

          <Panel className="home-card">
            <CapsLabel caps="WEEK" label={t.weather.daily} locale={locale} />
            <ul className="home-daily mono">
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
          </Panel>

          <AmedasCard t={t} locale={locale} location={location} settings={settings} />

          <RecordsCard t={t} locale={locale} location={location} settings={settings} />

          <p className="home-source mono">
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
