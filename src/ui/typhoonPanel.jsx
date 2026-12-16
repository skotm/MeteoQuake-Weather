import { useEffect, useState } from "react";
import { typhoonDisplayName, typhoonTimeLabel } from "../data/typhoon.js";

// 台風の一覧と詳細カード。気象庁の発表を表示するだけで、独自の予報はしない。
// 一覧をタップすると選択され、地図がその台風へ移動する（onSelect）。
// 詳細カードは予報タイムラインのタップでその時刻の予報に切り替わる。
// colors: { text, ink }（ink は "255,255,255" 形式）。

// 大きさ・強さバッジの色（気象庁の階級表現に対応）。
function scaleBadgeColor(scale) {
  if (scale === "超大型") return { bg: "#C0392B", fg: "#fff" };
  if (scale === "大型") return { bg: "#E3B62B", fg: "#2B2200" };
  return null;
}

function intensityBadgeColor(intensity) {
  if (intensity === "猛烈な") return { bg: "#8E44AD", fg: "#fff" };
  if (intensity === "非常に強い") return { bg: "#C0392B", fg: "#fff" };
  if (intensity === "強い") return { bg: "#E3B62B", fg: "#2B2200" };
  return null;
}

function Badges({ t, scale, intensity, small = false }) {
  const badges = [
    [scale, scaleBadgeColor(scale), t.typhoon.scaleNames[scale] ?? scale],
    [intensity, intensityBadgeColor(intensity), t.typhoon.intensityNames[intensity] ?? intensity],
  ].filter(([value, color]) => value && color);
  if (badges.length === 0) return null;
  return (
    <span style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
      {badges.map(([value, color, label]) => (
        <span
          key={value}
          style={{
            fontSize: small ? 9.5 : 11, fontWeight: 800, whiteSpace: "nowrap",
            padding: small ? "1px 6px" : "2px 8px", borderRadius: small ? 6 : 7,
            background: color.bg, color: color.fg,
          }}
        >
          {label}
        </span>
      ))}
    </span>
  );
}

function valueText(value) {
  return value == null ? "―" : value;
}

