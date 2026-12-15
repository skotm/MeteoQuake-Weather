import { useContext, useEffect, useRef, useState } from "react";
import { ThemeContext } from "../ui/theme.js";
import { Glass } from "../ui/glass.jsx";
import { MAX_LOCATIONS, reverseGeocode, searchPlaces } from "../state/locations.js";
import { aqiLabel, fetchAirQuality, fetchHomeWeather, isJapanLocation } from "../data/openMeteo.js";
import { fetchNearestAmedas, fetchWarnings, WARNING_LEVEL_COLOR, WARNING_LEVEL_TEXT, windDirName } from "../data/jma.js";
import { WeatherIcon } from "../ui/weatherIcon.jsx";
import { weatherCodeLabel } from "../data/weatherCodes.js";
import { startVisiblePolling } from "../data/visiblePolling.js";
import { convertTemp, convertWind, windUnitLabel } from "../data/units.js";
import { clothingAdvice, dryingIndex, dryingLabel, moonPhase, rainCountdown } from "../data/indices.js";

function Tile({ label, value, sub, tokens }) {
  return (
    <div className="bento-tile" style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}>
      <span className="bento-label" style={{ color: tokens.textSecondary }}>{label}</span>
      <strong className="bento-value">{value}</strong>
      {sub && <span className="bento-sub" style={{ color: tokens.textSecondary }}>{sub}</span>}
    </div>
  );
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

function WarningPanel({ t, locale, location }) {
  const { tokens } = useContext(ThemeContext);
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    async () => (japan ? (await fetchWarnings(location)) ?? false : false),
    [location?.id, location?.latitude, location?.longitude],
    5 * 60 * 1000,
  );
  if (!japan || value === false) return null; // 日本国外・区域不明は出さない
  if (value === null) {
    // 取得中・失敗は明示し、正常に見せない。
    return (
      <Glass className="panel warning-panel" radius={20}>
        <h2>{t.warnings.title}</h2>
        <p style={{ color: tokens.textSecondary }}>{failed ? t.warnings.unconfirmed : t.warnings.loading}</p>
      </Glass>
    );
  }
  const colors = WARNING_LEVEL_COLOR;
  return (
    <Glass className="panel warning-panel" radius={20}>
      <h2>{t.warnings.title}</h2>
      {value.warnings.length === 0 ? (
        <p style={{ color: tokens.textSecondary }}>{t.warnings.none}</p>
      ) : (
        <div className="warning-chips">
          {value.warnings.map((warning) => (
            <span key={warning.code} className="warning-chip" style={{ background: colors[warning.level], color: WARNING_LEVEL_TEXT[warning.level] }}>
              {locale === "ja" ? warning.ja : warning.en}
            </span>
          ))}
        </div>
      )}
      <p className="weather-foot" style={{ color: tokens.textTertiary }}>
        {value.city ? t.warnings.cityNote(locale === "ja" ? value.city.nameJa : value.city.nameEn) : t.warnings.areaNote(locale === "ja" ? value.office.nameJa : value.office.nameEn)}
        {value.stale || failed ? ` · ${t.warnings.stale}` : ""}
      </p>
    </Glass>
  );
}

