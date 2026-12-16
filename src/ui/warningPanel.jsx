import { useMemo, useState } from "react";
import {
  WARNING_LEVEL_COLOR, WARNING_LEVEL_TEXT, groupWarningKinds,
} from "../data/jma.js";

// 発表中の警報・注意報の区域一覧。種類（レベル順）→都道府県→市区町村の
// 階層で、市区町村チップをタップすると地図がその区域へ移動する（onSelect）。
// 全国的な発表では件数が膨らむため、種類ごとは既定で折りたたむ。
// ただし危険警報以上と、全体が少ないときは最初から開いておく。
// state: "loading" | "ok" | "failed"（取得失敗と「発表なし」を分ける）
// colors: { text, ink }（ink は "255,255,255" 形式）。

function KindBadge({ level, label }) {
  return (
    <span style={{
      display: "inline-block", flexShrink: 0,
      fontSize: 11, fontWeight: 800, whiteSpace: "nowrap",
      padding: "2px 7px", borderRadius: 5,
      background: WARNING_LEVEL_COLOR[level],
      color: WARNING_LEVEL_TEXT[level],
      border: level === 4 ? "1px solid rgba(255,255,255,0.45)" : "1px solid transparent",
    }}>
      {label}
    </span>
  );
}

export function WarningPanel({ t, locale, colors, areas, state, stale, selectedCode, onSelect }) {
  const groups = useMemo(() => groupWarningKinds(areas), [areas]);
  // null = 既定の開閉（危険警報以上・全体が少ないときだけ開く）。
  // 一度でも開閉したら、その状態を明示的に保持する。
  const [expanded, setExpanded] = useState(null);
  const defaultOpen = (group) => group.level >= 3 || areas.length <= 20;
  const isOpen = (group) => (expanded ? expanded.has(group.code) : defaultOpen(group));
  const toggle = (group) => {
    const next = new Set(expanded ?? groups.filter(defaultOpen).map((item) => item.code));
    if (next.has(group.code)) next.delete(group.code);
    else next.add(group.code);
    setExpanded(next);
  };

  return (
    <div style={{ color: colors.text }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <strong style={{ fontSize: 14 }}>{t.warnings.title}</strong>
        <span className="map-warning-legend" style={{ fontSize: 11, color: `rgba(${colors.ink},0.6)` }}>
          {[1, 2, 3, 4].map((level) => (
            <span key={level} className="map-warning-legend-item">
              <span
                className="map-warning-legend-swatch"
                style={{ background: WARNING_LEVEL_COLOR[level], borderColor: `rgba(${colors.ink},0.3)` }}
              />
              {t.map.warningLevels[level - 1]}
            </span>
          ))}
        </span>
      </div>
      {state === "failed" ? (
        <div style={{ padding: "12px 0 4px", fontSize: 13, color: `rgba(${colors.ink},0.65)` }}>
          {t.warnings.unconfirmed}
        </div>
      ) : state !== "ok" ? (
        <div style={{ padding: "12px 0 4px", fontSize: 13, color: `rgba(${colors.ink},0.65)` }}>
          {t.warnings.loading}
        </div>
      ) : areas.length === 0 ? (
        <div style={{ padding: "12px 0 4px", fontSize: 13, color: `rgba(${colors.ink},0.65)` }}>
          {t.warnings.none}
          {stale ? ` · ${t.warnings.stale}` : ""}
        </div>
      ) : (
        <>
          <div style={{ marginTop: 4, fontSize: 11, color: `rgba(${colors.ink},0.55)` }}>
            {t.warnings.listHint}
            {stale ? ` · ${t.warnings.stale}` : ""}
          </div>
          <div style={{ marginTop: 4 }}>
            {groups.map((group, index) => {
              const open = isOpen(group);
              return (
                <div key={group.code}>
                  {index > 0 && (
                    <div style={{ height: 0.5, background: `rgba(${colors.ink},0.1)` }} />
                  )}
                  <button
                    type="button"
                    className="warning-group-button"
                    aria-expanded={open}
                    onClick={() => toggle(group)}
                    style={{
                      width: "100%", display: "flex", alignItems: "center", gap: 7,
                      padding: "8px 2px", textAlign: "left", border: "none", cursor: "pointer",
                      background: "transparent", font: "inherit", color: colors.text,
                    }}
                  >
                    <KindBadge level={group.level} label={locale === "ja" ? group.ja : group.en} />
                    <span style={{ fontSize: 12, fontWeight: 600, color: `rgba(${colors.ink},0.55)` }}>
                      {t.warnings.municipalityCount(group.areas.length)}
                    </span>
                    <span style={{ flex: 1 }} />
                    <span
                      aria-hidden="true"
                      className="warning-chevron"
                      style={{
                        // 回転しても右端からはみ出さないよう、箱の幅を
                        // 回転後の見かけ幅（高さ）と同じ14pxにしておく。
                        display: "inline-block", width: 14, textAlign: "center", flexShrink: 0,
                        fontSize: 14, lineHeight: 1, color: `rgba(${colors.ink},0.5)`,
                        transform: open ? "rotate(90deg)" : "none",
                        transition: "transform 150ms var(--ease-out)",
                      }}
                    >
                      ›
                    </span>
                  </button>
                  {open && (
                    <div className="warning-accordion-body" style={{ display: "flex", flexDirection: "column", gap: 8, padding: "2px 2px 10px" }}>
                      {group.prefGroups.map((prefGroup) => (
                        <div key={prefGroup.prefCode}>
                          <div style={{
                            fontSize: 11, fontWeight: 700,
                            color: `rgba(${colors.ink},0.5)`, marginBottom: 4,
                          }}>
                            {(locale === "ja" ? prefGroup.prefJa : prefGroup.prefEn) ?? t.warnings.otherArea}
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                            {prefGroup.areas.map((area) => {
                              const selected = area.code === selectedCode;
                              return (
                                <button
                                  key={area.code}
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => onSelect?.(area)}
                                  style={{
                                    padding: "4px 9px", borderRadius: 8, cursor: "pointer",
                                    border: `0.5px solid rgba(${colors.ink},${selected ? 0.45 : 0.14})`,
                                    background: `rgba(${colors.ink},${selected ? 0.16 : 0.06})`,
                                    fontSize: 12.5, fontWeight: selected ? 800 : 600,
                                    color: colors.text, font: "inherit",
                                  }}
                                >
                                  {locale === "ja" ? area.nameJa : area.nameEn}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
