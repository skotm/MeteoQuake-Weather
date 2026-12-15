import { useEffect, useRef, useState } from "react";
import { AMEDAS_ELEMENT_DEFS, windArrowRotation, windDirName } from "../data/jma.js";
import {
  AMEDAS_SERIES_HOURS, amedasDateTimeLabel, amedasStopColor, amedasTimeLabel,
  fetchAmedasSeries, formatAmedasValue, hourTicks, niceTicks,
} from "../data/amedas.js";
import { convertTemp, convertWind, tempUnitLabel, windUnitLabel } from "../data/units.js";

// アメダス観測点の詳細（現在値＋推移ミニグラフ）と時刻巻き戻しスライダー。
// colors: { text, ink }（ink は "255,255,255" 形式）。地図はテーマ色、
// ホームの濃いガラス上では白系を渡す。

/* 時刻スライダー（過去3時間・10分刻み）。frames は古い→新しい ms 配列。
   過去を見ている間は時刻を橙色にする。取得失敗時はその旨を明示し、
   表示中のコマが古いままであることを隠さない。 */
export function AmedasTimeSlider({ t, frames, index, onChange, state = "ok", note = null }) {
  if (!frames?.length) return null;
  const last = frames.length - 1;
  const idx = Math.min(Math.max(index, 0), last);
  const isLatest = idx === last;
  const sub = state === "failed"
    ? t.map.layerUnconfirmed
    : state === "loading"
      ? t.weather.loading
      : isLatest
        ? t.amedas.latest
        : t.amedas.minutesAgo(Math.round((frames[last] - frames[idx]) / 60000));
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
      <div style={{ flexShrink: 0, width: 84, lineHeight: 1.2 }}>
        <div style={{
          fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums",
          color: isLatest ? "inherit" : "#FF9F0A",
        }}>
          {amedasTimeLabel(frames[idx])}
        </div>
        <div style={{ fontSize: 10, opacity: 0.65, whiteSpace: "nowrap" }}>
          {note ? `${sub} · ${note}` : sub}
        </div>
      </div>
      <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
        <div style={{ position: "absolute", left: 5, right: 5, top: "50%", transform: "translateY(-50%)", height: 20, pointerEvents: "none" }}>
          {frames.map((ms, i) => {
            const hour = ms % 3600000 === 0;
            return (
              <div key={ms} style={{
                position: "absolute", left: `${last > 0 ? (i / last) * 100 : 0}%`, top: 0,
                transform: "translateX(-50%)", width: i === last ? 2 : 1,
                height: i === last ? 20 : hour ? 16 : 10, borderRadius: 1,
                background: i === last ? "#0A84FF" : "currentColor", opacity: i === last ? 1 : hour ? 0.35 : 0.16,
              }} />
            );
          })}
        </div>
        <input
          type="range" min={0} max={last} step={1} value={idx}
          onChange={(event) => onChange(Number(event.target.value))}
          aria-label={t.amedas.timeSlider}
          style={{ position: "relative", display: "block", width: "100%", accentColor: "#0A84FF" }}
        />
      </div>
    </div>
  );
}

const CHART_W = 300;
const CHART_H = 118;
const PAD_L = 32;
const PAD_R = 10;
const PAD_T = 12;
const PAD_B = 22;