function AmedasPanel({ t, locale, location, settings }) {
  const { tokens } = useContext(ThemeContext);
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    () => (japan ? fetchNearestAmedas(location) : Promise.resolve(null)),
    [location?.id, location?.latitude, location?.longitude],
    10 * 60 * 1000,
  );
  if (!japan) return null;
  return (
    <Glass className="panel amedas-panel" radius={20}>
      <h2>{t.amedas.title}</h2>
      {!value ? (
        <p style={{ color: tokens.textSecondary }}>{failed ? t.amedas.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <div className="weather-grid">
            <span>{locale === "ja" ? value.nameJa : value.nameEn}（{t.amedas.distance(value.distanceKm.toFixed(1))}）</span>
            <span>{t.amedas.temp} {fmt(convertTemp(value.temp, settings.tempUnit), "°", 1)}</span>
            <span>{t.amedas.precipitation1h} {fmt(value.precipitation1h, " mm", 1)}</span>
            <span>{t.amedas.wind} {windDirName(value.windDirection, locale) ?? ""} {fmt(convertWind(value.wind, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}</span>
            {value.precipitation10m != null && <span>{t.amedas.precipitation10m} {fmt(value.precipitation10m, " mm", 1)}</span>}
            {value.precipitation24h != null && <span>{t.amedas.precipitation24h} {fmt(value.precipitation24h, " mm", 1)}</span>}
            {value.gust != null && <span>{t.amedas.gust} {windDirName(value.gustDirection, locale) ?? ""} {fmt(convertWind(value.gust, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}</span>}
            {value.humidity != null && <span>{t.amedas.humidity} {fmt(value.humidity, "%")}</span>}
            {value.pressure != null && <span>{t.amedas.pressure} {fmt(value.pressure, " hPa", 1)}</span>}
            {value.sun1h != null && <span>{t.amedas.sun1h} {fmt(value.sun1h, " h", 1)}</span>}
            {value.snow != null && <span>{t.amedas.snow} {fmt(value.snow, " cm")}</span>}
            {value.maxTemp != null && <span>{t.amedas.maxTemp} {fmt(convertTemp(value.maxTemp, settings.tempUnit), "°", 1)}</span>}
            {value.minTemp != null && <span>{t.amedas.minTemp} {fmt(convertTemp(value.minTemp, settings.tempUnit), "°", 1)}</span>}
          </div>
          <p className="weather-foot" style={{ color: tokens.textTertiary }}>
            {value.time.slice(0, 16).replace("T", " ")} · {locale === "ja" ? "気象庁" : "JMA"}
            {failed ? ` · ${t.warnings.stale}` : ""}
          </p>
        </>
      )}
    </Glass>
  );
}

function WeatherPanel({ t, locale, location, settings }) {
  const { tokens } = useContext(ThemeContext);
  const [weather, setWeather] = useState(null);
  const [failed, setFailed] = useState(false);
  const { value: air } = usePolled(
    () => (location ? fetchAirQuality(location) : Promise.resolve(null)),
    [location?.id, location?.latitude, location?.longitude],
    30 * 60 * 1000,
  );

  useEffect(() => {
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
  }, [location]);

  if (!location) return null;
  if (!weather) {
    return (
      <Glass className="panel weather-panel" radius={20}>
        <p style={{ color: tokens.textSecondary }}>{failed ? t.weather.unconfirmed : t.weather.loading}</p>
      </Glass>
    );
  }
  const current = weather.current;
  const fetched = new Date(weather.fetchedAt).toLocaleTimeString(locale === "ja" ? "ja-JP" : "en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return (
    <Glass className="panel weather-panel" radius={20}>
      <div className="weather-head">
        <div>
          <div className="weather-place">{location.id === "current" && (location.name === "現在地" || location.name === "Current location") ? t.home.currentLocation : location.name}</div>
          <div className="weather-label" style={{ color: tokens.textSecondary }}>
            {weatherCodeLabel(current.weatherCode, locale)}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <WeatherIcon code={current.weatherCode} isDay={current.isDay} size={52} alt={weatherCodeLabel(current.weatherCode, locale)} />
          <div className="weather-temp">{fmt(convertTemp(current.temperature, settings.tempUnit), "°")}</div>
        </div>
      </div>
      <div className="weather-grid">
        <span>{t.weather.feelsLike} {fmt(convertTemp(current.apparentTemperature, settings.tempUnit), "°")}</span>
        <span>{t.weather.humidity} {fmt(current.humidity, "%")}</span>
        <span>{t.weather.wind} {fmt(convertWind(current.windSpeed, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}</span>
        <span>{t.weather.pressure} {fmt(current.pressure, " hPa")}</span>
      </div>
      {(() => {
        const drying = dryingIndex(current);
        const moon = moonPhase();
        const rain = rainCountdown(weather.hourly, current.precipitation);
        const rainText =
          rain.kind === "starts" ? t.tiles.rainStarts(Math.max(1, rain.hours))
          : rain.kind === "stops" ? t.tiles.rainStops(Math.max(1, rain.hours))
          : rain.kind === "continues" ? t.tiles.rainContinues
          : t.tiles.rainNone;
        const advice = clothingAdvice(
          { ...current, precipitationProbability: weather.hourly[0]?.precipitationProbability, uvIndex: weather.hourly[0]?.uvIndex },
          locale,
        );
        const today = weather.daily[0];
        return (
          <>
            <div className="bento-grid">
              <Tile tokens={tokens} label={t.tiles.rain} value={rainText} />
              <Tile tokens={tokens} label={t.tiles.drying} value={dryingLabel(drying, locale)} sub={drying == null ? "" : `${drying} / 100`} />
              <Tile
                tokens={tokens}
                label={t.tiles.moon}
                value={locale === "ja" ? moon.nameJa : `${Math.round(moon.illumination * 100)}%`}
                sub={`${t.tiles.moonAge} ${moon.age.toFixed(1)}`}
              />
              <Tile
                tokens={tokens}
                label={t.tiles.sun}
                value={today ? `${today.sunrise?.slice(11, 16) ?? "—"} / ${today.sunset?.slice(11, 16) ?? "—"}` : "—"}
              />
              <Tile tokens={tokens} label={t.tiles.uv} value={fmt(weather.hourly[0]?.uvIndex, "", 1)} />
              <Tile
                tokens={tokens}
                label={t.tiles.aqi}
                value={air?.usAqi == null ? "—" : `${Math.round(air.usAqi)}`}
                sub={air?.usAqi == null ? "" : `${aqiLabel(air.usAqi, locale)}${air.pm25 == null ? "" : ` · PM2.5 ${air.pm25.toFixed(1)}`}`}
              />
              <Tile
                tokens={tokens}
                label={t.tiles.visibility}
                value={weather.hourly[0]?.visibility == null ? "—" : `${(weather.hourly[0].visibility / 1000).toFixed(1)} km`}
              />
            </div>
            {advice.length > 0 && (
              <p className="advice" style={{ color: tokens.textSecondary }}>
                {t.tiles.advice}: {advice.join(locale === "ja" ? "、" : "; ")}
              </p>
            )}
          </>
        );
      })()}
      <h2>{t.weather.hourly}</h2>
      <div className="hourly-row">
        {weather.hourly.slice(0, 24).map((hour) => (
          <div key={hour.time} className="hourly-cell">
            <span style={{ color: tokens.textSecondary }}>{hour.time.slice(11, 16)}</span>
            <WeatherIcon code={hour.weatherCode} size={22} alt={weatherCodeLabel(hour.weatherCode, locale)} />
            <strong>{fmt(convertTemp(hour.temperature, settings.tempUnit), "°")}</strong>
            <span style={{ color: "var(--mqw-accent-text)" }}>{fmt(hour.precipitationProbability, "%")}</span>
          </div>
        ))}
      </div>
      <h2>{t.weather.daily}</h2>
      <ul className="daily-list">
        {weather.daily.map((day) => (
          <li key={day.date}>
            <span>{day.date.slice(5).replace("-", "/")}</span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: tokens.textSecondary }}>
              <WeatherIcon code={day.weatherCode} size={24} alt="" />
              {weatherCodeLabel(day.weatherCode, locale)}
            </span>
            <span>{fmt(convertTemp(day.tempMin, settings.tempUnit), "°")} / {fmt(convertTemp(day.tempMax, settings.tempUnit), "°")}</span>
            <span style={{ color: "var(--mqw-accent-text)" }}>{fmt(day.precipitationProbability, "%")}</span>
          </li>
        ))}
      </ul>
      <p className="weather-foot" style={{ color: tokens.textTertiary }}>
        {t.weather.source} · {t.weather.fetchedAt} {fetched}
        {weather.stale ? ` · ${t.weather.stale}` : ""}
      </p>
    </Glass>
  );
}

export default function HomeTab({ t, settings, locationActions }) {
  const { tokens } = useContext(ThemeContext);
  const { locations, selectedId, select, add, remove, rename } = locationActions;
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
          rename("current", entry);
          select("current");
        } else {
          add(entry);
        }
      },
      () => setStatus(t.home.locationFailed),
      { timeout: 10000 },
    );
  };

  const full = locations.length >= MAX_LOCATIONS;

  return (
    <section className="tab-page">
      <h1>{t.tabs.home}</h1>
      <WarningPanel
        t={t}
        locale={settings.locale}
        location={locations.find((item) => item.id === selectedId) ?? locations[0] ?? null}
      />
      <WeatherPanel
        t={t}
        settings={settings}
        locale={settings.locale}
        location={locations.find((item) => item.id === selectedId) ?? locations[0] ?? null}
      />
      <AmedasPanel
        t={t}
        settings={settings}
        locale={settings.locale}
        location={locations.find((item) => item.id === selectedId) ?? locations[0] ?? null}
      />
      <Glass className="panel" radius={20}>
        <h2>{t.home.locations}</h2>
        {locations.length === 0 ? (
          <p style={{ color: tokens.textSecondary }}>{t.home.noLocations}</p>
        ) : (
          <ul className="location-list">
            {locations.map((location) => (
              <li key={location.id} className={location.id === selectedId ? "is-selected" : ""}>
                <button type="button" className="location-main" onClick={() => select(location.id)}>
                  <span className="location-name">{location.id === "current" && (location.name === "現在地" || location.name === "Current location") ? t.home.currentLocation : location.name}</span>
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
      </Glass>
    </section>
  );
}
