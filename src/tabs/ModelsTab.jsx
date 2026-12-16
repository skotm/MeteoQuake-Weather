import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ThemeContext } from "../ui/theme.js";
import { Glass } from "../ui/glass.jsx";
import { convertTemp, convertWind, tempUnitLabel, windUnitLabel } from "../data/units.js";
import {
  MODELS,
  MODEL_VARIABLES,
  BASELINE_MODEL_ID,
  seriesForVariable,
  valueRange,
  agreementScore,
  fetchModelComparison,
  fetchModelGrid,
  seriesStats,
  precip3h,
  precipColor,
  PRECIP_STOPS,
  contourSegments,
  GRID_LATS,
  GRID_LONS,
  GRID_API_COST,
} from "../data/models.js";
import { COASTLINE_RINGS } from "../data/coastline.js";

const STORAGE_KEY = "mqw.models.selected";
const RANGE_KEY = "mqw.models.rangeDays";
const RANGE_DAYS = [3, 7, 14];

function loadSelected() {
  const all = MODELS.map((model) => model.id);
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    // 旧形式（配列）: 保存後に追加されたモデルは既定でオンにする。
    // 新形式: { selected, known }。known に無いモデルだけ既定オン。
    const selected = Array.isArray(raw) ? raw : raw?.selected;
    const known = Array.isArray(raw) ? raw : raw?.known;
    if (Array.isArray(selected) && selected.length > 0) {
      const valid = selected.filter((id) => all.includes(id));
      const added = all.filter((id) => !(known ?? []).includes(id));
      const merged = [...new Set([...valid, ...added])];
      if (merged.length > 0) return merged;
    }
  } catch {
    // 既定値へ
  }
  return all;
}

function loadRangeDays() {
  try {
    const value = Number(localStorage.getItem(RANGE_KEY));
    if (RANGE_DAYS.includes(value)) return value;
  } catch {
    // 既定値へ
  }
  return 7;
}

function formatTime(iso) {
  if (!iso) return "";
  return `${iso.slice(5, 10).replace("-", "/")} ${iso.slice(11, 16)}`;
}

