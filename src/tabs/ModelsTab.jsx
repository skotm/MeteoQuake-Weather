import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  MODEL_DIFF_VARS,
  diffColor,
  gridDiffField,
  nearestGridPoint,
  gridPointSnapshot,
  gridPointSeries,
  GRID_LATS,
  GRID_LONS,
  GRID_API_COST,
  MODELS_API_COST,
  ENSEMBLE_MODELS,
  ENSEMBLE_WEATHER_TYPES,
  ensembleApiCost,
  ensembleAgreementGrade,
  PREVIOUS_RUN_API_COST,
  PROFILE_API_COST,
  PROFILE_MODEL_IDS,
  fetchModelRunTimes,
  fetchEnsemble,
  fetchPreviousRuns,
  alignSeries,
  fetchProfile,
} from "../data/models.js";
import { COASTLINE_RINGS } from "../data/coastline.js";
import { METEOGRAM_LAYOUT_IDS, fetchEcmwfMeteogram } from "../data/ecmwfMeteogram.js";
import { PERMIT_REVIEW_HOLD } from "../state/featureFlags.js";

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
function Chart({ times, series, prevSeries, cursor, onCursor, tokens, variable, rangeDays }) {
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
  if (["precipitation", "cape", "snowfall", "freezing_level_height"].includes(variable)) min = Math.min(0, min);
  if (variable === "cloud_cover" || variable === "precipitation_probability") { min = 0; max = 100; }
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  if (!["wind_direction_10m", "cloud_cover", "precipitation_probability"].includes(variable)) {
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
      {(prevSeries ?? []).map((item) => {
        const model = MODELS.find((entry) => entry.id === item.id);
        return segments(item.values).map((points, segIndex) => (
          <polyline
            key={`${item.id}-${segIndex}`}
            points={points}
            fill="none"
            stroke={model?.color}
            strokeWidth="1.2"
            opacity="0.32"
          />
        ));
      })}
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
    if (["temperature_2m", "temperature_850hPa", "dew_point_2m"].includes(variableId)) return convertTemp(v, settings.tempUnit);
    if (variableId === "wind_speed_10m") return convertWind(v, settings.windUnit);
    return v;
  };
  const unitFor = (variable) =>
    ["temperature_2m", "temperature_850hPa", "dew_point_2m"].includes(variable.id)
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

function mapPickHandler(onPick) {
  if (!onPick) return undefined;
  return (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const lon = MAP_BOUNDS.lonMin + ((event.clientX - rect.left) / rect.width) * (MAP_BOUNDS.lonMax - MAP_BOUNDS.lonMin);
    const lat = MAP_BOUNDS.latMax - ((event.clientY - rect.top) / rect.height) * (MAP_BOUNDS.latMax - MAP_BOUNDS.latMin);
    onPick(nearestGridPoint(lat, lon));
  };
}

function drawSelectedPoint(ctx, point, px, py, mode) {
  if (!point) return;
  ctx.strokeStyle = mode === "dark" ? "#ffffff" : "#15161a";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(px(point.lon), py(point.lat), 5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = mode === "dark" ? "#ffffff" : "#15161a";
  ctx.beginPath();
  ctx.arc(px(point.lon), py(point.lat), 1.6, 0, Math.PI * 2);
  ctx.fill();
}

function ModelMap({ model, index, mode, tokens, noDataLabel, onPick, selectedPoint }) {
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

    drawSelectedPoint(ctx, selectedPoint, px, py, mode);

    if (!hasData) {
      ctx.fillStyle = tokens.textSecondary;
      ctx.font = "600 15px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(noDataLabel, width / 2, height / 2);
    }
  }, [model, index, mode, tokens, noDataLabel, selectedPoint]);

  return (
    <canvas
      ref={canvasRef}
      className="model-map-canvas"
      style={{ width: "100%", height: "auto", cursor: onPick ? "pointer" : undefined }}
      onClick={mapPickHandler(onPick)}
    />
  );
}

// 差分図（A−B）。格子セルそのまま塗り、補間しない。
// どちらか一方でも欠測の格子と0付近は無色。
function DiffMap({ modelA, modelB, variable, index, mode, tokens, noDataLabel, onPick, selectedPoint }) {
  const canvasRef = useRef(null);
  const width = 540;
  const height = 450;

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

    const field = gridDiffField(modelA, modelB, variable, index);
    const hasData = field.flat().some((v) => v != null);
    GRID_LATS.forEach((lat, j) => {
      GRID_LONS.forEach((lon, i) => {
        const color = diffColor(variable, field[j][i]);
        if (!color) return;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.82;
        ctx.fillRect(px(lon - 0.5), py(lat + 0.5), px(lon + 0.5) - px(lon - 0.5), py(lat - 0.5) - py(lat + 0.5));
      });
    });
    ctx.globalAlpha = 1;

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
    drawSelectedPoint(ctx, selectedPoint, px, py, mode);
    if (!hasData) {
      ctx.fillStyle = tokens.textSecondary;
      ctx.font = "600 15px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(noDataLabel, width / 2, height / 2);
    }
  }, [modelA, modelB, variable, index, mode, tokens, noDataLabel, selectedPoint]);

  return (
    <canvas
      ref={canvasRef}
      className="model-map-canvas model-diff-canvas"
      style={{ width: "100%", height: "auto", cursor: onPick ? "pointer" : undefined }}
      onClick={mapPickHandler(onPick)}
    />
  );
}

