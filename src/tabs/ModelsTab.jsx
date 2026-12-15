import { useContext, useEffect, useMemo, useState } from "react";
import { ThemeContext } from "../ui/theme.js";
import { Glass } from "../ui/glass.jsx";
import { convertTemp, convertWind, tempUnitLabel, windUnitLabel } from "../data/units.js";
import { MODELS, MODEL_VARIABLES, agreementScore, fetchModelComparison } from "../data/models.js";

const STORAGE_KEY = "mqw.models.selected";

function loadSelected() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    if (Array.isArray(raw) && raw.length > 0) {
      return raw.filter((id) => MODELS.some((model) => model.id === id));
    }
  } catch {
    // 既定値へ
  }
  return MODELS.map((model) => model.id);
}

function Chart({ times, series, tokens }) {
  const width = 720;
  const height = 260;
  const pad = { left: 38, right: 8, top: 10, bottom: 24 };
  const hours = Math.min(96, times.length);
  const values = series.flatMap((item) => item.values.slice(0, hours)).filter((v) => v != null);
  if (values.length === 0) return null;
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const x = (i) => pad.left + (i / Math.max(1, hours - 1)) * (width - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
  const ticks = [min, (min + max) / 2, max];
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="model-chart" role="img">
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke={tokens.divider} />
          <text x={pad.left - 6} y={y(tick) + 4} textAnchor="end" fontSize="11" fill={tokens.textSecondary}>
            {tick.toFixed(0)}
          </text>
        </g>
      ))}
      {series.map((item) => {
        const model = MODELS.find((entry) => entry.id === item.id);
        const points = item.values
          .slice(0, hours)
          .map((value, i) => (value == null ? null : `${x(i).toFixed(1)},${y(value).toFixed(1)}`))
          .filter(Boolean)
          .join(" ");
        return <polyline key={item.id} points={points} fill="none" stroke={model?.color} strokeWidth="1.8" />;
      })}
      {[0, 24, 48, 72].filter((i) => i < hours).map((i) => (
        <text key={i} x={x(i)} y={height - 6} textAnchor="middle" fontSize="11" fill={tokens.textSecondary}>
          {times[i]?.slice(5, 10).replace("-", "/")} {times[i]?.slice(11, 16)}
        </text>
      ))}
    </svg>
  );
}

export default function ModelsTab({ t, settings, locationActions }) {
  const { tokens } = useContext(ThemeContext);
  const locale = settings.locale;
  const location =
    locationActions.locations.find((item) => item.id === locationActions.selectedId) ??
    locationActions.locations[0] ??
    null;
  const [selected, setSelected] = useState(loadSelected);
  const [variable, setVariable] = useState("temperature_2m");
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(selected));
    } catch {
      // 保存できなくても動かす
    }
  }, [selected]);

  useEffect(() => {
    if (!location || selected.length === 0) return undefined;
    let alive = true;
    fetchModelComparison(location, selected, variable)
      .then((value) => {
        if (alive) {
          setData(value);
          setFailed(false);
        }
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [location, selected, variable]);

  const agreement = useMemo(
    () => (data ? agreementScore(data.series, variable) : null),
    [data, variable],
  );
  const variableMeta = MODEL_VARIABLES.find((item) => item.id === variable);
  const convert = (v) => variable === "temperature_2m" ? convertTemp(v, settings.tempUnit)
    : variable === "wind_speed_10m" ? convertWind(v, settings.windUnit) : v;
  const unitLabel = variable === "temperature_2m" ? tempUnitLabel(settings.tempUnit)
    : variable === "wind_speed_10m" ? windUnitLabel(settings.windUnit) : variableMeta.unit;
  const chartData = data ? { ...data, series: data.series.map((item) => ({ ...item, values: item.values.map(convert) })) } : null;

  if (!location) {
    return (
      <section className="tab-page">
        <h1>{t.tabs.models}</h1>
        <Glass className="panel" radius={20}>
          <p style={{ color: tokens.textSecondary }}>{t.models.noLocation}</p>
        </Glass>
      </section>
    );
  }

  const toggle = (id) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  return (
    <section className="tab-page">
      <h1>{t.tabs.models}</h1>
      <Glass className="panel" radius={20}>
        <div className="weather-head">
          <div>
            <div className="weather-place">{location.name}</div>
            <div className="weather-label" style={{ color: tokens.textSecondary }}>
              {variableMeta[locale]} ({unitLabel})
            </div>
          </div>
          {agreement != null && (
            <div className="agreement">
              <strong>{agreement}</strong>
              <span style={{ color: tokens.textSecondary }}>{t.models.agreement}</span>
            </div>
          )}
        </div>
        <div className="segmented model-variables" style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}>
          {MODEL_VARIABLES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === variable ? "is-active" : ""}
              style={{ color: item.id === variable ? tokens.text : tokens.textSecondary }}
              onClick={() => setVariable(item.id)}
            >
              {item[locale]}
            </button>
          ))}
        </div>
        {failed && !data ? (
          <p style={{ color: tokens.textSecondary }}>{t.models.unconfirmed}</p>
        ) : data ? (
          <Chart times={chartData.times} series={chartData.series} tokens={tokens} />
        ) : (
          <p style={{ color: tokens.textSecondary }}>{t.weather.loading}</p>
        )}
        <div className="model-legend">
          {MODELS.map((model) => (
            <button
              key={model.id}
              type="button"
              className={selected.includes(model.id) ? "model-chip is-on" : "model-chip"}
              style={{
                color: selected.includes(model.id) ? tokens.text : tokens.textTertiary,
                borderColor: tokens.cardBorder,
              }}
              onClick={() => toggle(model.id)}
            >
              <span className="model-dot" style={{ background: model.color }} />
              {model.label}
              <span style={{ color: tokens.textSecondary }}>
                {model.org} · {locale === "ja" ? model.detailJa : model.detailEn}
              </span>
            </button>
          ))}
        </div>
        <p className="weather-foot" style={{ color: tokens.textTertiary }}>
          {t.models.agreementNote} {t.models.rawNote} {t.weather.source}
          {data?.stale ? ` · ${t.weather.stale}` : ""}
        </p>
      </Glass>
    </section>
  );
}
