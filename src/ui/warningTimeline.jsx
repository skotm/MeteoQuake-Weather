import { WARNING_LEVEL_COLOR } from "../data/jma.js";

// 警報・注意報の時系列推移。種類ごとに3時間刻みのバーを約24時間分並べ、
// レベル色（注意報=黄 警報=赤 危険警報=紫 特別警報=黒）で塗る。
// 現在時刻の縦線と「現在」ラベル、量的予想（最大雨量・風速・波高等）の
// 数値行、24時間最大雨量・降雪量を併記する。
// data は normalizeWarningTimeline の結果。ホームの空背景上（白文字）前提。

const LABEL_WIDTH = 62;
const SLOT_COUNT = 8; // 3時間 × 8 = 約24時間

function jstParts(iso) {
  // "+09:00" 付きISOの壁時計をそのまま読む（端末TZに依存しない）。
  const match = /T(\d{2}):(\d{2})/.exec(iso ?? "");
  const date = /(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return {
    day: date ? Number(date[3]) : null,
    month: date ? Number(date[2]) : null,
    hour: match ? Number(match[1]) : null,
    minute: match ? match[2] : "00",
  };
}

function fmtIssued(iso, locale) {
  if (!iso) return "";
  const { month, day, hour, minute } = jstParts(iso);
  if (month == null) return "";
  return locale === "ja"
    ? `${month}月${day}日 ${String(hour).padStart(2, "0")}:${minute} 発表`
    : `Issued ${month}/${day} ${String(hour).padStart(2, "0")}:${minute} JST`;
}

export function WarningTimeline({ t, locale, data, headline }) {
  const slots = data.slots ?? [];
  if (slots.length === 0) {
    return <p className="warning-timeline-note">{t.warnings.timelineNone}</p>;
  }
  // 現在を含むコマの1つ前から約24時間分。範囲外なら先頭/末尾に寄せる。
  const now = Date.now();
  const starts = slots.map((slot) => Date.parse(slot.start));
  let currentIndex = starts.findIndex(
    (start, index) => now >= start && now < start + slots[index].durationHours * 3600e3);
  if (currentIndex < 0) currentIndex = now < starts[0] ? 0 : slots.length - 1;
  const from = Math.max(0, Math.min(currentIndex - 1, slots.length - SLOT_COUNT));
  const view = slots.slice(from, from + SLOT_COUNT);
  const viewStart = starts[from];
  const viewEnd = starts[from + view.length - 1] + view[view.length - 1].durationHours * 3600e3;
  const nowFraction = Math.max(0, Math.min(1, (now - viewStart) / (viewEnd - viewStart)));

  const rows = data.rows.filter((row) =>
    row.levels.slice(from, from + SLOT_COUNT).some((level) => level > 0)
    || row.maxLevel > 0);
  const dailyValues = (data.dailyValues ?? []).filter((daily) =>
    daily.periods.some((period) => period.value > 0) || daily.type.includes("雨量"));

  return (
    <div className="warning-timeline">
      <div className="warning-timeline-head">
        <strong>{t.warnings.timelineTitle}</strong>
        <span>
          {fmtIssued(data.reportDatetime, locale)}
          {data.publishingOffice && locale === "ja" ? ` · ${data.publishingOffice}` : ""}
          {data.stale ? ` · ${t.warnings.stale}` : ""}
        </span>
      </div>
      {headline
        ? locale === "ja"
          ? <p className="warning-timeline-headline">{headline}</p>
          : <p className="warning-timeline-note">{t.warnings.headlineNote}</p>
        : null}
      {rows.length === 0 ? (
        <p className="warning-timeline-note">{t.warnings.timelineNone}</p>
      ) : (
        <div className="warning-timeline-chart">
          <div
            className="warning-timeline-now"
            style={{ left: `calc(${LABEL_WIDTH}px + (100% - ${LABEL_WIDTH}px) * ${nowFraction})` }}
            aria-hidden="true"
          >
            <span>{t.warnings.now}</span>
          </div>
          <div className="warning-timeline-row warning-timeline-axis">
            <span style={{ width: LABEL_WIDTH }} />
            {view.map((slot, index) => {
              const parts = jstParts(slot.start);
              const prev = index > 0 ? jstParts(view[index - 1].start) : null;
              const showDay = index === 0 || (prev && prev.day !== parts.day);
              return (
                <span key={slot.start} className="warning-timeline-slot-label">
                  {showDay ? <em>{locale === "ja" ? `${parts.day}日` : `${parts.month}/${parts.day}`}</em> : <em>&nbsp;</em>}
                  {parts.hour}
                </span>
              );
            })}
          </div>
          {rows.map((row) => (
            <div key={row.key}>
              <div className="warning-timeline-row">
                <span className="warning-timeline-label" style={{ width: LABEL_WIDTH }}>
                  {locale === "ja" ? row.ja : row.en}
                </span>
                {view.map((slot, index) => {
                  const level = row.levels[from + index] ?? 0;
                  return (
                    <span key={slot.start} className="warning-timeline-slot">
                      <span
                        className="warning-timeline-bar"
                        style={level > 0
                          ? { background: WARNING_LEVEL_COLOR[level] }
                          : undefined}
                      />
                    </span>
                  );
                })}
              </div>
              {row.values && (
                <div className="warning-timeline-row warning-timeline-values">
                  <span className="warning-timeline-label warning-timeline-value-label" style={{ width: LABEL_WIDTH }}>
                    {locale === "ja" ? row.valueJa : row.valueEn}
                    <small>({row.unit})</small>
                  </span>
                  {view.map((slot, index) => (
                    <span key={slot.start} className="warning-timeline-slot">
                      {row.values[from + index] ?? "—"}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {dailyValues.map((daily) => (
        <div key={daily.type} className="warning-timeline-daily">
          <span>{locale === "ja" ? daily.ja : daily.en}</span>
          {daily.periods.map((period) => {
            // 終端もJSTの壁時計で出す（端末TZに依存しない）。
            const end = new Date(Date.parse(period.start) + (24 + 9) * 3600e3);
            const endLabel = locale === "ja"
              ? `${end.getUTCDate()}日${end.getUTCHours()}時まで`
              : `by ${end.getUTCMonth() + 1}/${end.getUTCDate()} ${end.getUTCHours()}:00 JST`;
            return (
              <span key={period.start} className="warning-timeline-daily-item">
                {endLabel} <strong>{period.value} {daily.unit}</strong>
              </span>
            );
          })}
        </div>
      ))}
      <p className="warning-timeline-note">{t.warnings.timelineNote}</p>
    </div>
  );
}