// 格子点の時系列（モデルごとの細線、現在時刻に縦線）。
function GridSeriesChart({ times, models, variable, pointIndex, index, tokens, label }) {
  const width = 720;
  const height = 170;
  const pad = { left: 44, right: 10, top: 10, bottom: 24 };
  const series = models.map((model) => ({
    id: model.id,
    values: gridPointSeries(model, variable, pointIndex, times.length),
  }));
  const all = series.flatMap((item) => item.values).filter((v) => v != null);
  if (all.length === 0) return null;
  let min = Math.min(...all);
  let max = Math.max(...all);
  if (variable === "precip") min = Math.min(0, min);
  if (min === max) { min -= 1; max += 1; }
  const x = (i) => pad.left + (i / Math.max(1, times.length - 1)) * (width - pad.left - pad.right);
  const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
  const segments = (arr) => {
    const out = [];
    let current = [];
    arr.forEach((value, i) => {
      if (value == null) {
        if (current.length > 1) out.push(current.join(" "));
        current = [];
      } else {
        current.push(`${x(i).toFixed(1)},${y(value).toFixed(1)}`);
      }
    });
    if (current.length > 1) out.push(current.join(" "));
    return out;
  };
  return (
    <div>
      <p className="weather-foot" style={{ color: tokens.textSecondary, margin: "10px 0 2px" }}>{label}</p>
      <svg viewBox={`0 0 ${width} ${height}`} className="model-chart" role="img">
        {[min, max].map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke={tokens.divider} />
            <text x={pad.left - 6} y={y(tick) + 4} textAnchor="end" fontSize="12" fill={tokens.textSecondary}>
              {tick.toFixed(0)}
            </text>
          </g>
        ))}
        {series.map((item) => {
          const meta = MODELS.find((entry) => entry.id === item.id);
          return segments(item.values).map((points, segIndex) => (
            <polyline
              key={`${item.id}-${segIndex}`}
              points={points}
              fill="none"
              stroke={meta?.color}
              strokeWidth="1.5"
              strokeDasharray={meta?.ai ? "5 3" : undefined}
              opacity="0.85"
            />
          ));
        })}
        <line
          x1={x(index)} x2={x(index)} y1={pad.top} y2={height - pad.bottom}
          stroke={tokens.accentText} strokeWidth="1.4" strokeDasharray="4 3"
        />
        {Array.from({ length: Math.floor((times.length - 1) / 24) + 1 }, (_, k) => k * 24).map((i) => (
          <text
            key={i} x={x(i)} y={height - 6}
            textAnchor={i === 0 ? "start" : "middle"} fontSize="12" fill={tokens.textSecondary}
          >
            {formatTime(times[i]).slice(0, 5)}
          </text>
        ))}
      </svg>
    </div>
  );
}