function DetailCard({ t, locale, colors, typhoon, detail, onSelectDetail }) {
  const isForecast = detail.advancedHours != null;
  const timeText = typhoonTimeLabel(detail.timeMs, locale);
  const timeLabel = timeText
    ? (isForecast ? t.typhoon.forecastAt(timeText) : t.typhoon.observedAt(timeText))
    : (isForecast ? t.map.forecast : t.typhoon.current);
  const course = detail.course
    ? (t.typhoon.courseNames[detail.course] ?? detail.course)
    : t.typhoon.almostStationary;
  const primary = [
    { label: t.typhoon.pressure, value: valueText(detail.pressure), unit: "hPa" },
    { label: t.typhoon.maxWind, value: valueText(detail.maxWind), unit: "m/s" },
  ];
  const secondary = [
    { label: t.typhoon.gust, value: valueText(detail.maxGust), unit: detail.maxGust == null ? "" : "m/s" },
    { label: t.typhoon.moveSpeed, value: valueText(detail.speedKmh), unit: detail.speedKmh == null ? "" : "km/h" },
    { label: t.typhoon.moveDir, value: course, unit: "" },
  ];
  if (isForecast && detail.radiusKm) {
    secondary.push({ label: t.typhoon.circleRadius, value: detail.radiusKm, unit: "km" });
  }
  const timeline = [null, ...typhoon.forecasts]; // null = 現在

  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <strong style={{ fontSize: 16, lineHeight: 1.2 }}>
          {typhoonDisplayName({ ...typhoon, category: detail.category ?? typhoon.category }, locale)}
        </strong>
        <Badges t={t} scale={detail.scale} intensity={detail.intensity} />
        <span style={{ flex: 1 }} />
        <span style={{ fontSize: 11, color: `rgba(${colors.ink},0.55)`, whiteSpace: "nowrap" }}>
          {timeLabel}
        </span>
      </div>

      <div style={{
        marginTop: 8, padding: "8px 12px", borderRadius: 14,
        border: `0.5px solid rgba(${colors.ink},0.14)`,
      }}>
        <div style={{
          display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", columnGap: 8,
          paddingBottom: 6, marginBottom: 6,
          borderBottom: `0.5px solid rgba(${colors.ink},0.12)`,
        }}>
          {primary.map((stat) => (
            <div key={stat.label} style={{ textAlign: "center" }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: `rgba(${colors.ink},0.6)` }}>
                {stat.label}
              </div>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 3 }}>
                <span style={{ fontSize: 27, fontWeight: 800, lineHeight: 1.15, fontVariantNumeric: "tabular-nums" }}>
                  {stat.value}
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: `rgba(${colors.ink},0.5)` }}>
                  {stat.unit}
                </span>
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${secondary.length}, minmax(0, 1fr))`, columnGap: 6 }}>
          {secondary.map((stat, index) => (
            <div
              key={stat.label}
              style={{
                textAlign: "center", minWidth: 0,
                borderLeft: index > 0 ? `0.5px solid rgba(${colors.ink},0.12)` : "none",
                paddingLeft: index > 0 ? 6 : 0,
              }}
            >
              <div style={{
                fontSize: 9.5, fontWeight: 700, color: `rgba(${colors.ink},0.55)`,
                whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
              }}>
                {stat.label}
              </div>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "center", gap: 2 }}>
                <span style={{ fontSize: 15, fontWeight: 700, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                  {stat.value}
                </span>
                {stat.unit && (
                  <span style={{ fontSize: 9.5, fontWeight: 600, color: `rgba(${colors.ink},0.5)` }}>
                    {stat.unit}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {typhoon.forecasts.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: `rgba(${colors.ink},0.55)`, marginBottom: 4 }}>
            {t.typhoon.timeline}
          </div>
          <div style={{ borderRadius: 14, border: `0.5px solid rgba(${colors.ink},0.14)`, padding: "2px 4px" }}>
            {timeline.map((entry, index) => {
              const selected = entry == null
                ? !isForecast
                : isForecast && entry.advancedHours === detail.advancedHours;
              const row = entry ?? typhoon;
              return (
                <div key={entry == null ? "current" : entry.advancedHours}>
                  {index > 0 && (
                    <div style={{ height: 0.5, background: `rgba(${colors.ink},0.1)`, marginLeft: 12 }} />
                  )}
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSelectDetail(entry)}
                    style={{
                      width: "100%", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
                      padding: "8px 12px", textAlign: "left", border: "none", cursor: "pointer",
                      borderRadius: 11, color: colors.text,
                      background: selected ? `rgba(${colors.ink},0.08)` : "transparent",
                      font: "inherit",
                    }}
                  >
                    <span style={{
                      fontSize: 13, fontWeight: selected ? 800 : 600, flexShrink: 0,
                      color: selected ? colors.text : `rgba(${colors.ink},0.78)`,
                    }}>
                      {entry == null ? t.typhoon.current : typhoonTimeLabel(entry.timeMs, locale)}
                    </span>
                    <Badges t={t} scale={row.scale} intensity={row.intensity} small />
                    <span style={{ flex: 1 }} />
                    <span style={{
                      fontSize: 12.5, color: `rgba(${colors.ink},0.6)`, whiteSpace: "nowrap",
                      fontVariantNumeric: "tabular-nums",
                    }}>
                      {valueText(row.pressure)}hPa / {valueText(row.maxWind)}m/s
                      {entry?.radiusKm ? ` / ±${entry.radiusKm}km` : ""}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// state: "loading" | "ok" | "none" | "failed"
export function TyphoonPanel({ t, locale, colors, typhoons, state, selectedId, onSelect }) {
  const selected = typhoons.find((item) => item.id === selectedId) ?? typhoons[0] ?? null;
  const [detailHours, setDetailHours] = useState(null);
  // 台風を切り替えたら詳細は「現在」に戻す。
  useEffect(() => { setDetailHours(null); }, [selected?.id]);
  const detail = selected
    ? (selected.forecasts.find((entry) => entry.advancedHours === detailHours) ?? selected)
    : null;

  return (
    <div style={{ color: colors.text }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ fontSize: 14 }}>{t.typhoon.title}</strong>
        <span style={{ fontSize: 11, color: `rgba(${colors.ink},0.55)` }}>
          {t.typhoon.sourceNote}
        </span>
      </div>
      {state === "failed" ? (
        <div style={{ padding: "14px 0 4px", fontSize: 13, color: `rgba(${colors.ink},0.6)` }}>
          {t.typhoon.failed}
        </div>
      ) : state === "none" || (state === "ok" && typhoons.length === 0) ? (
        <div style={{ padding: "14px 0 4px", fontSize: 13, color: `rgba(${colors.ink},0.6)` }}>
          {t.typhoon.none}
        </div>
      ) : typhoons.length === 0 ? (
        <div style={{ padding: "14px 0 4px", fontSize: 13, color: `rgba(${colors.ink},0.6)` }}>
          {t.weather.loading}
        </div>
      ) : (
        <>
          <div style={{ marginTop: 6 }}>
            {typhoons.map((item, index) => {
              const isSelected = selected?.id === item.id;
              return (
                <div key={item.id}>
                  {index > 0 && (
                    <div style={{ height: 0.5, background: `rgba(${colors.ink},0.1)`, marginLeft: 12 }} />
                  )}
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onSelect?.(item)}
                    style={{
                      width: "100%", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap",
                      padding: "9px 12px", textAlign: "left", border: "none", cursor: "pointer",
                      borderRadius: 11, font: "inherit",
                      background: isSelected ? `rgba(${colors.ink},0.08)` : "transparent",
                    }}
                  >
                    <span style={{
                      fontSize: 14, fontWeight: isSelected ? 800 : 600, flex: 1, minWidth: 0,
                      color: item.weakened ? `rgba(${colors.ink},0.55)` : "#0A84FF",
                    }}>
                      {typhoonDisplayName(item, locale)}
                    </span>
                    <Badges t={t} scale={item.scale} intensity={item.intensity} small />
                    <span style={{
                      fontSize: 13, color: `rgba(${colors.ink},0.7)`, whiteSpace: "nowrap",
                      fontVariantNumeric: "tabular-nums",
                    }}>
                      {valueText(item.pressure)}hPa / {valueText(item.maxWind)}m/s
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          {selected && detail && (
            <DetailCard
              t={t}
              locale={locale}
              colors={colors}
              typhoon={selected}
              detail={detail}
              onSelectDetail={(entry) => setDetailHours(entry?.advancedHours ?? null)}
            />
          )}
        </>
      )}
    </div>
  );
}