// 縦軸・横軸（正時）の目盛り付きミニグラフ。なぞった位置の値は吹き出しで出し、
// 位置はグラフ間で共有する（同じ時刻の気温・降水・風を同時に見られる）。
function MiniChart({ t, title, unit, decimals = 1, rows, pick, kind, color, colors, hoverIdx, onHover }) {
  const svgRef = useRef(null);
  const gradId = useRef(`amedas-grad-${Math.random().toString(36).slice(2, 8)}`).current;
  const pts = rows.map((row) => ({ t: row.timeMs, v: pick(row) }));
  const vals = pts.map((p) => p.v).filter((v) => v != null);
  if (vals.length === 0) {
    return (
      <div style={{ fontSize: 11, color: `rgba(${colors.ink},0.55)`, padding: "8px 0" }}>
        {title}: {t.amedas.noData}
      </div>
    );
  }
  const rawMin = kind === "bar" ? 0 : Math.min(...vals);
  const rawMax = Math.max(...vals);
  const allZeroBar = kind === "bar" && rawMax === 0;
  // 降水は0〜1mmの目盛りを最低限確保（0.1mmで棒が極端に伸びないように）
  const axis = niceTicks(rawMin, kind === "bar" ? Math.max(rawMax, 1) : rawMax, 3);
  const t0 = pts[0].t;
  const t1 = pts[pts.length - 1].t > t0 ? pts[pts.length - 1].t : t0 + 1;
  const plotW = CHART_W - PAD_L - PAD_R;
  const plotH = CHART_H - PAD_T - PAD_B;
  const x = (ms) => PAD_L + ((ms - t0) / (t1 - t0)) * plotW;
  const y = (v) => PAD_T + plotH - ((v - axis.min) / (axis.max - axis.min)) * plotH;
  const bw = Math.max(1.5, (plotW / Math.max(1, pts.length)) * (pts.length > 40 ? 0.8 : 0.7));

  let path = "";
  let area = "";
  let pen = false;
  let lastX = null;
  for (const p of pts) {
    if (p.v == null) {
      if (pen && lastX != null) area += `L${lastX.toFixed(1)},${(PAD_T + plotH).toFixed(1)} Z `;
      pen = false;
      continue;
    }
    const px = x(p.t).toFixed(1);
    const py = y(p.v).toFixed(1);
    path += `${pen ? "L" : "M"}${px},${py} `;
    area += pen ? `L${px},${py} ` : `M${px},${(PAD_T + plotH).toFixed(1)} L${px},${py} `;
    pen = true;
    lastX = x(p.t);
  }
  if (pen && lastX != null) area += `L${lastX.toFixed(1)},${(PAD_T + plotH).toFixed(1)} Z`;

  const hp = hoverIdx != null ? pts[hoverIdx] : null;
  const lastPt = [...pts].reverse().find((p) => p.v != null);
  const handle = (event) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const px = ((event.clientX - rect.left) / rect.width) * CHART_W;
    let best = 0;
    let bestD = Infinity;
    pts.forEach((p, i) => {
      const d = Math.abs(x(p.t) - px);
      if (d < bestD) { bestD = d; best = i; }
    });
    onHover(best);
  };

  let tip = null;
  if (hp && hp.v != null) {
    const label = `${amedasTimeLabel(hp.t)}  ${formatAmedasValue(hp.v, decimals)}${unit}`;
    const w = label.length * 5.6 + 14;
    const h = 18;
    const tx = Math.min(Math.max(x(hp.t) - w / 2, PAD_L), CHART_W - PAD_R - w);
    const ty = Math.max(1, y(hp.v) - h - 8);
    tip = { label, w, h, tx, ty };
  }

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: 11.5, marginBottom: 3 }}>
        <span style={{ fontWeight: 700 }}>
          {title} <span style={{ fontWeight: 500, color: `rgba(${colors.ink},0.55)` }}>{unit}</span>
        </span>
        <span style={{ fontVariantNumeric: "tabular-nums", color: `rgba(${colors.ink},0.65)` }}>
          {allZeroBar
            ? t.amedas.noRain
            : t.amedas.minMax(formatAmedasValue(Math.min(...vals), decimals), formatAmedasValue(Math.max(...vals), decimals))}
        </span>
      </div>
      <div style={{ background: `rgba(${colors.ink},0.05)`, borderRadius: 10, padding: "2px 0" }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          width="100%"
          style={{ display: "block", touchAction: "pan-y", cursor: "crosshair" }}
          onPointerDown={(event) => { event.stopPropagation(); handle(event); }}
          onPointerMove={handle}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.30" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {axis.ticks.map((v) => (
            <g key={v}>
              <line x1={PAD_L} x2={CHART_W - PAD_R} y1={y(v)} y2={y(v)} stroke={`rgba(${colors.ink},${v === axis.min ? 0.28 : 0.1})`} strokeWidth="1" />
              <text x={PAD_L - 5} y={y(v) + 3} fontSize="9.5" textAnchor="end" fill={`rgba(${colors.ink},0.55)`}>
                {formatAmedasValue(v, axis.decimals)}
              </text>
            </g>
          ))}
          {hourTicks(t0, t1).map((ms) => (
            <g key={ms}>
              <line x1={x(ms)} x2={x(ms)} y1={PAD_T} y2={PAD_T + plotH} stroke={`rgba(${colors.ink},0.08)`} strokeWidth="1" />
              <line x1={x(ms)} x2={x(ms)} y1={PAD_T + plotH} y2={PAD_T + plotH + 3} stroke={`rgba(${colors.ink},0.35)`} strokeWidth="1" />
              <text x={x(ms)} y={CHART_H - 6} fontSize="9.5" textAnchor="middle" fill={`rgba(${colors.ink},0.55)`}>
                {amedasTimeLabel(ms)}
              </text>
            </g>
          ))}
          {kind === "bar"
            ? pts.map((p, i) => (p.v == null || p.v <= 0 ? null : (
              <rect
                key={i} x={x(p.t) - bw / 2} y={y(p.v)} width={bw}
                height={Math.max(1, PAD_T + plotH - y(p.v))} fill={color}
                opacity={hoverIdx == null || hoverIdx === i ? 1 : 0.5} rx="1.5"
              />
            )))
            : (
              <>
                <path d={area} fill={`url(#${gradId})`} stroke="none" />
                <path d={path} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
                {!hp && lastPt && <circle cx={x(lastPt.t)} cy={y(lastPt.v)} r="3.6" fill={color} stroke="#fff" strokeWidth="1.5" />}
              </>
            )}
          {hp && (
            <>
              <line x1={x(hp.t)} x2={x(hp.t)} y1={PAD_T} y2={PAD_T + plotH} stroke={`rgba(${colors.ink},0.5)`} strokeWidth="1" strokeDasharray="3 3" />
              {hp.v != null && kind !== "bar" && <circle cx={x(hp.t)} cy={y(hp.v)} r="4.2" fill={color} stroke="#fff" strokeWidth="1.6" />}
            </>
          )}
          {tip && (
            <g pointerEvents="none">
              <rect x={tip.tx} y={tip.ty} width={tip.w} height={tip.h} rx="7" fill="rgba(20,20,24,0.86)" />
              <text x={tip.tx + tip.w / 2} y={tip.ty + 12.4} fontSize="10.5" fontWeight="700" textAnchor="middle" fill="#fff">
                {tip.label}
              </text>
            </g>
          )}
          {hp && hp.v == null && (
            <text x={x(hp.t)} y={PAD_T + 10} fontSize="10" textAnchor="middle" fill={`rgba(${colors.ink},0.6)`}>
              {amedasTimeLabel(hp.t)} {t.amedas.missing}
            </text>
          )}
        </svg>
      </div>
    </div>
  );
}