// 格子タップ詳細シート。値は時刻スライダー（index）に追従する。
function GridDetail({ t, grid, point, index, tokens, onClose }) {
  const snapshot = gridPointSnapshot(grid.models, point.pointIndex, index);
  const fmt = (value) => (value == null ? "—" : value.toFixed(1));
  return (
    <div className="grid-detail" style={{ borderColor: tokens.divider }}>
      <div className="grid-detail-head">
        <div>
          <strong>{t.models.gridDetailTitle(point.lat.toFixed(1), point.lon.toFixed(1))}</strong>
          <span style={{ color: tokens.textSecondary }}>
            {" · "}{formatTime(grid.times[index])}
          </span>
        </div>
        <button type="button" className="secondary-button grid-detail-close" onClick={onClose}>
          {t.models.gridClose}
        </button>
      </div>
      <p className="weather-foot" style={{ color: tokens.textTertiary }}>{t.models.gridDetailNote}</p>
      <div className="model-table-wrap">
        <table className="model-table grid-detail-table">
          <thead>
            <tr>
              <th style={{ color: tokens.textSecondary }}>{t.models.tableModel}</th>
              <th style={{ color: tokens.textSecondary }}>{t.models.diffPrecip}<span className="model-table-unit">mm/3h</span></th>
              <th style={{ color: tokens.textSecondary }}>{t.models.diffTemp850}<span className="model-table-unit">°C</span></th>
            </tr>
          </thead>
          <tbody>
            {snapshot.rows.map((row) => {
              const meta = MODELS.find((entry) => entry.id === row.id);
              return (
                <tr key={row.id} style={{ borderColor: tokens.divider }}>
                  <th>
                    <span className="model-dot" style={{ background: meta?.color }} />
                    {meta?.label}
                    {meta?.ai ? <span className="model-ai-tag">AI</span> : null}
                  </th>
                  <td>{fmt(row.precip)}</td>
                  <td>{fmt(row.temp850)}</td>
                </tr>
              );
            })}
            <tr className="model-table-range" style={{ borderColor: tokens.divider }}>
              <th style={{ color: tokens.textSecondary }}>{t.models.range}</th>
              <td>{fmt(snapshot.precipRange)}</td>
              <td>{fmt(snapshot.temp850Range)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <GridSeriesChart
        times={grid.times} models={grid.models} variable="precip"
        pointIndex={point.pointIndex} index={index} tokens={tokens}
        label={`${t.models.diffPrecip} (mm/3h)`}
      />
      <GridSeriesChart
        times={grid.times} models={grid.models} variable="temp850"
        pointIndex={point.pointIndex} index={index} tokens={tokens}
        label={`${t.models.diffTemp850} (°C)`}
      />
    </div>
  );
}

function MapComparison({ t, locale, runTimes }) {
  const { mode, tokens } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const [grid, setGrid] = useState(null);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState(0);
  const [view, setView] = useState("maps");
  const [diffA, setDiffA] = useState("ecmwf_ifs025");
  const [diffB, setDiffB] = useState("gfs_seamless");
  const [diffVar, setDiffVar] = useState("precip");
  const [selectedPoint, setSelectedPoint] = useState(null);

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
          <div className="map-view-controls">
            <div
              className="segmented"
              style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}
              role="group"
              aria-label={t.models.mapTitle}
            >
              {[["maps", t.models.mapViewMaps], ["diff", t.models.mapViewDiff]].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={id === view ? "is-active" : ""}
                  style={{ color: id === view ? tokens.text : tokens.textSecondary }}
                  onClick={() => setView(id)}
                  aria-pressed={id === view}
                >
                  {label}
                </button>
              ))}
            </div>
            {view === "diff" && (
              <>
                <label className="diff-model-select">
                  A
                  <select value={diffA} onChange={(event) => setDiffA(event.target.value)}>
                    {MODELS.map((model) => (
                      <option key={model.id} value={model.id}>{model.label}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="secondary-button diff-swap"
                  aria-label={t.models.diffSwap}
                  title={t.models.diffSwap}
                  onClick={() => { setDiffA(diffB); setDiffB(diffA); }}
                >
                  ⇄
                </button>
                <label className="diff-model-select">
                  B
                  <select value={diffB} onChange={(event) => setDiffB(event.target.value)}>
                    {MODELS.map((model) => (
                      <option key={model.id} value={model.id}>{model.label}</option>
                    ))}
                  </select>
                </label>
                <div
                  className="segmented"
                  style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}
                  role="group"
                  aria-label={t.models.mapViewDiff}
                >
                  {[["precip", t.models.diffPrecip], ["temp850", t.models.diffTemp850]].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={id === diffVar ? "is-active" : ""}
                      style={{ color: id === diffVar ? tokens.text : tokens.textSecondary }}
                      onClick={() => setDiffVar(id)}
                      aria-pressed={id === diffVar}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          {view === "maps" ? (
            <>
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
                      <ModelMap
                        model={model} index={index} mode={mode} tokens={tokens}
                        noDataLabel={t.models.noData}
                        onPick={setSelectedPoint} selectedPoint={selectedPoint}
                      />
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
                {t.models.mapCaption} {t.models.gridTapHint}
                {grid.stale ? ` · ${t.weather.stale}` : ""}
              </p>
            </>
          ) : (
            <>
              <DiffMap
                modelA={grid.models.find((model) => model.id === diffA)}
                modelB={grid.models.find((model) => model.id === diffB)}
                variable={diffVar} index={index} mode={mode} tokens={tokens}
                noDataLabel={t.models.noData}
                onPick={setSelectedPoint} selectedPoint={selectedPoint}
              />
              <div className="precip-legend" aria-label={t.models.mapViewDiff}>
                <span style={{ color: tokens.textSecondary }}>
                  {MODELS.find((model) => model.id === diffA)?.label}
                  {" − "}
                  {MODELS.find((model) => model.id === diffB)?.label}
                  {" · "}{MODEL_DIFF_VARS[diffVar].unit}
                </span>
                {[...MODEL_DIFF_VARS[diffVar].thresholds].reverse().map((threshold, i) => (
                  <span key={`neg-${threshold}`} className="precip-legend-item">
                    <span
                      className="precip-legend-swatch"
                      style={{ background: MODEL_DIFF_VARS[diffVar].negative[MODEL_DIFF_VARS[diffVar].thresholds.length - 1 - i] }}
                    />
                    −{threshold}
                  </span>
                ))}
                {MODEL_DIFF_VARS[diffVar].thresholds.map((threshold, i) => (
                  <span key={`pos-${threshold}`} className="precip-legend-item">
                    <span
                      className="precip-legend-swatch"
                      style={{ background: MODEL_DIFF_VARS[diffVar].positive[i] }}
                    />
                    +{threshold}
                  </span>
                ))}
              </div>
              <p className="weather-foot" style={{ color: tokens.textTertiary }}>
                {[diffA, diffB].map((id) => {
                  const meta = MODELS.find((model) => model.id === id);
                  const run = runTimes?.[id];
                  return run != null
                    ? `${meta?.label} ${t.models.initTime(new Date(run * 1000).toISOString().slice(5, 16).replace("T", " ").replace("-", "/") + " UTC")}`
                    : `${meta?.label} ${t.models.diffInitUnknown}`;
                }).join(" · ")}
              </p>
              <p className="weather-foot" style={{ color: tokens.textTertiary }}>
                {t.models.diffCaption} {t.models.gridTapHint}
                {grid.stale ? ` · ${t.weather.stale}` : ""}
              </p>
            </>
          )}
          {selectedPoint && (
            <GridDetail
              t={t} grid={grid} point={selectedPoint} index={index}
              tokens={tokens} onClose={() => setSelectedPoint(null)}
            />
          )}
        </>
      )}
    </Glass>
  );
}


// ── アンサンブル（天気種類の割合・気温・降水確率） ──
const ENSEMBLE_MODEL_KEY = "mqw.models.ensembleModel";
const AGREEMENT_COLORS = { A: "#22c55e", B: "#84cc16", C: "#eab308", D: "#f97316", E: "#ef4444" };

function loadEnsembleModel() {
  try {
    const value = localStorage.getItem(ENSEMBLE_MODEL_KEY);
    if (ENSEMBLE_MODELS.some((model) => model.id === value)) return value;
  } catch {
    // 既定値へ
  }
  return ENSEMBLE_MODELS[0].id;
}

function EnsembleSection({ t, locale, location, rangeDays, settings }) {
  const { tokens } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const [modelId, setModelId] = useState(loadEnsembleModel);
  const [ens, setEns] = useState(null);
  const [failed, setFailed] = useState(false);
  const [cursor, setCursor] = useState(null);
  const model = ENSEMBLE_MODELS.find((entry) => entry.id === modelId) ?? ENSEMBLE_MODELS[0];

  useEffect(() => {
    setEns(null);
    setFailed(false);
    setCursor(null);
  }, [location, modelId]);

  useEffect(() => {
    if (!open || ens || !location) return undefined;
    let alive = true;
    fetchEnsemble(location, modelId)
      .then((value) => { if (alive) { setEns(value); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [open, ens, location, modelId]);

  const pickModel = (id) => {
    setModelId(id);
    try { localStorage.setItem(ENSEMBLE_MODEL_KEY, id); } catch { /* 保存不可でも表示は続ける */ }
  };

  // 有効データの範囲内だけ描く（モデルごとに予報期間が違う）。
  const validHours = useMemo(() => {
    if (!ens) return 0;
    let last = 0;
    ens.agreement.forEach((value, i) => { if (value != null) last = i + 1; });
    return Math.min(rangeDays * 24 + 1, last, ens.times.length);
  }, [ens, rangeDays]);

  const chart = (seriesList, { minFixed = null, maxFixed = null, unit = "" } = {}) => {
    if (!ens || validHours === 0) return null;
    const hours = validHours;
    const width = 720;
    const height = 220;
    const pad = { left: 50, right: 12, top: 12, bottom: 28 };
    const all = seriesList.flatMap((item) => item.values.slice(0, hours)).filter((v) => v != null);
    if (all.length === 0) return null;
    let min = minFixed ?? Math.min(...all);
    let max = maxFixed ?? Math.max(...all);
    if (min === max) { min -= 1; max += 1; }
    const x = (i) => pad.left + (i / Math.max(1, hours - 1)) * (width - pad.left - pad.right);
    const y = (v) => pad.top + (1 - (v - min) / (max - min)) * (height - pad.top - pad.bottom);
    const pts = (arr) => arr.slice(0, hours).map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join(" ");
    const band = seriesList.find((item) => item.band);
    const xStep = rangeDays <= 3 ? 12 : rangeDays <= 7 ? 24 : 48;
    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="model-chart" role="img">
        {[0, 0.5, 1].map((f) => {
          const tick = min + (max - min) * f;
          return (
            <g key={f}>
              <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke={tokens.divider} />
              <text x={pad.left - 7} y={y(tick) + 4.5} textAnchor="end" fontSize="13" fill={tokens.textSecondary}>
                {tick.toFixed(0)}{unit}
              </text>
            </g>
          );
        })}
        {band && (
          <polygon
            points={`${pts(band.values)} ${pts(band.band).split(" ").reverse().join(" ")}`}
            fill={tokens.accentText}
            opacity="0.14"
          />
        )}
        {seriesList.filter((item) => !item.band).map((item) => (
          <polyline key={item.key} points={pts(item.values)} fill="none" stroke={item.color} strokeWidth="2" />
        ))}
        {Array.from({ length: Math.floor((hours - 1) / xStep) + 1 }, (_, k) => k * xStep).map((i) => (
          <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : "middle"} fontSize="13" fill={tokens.textSecondary}>
            {formatTime(ens.times[i]).slice(0, 5)}
          </text>
        ))}
      </svg>
    );
  };

  const weatherChart = () => {
    if (!ens || validHours === 0) return null;
    const hours = validHours;
    const width = 720;
    const height = 300;
    const pad = { left: 50, right: 12, top: 16, bottom: 52 };
    const plotH = height - pad.top - pad.bottom;
    const x = (i) => pad.left + (i / Math.max(1, hours - 1)) * (width - pad.left - pad.right);
    const y = (v) => pad.top + (1 - v / 100) * plotH;
    // 種類ごとの累積（下から晴れ→雪）。
    const cumulative = [];
    let running = new Array(hours).fill(0);
    for (const type of ENSEMBLE_WEATHER_TYPES) {
      const lower = running.slice();
      running = running.map((v, i) => v + (ens.weatherShares[type.id][i] ?? 0));
      cumulative.push({ type, lower, upper: running.slice() });
    }
    const area = ({ lower, upper }) => {
      const top = upper.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
      const bottom = lower.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).reverse().join(" ");
      return `${top} ${bottom}`;
    };
    const xStep = rangeDays <= 3 ? 12 : rangeDays <= 7 ? 24 : 48;
    const bandY = height - pad.bottom + 8;
    // 一致度帯は同じ等級の連続区間をまとめる。
    const segments = [];
    for (let i = 0; i < hours; i += 1) {
      const grade = ensembleAgreementGrade(ens.agreement[i]);
      const last = segments[segments.length - 1];
      if (last && last.grade === grade) last.end = i;
      else segments.push({ grade, start: i, end: i });
    }
    const pick = (event) => {
      const rect = event.currentTarget.getBoundingClientRect();
      const ratio = ((event.clientX - rect.left) / rect.width) * width;
      const index = Math.round(((ratio - pad.left) / (width - pad.left - pad.right)) * (hours - 1));
      setCursor(Math.max(0, Math.min(hours - 1, index)));
    };
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="model-chart"
        role="img"
        style={{ touchAction: "pan-y", cursor: "pointer" }}
        onPointerDown={pick}
        onPointerMove={(event) => { if (event.buttons > 0) pick(event); }}
      >
        {[0, 25, 50, 75, 100].map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} stroke={tokens.divider} />
            <text x={pad.left - 7} y={y(tick) + 4.5} textAnchor="end" fontSize="13" fill={tokens.textSecondary}>
              {tick}
            </text>
          </g>
        ))}
        {cumulative.map((item) => (
          <polygon key={item.type.id} points={area(item)} fill={item.type.color} opacity="0.92" />
        ))}
        {ens.thunderShare.slice(0, hours).map((share, i) => (
          share != null && share >= 10 ? (
            <text key={i} x={x(i)} y={pad.top - 3} textAnchor="middle" fontSize="11" fill="#facc15">▲</text>
          ) : null
        ))}
        {cursor != null && cursor < hours && (
          <line x1={x(cursor)} x2={x(cursor)} y1={pad.top} y2={bandY + 16} stroke={tokens.text} strokeWidth="1.5" />
        )}
        {segments.map((segment) => {
          if (!segment.grade) return null;
          const x1 = x(segment.start);
          const x2 = x(Math.min(hours - 1, segment.end + 1));
          return (
            <g key={`${segment.start}-${segment.grade}`}>
              <rect x={x1} y={bandY} width={Math.max(1, x2 - x1)} height="16" fill={AGREEMENT_COLORS[segment.grade]} opacity="0.85" />
              {x2 - x1 > 16 && (
                <text x={(x1 + x2) / 2} y={bandY + 12.5} textAnchor="middle" fontSize="11" fontWeight="700" fill="#111827">
                  {segment.grade}
                </text>
              )}
            </g>
          );
        })}
        {Array.from({ length: Math.floor((hours - 1) / xStep) + 1 }, (_, k) => k * xStep).map((i) => (
          <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : "middle"} fontSize="13" fill={tokens.textSecondary}>
            {formatTime(ens.times[i]).slice(0, 5)}
          </text>
        ))}
      </svg>
    );
  };

  const conv = (arr) => arr.map((v) => (v == null ? null : convertTemp(v, settings.tempUnit)));
  const cursorIndex = cursor != null && cursor < validHours ? cursor : null;
  const breakdown = cursorIndex != null && ens
    ? ENSEMBLE_WEATHER_TYPES
      .map((type) => ({ type, share: ens.weatherShares[type.id][cursorIndex] ?? 0 }))
      .filter((item) => item.share >= 0.5)
      .sort((a, b) => b.share - a.share)
    : [];
  const initLabel = ens?.initTime != null
    ? t.models.initTime(`${new Date(ens.initTime * 1000).toISOString().slice(5, 16).replace("T", " ").replace("-", "/")} UTC`)
    : t.models.ensembleInitUnknown;
  return (
    <Glass className="panel models-panel" radius={20}>
      <div className="models-map-head">
        <h2>{t.models.ensembleTitle}</h2>
        <button type="button" className="primary-button" onClick={() => setOpen((v) => !v)}>
          {open ? t.home.showLess : t.models.mapOpen}
        </button>
      </div>
      {open && (
        <div className="segmented" role="group" aria-label={t.models.ensembleTitle} style={{ borderColor: tokens.divider, flexWrap: "wrap" }}>
          {ENSEMBLE_MODELS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={entry.id === modelId ? "is-active" : ""}
              aria-pressed={entry.id === modelId}
              onClick={() => pickModel(entry.id)}
              style={{ color: tokens.text }}
            >
              {entry.label}
            </button>
          ))}
        </div>
      )}
      <p className="weather-foot" style={{ color: tokens.textTertiary }}>
        {t.models.ensembleNote
          .replace("{model}", model.label)
          .replace("{org}", model.org)
          .replace("{members}", String(ens?.members ?? model.members))
          .replace("{cost}", ensembleApiCost(model).toFixed(0))}
        {open && ens ? ` ${initLabel}` : ""}
      </p>
      {open && failed && !ens && <p style={{ color: tokens.textSecondary }}>{t.models.unconfirmed}</p>}
      {open && !ens && !failed && <p style={{ color: tokens.textSecondary }}>{t.weather.loading}</p>}
      {open && ens && (
        <>
          <p className="weather-foot" style={{ color: tokens.textSecondary }}>
            {t.models.ensembleWeather} · {ens.members} {t.models.ensembleMembersUnit}
          </p>
          {weatherChart()}
          <div className="precip-legend" aria-label={t.models.ensembleWeather}>
            {ENSEMBLE_WEATHER_TYPES.map((type) => (
              <span key={type.id} className="precip-legend-item">
                <span className="precip-legend-swatch" style={{ background: type.color }} />
                {type[locale] ?? type.ja}
              </span>
            ))}
            <span className="precip-legend-item">
              <span style={{ color: "#facc15" }}>▲</span>{t.models.ensembleThunder}
            </span>
          </div>
          {cursorIndex != null && (
            <p className="weather-foot" style={{ color: tokens.textSecondary }}>
              {formatTime(ens.times[cursorIndex])}
              {" · "}
              {breakdown.map((item) => `${item.type[locale] ?? item.type.ja} ${item.share.toFixed(0)}%`).join(" / ")}
              {ens.thunderShare[cursorIndex] >= 0.5
                ? ` / ▲${t.models.ensembleThunder} ${ens.thunderShare[cursorIndex].toFixed(0)}%`
                : ""}
              {" · "}{t.models.ensembleAgreement} {ensembleAgreementGrade(ens.agreement[cursorIndex]) ?? "—"}
              {` (${ens.agreement[cursorIndex]?.toFixed(0) ?? "—"}%)`}
            </p>
          )}
          <p className="weather-foot" style={{ color: tokens.textTertiary }}>{t.models.ensembleWeatherNote}</p>
          <p className="weather-foot" style={{ color: tokens.textTertiary }}>{t.models.ensembleAgreementNote}</p>
          <p className="weather-foot" style={{ color: tokens.textSecondary }}>
            {t.models.ensembleTemp} ({tempUnitLabel(settings.tempUnit)}) · {ens.members}
          </p>
          {chart([
            { key: "band", values: conv(ens.p90), band: conv(ens.p10) },
            { key: "mean", values: conv(ens.mean), color: tokens.text },
          ])}
          <p className="weather-foot" style={{ color: tokens.textSecondary }}>{t.models.ensembleProb} (%)</p>
          {chart([{ key: "prob", values: ens.precipProb, color: "#38bdf8" }], { minFixed: 0, maxFixed: 100 })}
          {ens.stale && (
            <p className="weather-foot" style={{ color: tokens.textTertiary }}>{t.weather.stale}</p>
          )}
        </>
      )}
    </Glass>
  );
}

