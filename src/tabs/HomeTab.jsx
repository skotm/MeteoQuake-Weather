import { useContext, useEffect, useRef, useState } from "react";
import { ThemeContext } from "../ui/theme.js";
import { Glass } from "../ui/glass.jsx";
import { MAX_LOCATIONS, reverseGeocode, searchPlaces } from "../state/locations.js";
import { fetchHomeWeather } from "../data/openMeteo.js";
import { weatherCodeLabel } from "../data/weatherCodes.js";
import { startVisiblePolling } from "../data/visiblePolling.js";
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

function WeatherPanel({ t, locale, location }) {
  const { tokens } = useContext(ThemeContext);
  const [weather, setWeather] = useState(null);
  const [failed, setFailed] = useState(false);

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
        <div className="weather-temp">{fmt(current.temperature, "°")}</div>
      </div>
      <div className="weather-grid">
        <span>{t.weather.feelsLike} {fmt(current.apparentTemperature, "°")}</span>
        <span>{t.weather.humidity} {fmt(current.humidity, "%")}</span>
        <span>{t.weather.wind} {fmt(current.windSpeed, " m/s", 1)}</span>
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
            <strong>{fmt(hour.temperature, "°")}</strong>
            <span style={{ color: "var(--mqw-accent-text)" }}>{fmt(hour.precipitationProbability, "%")}</span>
          </div>
        ))}
      </div>
      <h2>{t.weather.daily}</h2>
      <ul className="daily-list">
        {weather.daily.map((day) => (
          <li key={day.date}>
            <span>{day.date.slice(5).replace("-", "/")}</span>
            <span style={{ color: tokens.textSecondary }}>{weatherCodeLabel(day.weatherCode, locale)}</span>
            <span>{fmt(day.tempMin, "°")} / {fmt(day.tempMax, "°")}</span>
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
      <WeatherPanel
        t={t}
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
