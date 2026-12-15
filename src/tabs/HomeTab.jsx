import { useContext, useEffect, useRef, useState } from "react";
import { ThemeContext } from "../ui/theme.js";
import { MAX_LOCATIONS, reverseGeocode, searchPlaces } from "../state/locations.js";
import { aqiLabel, fetchAirQuality, fetchHomeWeather, isJapanLocation } from "../data/openMeteo.js";
import { fetchNearestAmedas, fetchWarnings, WARNING_LEVEL_COLOR, WARNING_LEVEL_TEXT, windDirName } from "../data/jma.js";
import { WeatherIcon } from "../ui/weatherIcon.jsx";
import { weatherCodeLabel } from "../data/weatherCodes.js";
import { startVisiblePolling } from "../data/visiblePolling.js";
import { convertTemp, convertWind, windUnitLabel } from "../data/units.js";
import { clothingAdvice, dryingIndex, dryingLabel, moonPhase, rainCountdown } from "../data/indices.js";

// 天気連動の空グラデーション。文字は白系で読める濃さに揃える。
function skyGradient(code, isDay) {
  if (isDay === 0 || isDay === false) return "linear-gradient(180deg, #0a0f24 0%, #16264a 55%, #27395f 100%)";
  if (code == null) return "linear-gradient(180deg, #2c5f9e 0%, #5b93c9 60%, #93bede 100%)";
  if (code <= 1) return "linear-gradient(180deg, #2563b8 0%, #5da2dd 55%, #a5d2f2 100%)";
  if (code === 2) return "linear-gradient(180deg, #35679f 0%, #6f9cc4 60%, #a9c6dc 100%)";
  if (code === 3 || code === 45 || code === 48) return "linear-gradient(180deg, #54626f 0%, #7d8b97 60%, #a7b2ba 100%)";
  if (code >= 71 && code <= 77 || code === 85 || code === 86) return "linear-gradient(180deg, #6e8aa3 0%, #9db6c9 60%, #c9d9e4 100%)";
  if (code >= 95) return "linear-gradient(180deg, #232733 0%, #3c4353 60%, #565f6e 100%)";
  return "linear-gradient(180deg, #2f3f4c 0%, #4d5f6d 60%, #71828f 100%)"; // 雨系
}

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

function Tile({ label, value, sub }) {
  return (
    <div className="home-tile">
      <span className="home-tile-label">{label}</span>
      <strong className="home-tile-value">{value}</strong>
      {sub ? <span className="home-tile-sub">{sub}</span> : null}
    </div>
  );
}

function WarningBanner({ t, locale, location }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    async () => (japan ? (await fetchWarnings(location)) ?? false : false),
    [location?.id, location?.latitude, location?.longitude],
    5 * 60 * 1000,
  );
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
    <div
      className="home-warning-band"
      style={{ background: WARNING_LEVEL_COLOR[maxLevel], color: WARNING_LEVEL_TEXT[maxLevel] }}
    >
      <div className="home-warning-head">
        <strong>{t.warnings.title}</strong>
        <span>
          {note}
          {value.stale || failed ? ` · ${t.warnings.stale}` : ""}
        </span>
      </div>
      <div className="warning-chips">
        {value.warnings.map((warning) => (
          <span
            key={warning.code}
            className="warning-chip"
            style={{ background: WARNING_LEVEL_COLOR[warning.level], color: WARNING_LEVEL_TEXT[warning.level] }}
          >
            {locale === "ja" ? warning.ja : warning.en}
          </span>
        ))}
      </div>
    </div>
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
    <div className="home-card">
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
    </div>
  );
}