// 平均線＋ばらつき帯を主役に、個別モデルは細く半透明で重ねる。
function Chart({ times, series, cursor, onCursor, tokens, variable, rangeDays }) {
  const width = 720;
  const height = 450;
  const pad = { left: 50, right: 12, top: 14, bottom: 32 };
  const hours = Math.min(rangeDays * 24 + 1, times.length);
  const stats = useMemo(() => seriesStats(series), [series]);
  const values = series.flatMap((item) => item.values.slice(0, hours)).filter((v) => v != null);
  if (values.length === 0) return null;
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (variable === "wind_direction_10m") { min = 0; max = 360; }
  if (variable === "precipitation") min = Math.min(0, min);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  if (variable !== "wind_direction_10m") {
    min -= span * 0.06;
    max += span * 0.06;
  }
  const x = (i) => pad.left + (i / Math.max(1, hours - 1)) * (width - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
  // 欠測と風向の折り返し（360→0）で線を切る。
  const segments = (arr) => {
    const out = [];
    let current = [];
    arr.slice(0, hours).forEach((value, i) => {
      const prev = i > 0 ? arr[i - 1] : null;
      const wrap = variable === "wind_direction_10m" && value != null && prev != null && Math.abs(value - prev) > 180;
      if (value == null || wrap) {
        if (current.length > 1) out.push(current.join(" "));
        current = [];
      }
      if (value != null) current.push(`${x(i).toFixed(1)},${y(value).toFixed(1)}`);
    });
    if (current.length > 1) out.push(current.join(" "));
    return out;
  };
  const line = (arr) => segments(arr)[0] ?? "";
  const bandTop = stats.max.slice(0, hours);
  const bandBottom = stats.min.slice(0, hours);
  const bandPoints = [
    ...bandTop.map((value, i) => (value == null ? null : `${x(i).toFixed(1)},${y(value).toFixed(1)}`)).filter(Boolean),
    ...bandBottom
      .map((value, i) => (value == null ? null : `${x(i).toFixed(1)},${y(value).toFixed(1)}`))
      .filter(Boolean)
      .reverse(),
  ].join(" ");
  const ticks = variable === "wind_direction_10m"
    ? [0, 90, 180, 270, 360]
    : Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);

  const xStep = rangeDays <= 3 ? 12 : rangeDays <= 7 ? 24 : 48;
  const pick = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - rect.left) / rect.width;
    const index = Math.round(((ratio * width - pad.left) / (width - pad.left - pad.right)) * (hours - 1));
    onCursor(Math.max(0, Math.min(hours - 1, index)));
  };

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="model-chart"
      role="img"
      style={{ touchAction: "pan-y" }}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture?.(event.pointerId);
        pick(event);
      }}
      onPointerMove={(event) => {
        if (event.buttons > 0) pick(event);
      }}
    >
      {ticks.map((tick) => (
        <g key={tick}>
          <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke={tokens.divider} />
          <text x={pad.left - 7} y={y(tick) + 4.5} textAnchor="end" fontSize="13" fill={tokens.textSecondary}>
            {tick.toFixed(0)}
          </text>
        </g>
      ))}
      {variable !== "wind_direction_10m" && (
        <polygon points={bandPoints} fill={tokens.accentText} opacity="0.12" />
      )}
      {series.map((item) => {
        const model = MODELS.find((entry) => entry.id === item.id);
        const step = model?.stepHours ?? 1;
        return (
          <g key={item.id}>
            {segments(item.values).map((points, segIndex) => (
              <polyline
                key={segIndex}
                points={points}
                fill="none"
                stroke={model?.color}
                strokeWidth="1.6"
                strokeDasharray={model?.ai ? "5 3" : undefined}
                opacity="0.85"
              />
            ))}
            {(step > 1 || rangeDays <= 3) && item.values.slice(0, hours).map((value, i) =>
              value != null && i % step === 0 ? (
                <circle key={i} cx={x(i)} cy={y(value)} r={rangeDays >= 14 ? 1.7 : 2.2} fill={model?.color} />
              ) : null,
            )}
          </g>
        );
      })}
      {variable !== "wind_direction_10m" && (
        <polyline points={line(stats.mean)} fill="none" stroke={tokens.text} strokeWidth="2.2" opacity="0.8" />
      )}
      {cursor != null && cursor < hours && (
        <g>
          <line
            x1={x(cursor)}
            x2={x(cursor)}
            y1={pad.top}
            y2={height - pad.bottom}
            stroke={tokens.accentText}
            strokeWidth="1.4"
            strokeDasharray="4 3"
          />
          {series.map((item) => {
            const model = MODELS.find((entry) => entry.id === item.id);
            const value = item.values[cursor];
            return value != null ? (
              <circle key={item.id} cx={x(cursor)} cy={y(value)} r="3.4" fill={model?.color} stroke={tokens.text} strokeWidth="0.8" />
            ) : null;
          })}
        </g>
      )}
      {Array.from(
        { length: Math.floor((hours - 1) / xStep) + 1 },
        (_, k) => k * xStep,
      ).map((i) => (
        <text
          key={i}
          x={x(i)}
          y={height - 8}
          textAnchor={i === 0 ? "start" : i >= hours - 1 ? "end" : "middle"}
          fontSize="13"
          fill={tokens.textSecondary}
        >
          {rangeDays <= 3 ? formatTime(times[i]) : formatTime(times[i]).slice(0, 5)}
        </text>
      ))}
    </svg>
  );
}