// ── ECMWF公式メテオグラム ──
// 自前アンサンブルグラフの置き換えではなく、公式図を補完として並べる。
// 開いたときだけ取得し、地点・レイアウト切替時は取り直す（キャッシュは
// データ層が地点格子＋レイアウト＋base_time で保持する）。
const METEOGRAM_LAYOUT_KEY = "mqw.models.meteogramLayout";

function loadMeteogramLayout() {
  try {
    const value = localStorage.getItem(METEOGRAM_LAYOUT_KEY);
    if (METEOGRAM_LAYOUT_IDS.includes(value)) return value;
  } catch {
    // 既定値へ
  }
  return METEOGRAM_LAYOUT_IDS[0];
}

function formatBaseTime(iso) {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const fmt = (value) =>
    new Date(value).toISOString().slice(5, 16).replace("T", " ").replace("-", "/");
  return `${fmt(ms + 9 * 3600 * 1000)} JST / ${fmt(ms)} UTC`;
}

function formatGrid(grid) {
  const lat = `${Math.abs(grid.lat).toFixed(2)}°${grid.lat < 0 ? "S" : "N"}`;
  const lon = `${Math.abs(grid.lon).toFixed(2)}°${grid.lon < 0 ? "W" : "E"}`;
  return `${lat} ${lon}`;
}