function LocationSheet({ t, settings, locationActions, onClose }) {
  const { tokens } = useContext(ThemeContext);
  const { locations, selectedId, select, add, remove } = locationActions;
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
        onClose();
      },
      () => setStatus(t.home.locationFailed),
      { timeout: 10000 },
    );
  };

  const full = locations.length >= MAX_LOCATIONS;
  const placeName = (location) =>
    location.id === "current" && (location.name === "現在地" || location.name === "Current location")
      ? t.home.currentLocation
      : location.name;

  return (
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
                  onClick={() => {
                    add(place);
                    setQuery("");
                    setResults([]);
                    onClose();
                  }}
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
    </div>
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

  useEffect(() => {
    const current = locations.find((item) => item.id === "current");
    if (!current) return;
    if (current.nameLocale === settings.locale && current.name !== "現在地" && current.name !== "Current location") return;
    let alive = true;
    reverseGeocode(current.latitude, current.longitude, settings.locale)
      .then((place) => {
        if (alive && place) rename("current", { ...place, nameLocale: settings.locale });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locations.length, settings.locale]);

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

  return (
    <section className="home-page">
      <div className="home-sky" style={{ background: skyGradient(current?.weatherCode, current?.isDay) }} aria-hidden="true" />
      <button type="button" className="home-place" onClick={() => setSheetOpen(true)}>
        {placeName}
        <span className="home-place-chevron" aria-hidden="true">▾</span>
      </button>

      <WarningBanner t={t} locale={locale} location={location} />

      {!location ? (
        <p className="home-note">{t.home.noLocations}</p>
      ) : !weather ? (
        <p className="home-note">{failed ? t.weather.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <div className="home-hero">
            <div className="home-hero-main">
              <WeatherIcon code={current.weatherCode} isDay={current.isDay} size={72} alt={weatherCodeLabel(current.weatherCode, locale)} />
              <div className="home-hero-temp">{fmt(convertTemp(current.temperature, settings.tempUnit), "°")}</div>
            </div>
            <div className="home-hero-label">{weatherCodeLabel(current.weatherCode, locale)}</div>
            <div className="home-hero-sub">
              {t.weather.high} {fmt(convertTemp(today?.tempMax, settings.tempUnit), "°")} · {t.weather.low}{" "}
              {fmt(convertTemp(today?.tempMin, settings.tempUnit), "°")} · {t.weather.feelsLike}{" "}
              {fmt(convertTemp(current.apparentTemperature, settings.tempUnit), "°")}
            </div>
          </div>

          <p className="home-conclusion">
            {rainText}
            {advice.length > 0 && (
              <>
                <br />
                {t.tiles.advice}: {advice.join(locale === "ja" ? "、" : "; ")}
              </>
            )}
          </p>

          <div className="home-card">
            <div className="home-card-label">{t.weather.hourly}</div>
            <div className="hourly-row home-hourly">
              {weather.hourly.slice(0, 24).map((hour, index) => (
                <div key={hour.time} className="hourly-cell">
                  <span className="home-dim">{index === 0 ? t.weather.now : hour.time.slice(11, 16)}</span>
                  <WeatherIcon code={hour.weatherCode} size={26} alt={weatherCodeLabel(hour.weatherCode, locale)} />
                  <strong>{fmt(convertTemp(hour.temperature, settings.tempUnit), "°")}</strong>
                  <span className="home-precip">{fmt(hour.precipitationProbability, "%")}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="home-card">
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
          </div>

          <div className="home-tiles">
            <Tile
              label={t.weather.wind}
              value={fmt(convertWind(current.windSpeed, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}
            />
            <Tile label={t.weather.humidity} value={fmt(current.humidity, "%")} />
            <Tile label={t.weather.pressure} value={fmt(current.pressure, " hPa")} />
            <Tile label={t.tiles.uv} value={fmt(weather.hourly[0]?.uvIndex, "", 1)} />
            <Tile
              label={t.tiles.visibility}
              value={weather.hourly[0]?.visibility == null ? "—" : `${(weather.hourly[0].visibility / 1000).toFixed(1)} km`}
            />
            <Tile
              label={t.tiles.aqi}
              value={air?.usAqi == null ? "—" : `${Math.round(air.usAqi)}`}
              sub={air?.usAqi == null ? "" : `${aqiLabel(air.usAqi, locale)}${air.pm25 == null ? "" : ` · PM2.5 ${air.pm25.toFixed(1)}`}`}
            />
            <Tile label={t.tiles.drying} value={dryingLabel(drying, locale)} sub={drying == null ? "" : `${drying} / 100`} />
            <Tile
              label={t.tiles.moon}
              value={locale === "ja" ? moon.nameJa : `${Math.round(moon.illumination * 100)}%`}
              sub={`${t.tiles.moonAge} ${moon.age.toFixed(1)}`}
            />
            <Tile
              label={t.tiles.sun}
              value={today ? `${today.sunrise?.slice(11, 16) ?? "—"} / ${today.sunset?.slice(11, 16) ?? "—"}` : "—"}
            />
          </div>

          <AmedasCard t={t} locale={locale} location={location} settings={settings} />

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