function WindMark({ rot, color }) {
  return (
    <svg width="16" height="16" viewBox="-11 -11 22 22" aria-hidden="true" style={{ flexShrink: 0 }}>
      {rot == null
        ? <circle r="3.5" fill="none" stroke={color} strokeWidth="1.6" />
        : <path transform={`rotate(${rot})`} d="M0,-9 L5.5,6 L0,3 L-5.5,6 Z" fill={color} />}
    </svg>
  );
}

const chunk = (arr, n) => Array.from(
  { length: Math.ceil(arr.length / n) },
  (_, i) => arr.slice(i * n, i * n + n),
);

/* 観測点の詳細。entry は表示中のコマの現在値（normalizeAmedasEntry 形式、
   ホームの最寄り値も同形）。推移は観測点の時系列ファイルから取得する。
   showHero=false（ホーム）では見出しと大きな気温・風を省く。 */
export function AmedasDetailPanel({
  t, locale, settings, colors, station, entry, timeMs, latestMs, showHero = true, onClose = null,
}) {
  const [series, setSeries] = useState(null); // null=読み込み中、"failed"=取得不可
  const [hoverIdx, setHoverIdx] = useState(null);
  const [rangeHours, setRangeHours] = useState(6);
  const code = station?.code;
  useEffect(() => {
    if (!code || latestMs == null) return undefined;
    let alive = true;
    setSeries(null);
    setHoverIdx(null);
    fetchAmedasSeries(code, latestMs, rangeHours)
      .then((rows) => { if (alive) setSeries(rows); })
      .catch(() => { if (alive) setSeries("failed"); });
    return () => { alive = false; };
  }, [code, latestMs, rangeHours]);

  if (!station) return null;
  const observed = entry?.observed ? new Set(entry.observed) : null;
  const has = (key) => (observed ? observed.has(key) : entry?.[key] != null);
  const tempUnit = tempUnitLabel(settings?.tempUnit);
  const windUnit = windUnitLabel(settings?.windUnit);
  const fmtTemp = (v) => formatAmedasValue(convertTemp(v, settings?.tempUnit), 1);
  const fmtWind = (v) => formatAmedasValue(convertWind(v, settings?.windUnit), 1);

  const statDefs = [
    ["precipitation10m", t.amedas.precipitation10m, (v) => `${formatAmedasValue(v, 1)}mm`],
    ["precipitation1h", t.amedas.precipitation1h, (v) => `${formatAmedasValue(v, 1)}mm`],
    ["precipitation3h", t.amedas.precipitation3h, (v) => `${formatAmedasValue(v, 1)}mm`],
    ["precipitation24h", t.amedas.precipitation24h, (v) => `${formatAmedasValue(v, 1)}mm`],
    ["gust", t.amedas.gust, (v) => `${windDirName(entry.gustDirection, locale) ?? ""} ${fmtWind(v)}${windUnit}`.trim()],
    ["humidity", t.amedas.humidity, (v) => `${formatAmedasValue(v, 0)}%`],
    ["pressure", t.amedas.pressure, (v) => `${formatAmedasValue(v, 1)}hPa`],
    ["sun1h", t.amedas.sun1h, (v) => `${formatAmedasValue(v, 1)}h`],
    ["snow", t.amedas.snow, (v) => `${formatAmedasValue(v, 0)}cm`],
    ["maxTemp", t.amedas.maxTemp, (v) => `${fmtTemp(v)}${tempUnit}`],
    ["minTemp", t.amedas.minTemp, (v) => `${fmtTemp(v)}${tempUnit}`],
  ];
  const stats = entry
    ? statDefs.filter(([key]) => has(key)).map(([key, label, fmt]) => ({ label, text: fmt(entry[key]) }))
    : [];
  const hair = `0.5px solid rgba(${colors.ink},0.14)`;
  const heroColor = entry?.temp != null ? amedasStopColor(AMEDAS_ELEMENT_DEFS.temp.stops, entry.temp) : null;
  const windDir = entry ? windDirName(entry.windDirection, locale) : null;
  const chartProps = { t, rows: Array.isArray(series) ? series : [], colors, hoverIdx, onHover: setHoverIdx };
  const hasHumidity = Array.isArray(series) && series.some((row) => row.humidity != null);

  return (
    <div style={{ color: colors.text, textAlign: "left" }}>
      {showHero && (
        <>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {locale === "ja" ? station.nameJa : station.nameEn}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, fontSize: 11.5, color: `rgba(${colors.ink},0.55)` }}>
                <span>{t.map.amedas} {station.code}</span>
                <span style={{ flex: 1 }} />
                {timeMs != null && <span style={{ whiteSpace: "nowrap" }}>{t.amedas.observedAt(amedasDateTimeLabel(timeMs))}</span>}
              </div>
            </div>
            {onClose && (
              <button
                type="button" className="map-toggle" onClick={onClose} aria-label={t.home.close}
                style={{ borderColor: `rgba(${colors.ink},0.2)`, color: colors.text }}
              >
                ✕
              </button>
            )}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", padding: "8px 0 10px", marginTop: 6, borderTop: hair, borderBottom: hair }}>
            <div style={{ textAlign: "center" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 5, height: 16, fontSize: 11, fontWeight: 700, color: `rgba(${colors.ink},0.6)` }}>
                {heroColor && <span style={{ width: 8, height: 8, borderRadius: 4, background: heroColor, boxShadow: `0 0 0 1px rgba(${colors.ink},0.15)` }} />}
                {t.amedas.temp}
              </div>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 3 }}>
                <span style={{ fontSize: 32, fontWeight: 800, lineHeight: 1.15, fontVariantNumeric: "tabular-nums" }}>
                  {entry?.temp != null ? fmtTemp(entry.temp) : "--"}
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: `rgba(${colors.ink},0.55)` }}>{tempUnit}</span>
              </div>
            </div>
            <div style={{ textAlign: "center", borderLeft: hair }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 4, height: 16, fontSize: 11, fontWeight: 700, color: `rgba(${colors.ink},0.6)` }}>
                {entry && has("wind") && <WindMark rot={windArrowRotation(entry.windDirection)} color="#26a69a" />}
                {t.amedas.wind}{windDir ? ` ${windDir}` : ""}
              </div>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 3 }}>
                <span style={{ fontSize: 32, fontWeight: 800, lineHeight: 1.15, fontVariantNumeric: "tabular-nums" }}>
                  {entry?.wind != null ? fmtWind(entry.wind) : "--"}
                </span>
                <span style={{ fontSize: 13, fontWeight: 700, color: `rgba(${colors.ink},0.55)` }}>{windUnit}</span>
              </div>
            </div>
          </div>
        </>
      )}
      {!entry && (
        <div style={{ padding: "8px 0", fontSize: 12, color: `rgba(${colors.ink},0.6)`, textAlign: "center" }}>
          {t.amedas.noValueAtTime}
        </div>
      )}
      {stats.length > 0 && (
        <div style={{ marginTop: 10 }}>
          {chunk(stats, 4).map((row, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: `repeat(${row.length}, 1fr)`, columnGap: 6, marginTop: i > 0 ? 8 : 0 }}>
              {row.map((stat, j) => (
                <div key={stat.label} style={{
                  textAlign: "center", minWidth: 0,
                  borderLeft: j > 0 ? hair : "none", paddingLeft: j > 0 ? 6 : 0,
                }}>
                  <div style={{ fontSize: 9.5, fontWeight: 700, color: `rgba(${colors.ink},0.55)`, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {stat.label}
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {stat.text}
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "12px 0 0" }}>
        <span style={{ fontSize: 11.5, fontWeight: 600, color: `rgba(${colors.ink},0.6)` }}>
          {t.amedas.trend(rangeHours)}{" "}
          <span style={{ fontWeight: 500, opacity: 0.8 }}>{t.amedas.trendHint}</span>
        </span>
        <div style={{ display: "flex", gap: 4 }}>
          {AMEDAS_SERIES_HOURS.map((hours) => (
            <button
              key={hours} type="button" onClick={() => setRangeHours(hours)}
              aria-pressed={rangeHours === hours}
              style={{
                fontSize: 11, fontWeight: 700, padding: "3px 9px", borderRadius: 999,
                border: `0.5px solid rgba(${colors.ink},0.18)`, cursor: "pointer",
                background: rangeHours === hours ? "#0A84FF" : `rgba(${colors.ink},0.06)`,
                color: rangeHours === hours ? "#fff" : colors.text,
              }}
            >
              {hours}h
            </button>
          ))}
        </div>
      </div>
      {series == null && (
        <div style={{ fontSize: 12, color: `rgba(${colors.ink},0.55)`, padding: "16px 4px", textAlign: "center" }}>
          {t.weather.loading}
        </div>
      )}
      {series === "failed" && (
        <div style={{ fontSize: 12, color: `rgba(${colors.ink},0.55)`, padding: "16px 4px", textAlign: "center" }}>
          {t.amedas.trendUnconfirmed}
        </div>
      )}
      {Array.isArray(series) && series.length > 0 && (
        <>
          <MiniChart {...chartProps} title={t.amedas.temp} unit={tempUnit} kind="line" color="#ff7043"
            pick={(row) => convertTemp(row.temp, settings?.tempUnit)} />
          <MiniChart {...chartProps} title={t.amedas.precip10mChart} unit="mm" kind="bar" color="#2196f3"
            pick={(row) => row.precip10m} />
          <MiniChart {...chartProps} title={t.map.amedasElements.wind} unit={windUnit} kind="line" color="#26a69a"
            pick={(row) => convertWind(row.wind, settings?.windUnit)} />
          {hasHumidity && (
            <MiniChart {...chartProps} title={t.amedas.humidity} unit="%" decimals={0} kind="line" color="#42a5f5"
              pick={(row) => row.humidity} />
          )}
        </>
      )}
      {Array.isArray(series) && series.length === 0 && (
        <div style={{ fontSize: 12, color: `rgba(${colors.ink},0.55)`, padding: "16px 4px", textAlign: "center" }}>
          {t.amedas.trendUnconfirmed}
        </div>
      )}
    </div>
  );
}