function MeteogramSection({ t, location }) {
  const { tokens } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const [layout, setLayout] = useState(loadMeteogramLayout);
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const forceRef = useRef(false);
  const locationKey = location ? `${location.latitude},${location.longitude}` : "";

  useEffect(() => {
    try {
      localStorage.setItem(METEOGRAM_LAYOUT_KEY, layout);
    } catch {
      // 保存できなくても動かす
    }
  }, [layout]);

  // 地点・レイアウトが変わったら前の図を残さない（別地点・別形式の図を
  // 現在のものとして見せない）。再取得失敗時だけ同じ条件の図を stale として残す。
  useEffect(() => {
    setResult((prev) =>
      prev && prev.locationKey === locationKey && prev.layout === layout ? prev : null,
    );
    setFailed(false);
    setZoomed(false);
  }, [locationKey, layout]);

  useEffect(() => {
    if (!open || !location) return undefined;
    let alive = true;
    const force = forceRef.current;
    forceRef.current = false;
    fetchEcmwfMeteogram(location, layout, { force })
      .then((value) => {
        if (alive) {
          setResult({ ...value, locationKey });
          setFailed(false);
        }
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [open, location, locationKey, layout, retryNonce]);

  useEffect(() => {
    setImgLoaded(false);
  }, [result?.href]);

  useEffect(() => {
    if (!zoomed) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") setZoomed(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomed]);

  const retry = () => {
    forceRef.current = true;
    setFailed(false);
    setRetryNonce((value) => value + 1);
  };

  return (
    <Glass className="panel models-panel" radius={20}>
      <div className="models-map-head">
        <h2>{t.models.meteogramTitle}</h2>
        <button type="button" className="primary-button" onClick={() => setOpen((v) => !v)}>
          {open ? t.home.showLess : t.models.mapOpen}
        </button>
      </div>
      <p className="weather-foot" style={{ color: tokens.textTertiary }}>
        {t.models.meteogramNote}
      </p>
      {open && (
        <>
          <div
            className="segmented meteogram-layouts"
            style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}
            role="group"
            aria-label={t.models.meteogramTitle}
          >
            {METEOGRAM_LAYOUT_IDS.map((id) => (
              <button
                key={id}
                type="button"
                className={id === layout ? "is-active" : ""}
                style={{ color: id === layout ? tokens.text : tokens.textSecondary }}
                onClick={() => setLayout(id)}
                aria-pressed={id === layout}
              >
                {t.models.meteogramLayouts[id]}
              </button>
            ))}
          </div>
          {failed && !result && (
            <p style={{ color: tokens.textSecondary }}>
              {t.models.meteogramUnconfirmed}{" "}
              <button type="button" className="secondary-button" onClick={retry}>
                {t.retry}
              </button>
            </p>
          )}
          {!result && !failed && (
            <p style={{ color: tokens.textSecondary }}>{t.weather.loading}</p>
          )}
          {result && (
            <>
              <button
                type="button"
                className="meteogram-image-button"
                onClick={() => setZoomed(true)}
                aria-label={`${t.models.meteogramTitle} ${t.models.meteogramZoomHint}`}
              >
                <img
                  src={result.href}
                  alt={t.models.meteogramTitle}
                  onLoad={() => setImgLoaded(true)}
                  onError={() => setFailed(true)}
                />
              </button>
              {!imgLoaded && !failed && (
                <p style={{ color: tokens.textSecondary }}>{t.weather.loading}</p>
              )}
              <p className="weather-foot" style={{ color: tokens.textSecondary }}>
                {t.models.meteogramCaption(formatBaseTime(result.baseTime), formatGrid(result.grid))}
                {" · "}
                {t.models.meteogramZoomHint}
              </p>
              <p className="weather-foot" style={{ color: tokens.textTertiary }}>
                {t.models.meteogramCredit(result.baseTime.slice(0, 4))}
              </p>
              {failed && (
                <p style={{ color: tokens.textSecondary }}>
                  {t.weather.stale}{" "}
                  <button type="button" className="secondary-button" onClick={retry}>
                    {t.retry}
                  </button>
                </p>
              )}
            </>
          )}
        </>
      )}
      {zoomed && result && createPortal(
        <div
          className="meteogram-zoom"
          role="dialog"
          aria-modal="true"
          aria-label={t.models.meteogramTitle}
          onClick={() => setZoomed(false)}
        >
          <div className="meteogram-zoom-scroll">
            <img
              src={result.href}
              alt={t.models.meteogramTitle}
              onClick={(event) => event.stopPropagation()}
            />
          </div>
          <button
            type="button"
            className="meteogram-zoom-close"
            onClick={() => setZoomed(false)}
          >
            {t.models.meteogramClose}
          </button>
        </div>,
        document.body,
      )}
    </Glass>
  );
}

// ── 鉛直プロファイル ──
function ProfileSection({ t, location, cursor, dataTimes, settings }) {
  const { tokens } = useContext(ThemeContext);
  const [open, setOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setProfile(null);
    setFailed(false);
  }, [location]);

  useEffect(() => {
    if (!open || profile || !location) return undefined;
    let alive = true;
    fetchProfile(location)
      .then((value) => { if (alive) { setProfile(value); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [open, profile, location]);

  const cursorTime = dataTimes?.[cursor];
  const index = profile && cursorTime ? profile.times.indexOf(cursorTime) : -1;

  const renderChart = () => {
    if (!profile || index < 0) return null;
    const width = 720;
    const height = 420;
    const pad = { left: 64, right: 150, top: 14, bottom: 32 };
    const rows = PROFILE_MODEL_IDS.map((id) => ({
      id,
      meta: MODELS.find((m) => m.id === id),
      levels: profile.byModel[id].map((row) => ({
        level: row.level,
        temp: row.temperature[index] ?? null,
        dew: row.dewPoint[index] ?? null,
        windSpeed: row.windSpeed[index] ?? null,
        windDirection: row.windDirection[index] ?? null,
      })),
    }));
    const temps = rows.flatMap((r) => r.levels.map((l) => l.temp)).filter((v) => v != null);
    if (temps.length === 0) return <p style={{ color: tokens.textSecondary }}>{t.models.noData}</p>;
    let min = Math.min(...temps);
    let max = Math.max(...temps);
    const span = Math.max(10, max - min);
    min -= span * 0.08;
    max += span * 0.08;
    const x = (v) => pad.left + ((v - min) / (max - min)) * (width - pad.left - pad.right);
    // 気圧は対数軸（1000hPa下、200hPa上）。
    const y = (level) =>
      pad.top + ((Math.log(level) - Math.log(200)) / (Math.log(1000) - Math.log(200))) * (height - pad.top - pad.bottom);
    const line = (levels, key) =>
      levels
        .filter((l) => l[key] != null && l[key] >= min && l[key] <= max)
        .map((l) => `${x(l[key]).toFixed(1)},${y(l.level).toFixed(1)}`)
        .join(" ");
    const arrowCols = rows.map((_, i) => width - pad.right + 34 + i * 30);
    return (
      <svg viewBox={`0 0 ${width} ${height}`} className="model-chart" role="img">
        {[1000, 850, 700, 500, 300, 200].map((level) => (
          <g key={level}>
            <line x1={pad.left} x2={width - pad.right + 8} y1={y(level)} y2={y(level)} stroke={tokens.divider} />
            <text x={pad.left - 7} y={y(level) + 4.5} textAnchor="end" fontSize="13" fill={tokens.textSecondary}>
              {level}
            </text>
          </g>
        ))}
        {Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4).map((tick) => (
          <text key={tick} x={x(tick)} y={height - 8} textAnchor="middle" fontSize="13" fill={tokens.textSecondary}>
            {convertTemp(tick, settings.tempUnit).toFixed(0)}°
          </text>
        ))}
        {rows.map((row, ri) => (
          <g key={row.id}>
            <polyline points={line(row.levels, "temp")} fill="none" stroke={row.meta.color} strokeWidth="2" />
            <polyline points={line(row.levels, "dew")} fill="none" stroke={row.meta.color} strokeWidth="1.4" strokeDasharray="4 3" opacity="0.75" />
            <text x={arrowCols[ri]} y={pad.top - 2} textAnchor="middle" fontSize="12" fontWeight="700" fill={row.meta.color}>
              {row.meta.label}
            </text>
            {row.levels.map((l) => {
              if (l.windSpeed == null || l.windDirection == null) return null;
              // 風向は「吹いてくる方向」。矢印は風の進む向きに描く。
              const rad = ((l.windDirection + 180) * Math.PI) / 180;
              const len = 7 + Math.min(9, l.windSpeed / 4);
              const cx = arrowCols[ri];
              const cy = y(l.level);
              const dx = Math.sin(rad) * len;
              const dy = -Math.cos(rad) * len;
              return (
                <g key={l.level} stroke={row.meta.color} strokeWidth="1.4">
                  <line x1={cx - dx} y1={cy - dy} x2={cx + dx} y2={cy + dy} />
                  <circle cx={cx + dx} cy={cy + dy} r="1.8" fill={row.meta.color} stroke="none" />
                </g>
              );
            })}
          </g>
        ))}
      </svg>
    );
  };

  return (
    <Glass className="panel models-panel" radius={20}>
      <div className="models-map-head">
        <h2>{t.models.profileTitle}</h2>
        <button type="button" className="primary-button" onClick={() => setOpen((v) => !v)}>
          {open ? t.home.showLess : t.models.mapOpen}
        </button>
      </div>
      <p className="weather-foot" style={{ color: tokens.textTertiary }}>
        {t.models.profileNote.replace("{cost}", PROFILE_API_COST.toFixed(0))}
      </p>
      {open && failed && !profile && <p style={{ color: tokens.textSecondary }}>{t.models.unconfirmed}</p>}
      {open && !profile && !failed && <p style={{ color: tokens.textSecondary }}>{t.weather.loading}</p>}
      {open && profile && index < 0 && (
        <p style={{ color: tokens.textSecondary }}>{t.models.profileOutOfRange}</p>
      )}
      {open && profile && index >= 0 && (
        <>
          <p className="weather-foot" style={{ color: tokens.textSecondary }}>
            {formatTime(cursorTime)} · hPa / {tempUnitLabel(settings.tempUnit)}
            {profile.stale ? ` · ${t.weather.stale}` : ""}
          </p>
          {renderChart()}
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
  const [runTimes, setRunTimes] = useState(null);
  const [prevOn, setPrevOn] = useState(false);
  const [prevRuns, setPrevRuns] = useState(null);
  const [prevLoading, setPrevLoading] = useState(false);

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

  useEffect(() => {
    let alive = true;
    fetchModelRunTimes()
      .then((value) => { if (alive) setRunTimes(value); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!prevOn || !location || !runTimes) return undefined;
    let alive = true;
    setPrevLoading(true);
    fetchPreviousRuns(location, selected, variable, runTimes)
      .then((value) => { if (alive) setPrevRuns(value); })
      .catch(() => { if (alive) setPrevRuns([]); })
      .finally(() => { if (alive) setPrevLoading(false); });
    return () => { alive = false; };
  }, [prevOn, location, selected, variable, runTimes]);

  const rawSeries = useMemo(
    () => (data ? seriesForVariable(data, selected, variable) : []),
    [data, selected, variable],
  );
  const agreement = useMemo(
    () => (data ? agreementScore(rawSeries, variable) : null),
    [data, rawSeries, variable],
  );
  const variableMeta = MODEL_VARIABLES.find((item) => item.id === variable);
  const isTemp = ["temperature_2m", "temperature_850hPa", "dew_point_2m"].includes(variable);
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
  const prevSeries = useMemo(() => {
    if (!prevOn || !prevRuns || !data) return null;
    return prevRuns
      .filter((run) => !run.failed)
      .map((run) => ({
        id: run.id,
        values: alignSeries(data.times, run.times, run.values).map(convert),
      }));
  }, [prevOn, prevRuns, data, variable, settings.tempUnit, settings.windUnit]);
  const prevFailedLabels = prevOn && prevRuns
    ? prevRuns.filter((run) => run.failed).map((run) => MODELS.find((m) => m.id === run.id)?.label).filter(Boolean)
    : [];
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
        <MapComparison t={t} locale={locale} runTimes={runTimes} />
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
                <span>{model.org}・{locale === "ja" ? model.detailJa : model.detailEn}</span>
                {runTimes?.[model.id] != null && (
                  <span>
                    {t.models.initTime(new Date(runTimes[model.id] * 1000).toISOString().slice(5, 16).replace("T", " ").replace("-", "/") + " UTC")}
                  </span>
                )}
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
              prevSeries={prevSeries}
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
        <div className="models-prev-row">
          <button
            type="button"
            className={prevOn ? "primary-button" : "secondary-button"}
            onClick={() => setPrevOn((v) => !v)}
            aria-pressed={prevOn}
          >
            {t.models.prevRun}
          </button>
          {prevOn && prevLoading && (
            <span style={{ color: tokens.textSecondary }}>{t.weather.loading}</span>
          )}
          {prevFailedLabels.length > 0 && (
            <span style={{ color: tokens.textSecondary }}>
              {prevFailedLabels.join("・")}: {t.models.prevRunFailed}
            </span>
          )}
        </div>
        <p className="weather-foot" style={{ color: tokens.textTertiary }}>
          {t.models.prevRunNote.replace("{cost}", String(PREVIOUS_RUN_API_COST))}
        </p>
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
        <p className="weather-foot" style={{ color: tokens.textTertiary }}>
          {t.models.costNote.replace("{cost}", MODELS_API_COST.toFixed(0))}
        </p>
      </Glass>

      {PERMIT_REVIEW_HOLD ? (
        <Glass className="panel models-panel" radius={20}>
          <div className="models-map-head">
            <h2>{t.models.ensembleTitle}</h2>
          </div>
          <p className="weather-foot" style={{ color: tokens.textSecondary }}>{t.models.ensembleHold}</p>
        </Glass>
      ) : (
        <EnsembleSection t={t} locale={locale} location={location} rangeDays={rangeDays} settings={settings} />
      )}
      <MeteogramSection t={t} location={location} />
      <ProfileSection t={t} location={location} cursor={cursor} dataTimes={data?.times} settings={settings} />
      <MapComparison t={t} locale={locale} runTimes={runTimes} />
    </section>
  );
}