// カーソル時刻のモデル×変数表。基準モデルとの差を小さく併記し、
// 最下行にモデル間の幅。出力が無いモデルは補間せず明示する。
function ComparisonTable({ t, locale, data, selected, cursor, settings, tokens }) {
  const baseline = data.byModel[BASELINE_MODEL_ID];
  const rows = MODELS.filter((model) => selected.includes(model.id));
  const convertFor = (variableId, v) => {
    if (v == null) return null;
    if (variableId === "temperature_2m" || variableId === "temperature_850hPa") return convertTemp(v, settings.tempUnit);
    if (variableId === "wind_speed_10m") return convertWind(v, settings.windUnit);
    return v;
  };
  const unitFor = (variable) =>
    variable.id === "temperature_2m" || variable.id === "temperature_850hPa"
      ? tempUnitLabel(settings.tempUnit)
      : variable.id === "wind_speed_10m"
        ? windUnitLabel(settings.windUnit)
        : variable.unit;
  const fmt = (variable, v) => (v == null ? "—" : v.toFixed(variable.decimals));
  const diffText = (variable, v, base) => {
    if (v == null || base == null) return "";
    let diff = v - base;
    if (variable.id === "wind_direction_10m") {
      diff = ((diff + 540) % 360) - 180;
    }
    if (Math.abs(diff) < 0.05 && variable.decimals > 0) return "±0";
    return `${diff > 0 ? "+" : ""}${diff.toFixed(variable.decimals)}`;
  };
  return (
    <div className="model-table-wrap">
      <table className="model-table">
        <thead>
          <tr>
            <th style={{ color: tokens.textSecondary }}>{t.models.tableModel}</th>
            {MODEL_VARIABLES.map((variable) => (
              <th key={variable.id} style={{ color: tokens.textSecondary }}>
                {variable[locale]}
                <span className="model-table-unit">{unitFor(variable)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((model) => {
            const values = MODEL_VARIABLES.map((variable) =>
              convertFor(variable.id, data.byModel[model.id]?.[variable.id]?.[cursor] ?? null),
            );
            const hasAny = values.some((v) => v != null);
            return (
              <tr key={model.id} style={{ borderColor: tokens.divider }}>
                <th>
                  <span className="model-dot" style={{ background: model.color }} />
                  {model.label}
                  {model.ai ? <span className="model-ai-tag">AI</span> : null}
                </th>
                {!hasAny ? (
                  <td colSpan={MODEL_VARIABLES.length} style={{ color: tokens.textSecondary }}>
                    {t.models.noOutput}
                  </td>
                ) : (
                  MODEL_VARIABLES.map((variable, vi) => {
                    const base = model.id === BASELINE_MODEL_ID
                      ? null
                      : convertFor(variable.id, baseline?.[variable.id]?.[cursor] ?? null);
                    return (
                      <td key={variable.id}>
                        {fmt(variable, values[vi])}
                        {base != null && values[vi] != null && (
                          <span className="model-table-diff" style={{ color: tokens.textTertiary }}>
                            {diffText(variable, values[vi], base)}
                          </span>
                        )}
                      </td>
                    );
                  })
                )}
              </tr>
            );
          })}
          <tr className="model-table-range" style={{ borderColor: tokens.divider }}>
            <th style={{ color: tokens.textSecondary }}>{t.models.range}</th>
            {MODEL_VARIABLES.map((variable) => {
              const values = rows.map((model) =>
                convertFor(variable.id, data.byModel[model.id]?.[variable.id]?.[cursor] ?? null),
              );
              const range = valueRange(values, variable.id);
              return <td key={variable.id}>{range == null ? "—" : range.toFixed(variable.decimals)}</td>;
            })}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

// ── 地図比較 ──
const MAP_BOUNDS = { lonMin: 128.5, lonMax: 146.5, latMin: 30.5, latMax: 45.5 };
const CITY_DOTS = [
  [141.35, 43.06], [140.87, 38.27], [139.69, 35.69], [136.91, 35.18],
  [135.5, 34.69], [132.46, 34.39], [130.42, 33.59], [127.68, 26.21],
];

function hexToRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function ModelMap({ model, index, mode, tokens, noDataLabel }) {
  const canvasRef = useRef(null);
  const width = 360;
  const height = 300;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);
    const { lonMin, lonMax, latMin, latMax } = MAP_BOUNDS;
    const px = (lon) => ((lon - lonMin) / (lonMax - lonMin)) * width;
    const py = (lat) => (1 - (lat - latMin) / (latMax - latMin)) * height;

    ctx.fillStyle = mode === "dark" ? "#10141a" : "#e8edf1";
    ctx.fillRect(0, 0, width, height);

    // 格子値 [緯度][経度]
    const precipField = GRID_LATS.map((_, j) =>
      GRID_LONS.map((_, i) => precip3h(model.precip[j * GRID_LONS.length + i], index)),
    );
    const tempField = GRID_LATS.map((_, j) =>
      GRID_LONS.map((_, i) => model.temp850[j * GRID_LONS.length + i]?.[index] ?? null),
    );
    const hasData = tempField.flat().some((v) => v != null) || precipField.flat().some((v) => v != null);

    if (hasData) {
      // 降水色塗り: 低解像度に双線形補間で描いて拡大する
      const rw = 180;
      const rh = 150;
      const off = document.createElement("canvas");
      off.width = rw;
      off.height = rh;
      const offCtx = off.getContext("2d");
      const image = offCtx.createImageData(rw, rh);
      const sample = (lon, lat) => {
        const fx = Math.max(0, Math.min(GRID_LONS.length - 1.001, lon - GRID_LONS[0]));
        const fy = Math.max(0, Math.min(GRID_LATS.length - 1.001, lat - GRID_LATS[0]));
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const dx = fx - ix;
        const dy = fy - iy;
        const corners = [
          [precipField[iy][ix], (1 - dx) * (1 - dy)],
          [precipField[iy][ix + 1], dx * (1 - dy)],
          [precipField[iy + 1][ix], (1 - dx) * dy],
          [precipField[iy + 1][ix + 1], dx * dy],
        ];
        let sum = 0;
        let weight = 0;
        for (const [value, w] of corners) {
          if (value != null) {
            sum += value * w;
            weight += w;
          }
        }
        return weight > 0 ? sum / weight : null;
      };
      for (let row = 0; row < rh; row += 1) {
        const lat = latMax - ((row + 0.5) / rh) * (latMax - latMin);
        for (let col = 0; col < rw; col += 1) {
          const lon = lonMin + ((col + 0.5) / rw) * (lonMax - lonMin);
          const color = precipColor(sample(lon, lat));
          if (!color) continue;
          const [r, g, b] = hexToRgb(color);
          const offset = (row * rw + col) * 4;
          image.data[offset] = r;
          image.data[offset + 1] = g;
          image.data[offset + 2] = b;
          image.data[offset + 3] = 205;
        }
      }
      offCtx.putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, 0, 0, width, height);
    }

    // 海岸線・県境
    ctx.strokeStyle = mode === "dark" ? "rgba(255,255,255,0.45)" : "rgba(21,22,26,0.4)";
    ctx.lineWidth = 0.7;
    for (const ring of COASTLINE_RINGS) {
      ctx.beginPath();
      ring.forEach(([lon, lat], i) => {
        if (i === 0) ctx.moveTo(px(lon), py(lat));
        else ctx.lineTo(px(lon), py(lat));
      });
      ctx.stroke();
    }

    if (hasData) {
      // 850hPa等温線 3℃刻み、0℃を強調
      for (let level = -30; level <= 30; level += 3) {
        const segments = contourSegments(tempField, GRID_LATS, GRID_LONS, level);
        if (segments.length === 0) continue;
        ctx.strokeStyle = level === 0
          ? (mode === "dark" ? "rgba(255,255,255,0.95)" : "rgba(21,22,26,0.9)")
          : (mode === "dark" ? "rgba(255,255,255,0.5)" : "rgba(21,22,26,0.45)");
        ctx.lineWidth = level === 0 ? 1.6 : 0.8;
        ctx.beginPath();
        for (const [x1, y1, x2, y2] of segments) {
          ctx.moveTo(px(x1), py(y1));
          ctx.lineTo(px(x2), py(y2));
        }
        ctx.stroke();
      }
    }

    // 主要都市ドットと緯度経度枠
    ctx.fillStyle = mode === "dark" ? "rgba(255,255,255,0.8)" : "rgba(21,22,26,0.7)";
    for (const [lon, lat] of CITY_DOTS) {
      if (lat < latMin) continue;
      ctx.beginPath();
      ctx.arc(px(lon), py(lat), 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = tokens.divider;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

    if (!hasData) {
      ctx.fillStyle = tokens.textSecondary;
      ctx.font = "600 15px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(noDataLabel, width / 2, height / 2);
    }
  }, [model, index, mode, tokens, noDataLabel]);

  return <canvas ref={canvasRef} className="model-map-canvas" style={{ width: "100%", height: "auto" }} />;
}

function MapComparison({ t, locale }) {
  const { mode, tokens } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const [grid, setGrid] = useState(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!open || grid) return undefined;
    let alive = true;
    fetchModelGrid()
      .then((value) => {
        if (alive) {
          setGrid(value);
          setFailed(false);
        }
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [open, grid]);

  const startIndex = useMemo(() => {
    if (!grid) return 0;
    const now = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 13);
    const found = grid.times.findIndex((time) => time.slice(0, 13) >= now);
    return Math.max(2, found < 0 ? 2 : found);
  }, [grid]);
  const maxStep = grid ? Math.max(0, Math.min(56, Math.floor((grid.times.length - 1 - startIndex) / 3))) : 0;
  const index = startIndex + Math.min(step, maxStep) * 3;

  return (
    <Glass className="panel models-panel" radius={20}>
      <div className="models-map-head">
        <h2>{t.models.mapTitle}</h2>
        <button type="button" className="primary-button" onClick={() => setOpen((value) => !value)}>
          {open ? t.home.showLess : t.models.mapOpen}
        </button>
      </div>
      <p className="weather-foot" style={{ color: tokens.textTertiary }}>
        {t.models.mapNote.replace("{cost}", String(GRID_API_COST))}
      </p>
      {open && failed && !grid && <p style={{ color: tokens.textSecondary }}>{t.models.unconfirmed}</p>}
      {open && !grid && !failed && <p style={{ color: tokens.textSecondary }}>{t.weather.loading}</p>}
      {open && grid && (
        <>
          <div className="models-slider-row">
            <span className="models-slider-time">{formatTime(grid.times[index])}</span>
            <input
              type="range"
              min="0"
              max={maxStep}
              step="1"
              value={Math.min(step, maxStep)}
              onChange={(event) => setStep(Number(event.target.value))}
              aria-label={t.models.mapTitle}
            />
          </div>
          <div className="model-map-grid">
            {grid.models.filter((model) => model.temp850.some((series) => series?.[index] != null) || model.precip.some((series) => series?.[index] != null)).map((model) => {
              const meta = MODELS.find((entry) => entry.id === model.id);
              return (
                <figure key={model.id} className="model-map-cell">
                  <figcaption>
                    <span className="model-dot" style={{ background: meta?.color }} />
                    {meta?.label}
                    <span style={{ color: tokens.textSecondary }}>{meta?.org}</span>
                  </figcaption>
                  <ModelMap model={model} index={index} mode={mode} tokens={tokens} noDataLabel={t.models.noData} />
                </figure>
              );
            })}
          </div>
          <div className="precip-legend" aria-label={t.models.precipLegend}>
            <span style={{ color: tokens.textSecondary }}>{t.models.precipLegend}</span>
            {PRECIP_STOPS.map(([threshold, color]) => (
              <span key={threshold} className="precip-legend-item">
                <span className="precip-legend-swatch" style={{ background: color }} />
                {threshold}
              </span>
            ))}
          </div>
          <p className="weather-foot" style={{ color: tokens.textTertiary }}>
            {t.models.mapCaption}
            {grid.stale ? ` · ${t.weather.stale}` : ""}
          </p>
        </>
      )}
    </Glass>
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
  const [rangeDays, setRangeDays] = useState(loadRangeDays);
  const [variable, setVariable] = useState("pressure_msl");
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ selected, known: MODELS.map((model) => model.id) }),
      );
    } catch {
      // 保存できなくても動かす
    }
  }, [selected]);

  useEffect(() => {
    try {
      localStorage.setItem(RANGE_KEY, String(rangeDays));
    } catch {
      // 保存できなくても動かす
    }
    // 期間を縮めたらカーソルを表示範囲内に戻す。
    setCursor((prev) => Math.min(prev, rangeDays * 24));
  }, [rangeDays]);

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
  }, [location, selected]);

  const rawSeries = useMemo(
    () => (data ? seriesForVariable(data, selected, variable) : []),
    [data, selected, variable],
  );
  const agreement = useMemo(
    () => (data ? agreementScore(rawSeries, variable) : null),
    [data, rawSeries, variable],
  );
  const variableMeta = MODEL_VARIABLES.find((item) => item.id === variable);
  const isTemp = variable === "temperature_2m" || variable === "temperature_850hPa";
  const convert = (v) =>
    v == null ? null : isTemp ? convertTemp(v, settings.tempUnit)
      : variable === "wind_speed_10m" ? convertWind(v, settings.windUnit) : v;
  const unitLabel = isTemp
    ? tempUnitLabel(settings.tempUnit)
    : variable === "wind_speed_10m"
      ? windUnitLabel(settings.windUnit)
      : variableMeta.unit;
  const chartData = data
    ? { ...data, series: rawSeries.map((item) => ({ ...item, values: item.values.map(convert) })) }
    : null;
  const cursorTime = chartData?.times[cursor];
  // カーソル時刻をJSTとUTCで併記（応答のUTCオフセットから換算）。
  const cursorTimeLabel = (() => {
    if (!cursorTime) return "";
    const wallMs = Date.parse(`${cursorTime}:00Z`);
    if (!Number.isFinite(wallMs)) return formatTime(cursorTime);
    const instant = wallMs - (data?.utcOffsetSeconds ?? 0) * 1000;
    const fmt = (ms) => new Date(ms).toISOString().slice(5, 16).replace("T", " ").replace("-", "/");
    return `${fmt(instant + 9 * 3600 * 1000)} JST / ${fmt(instant)} UTC`;
  })();

  if (!location) {
    return (
      <section className="tab-page models-page">
        <h1>{t.tabs.models}</h1>
        <Glass className="panel" radius={20}>
          <p style={{ color: tokens.textSecondary }}>{t.models.noLocation}</p>
        </Glass>
        <MapComparison t={t} locale={locale} />
      </section>
    );
  }

  const toggle = (id) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const legendRows = (
      <div className="model-legend-rows">
        {MODELS.map((model) => {
          const on = selected.includes(model.id);
          const series = chartData?.series.find((item) => item.id === model.id);
          const value = series?.values[cursor];
          return (
            <button
              key={model.id}
              type="button"
              className={on ? "model-legend-row is-on" : "model-legend-row"}
              style={{ color: on ? tokens.text : tokens.textTertiary, borderColor: tokens.divider }}
              onClick={() => toggle(model.id)}
              aria-pressed={on}
            >
              <span className="model-dot" style={{ background: model.color }} />
              <span className="model-legend-name">{model.label}</span>
              <span className="model-legend-detail" style={{ color: tokens.textSecondary }}>
                {model.org}・{locale === "ja" ? model.detailJa : model.detailEn}
              </span>
              <span className="model-legend-value">
                {on && value != null ? `${value.toFixed(variableMeta.decimals)} ${unitLabel}` : "—"}
              </span>
            </button>
          );
        })}
      </div>
  );

  return (
    <section className="tab-page models-page">
      <h1>{t.tabs.models}</h1>

      <Glass className="panel models-panel" radius={20}>
        <div className="models-hero">
          <div>
            <div className="weather-place">{location.name}</div>
            <div className="weather-label" style={{ color: tokens.textSecondary }}>
              {variableMeta[locale]} ({unitLabel}) · {t.models.next48h}
            </div>
          </div>
          <div className="agreement">
            <strong>{agreement ?? "—"}</strong>
            <span style={{ color: tokens.textSecondary }}>{t.models.agreement}</span>
          </div>
        </div>
        <p className="weather-foot" style={{ color: tokens.textTertiary }}>
          {t.models.agreementNote}
        </p>
      </Glass>

      <Glass className="panel models-panel" radius={20}>
        <div
          className="segmented model-variables"
          style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}
        >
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
        ) : chartData ? (
          <>
            <div className="models-chart-controls">
            <div className="models-cursor-time" style={{ color: tokens.textSecondary }}>
              {cursorTimeLabel}
              <span>{t.models.meanBand}</span>
            </div>
            <div
              className="segmented model-range"
              style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}
              role="group"
              aria-label={t.models.rangeLabel}
            >
              {RANGE_DAYS.map((days) => (
                <button
                  key={days}
                  type="button"
                  className={days === rangeDays ? "is-active" : ""}
                  style={{ color: days === rangeDays ? tokens.text : tokens.textSecondary }}
                  onClick={() => setRangeDays(days)}
                  aria-pressed={days === rangeDays}
                >
                  {days}{t.models.dayUnit}
                </button>
              ))}
            </div>
            </div>
            <div className="models-chart-legend">
            <Chart
              times={chartData.times}
              series={chartData.series}
              cursor={cursor}
              onCursor={setCursor}
              tokens={tokens}
              variable={variable}
              rangeDays={rangeDays}
            />
            {legendRows}
            </div>
          </>
        ) : (
          <p style={{ color: tokens.textSecondary }}>{t.weather.loading}</p>
        )}
        {!chartData && legendRows}
        {data && (
          <>
            <h2 className="models-table-title">{t.models.tableTitle}</h2>
            <p className="weather-foot" style={{ color: tokens.textTertiary }}>
              {cursorTimeLabel} · {t.models.tableNote}
            </p>
            <ComparisonTable
              t={t}
              locale={locale}
              data={data}
              selected={selected}
              cursor={cursor}
              settings={settings}
              tokens={tokens}
            />
          </>
        )}
        <p className="weather-foot" style={{ color: tokens.textTertiary }}>
          {t.models.detailNote}
        </p>
        <p className="weather-foot" style={{ color: tokens.textTertiary }}>
          {t.models.rawNote} {t.weather.source}
          {data?.stale ? ` · ${t.weather.stale}` : ""}
        </p>
      </Glass>

      <MapComparison t={t} locale={locale} />
    </section>
  );
}
