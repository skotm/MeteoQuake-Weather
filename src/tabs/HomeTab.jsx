import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ThemeContext } from "../ui/theme.js";
import { useGlassSurface } from "../ui/glass.jsx";
import {
  MAX_LOCATIONS, hasJapaneseText, isPrefectureName, isSamePlace, localizeAdminCountry,
  localizePrefectureName, needsNameLocalization, reverseGeocode, roundCoordinate,
  searchPlaces, shouldAcceptRename,
} from "../state/locations.js";
import { looksLikePostalCode, parsePostalCode, resolvePostalCode } from "../data/postal.js";
import { searchLocalPlaces } from "../data/municipalities.js";
import { aqiLabel, fetchAirQuality, fetchHomeWeather, isJapanLocation } from "../data/openMeteo.js";
import {
  fetchNearestAmedas, fetchOfficialForecast, fetchTodayRecords, fetchWarnings, fetchWarningTimeline,
  resolveCityNames, jmaWeatherIconCode, jmaWeatherLabelEn,
  WARNING_LEVEL_COLOR, WARNING_LEVEL_TEXT, windDirName,
} from "../data/jma.js";
import { WeatherIcon } from "../ui/weatherIcon.jsx";
import { SkeletonBar, SkeletonStatus } from "../ui/skeleton.jsx";
import { AmedasDetailPanel } from "../ui/amedasDetail.jsx";
import { WarningTimeline } from "../ui/warningTimeline.jsx";
import { parseAmedasLatestTime } from "../data/amedas.js";
import { weatherCodeLabel } from "../data/weatherCodes.js";
import { startVisiblePolling } from "../data/visiblePolling.js";
import { convertTemp, convertWind, windUnitLabel } from "../data/units.js";
import { clothingAdvice, dryingIndex, dryingLabel, moonPhase, rainCountdown } from "../data/indices.js";
import { skyGradient, skyScene, sunPhase } from "../data/sky.js";
import { PERMIT_REVIEW_HOLD } from "../state/featureFlags.js";
import { SkyCanvas } from "../ui/skyCanvas.jsx";
import { fetchTide, jstDateStr, jstDayLabel, jstTimeLabel } from "../data/tide.js";
import {
  fetchInformationBody, fetchInformationList, informationForLocation, informationTitle,
} from "../data/information.js";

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

// ホームのカード面。空グラデーションの上にぼかしを効かせるガラス面で、
// 白文字が読めるよう色味は濃紺に固定する。設定のガラスぼかしOFF時は
// 不透明に、パネル濃さは背景の濃さに反映する(文字は薄めない)。
function HomeGlass({ settings, className = "", style, children }) {
  const surface = useGlassSurface({ blur: 16, tintColor: "#081224" });
  const panelOpacity = settings?.panelOpacity ?? 0.82;
  const alpha = surface.glassOpaque ? Math.max(0.9, panelOpacity) : 0.2 + panelOpacity * 0.45;
  return (
    <div
      className={`home-glass ${className}`}
      style={{
        backdropFilter: surface.backdropFilter,
        WebkitBackdropFilter: surface.backdropFilter,
        background: `rgba(8, 18, 36, ${alpha.toFixed(3)})`,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

// 下半分のセクション。面を持たず、上辺のヘアラインで区切るだけ
// （一日の帯と同じ作り。空の上に直接白文字を置く）。
function HomeSection({ className = "", id, children }) {
  return <section className={`home-section ${className}`} id={id}>{children}</section>;
}

const HOME_FOLD_KEY = "mqw.homeFold";

function loadHomeFold() {
  try {
    const value = JSON.parse(localStorage.getItem(HOME_FOLD_KEY));
    return value != null && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

// 折りたたみセクション。閉じている間は見出し＋要点1行だけ出し、
// タップで展開する。展開状態は保存し、既定は閉。面・ピルは使わず
// ヘアラインとシェブロンだけ（HomeSectionの上辺が区切り）。
function FoldSection({ foldKey, title, summary, children, id, className = "", forceOpenKey = 0, keepMounted = false }) {
  const [open, setOpen] = useState(() => loadHomeFold()[foldKey] === true);
  const persist = (next) => {
    try {
      localStorage.setItem(HOME_FOLD_KEY, JSON.stringify({ ...loadHomeFold(), [foldKey]: next }));
    } catch {
      // 保存できなくても開閉自体は効かせる
    }
  };
  // 外部からのジャンプ指示（forceOpenKeyの変化）で開く。
  // 初回マウント時の値は適用済みとして扱い、勝手に開かない。
  const appliedForceRef = useRef(forceOpenKey);
  useEffect(() => {
    if (forceOpenKey === appliedForceRef.current) return;
    appliedForceRef.current = forceOpenKey;
    setOpen(true);
    persist(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceOpenKey]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    persist(next);
  };
  return (
    <HomeSection className={`home-fold ${className}`} id={id}>
      <button type="button" className="home-fold-head" aria-expanded={open} onClick={toggle}>
        <span className="home-fold-title">{title}</span>
        {!open && summary ? <span className="home-fold-summary">{summary}</span> : null}
        <span className={`home-fold-chevron${open ? " is-open" : ""}`} aria-hidden="true">›</span>
      </button>
      {/* keepMounted時は閉じていても子を保持する（ジャンプ指示を子が受け取るため。
          本文取得は子の開状態で制御されるので、保持しても取得は走らない） */}
      {(open || keepMounted) && (
        <div className="home-fold-body" hidden={!open}>{children}</div>
      )}
    </HomeSection>
  );
}

// 読み込みスケルトン群。最終形と同じ列組み・高さで場所を確保し、
// データ到着で画面が跳ねないようにする。失敗時はスケルトンにせず
// 「未確認」の文字を出す（取得中と失敗を区別する既存方針のまま）。
function WeeklySkeleton({ label }) {
  return (
    <SkeletonStatus label={label}>
      <ul className="home-daily" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => (
          <li key={i} className={i < 2 ? "is-primary" : "is-rest"}>
            <SkeletonBar style={{ width: 62, height: 14 }} />
            <SkeletonBar style={{ width: 26, height: 26, borderRadius: "50%", justifySelf: "center" }} />
            <SkeletonBar style={{ width: 26, height: 12 }} />
            <SkeletonBar style={{ width: 22, height: 12, justifySelf: "end" }} />
            <span className="home-temp-track" />
            <SkeletonBar style={{ width: 22, height: 12, justifySelf: "end" }} />
          </li>
        ))}
      </ul>
    </SkeletonStatus>
  );
}

function OfficialSkeleton({ label }) {
  return (
    <SkeletonStatus label={label}>
      <div aria-hidden="true">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="home-skel-official-day">
            <SkeletonBar style={{ width: 92, height: 14 }} />
            <SkeletonBar style={{ width: "58%", height: 14 }} />
          </div>
        ))}
      </div>
    </SkeletonStatus>
  );
}

// ホーム左カラム（ヒーロー・結論文・今日の一日）のスケルトン。
function HomeHeroSkeleton({ t }) {
  return (
    <SkeletonStatus label={t.weather.loading}>
      <div aria-hidden="true">
        <div className="home-hero">
          <div className="home-skel-hero-main">
            <SkeletonBar style={{ width: 54, height: 54, borderRadius: "50%", flex: "none" }} />
            <SkeletonBar style={{ width: 118, height: 46, borderRadius: 12, flex: "none" }} />
            <div className="home-skel-hl">
              <SkeletonBar style={{ width: 56, height: 14 }} />
              <SkeletonBar style={{ width: 56, height: 14 }} />
            </div>
          </div>
          <SkeletonBar className="home-skel-hero-sub" style={{ width: 168, height: 16, marginTop: 12 }} />
        </div>
        <div className="home-skel-conclusion">
          <SkeletonBar style={{ width: "72%", height: 14 }} />
          <SkeletonBar style={{ width: "54%", height: 14 }} />
        </div>
        <section className="home-band-card">
          <div className="home-card-label">{t.weather.dayBand}</div>
          <SkeletonBar className="home-skel-band-plot" />
          <SkeletonBar style={{ width: "46%", height: 14, marginTop: 10 }} />
        </section>
      </div>
    </SkeletonStatus>
  );
}

// 詳細の1行。ラベル左・値右の表組み。
function DetailRow({ label, value, sub }) {
  return (
    <li className="home-detail-row">
      <span className="home-detail-label">{label}</span>
      <span className="home-detail-value">
        <strong>{value}</strong>
        {sub ? <span className="home-detail-sub">{sub}</span> : null}
      </span>
    </li>
  );
}

function WarningBanner({ t, locale, location, onCityResolved }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    async () => (japan ? (await fetchWarnings(location)) ?? false : false),
    [location?.id, location?.latitude, location?.longitude],
    5 * 60 * 1000,
  );
  const resolvedCity = value && value !== false ? value.city : null;
  useEffect(() => {
    // 特定できた市区町村を地点に保存し、次回から再照合・再取得を避ける。
    if (resolvedCity && location && location.cityCode !== resolvedCity.code) {
      onCityResolved?.(location.id, resolvedCity);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolvedCity?.code, location?.id, location?.cityCode]);
  if (!japan || value === false) return null; // 日本国外・区域不明は出さない
  if (value === null) {
    // 取得中・失敗は明示し、正常に見せない。取得中は帯の高さを保つ
    // スケルトンにし、失敗は文字で残す。
    if (failed) return <p className="home-warning-plain">{t.warnings.unconfirmed}</p>;
    return (
      <div className="home-warning-plain">
        <SkeletonStatus label={t.warnings.loading}>
          <SkeletonBar style={{ width: 190, height: 13 }} />
        </SkeletonStatus>
      </div>
    );
  }
  // 範囲の区別だけ小さく残す（市区町村特定か、都道府県単位のフォールバックか）。
  const scope = value.city
    ? t.warnings.cityScope(locale === "ja" ? value.city.nameJa : value.city.nameEn)
    : t.warnings.areaScope(locale === "ja" ? value.office.nameJa : value.office.nameEn);
  if (value.warnings.length === 0) {
    // 発表なしが確認できたらバー自体を出さない。古い情報で「なし」と
    // 言っている場合だけ、その旨を残す。
    if (!value.stale && !failed) return null;
    return (
      <p className="home-warning-plain">
        {t.warnings.none} · {scope} · {t.warnings.stale}
      </p>
    );
  }
  const maxLevel = Math.max(...value.warnings.map((warning) => warning.level));
  const names = value.warnings.map((warning) => (locale === "ja" ? warning.ja : warning.en)).join("・");
  const issued = value.reportDatetime ? t.warnings.issued(value.reportDatetime.slice(11, 16)) : "";
  return (
    <WarningTimelineSection
      t={t}
      locale={locale}
      value={value}
      bandStyle={{ background: WARNING_LEVEL_COLOR[maxLevel], color: WARNING_LEVEL_TEXT[maxLevel] }}
      bandLabel={(
        <>
          <strong className="home-warning-names">{names}</strong>
          <span className="home-warning-meta">
            {scope}
            {issued ? ` · ${issued}` : ""}
            {value.stale || failed ? ` · ${t.warnings.stale}` : ""}
          </span>
        </>
      )}
    />
  );
}

// 全幅の色帯。タップで開いたときだけ時系列推移を取得して表示する（約400KBのため遅延）。
function WarningTimelineSection({ t, locale, value, bandStyle, bandLabel }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ data: null, failed: false });
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    fetchWarningTimeline(value.office, value.city)
      .then((data) => { if (alive) setState({ data, failed: false }); })
      .catch(() => { if (alive) setState((prev) => ({ data: prev.data, failed: true })); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, value.office?.code, value.city?.code]);
  return (
    <div className="home-warning">
      <button
        type="button"
        className="home-warning-band"
        style={bandStyle}
        aria-expanded={open}
        aria-label={t.warnings.timelineTitle}
        onClick={() => setOpen(!open)}
      >
        {bandLabel}
        <span className="home-warning-chevron" aria-hidden="true">{open ? "⌄" : "›"}</span>
      </button>
      {open && (
        <div className="home-warning-detail">
          {state.data ? (
            <WarningTimeline t={t} locale={locale} data={state.data} headline={value.headline} />
          ) : (
            <p className="warning-timeline-note">
              {state.failed ? t.warnings.timelineUnconfirmed : t.warnings.timelineLoading}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function AmedasCard({ t, locale, location, settings }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    () => (japan ? fetchNearestAmedas(location) : Promise.resolve(null)),
    [location?.id, location?.latitude, location?.longitude],
    10 * 60 * 1000,
  );
  if (!japan) return null;
  const windText = value
    ? `${windDirName(value.windDirection, locale) ?? ""} ${fmt(convertWind(value.wind, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}`
    : "";
  const precipText = value
    ? fmt(value.precipitation1h, "mm", value.precipitation1h % 1 ? 1 : 0)
    : "";
  const summary = value
    ? `${locale === "ja" ? value.nameJa : value.nameEn} ${fmt(convertTemp(value.temp, settings.tempUnit), "°", 1)}`
    : failed
      ? t.home.unconfirmedShort
      : t.weather.loading;
  return (
    <FoldSection foldKey="amedas" title={t.amedas.title} summary={summary}>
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
          {!value.code ? (
            <p className="home-note" style={{ margin: "12px 0 0" }}>{t.amedas.unconfirmed}</p>
          ) : (
            <div style={{ marginTop: 12 }}>
              <AmedasDetailPanel
                t={t}
                locale={locale}
                settings={settings}
                colors={{ text: "#ffffff", ink: "255,255,255", strongText: true }}
                station={{ code: value.code, nameJa: value.nameJa, nameEn: value.nameEn }}
                entry={value}
                timeMs={parseAmedasLatestTime(value.time)}
                latestMs={parseAmedasLatestTime(value.time)}
                showHero={false}
              />
            </div>
          )}
          <div className="home-card-foot">
            <span>
              {value.time.slice(0, 16).replace("T", " ")} · {locale === "ja" ? "気象庁" : "JMA"}
              {failed ? ` · ${t.warnings.stale}` : ""}
            </span>
          </div>
        </>
      )}
    </FoldSection>
  );
}


// 気象解説情報の1件。見出し行をタップしたときだけ本文を取得して展開する。
// 専用画面の該当分の先頭だけ defaultOpen で最初から本文を開く。
function InformationItem({ t, locale, item, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const [state, setState] = useState({ data: null, failed: false });
  useEffect(() => {
    if (!open || state.data) return undefined;
    let alive = true;
    fetchInformationBody(item.jsonName)
      .then((data) => { if (alive) setState({ data, failed: false }); })
      .catch(() => { if (alive) setState((prev) => ({ data: prev.data, failed: true })); });
    return () => { alive = false; };
  }, [open, item.jsonName, state.data]);
  const issued = `${item.reportDatetime.slice(5, 10).replace("-", "/")} ${item.reportDatetime.slice(11, 16)}`;
  const meta = [
    item.kind === "tornado" ? t.information.tornado : null,
    item.serial ? t.information.serial(item.serial) : null,
    issued,
    item.validDatetime
      ? t.information.validUntil(item.validDatetime.slice(11, 16))
      : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className="home-info-item">
      <button
        type="button"
        className="home-info-head"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="home-info-title">{informationTitle(item, locale)}</span>
        <span className="home-info-meta">{meta}</span>
        <span className={`home-fold-chevron${open ? " is-open" : ""}`} aria-hidden="true">›</span>
      </button>
      {open && (
        <div className="home-info-body">
          {!state.data ? (
            <p className="home-info-note">
              {state.failed ? t.information.bodyUnconfirmed : t.information.bodyLoading}
            </p>
          ) : (
            <>
              {state.data.headlineText && (
                <p className="home-info-headline">{state.data.headlineText}</p>
              )}
              {state.data.commentText && (
                <p className="home-info-text">{state.data.commentText}</p>
              )}
              <p className="home-info-foot">
                {[...new Set([locale === "ja" ? state.data.publishingOffice : null, t.information.source,
                  state.data.stale ? t.information.stale : null].filter(Boolean))].join(" · ")}
              </p>
            </>
          )}
        </div>
      )}
    </li>
  );
}

// 警報帯の直下に置く、気象解説情報の専用画面への小さな入口ボタン。
// 該当分があるときだけ見出し要点を出す。該当なしが確認できたら入口
// 自体を出さない（取得中・失敗は未確認として残す）。localは竜巻優先。
function InformationEntryButton({ t, locale, local, total, failed, onOpen }) {
  const first = local?.[0] ?? null;
  if (!first && total != null) return null;
  const label = first?.kind === "tornado" ? t.information.tornado : t.information.title;
  const serial = first?.serial ? ` ${t.information.serial(first.serial)}` : "";
  const valid = first?.kind === "tornado" && first.validDatetime
    ? ` · ${t.information.validUntil(first.validDatetime.slice(11, 16))}`
    : "";
  const title = first
    ? `${informationTitle(first, locale)}${serial}${valid}`
    : failed ? t.home.unconfirmedShort : t.weather.loading;
  return (
    <button
      type="button"
      className={`home-info-jump${first?.kind === "tornado" ? " is-tornado" : ""}`}
      onClick={onOpen}
    >
      <span className="home-info-jump-label">{label}</span>
      <span className="home-info-jump-title">{title}</span>
      {first && local.length > 1 && (
        <span className="home-info-jump-meta">{t.information.others(local.length - 1)}</span>
      )}
      <span className="home-info-jump-chevron" aria-hidden="true">›</span>
    </button>
  );
}

// 気象解説情報の専用画面。ホーム下部のセクションは廃止し、警報帯下の
// ボタンから全画面ページとして遷移する（タブバーも覆って隠す）。
// 該当分を先に出し、各地の一覧も開ける。本文は遅延取得のまま。
function InformationScreen({ t, locale, location, infoState, onClose }) {
  const { tokens } = useContext(ThemeContext);
  const { value, failed } = infoState;
  const [showAll, setShowAll] = useState(false);
  // 出入りアニメーション: enter→openで右から滑り込み、closingで滑り出してから閉じる。
  const [phase, setPhase] = useState("enter");
  useEffect(() => {
    const raf = requestAnimationFrame(() =>
      requestAnimationFrame(() => setPhase("open")),
    );
    return () => cancelAnimationFrame(raf);
  }, []);
  const requestClose = () => {
    if (phase === "closing") return;
    setPhase("closing");
    setTimeout(onClose, 240);
  };
  // 画面内スクロールを独立させ、背後のホームが動かないようにする。
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event) => { if (event.key === "Escape") requestClose(); };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  const items = value?.items ?? null;
  const { local } = items ? informationForLocation(items, location) : { local: [] };
  const groups = items
    ? [
        ["tornado", t.information.tornado],
        ["center", t.information.center],
        ["office", t.information.office],
        ["tide", t.information.tide],
      ].map(([kind, label]) => ({ kind, label, rows: items.filter((item) => item.kind === kind) }))
        .filter((group) => group.rows.length > 0)
    : [];
  return createPortal(
    <div
      className={`info-screen${phase === "open" ? " is-open" : ""}${phase === "closing" ? " is-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={t.information.title}
      style={{
        background: tokens.pageBg,
        color: tokens.text,
        "--info-ink": tokens.ink,
      }}
    >
      <div className="info-screen-head">
        <button
          type="button"
          className="info-screen-back"
          onClick={requestClose}
          aria-label={t.information.back}
        >
          <span aria-hidden="true">‹</span> {t.information.back}
        </button>
        <h2>{t.information.title}</h2>
      </div>
      <div className="info-screen-body">
        {!items ? (
          <p className="home-info-note">
            {failed ? t.information.unconfirmed : t.information.loading}
          </p>
        ) : (
          <>
            {locale !== "ja" && <p className="home-info-note">{t.information.bodyNote}</p>}
            <div className="home-info-group-label">{t.information.local}</div>
            {local.length === 0 ? (
              <p className="home-info-note">{t.information.none}</p>
            ) : (
              <ul className="home-info-list">
                {local.map((item, index) => (
                  <InformationItem
                    key={item.jsonName}
                    t={t}
                    locale={locale}
                    item={item}
                    defaultOpen={index === 0}
                  />
                ))}
              </ul>
            )}
            <button
              type="button"
              className="home-info-all-toggle"
              aria-expanded={showAll}
              onClick={() => setShowAll(!showAll)}
            >
              <span>{t.information.nationwide} ({items.length})</span>
              <span className={`home-fold-chevron${showAll ? " is-open" : ""}`} aria-hidden="true">›</span>
            </button>
            {showAll && groups.map((group) => (
              <div key={group.kind} className="home-info-group">
                <div className="home-info-group-label">{group.label}</div>
                <ul className="home-info-list">
                  {group.rows.map((item) => (
                    <InformationItem key={item.jsonName} t={t} locale={locale} item={item} />
                  ))}
                </ul>
              </div>
            ))}
            {(value.stale || failed) && (
              <p className="home-info-foot">{t.information.stale}</p>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// 沿岸地点だけに出す潮位カード。最寄り検潮所が遠い地点では出さない。
function TideCard({ t, locale, location, settings }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    async () => (japan ? (await fetchTide(location)) ?? false : false),
    [location?.id, location?.latitude, location?.longitude],
    15 * 60 * 1000,
  );
  if (!japan || value === false) return null; // 海外・内陸（検潮所が遠い）は出さない
  if (value === null) {
    return <p className="home-note">{failed ? t.tide.unconfirmed : t.tide.loading}</p>;
  }

  const W = 720;
  const H = 240;
  const pad = { left: 46, right: 16, top: 26, bottom: 36 };
  const values = value.points.flatMap((point) => [point.tide, point.astro]).filter((v) => v != null);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const span = Math.max(10, rawMax - rawMin);
  const min = rawMin - span * 0.12;
  const max = rawMax + span * 0.12;
  const xOf = (timeMs) =>
    pad.left + ((timeMs - value.windowStartMs) / (value.windowEndMs - value.windowStartMs)) * (W - pad.left - pad.right);
  const yOf = (level) => pad.top + (1 - (level - min) / (max - min)) * (H - pad.top - pad.bottom);
  const pathFor = (key) => {
    let d = "";
    let started = false;
    for (const point of value.points) {
      if (point[key] == null) {
        started = false;
        continue;
      }
      d += `${started ? "L" : "M"} ${xOf(point.timeMs).toFixed(1)} ${yOf(point[key]).toFixed(1)} `;
      started = true;
    }
    return d.trim();
  };
  const todayStr = jstDateStr(value.windowEndMs);
  const extremumLabel = (extremum) =>
    `${jstDateStr(extremum.timeMs) === todayStr ? "" : `${jstDayLabel(extremum.timeMs)} `}${jstTimeLabel(extremum.timeMs)}`;
  const xTicks = [24, 18, 12, 6, 0].map((hoursAgo) => value.windowEndMs - hoursAgo * 60 * 60 * 1000);

  return (
    <HomeSection>
      <div className="home-card-label">
        {t.tide.title} · {value.station.name}（{t.amedas.distance(value.distanceKm.toFixed(1))}）
      </div>
      <div className="home-tide-summary">
        <strong>{value.current.levelCm} cm</strong>
        <span>{t.tide[value.trend]}</span>
        {value.current.departureCm != null && (
          <span>
            {t.tide.departure} {value.current.departureCm > 0 ? "+" : ""}{value.current.departureCm} cm
          </span>
        )}
      </div>
      <svg className="home-tide-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t.tide.title}>
        {[rawMax, (rawMax + rawMin) / 2, rawMin].map((level, i) => (
          <g key={i}>
            <line x1={pad.left} x2={W - pad.right} y1={yOf(level)} y2={yOf(level)} stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
            <text x={pad.left - 8} y={yOf(level) + 6} textAnchor="end" className="home-tide-axis">
              {Math.round(level)}
            </text>
          </g>
        ))}
        <path d={pathFor("astro")} fill="none" stroke="#ffd166" strokeWidth="2.5" strokeDasharray="7 6" strokeLinejoin="round" />
        <path d={pathFor("tide")} fill="none" stroke="#7dd3fc" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" />
        {value.extrema.map((extremum) => (
          <g key={`${extremum.kind}-${extremum.timeMs}`}>
            <circle cx={xOf(extremum.timeMs)} cy={yOf(extremum.levelCm)} r="6" fill="#fff" stroke="rgba(0,0,0,0.4)" strokeWidth="2" />
            <text
              x={Math.min(W - 52, Math.max(52, xOf(extremum.timeMs)))}
              y={extremum.kind === "high" ? yOf(extremum.levelCm) - 14 : yOf(extremum.levelCm) + 28}
              textAnchor="middle"
              className="home-tide-extremum"
            >
              {jstTimeLabel(extremum.timeMs)}
            </text>
          </g>
        ))}
        {xTicks.map((timeMs, i) => (
          <text
            key={timeMs}
            x={xOf(timeMs)}
            y={H - 10}
            textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
            className="home-tide-axis"
          >
            {jstTimeLabel(timeMs)}
          </text>
        ))}
      </svg>
      <div className="home-tide-legend">
        <span><i className="home-tide-line home-tide-line-observed" />{t.tide.observed}</span>
        <span><i className="home-tide-line home-tide-line-astro" />{t.tide.astro}</span>
        <span>cm</span>
      </div>
      {value.extrema.length > 0 && (
        <ul className="home-tide-extrema">
          {value.extrema.map((extremum) => (
            <li key={`${extremum.kind}-${extremum.timeMs}`}>
              <span>{extremum.kind === "high" ? t.tide.high : t.tide.low}</span>
              <strong>{extremumLabel(extremum)}</strong>
              <span>{extremum.levelCm} cm</span>
            </li>
          ))}
        </ul>
      )}
      <p className="home-tide-note">{t.tide.note}</p>
      <div className="home-card-foot">
        <span>
          {t.amedas.observedAt(jstTimeLabel(value.current.timeMs))} · {t.tide.source}
          {value.station.reference ? ` · ${t.tide.reference(value.station.reference)}` : ""}
          {failed ? ` · ${t.warnings.stale}` : ""}
        </span>
      </div>
    </HomeSection>
  );
}

const WEEKDAY_JA = ["日", "月", "火", "水", "木", "金", "土"];
const WEEKDAY_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ヒーロー右の日付。地点の現地日付（現在天気の時刻）を優先し、
// 未取得時は端末の日付を使う。
function todayLabel(locale, currentTime) {
  const date = /^\d{4}-\d{2}-\d{2}/.test(currentTime ?? "")
    ? currentTime.slice(0, 10)
    : (() => {
        const now = new Date();
        const pad = (n) => String(n).padStart(2, "0");
        return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      })();
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const weekday = (locale === "ja" ? WEEKDAY_JA : WEEKDAY_EN)[new Date(`${date}T12:00:00Z`).getUTCDay()];
  return locale === "ja" ? `${month}月${day}日(${weekday})` : `${MONTH_EN[month - 1]} ${day} (${weekday})`;
}

// 予報日（YYYY-MM-DD、JST）の表示名。発表日を基準に今日・明日・明後日を決める。
function forecastDayLabel(t, locale, date, reportDatetime) {
  const weekday = (locale === "ja" ? WEEKDAY_JA : WEEKDAY_EN)[new Date(`${date}T12:00:00Z`).getUTCDay()];
  const md = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const reportDate = reportDatetime?.slice(0, 10);
  const diff = reportDate
    ? Math.round((Date.parse(`${date}T00:00:00+09:00`) - Date.parse(`${reportDate}T00:00:00+09:00`)) / 86400000)
    : null;
  const relative = diff === 0 ? t.official.today : diff === 1 ? t.official.tomorrow : diff === 2 ? t.official.dayAfter : null;
  return relative ? `${relative} ${md}(${weekday})` : `${md}(${weekday})`;
}

// 気象庁公式予報の今日〜明後日。週間は下の
// WeeklySection に統合した（モデル週間と切替表示）。
function OfficialForecastSection({ t, locale, settings, value, failed }) {
  const areaName = locale === "ja"
    ? value.target.areaNameJa ?? value.areaName
    : value.target.areaNameEn
      ?? (hasJapaneseText(value.areaName) ? null : value.areaName);
  const reportTime = value.reportDatetime
    ? `${Number(value.reportDatetime.slice(5, 7))}/${Number(value.reportDatetime.slice(8, 10))} ${value.reportDatetime.slice(11, 16)}`
    : "";
  const tempText = (day) => `${fmt(convertTemp(day.tempMax, settings.tempUnit), "°")} / ${fmt(convertTemp(day.tempMin, settings.tempUnit), "°")}`;
  return (
    <>
      {areaName ? <div className="home-official-area">{areaName}</div> : null}
      <div className="home-official-short">
        {value.shortDays.map((day) => (
          <div key={day.dateTime} className="home-official-day">
            <div className="home-official-date">{forecastDayLabel(t, locale, day.date, value.reportDatetime)}</div>
            <WeatherIcon
              code={jmaWeatherIconCode(day.weatherCode)}
              size={34}
              alt={locale === "ja" ? day.weather ?? "" : jmaWeatherLabelEn(day.weatherCode, true) ?? ""}
            />
            <div className="home-official-weather">
              {locale === "ja" ? day.weather ?? "—" : jmaWeatherLabelEn(day.weatherCode) ?? "—"}
            </div>
            <strong className="home-official-temp">{tempText(day)}</strong>
            {day.pops.length > 0 && (
              <div className="home-official-pops">
                {t.weather.precipitationProbability}{" "}
                {day.pops.length === 1
                  ? `${fmt(day.pops[0].pop, "%")}（${Number(day.pops[0].dateTime.slice(11, 13))}-${Number(day.pops[0].dateTime.slice(11, 13)) + 6}時）`
                  : `${fmt(Math.max(...day.pops.map((slot) => slot.pop ?? 0)), "%")} → ${fmt(day.pops[day.pops.length - 1].pop, "%")}`}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="home-card-foot">
        <span>
          {t.official.source}
          {value.publishingOffice && reportTime
            ? ` · ${t.official.reported(locale === "ja" ? value.publishingOffice : "JMA", reportTime)}`
            : ""}
          {failed || value.stale ? ` · ${t.warnings.stale}` : ""}
        </span>
      </div>
    </>
  );
}

const WEEKLY_SOURCE_KEY = "mqw.weeklySource";

// 週間予報は気象庁公式とモデル予報を1セクションに統合し、見出し行の
// 文字タップで切り替える（面・ピルは使わず、選択中は太字＋下線）。
// 選択は保存する。海外地点は公式週間が無いのでモデルだけ出し切替は出さない。
// 公式の取得失敗・区域不明でも切替は維持し、気象庁側は未確認と明示する。
function WeeklySection({ t, locale, settings, japan, official, officialFailed, weather, weatherFailed }) {
  const [source, setSource] = useState(() => {
    try {
      return localStorage.getItem(WEEKLY_SOURCE_KEY) === "model" ? "model" : "jma";
    } catch {
      return "jma";
    }
  });
  const select = (next) => {
    setSource(next);
    try {
      localStorage.setItem(WEEKLY_SOURCE_KEY, next);
    } catch {
      // 保存できなくても表示切替自体は効かせる
    }
  };
  const effective = japan ? source : "model";
  const daily = weather?.daily ?? [];
  const jmaDays = official && official !== false ? official.weeklyDays : [];
  // 温度バーのスケールは気象庁・モデル共通。モデル側の週間全体を基準にし
  // （モデル未取得時のみ気象庁側で代用）、切替でバーの位置が跳ねないようにする
  const scaleDays = daily.length ? daily : jmaDays;
  const weekMin = scaleDays.length ? Math.min(...scaleDays.map((day) => day.tempMin ?? Infinity)) : 0;
  const weekMax = scaleDays.length ? Math.max(...scaleDays.map((day) => day.tempMax ?? -Infinity)) : 1;
  const weekSpan = Math.max(1, weekMax - weekMin);
  const clampPct = (value) => Math.min(100, Math.max(0, value));
  // 日付表記も両表示で共通（M/D(曜)）。今日・明日等の相対表記は付けない
  const weeklyDateLabel = (date) => {
    const weekday = (locale === "ja" ? WEEKDAY_JA : WEEKDAY_EN)[new Date(`${date}T12:00:00Z`).getUTCDay()];
    return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}(${weekday})`;
  };
  // 気象庁・モデル共通の1行。列構成は 日付・アイコン・降水確率・最低・バー・最高。
  // 信頼度は日付の下に小さく添えるだけ（バッジ・ピルは使わない）。
  // 行の高さはCSS側で固定し、信頼度の有無で跳ねないようにする
  const weeklyRow = ({ key, date, sub, iconCode, iconAlt, pop, tempMin, tempMax, primary }) => {
    // 気温が欠けている日（気象庁週間の初日など）はバーを描かない
    const hasTemps = Number.isFinite(tempMin) && Number.isFinite(tempMax);
    const barLeft = hasTemps ? clampPct(((tempMin - weekMin) / weekSpan) * 100) : 0;
    const barRight = hasTemps ? clampPct(((tempMax - weekMin) / weekSpan) * 100) : 0;
    return (
      <li key={key} className={primary ? "is-primary" : "is-rest"}>
        <span className="home-daily-date">
          <span>{weeklyDateLabel(date)}</span>
          {sub ? <span className="home-daily-sub">{sub}</span> : null}
        </span>
        <WeatherIcon code={iconCode} size={26} alt={iconAlt} />
        <span className="home-precip">{fmt(pop, "%")}</span>
        <span className="home-daily-low">{fmt(convertTemp(tempMin, settings.tempUnit), "°")}</span>
        <span className="home-temp-track">
          <span
            className="home-temp-bar"
            style={{ left: `${barLeft}%`, width: hasTemps ? `${Math.max(4, barRight - barLeft)}%` : "0%" }}
          />
        </span>
        <span className="home-daily-high">{fmt(convertTemp(tempMax, settings.tempUnit), "°")}</span>
      </li>
    );
  };
  return (
    <HomeSection>
      <div className="home-weekly-head">
        <span className="home-card-label home-weekly-title">{t.weather.daily}</span>
        {japan && (
          <span className="home-weekly-toggle" role="group" aria-label={t.weather.daily}>
            {[
              ["jma", t.official.weeklyJma],
              ["model", t.official.weeklyModel],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={effective === key ? "is-selected" : ""}
                aria-pressed={effective === key}
                onClick={() => select(key)}
              >
                {label}
              </button>
            ))}
          </span>
        )}
      </div>
      {effective === "jma" ? (
        jmaDays.length > 0 ? (
          <ul className="home-daily">
            {jmaDays.map((day, index) =>
              weeklyRow({
                key: day.dateTime,
                date: day.date,
                sub: day.reliability
                  ? `${t.official.reliability} ${day.reliability}`
                  : day.tempFromShort
                    ? t.official.tempFromShort
                    : null,
                iconCode: jmaWeatherIconCode(day.weatherCode),
                iconAlt: locale === "ja" ? day.weather ?? "" : jmaWeatherLabelEn(day.weatherCode, true) ?? "",
                pop: day.pop,
                tempMin: day.tempMin,
                tempMax: day.tempMax,
                primary: index < 2,
              }),
            )}
          </ul>
        ) : official === null && !officialFailed ? (
          <WeeklySkeleton label={t.official.loading} />
        ) : (
          <p className="home-weekly-note">
            {official === false ? t.official.areaUnknown : t.official.unconfirmed}
          </p>
        )
      ) : daily.length > 0 ? (
        <ul className="home-daily">
          {daily.map((day, index) =>
            weeklyRow({
              key: day.date,
              date: day.date,
              sub: null,
              iconCode: day.weatherCode,
              iconAlt: weatherCodeLabel(day.weatherCode, locale),
              pop: day.precipitationProbability,
              tempMin: day.tempMin,
              tempMax: day.tempMax,
              primary: index < 2,
            }),
          )}
        </ul>
      ) : weatherFailed ? (
        <p className="home-weekly-note">{t.weather.unconfirmed}</p>
      ) : (
        <WeeklySkeleton label={t.weather.loading} />
      )}
    </HomeSection>
  );
}

// 統合週間と公式予報（今日〜明後日、折りたたみ）。
// 公式データの取得はここで1回だけ行い、両セクションで共有する。
function OfficialAndWeekly({ t, locale, location, settings, weather, weatherFailed }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    async () => (japan ? (await fetchOfficialForecast(location)) ?? false : false),
    [location?.id, location?.latitude, location?.longitude, location?.cityCode],
    60 * 60 * 1000,
  );
  if (!japan) {
    // 海外地点はモデル週間だけ。取得中は週間スケルトンで場所を保つ
    if (!weather) {
      return (
        <HomeSection>
          <div className="home-card-label">{t.weather.daily}</div>
          {weatherFailed
            ? <p className="home-weekly-note">{t.weather.unconfirmed}</p>
            : <WeeklySkeleton label={t.weather.loading} />}
        </HomeSection>
      );
    }
    return (
      <WeeklySection
        t={t}
        locale={locale}
        settings={settings}
        japan={false}
        official={null}
        officialFailed={false}
        weather={weather}
        weatherFailed={weatherFailed}
      />
    );
  }
  // 折りたたみ行の要点は公式予報から作る（例: 今日 晴れ 最高12°）。
  // 夕方発表では当日の最高気温が無いので、最高気温がある最初の日を使う。
  const firstDay = value && value !== false
    ? value.shortDays?.find((day) => day.tempMax != null) ?? value.shortDays?.[0]
    : null;
  const summary = value === false || (value === null && failed)
    ? t.home.unconfirmedShort
    : !firstDay
      ? t.weather.loading
      : [
          forecastDayLabel(t, locale, firstDay.date, value.reportDatetime).split(" ")[0],
          locale === "ja"
            ? firstDay.weather?.replace(/\s+/g, "")
            : jmaWeatherLabelEn(firstDay.weatherCode),
          firstDay.tempMax != null
            ? `${t.weather.high}${fmt(convertTemp(firstDay.tempMax, settings.tempUnit), "°")}`
            : null,
        ].filter(Boolean).join(" ");
  return (
    <>
      <WeeklySection
        t={t}
        locale={locale}
        settings={settings}
        japan
        official={value}
        officialFailed={failed}
        weather={weather}
        weatherFailed={weatherFailed}
      />
      <FoldSection foldKey="official" title={t.official.titleShort} summary={summary}>
        {value === false ? (
          <p className="home-note" style={{ margin: 0 }}>{t.official.areaUnknown}</p>
        ) : value === null ? (
          failed
            ? <p className="home-note" style={{ margin: 0 }}>{t.official.unconfirmed}</p>
            : <OfficialSkeleton label={t.official.loading} />
        ) : (
          <OfficialForecastSection t={t} locale={locale} settings={settings} value={value} failed={failed} />
        )}
      </FoldSection>
    </>
  );
}

function RecordsCard({ t, locale, location, settings }) {
  const japan = location && isJapanLocation(location);
  const { value, failed } = usePolled(
    () => (japan ? fetchTodayRecords() : Promise.resolve(null)),
    [location?.id],
    30 * 60 * 1000,
  );
  if (!japan) return null;
  const rows = value ? [
    { label: t.records.maxTemp, entry: value.maxTemp, text: fmt(convertTemp(value.maxTemp.value, settings.tempUnit), "°", 1) },
    { label: t.records.minTemp, entry: value.minTemp, text: fmt(convertTemp(value.minTemp.value, settings.tempUnit), "°", 1) },
    { label: t.records.precip24h, entry: value.precip24h, text: fmt(value.precip24h.value, " mm", 1) },
  ] : [];
  return (
    <HomeSection>
      <div className="home-card-label">{t.records.title}</div>
      {!value ? (
        <p className="home-note" style={{ margin: 0 }}>{failed ? t.records.unconfirmed : t.weather.loading}</p>
      ) : (
        <>
          <ul className="home-records">
            {rows.map(({ label, entry, text }) => (
              <li key={label}>
                <span className="home-records-label">{label}</span>
                <strong>{text}</strong>
                <span className="home-records-place">
                  {locale === "ja"
                    ? `${entry.pref} ${entry.name}`
                    : [entry.prefEn, entry.nameEn ?? entry.name].filter(Boolean).join(" · ")}
                  {entry.time ? ` · ${entry.time}` : ""}
                  {entry.record ? <span className="home-records-badge">{t.records.recordUpdated}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          {value.flagged.length > 0 && (
            <p className="home-records-flagged">
              {value.flagged.map((entry) => (
                <span key={`${entry.kind}-${entry.name}`} className="home-records-badge">
                  {t.records[entry.kind]}{" "}
                  {locale === "ja"
                    ? `${entry.pref} ${entry.name}`
                    : [entry.prefEn, entry.nameEn ?? entry.name].filter(Boolean).join(" · ")}{" "}
                  {t.records.recordUpdated}
                </span>
              ))}
            </p>
          )}
          <div className="home-card-foot">
            <span>
              {value.time ?? ""} · {locale === "ja" ? "気象庁" : "JMA"}
              {failed || value.stale ? ` · ${t.warnings.stale}` : ""}
            </span>
          </div>
        </>
      )}
    </HomeSection>
  );
}

// "YYYY-MM-DDTHH:MM" の時刻部分を小数時間にする。
function hourOf(time) {
  if (typeof time !== "string" || time.length < 16) return null;
  const hour = Number(time.slice(11, 13));
  const minute = Number(time.slice(14, 16));
  return Number.isFinite(hour) && Number.isFinite(minute) ? hour + minute / 60 : null;
}

// 点列をなめらかな曲線パスにする（Catmull-Rom → ベジェ）。
function smoothPath(points) {
  if (points.length < 2) return "";
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

// 主役の「一日の帯」。空グラデーションは使わず、昼の時間帯だけ薄く明るくし、
// アイコン・気温曲線・降水確率バー・日の出入りを重ねる。
function DayBand({ t, locale, settings, weather }) {
  const hours = weather.todayHourly ?? [];
  const today = weather.daily?.[0] ?? null;
  const nowHour = hourOf(weather.current?.time);
  const [selected, setSelected] = useState(null);
  const bandRef = useRef(null);
  if (hours.length === 0) return null;

  const W = 720;
  const bandTop = 24;
  const bandBottom = 152;
  const plotLeft = 18;
  const plotWidth = W - plotLeft * 2;
  const xOf = (hour) => plotLeft + (hour / 23) * plotWidth;
  const nowInt = nowHour == null ? null : Math.min(23, Math.floor(nowHour));
  const selectedHour = selected ?? nowInt ?? 12;
  const entry =
    hours.reduce((best, hour) => {
      const h = hourOf(hour.time);
      if (h == null) return best;
      return best == null || Math.abs(h - selectedHour) < Math.abs(hourOf(best.time) - selectedHour) ? hour : best;
    }, null) ?? hours[0];

  const sunriseHour = hourOf(today?.sunrise);
  const sunsetHour = hourOf(today?.sunset);
  const isDayAt = (hour) => {
    if (hour.isDay != null) return hour.isDay;
    const h = hourOf(hour.time);
    if (h == null || sunriseHour == null || sunsetHour == null) return true;
    return h >= sunriseHour && h < sunsetHour;
  };
  const temps = hours.filter((hour) => hour.temperature != null && hourOf(hour.time) != null);
  const tempMin = temps.length ? Math.min(...temps.map((hour) => hour.temperature)) : 0;
  const tempMax = temps.length ? Math.max(...temps.map((hour) => hour.temperature)) : 1;
  const span = Math.max(2, tempMax - tempMin);
  const yOf = (temp) => 128 - ((temp - tempMin) / span) * 80;
  const points = temps.map((hour) => ({ x: xOf(hourOf(hour.time)), y: yOf(hour.temperature), hour }));
  const entryPoint = points.find((p) => p.hour === entry) ?? null;
  const nowPoint = (() => {
    if (nowHour == null || points.length === 0) return null;
    const at = points.map((p) => ({ h: hourOf(p.hour.time), temp: p.hour.temperature }));
    if (nowHour <= at[0].h) return { y: yOf(at[0].temp) };
    for (let i = 0; i < at.length - 1; i += 1) {
      if (nowHour <= at[i + 1].h) {
        const ratio = (nowHour - at[i].h) / Math.max(0.01, at[i + 1].h - at[i].h);
        return { y: yOf(at[i].temp + (at[i + 1].temp - at[i].temp) * ratio) };
      }
    }
    return { y: yOf(at[at.length - 1].temp) };
  })();

  const pickFromClientX = (clientX) => {
    const rect = bandRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * W;
    setSelected(Math.min(23, Math.max(0, Math.round(((svgX - plotLeft) / plotWidth) * 23))));
  };
  const onPointerDown = (event) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pickFromClientX(event.clientX);
  };
  const onPointerMove = (event) => {
    if (event.buttons > 0) pickFromClientX(event.clientX);
  };
  const onKeyDown = (event) => {
    if (event.key === "ArrowLeft") setSelected(Math.max(0, selectedHour - 1));
    if (event.key === "ArrowRight") setSelected(Math.min(23, selectedHour + 1));
  };

  // 日の出・日の入りは帯の下に時刻だけを置く。位置は時刻に対応させ、
  // 端で切れないよう寄せ、近いときは左右に開く。
  const sunLabelLeft = (hour) => Math.min(87, Math.max(13, (xOf(hour) / W) * 100));
  let sunriseLeft = sunriseHour == null ? null : sunLabelLeft(sunriseHour);
  let sunsetLeft = sunsetHour == null ? null : sunLabelLeft(sunsetHour);
  if (sunriseLeft != null && sunsetLeft != null && sunsetLeft - sunriseLeft < 30) {
    const mid = (sunriseLeft + sunsetLeft) / 2;
    sunriseLeft = Math.max(13, mid - 15);
    sunsetLeft = Math.min(87, mid + 15);
  }
  const dayLeft = sunriseHour == null ? null : Math.min(W, Math.max(0, xOf(sunriseHour)));
  const dayRight = sunsetHour == null ? null : Math.min(W, Math.max(0, xOf(sunsetHour)));

  return (
    <section className="home-band-card">
      <div className="home-card-label">{t.weather.dayBand}</div>
      <div
        className="home-band"
        ref={bandRef}
        role="slider"
        tabIndex={0}
        aria-label={t.weather.dayBand}
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={selectedHour}
        aria-valuetext={`${selectedHour}:00`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onKeyDown={onKeyDown}
      >
        <div className="home-band-icons" aria-hidden="true">
          {hours
            .filter((hour) => hourOf(hour.time) % 3 === 0)
            .map((hour) => (
              <span
                key={hour.time}
                className="home-band-icon"
                style={{ left: `clamp(12px, ${(xOf(hourOf(hour.time)) / W) * 100}%, calc(100% - 12px))` }}
              >
                <WeatherIcon code={hour.weatherCode} isDay={isDayAt(hour)} size={22} alt="" />
              </span>
            ))}
        </div>
        <svg className="home-band-svg" viewBox={`0 0 ${W} 214`} role="img" aria-label={t.weather.dayBand}>
          {nowHour != null && nowPoint && (
            <defs>
              {/* 現在時刻の輪の内側では曲線・現在線を描かない */}
              <mask id="dayband-now-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={W} height="214">
                <rect x="0" y="0" width={W} height="214" fill="#fff" />
                <circle cx={xOf(nowHour)} cy={nowPoint.y} r="5" fill="#000" />
              </mask>
            </defs>
          )}
          <rect x="0" y={bandTop} width={W} height={bandBottom - bandTop} fill="rgba(255,255,255,0.05)" />
          {dayLeft != null && dayRight != null && dayRight > dayLeft && (
            <rect x={dayLeft} y={bandTop} width={dayRight - dayLeft} height={bandBottom - bandTop} fill="rgba(255,255,255,0.09)" />
          )}
          {/* 降水確率は帯の下段に分離した細バーで示す */}
          <line x1="0" y1={bandBottom + 8} x2={W} y2={bandBottom + 8} stroke="rgba(255,255,255,0.18)" strokeWidth="1" />
          {hours.map((hour) => {
            const h = hourOf(hour.time);
            if (h == null) return null;
            const prob = hour.precipitationProbability ?? (hour.precipitation > 0 ? 60 : 0);
            if (!prob) return null;
            const height = Math.max(3, (prob / 100) * 20);
            return (
              <rect
                key={hour.time}
                x={xOf(h) - 4}
                y={bandBottom + 30 - height}
                width="8"
                height={height}
                fill="#6db9f2"
                opacity="0.8"
              />
            );
          })}
          {points.length > 1 && (
            <path
              d={smoothPath(points)}
              fill="none"
              stroke="#fff"
              strokeWidth="2.5"
              strokeLinecap="round"
              mask={nowPoint ? "url(#dayband-now-mask)" : undefined}
            />
          )}
          {points.length > 1 && (() => {
            const hi = points.reduce((a, b) => (b.hour.temperature > a.hour.temperature ? b : a));
            const lo = points.reduce((a, b) => (b.hour.temperature < a.hour.temperature ? b : a));
            return (
              <>
                <text x={Math.min(W - 30, Math.max(30, hi.x))} y={Math.max(16, hi.y - 12)} textAnchor="middle" className="home-band-extreme is-high">
                  {fmt(convertTemp(hi.hour.temperature, settings.tempUnit), "°")}
                </text>
                <text x={Math.min(W - 30, Math.max(30, lo.x))} y={Math.min(bandBottom - 6, lo.y + 26)} textAnchor="middle" className="home-band-extreme is-low">
                  {fmt(convertTemp(lo.hour.temperature, settings.tempUnit), "°")}
                </text>
              </>
            );
          })()}
          {[sunriseHour, sunsetHour].map((hour, i) =>
            hour == null ? null : (
              <line
                key={i}
                x1={xOf(hour)}
                y1={bandBottom - 7}
                x2={xOf(hour)}
                y2={bandBottom + 7}
                stroke="rgba(255,255,255,0.8)"
                strokeWidth="2"
              />
            ),
          )}
          {nowHour != null && selectedHour !== nowInt && (
            <line x1={xOf(nowHour)} y1={bandTop} x2={xOf(nowHour)} y2={bandBottom} stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" mask="url(#dayband-now-mask)" />
          )}
          {nowHour != null && nowPoint && (
            <circle cx={xOf(nowHour)} cy={nowPoint.y} r="5" fill="none" stroke="#fff" strokeWidth="2" />
          )}
          <line
            x1={xOf(selectedHour)}
            y1={bandTop}
            x2={xOf(selectedHour)}
            y2={bandBottom}
            stroke="rgba(255,255,255,0.85)"
            strokeWidth="1.5"
          />
          {entryPoint && <circle cx={entryPoint.x} cy={entryPoint.y} r="4.5" fill="#fff" stroke="rgba(0,0,0,0.35)" strokeWidth="1.5" />}
          {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => (
            <text
              key={h}
              x={xOf(h)}
              y={bandBottom + 54}
              textAnchor="middle"
              className="home-band-tick"
            >
              {h}
            </text>
          ))}
        </svg>
      </div>
      {(sunriseHour != null || sunsetHour != null) && (
        <div className="home-band-sun-row">
          {sunriseHour != null && (
            <span style={{ left: `${sunriseLeft}%` }}>
              {t.weather.sunrise} {today.sunrise.slice(11, 16)}
            </span>
          )}
          {sunsetHour != null && (
            <span style={{ left: `${sunsetLeft}%` }}>
              {t.weather.sunset} {today.sunset.slice(11, 16)}
            </span>
          )}
        </div>
      )}
      <div className="home-band-readout">
        <strong>
          {entry.time.slice(11, 16)}
          {selectedHour === nowInt ? ` · ${t.weather.now}` : ""}
        </strong>
        <WeatherIcon code={entry.weatherCode} isDay={isDayAt(entry)} size={20} alt={weatherCodeLabel(entry.weatherCode, locale)} />
        <span>{weatherCodeLabel(entry.weatherCode, locale)}</span>
        <strong>{fmt(convertTemp(entry.temperature, settings.tempUnit), "°")}</strong>
      </div>
    </section>
  );
}

// 地名検索と現在地登録。シートと初回登録パネルで共用する。
function useLocationRegistration(t, settings, locationActions, onDone) {
  const { locations, select, add } = locationActions;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState("");
  const cacheRef = useRef(new Map());

  useEffect(() => {
    const q = query.trim();
    // 1文字の市区町村名（津・堺など）も辞書で引けるよう、日本語は1文字から検索する。
    if (q.length < (hasJapaneseText(q) ? 1 : 2)) {
      setResults([]);
      setStatus("");
      return;
    }
    // 郵便番号の入力途中は地名検索へ回さず、7桁そろうのを待つ。
    const postalCode = parsePostalCode(q);
    if (!postalCode && looksLikePostalCode(q)) {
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
        let found;
        if (postalCode) {
          found = await resolvePostalCode(postalCode, settings.locale, controller.signal);
        } else {
          // 地名検索は接尾辞なしの日本語名で空になることがあるため、
          // 同梱の市区町村辞書でも引いて統合する。片方が失敗しても
          // もう一方の結果は出す。
          const [remote, local] = await Promise.allSettled([
            searchPlaces(q, settings.locale, controller.signal),
            hasJapaneseText(q) ? searchLocalPlaces(q, settings.locale) : Promise.resolve([]),
          ]);
          if (controller.signal.aborted) return;
          if (remote.status === "rejected" && local.status === "rejected") {
            throw remote.reason;
          }
          const merged = [];
          for (const place of [
            ...(local.status === "fulfilled" ? local.value : []),
            ...(remote.status === "fulfilled" ? remote.value : []),
          ]) {
            if (!merged.some((item) => isSamePlace(item, place))) merged.push(place);
          }
          found = merged.slice(0, 8);
        }
        cacheRef.current.set(cacheKey, found);
        setResults(found);
        setStatus(found.length === 0
          ? postalCode ? t.home.postalNotFound : t.home.searchNotFound
          : "");
      } catch (error) {
        if (error.name !== "AbortError") {
          setStatus(postalCode ? t.home.postalFailed : t.home.searchFailed);
        }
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
        // おおよその位置（約1km）だけを保存・送信する。
        const latitude = roundCoordinate(position.coords.latitude);
        const longitude = roundCoordinate(position.coords.longitude);
        let place = null;
        try {
          place = await reverseGeocode(latitude, longitude, settings.locale);
        } catch {
          place = null;
        }
        // 日本国内では市区町村名を区域定数で解決し、県名への劣化を防ぐ。
        let city = null;
        try {
          city = await resolveCityNames({
            name: place?.name ?? "", admin1: place?.admin1 ?? "",
            country: place?.country ?? "", latitude, longitude,
          });
        } catch {
          city = null;
        }
        const existing = locations.some((item) => item.id === "current");
        const entry = city
          ? {
            id: "current",
            name: settings.locale === "ja" ? city.nameJa : city.nameEn,
            nameLocale: settings.locale,
            admin1: settings.locale === "ja" ? city.prefJa : city.prefEn,
            country: settings.locale === "ja" ? "日本" : "Japan",
            latitude,
            longitude,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
            cityCode: city.code,
            cityNameJa: city.nameJa,
          }
          : {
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
        onDone?.();
      },
      () => setStatus(t.home.locationFailed),
      { timeout: 10000, enableHighAccuracy: false, maximumAge: 10 * 60 * 1000 },
    );
  };

  const full = locations.length >= MAX_LOCATIONS;
  const addPlace = (place) => {
    add(place);
    setQuery("");
    setResults([]);
    onDone?.();
  };
  return { query, setQuery, results, status, full, useCurrentLocation, addPlace };
}

// 空グラデーションのクロスフェード（新しい層をopacityで重ねる）。
// その上に天気アニメーションのcanvasを1枚重ねる（設定でオフ可）。
function SkyBackground({ sky, scene, animationEnabled }) {
  const [layers, setLayers] = useState([{ id: 0, sky, animate: false }]);
  const idRef = useRef(0);
  useEffect(() => {
    setLayers((prev) => {
      if (prev[prev.length - 1]?.sky === sky) return prev;
      idRef.current += 1;
      return [...prev.slice(-1), { id: idRef.current, sky, animate: true }];
    });
    const timer = setTimeout(() => setLayers((prev) => prev.slice(-1)), 760);
    return () => clearTimeout(timer);
  }, [sky]);
  return (
    <div className="home-sky" aria-hidden="true">
      {layers.map((layer) => (
        <div
          key={layer.id}
          className={layer.animate ? "home-sky-layer is-fading-in" : "home-sky-layer"}
          style={{ background: layer.sky }}
        />
      ))}
      {animationEnabled && (
        <SkyCanvas key={`${scene.kind}:${scene.night}:${scene.clouds}`} scene={scene} />
      )}
    </div>
  );
}

function LocationSheet({ t, settings, locationActions, onClose }) {
  const { tokens } = useContext(ThemeContext);
  const { locations, selectedId, select, remove } = locationActions;
  // 出入りアニメーション: enter→openで滑り込み、closingで滑り出してから閉じる。
  const [phase, setPhase] = useState("enter");
  useEffect(() => {
    const raf = requestAnimationFrame(() =>
      requestAnimationFrame(() => setPhase("open")),
    );
    return () => cancelAnimationFrame(raf);
  }, []);
  const requestClose = () => {
    if (phase === "closing") return;
    setPhase("closing");
    setTimeout(onClose, 240);
  };
  const { query, setQuery, results, status, full, useCurrentLocation, addPlace } =
    useLocationRegistration(t, settings, locationActions, requestClose);
  const placeName = (location) =>
    location.id === "current" && (location.name === "現在地" || location.name === "Current location")
      ? t.home.currentLocation
      : location.name;

  return createPortal(
    <div
      className={`home-sheet-backdrop${phase === "open" ? " is-open" : ""}${phase === "closing" ? " is-closing" : ""}`}
      onClick={requestClose}
    >
      <div
        className={`home-sheet${phase === "open" ? " is-open" : ""}${phase === "closing" ? " is-closing" : ""}`}
        style={{ background: tokens.pageBg, color: tokens.text }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="home-sheet-head">
          <h2>{t.home.locations}</h2>
          <button type="button" className="home-sheet-close" style={{ color: tokens.textSecondary }} onClick={requestClose}>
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
                    requestClose();
                  }}
                >
                  <span className="location-name">
                    {location.id === selectedId && (
                      <span className="location-check" aria-hidden="true">✓ </span>
                    )}
                    {placeName(location)}
                  </span>
                  <span className="location-sub" style={{ color: tokens.textSecondary }}>
                    {(() => {
                      const sub = localizeAdminCountry(location, settings.locale);
                      return [sub.admin1, sub.country].filter(Boolean).join(" / ");
                    })()}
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
        <p className="status" style={{ color: tokens.textSecondary }}>{t.home.noLocationNote}</p>
        <input
          className="search-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t.home.searchPlaceholder}
          aria-label={t.home.searchPlaceholder}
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
                  disabled={full && !locations.some((item) => isSamePlace(item, place))}
                  onClick={() => addPlace(place)}
                >
                  <span className="location-name">{place.name}</span>
                  <span className="location-sub" style={{ color: tokens.textSecondary }}>
                    {(() => {
                    const sub = localizeAdminCountry(place, settings.locale);
                    return [sub.admin1, sub.country].filter(Boolean).join(" / ");
                  })()}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          className="primary-button location-current-button"
          style={{ color: tokens.text, borderColor: tokens.cardBorder }}
          onClick={useCurrentLocation}
        >
          {t.home.useCurrentLocation}
        </button>
      </div>
    </div>,
    document.body,
  );
}

function FirstLocationPanel({ t, settings, locationActions }) {
  const { query, setQuery, results, status, useCurrentLocation, addPlace } =
    useLocationRegistration(t, settings, locationActions, null);
  return (
    <HomeGlass settings={settings} className="home-card home-first">
      <h2 className="home-first-title">{t.home.firstTitle}</h2>
      <p className="home-first-note">{t.home.firstNote}</p>
      <p className="home-first-note">{t.home.noLocationNote}</p>
      <input
        className="search-input home-first-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t.home.searchPlaceholder}
        aria-label={t.home.searchPlaceholder}
      />
      {status && <p className="status home-first-status">{status}</p>}
      {results.length > 0 && (
        <ul className="location-list home-first-results">
          {results.map((place) => (
            <li key={place.id}>
              <button type="button" className="location-main" onClick={() => addPlace(place)}>
                <span className="location-name">{place.name}</span>
                <span className="location-sub home-first-sub">
                  {(() => {
                    const sub = localizeAdminCountry(place, settings.locale);
                    return [sub.admin1, sub.country].filter(Boolean).join(" / ");
                  })()}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="home-first-current" onClick={useCurrentLocation}>
        {t.home.useCurrentLocation}
      </button>
    </HomeGlass>
  );
}

export default function HomeTab({ t, settings, locationActions }) {
  const { locations, selectedId, rename } = locationActions;
  const [sheetOpen, setSheetOpen] = useState(false);
  // 固定ヘッダー（地点名＋警報帯）の実測高さ。横画面で左カラムが
  // ヘッダーの下に貼り付く位置の計算に使う（時系列展開で高さが変わる）。
  const pageRef = useRef(null);
  const headRef = useRef(null);
  // 最上部では空（星・月）を隠さないようヘッダー背景を透明にし、
  // スクロールして貼り付いたら下の文字を隠す背景を出す。
  const [headStuck, setHeadStuck] = useState(false);
  useEffect(() => {
    const onScroll = () => setHeadStuck(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const leftRef = useRef(null);
  useEffect(() => {
    const head = headRef.current;
    const page = pageRef.current;
    if (!head || !page || typeof ResizeObserver === "undefined") return undefined;
    const left = leftRef.current;
    const apply = () => {
      page.style.setProperty("--home-head-h", `${head.offsetHeight}px`);
      if (left) page.style.setProperty("--home-left-h", `${left.offsetHeight}px`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(head);
    if (left) observer.observe(left);
    return () => observer.disconnect();
  });
  const location = locations.find((item) => item.id === selectedId) ?? locations[0] ?? null;
  const locale = settings.locale;

  // 気象解説情報の一覧は、警報帯下の入口ボタンと専用画面で共有する。
  const japanLocation = location && isJapanLocation(location);
  const infoState = usePolled(
    () => (japanLocation ? fetchInformationList() : Promise.resolve(null)),
    [location?.id],
    10 * 60 * 1000,
  );
  const infoLocal = japanLocation && infoState.value?.items
    ? informationForLocation(infoState.value.items, location).local
    : [];
  const [infoOpen, setInfoOpen] = useState(false);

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

  // 地点名の言語追従。日本の市区町村は気象庁区域定数の英名
  // （class20s の enName）で解決し、逆ジオコーディングの粒度で
  // 市区町村名が都道府県名に劣化したり、区が都名に潰れたりしない
  // ようにする。劣化済みの保存名もここで直す。海外地点だけ
  // 逆ジオコーディングを使い、劣化・文字種不一致の結果は採用しない。
  const nameAttemptedRef = useRef(new Set());
  useEffect(() => {
    const targets = locations.filter((item) => {
      if (!needsNameLocalization(item, settings.locale)) return false;
      const key = `${item.id}:${settings.locale}:${item.latitude},${item.longitude}`;
      if (nameAttemptedRef.current.has(key)) return false;
      nameAttemptedRef.current.add(key);
      return true;
    });
    if (targets.length === 0) return undefined;
    let alive = true;
    (async () => {
      for (const item of targets) {
        if (!alive) return;
        const locale = settings.locale;
        const japan = isJapanLocation(item) || Boolean(item.cityCode || item.cityNameJa)
          || isPrefectureName(item.admin1) || item.country === "日本"
          || item.country?.toLowerCase() === "japan";
        try {
          if (japan) {
            // 政令市の区は区名を保持し、都道府県・国だけ表示言語に寄せる。
            if (item.wardCode) {
              const sub = localizeAdminCountry(item, locale);
              rename(item.id, {
                admin1: sub.admin1, country: sub.country, nameLocale: locale,
              }, { dedupe: false });
              continue;
            }
            // 都道府県そのものの地点は市区町村へ寄せず、県名だけ訳す。
            if (!item.cityCode && !item.cityNameJa && isPrefectureName(item.name)) {
              const sub = localizeAdminCountry(item, locale);
              rename(item.id, {
                name: localizePrefectureName(item.name, locale),
                admin1: sub.admin1, country: sub.country, nameLocale: locale,
              });
              continue;
            }
            const city = await resolveCityNames(item).catch(() => null);
            if (!alive) return;
            if (city) {
              rename(item.id, {
                name: locale === "ja" ? city.nameJa : city.nameEn,
                admin1: locale === "ja" ? city.prefJa : city.prefEn,
                country: locale === "ja" ? "日本" : "Japan",
                cityCode: city.code,
                cityNameJa: city.nameJa,
                nameLocale: locale,
              });
              continue;
            }
            // 市区町村が引けない日本の地点は、名前を劣化させず
            // 都道府県・国だけ表示言語に寄せる。
            const sub = localizeAdminCountry(item, locale);
            if (sub.admin1 !== item.admin1 || sub.country !== item.country) {
              rename(item.id, { admin1: sub.admin1, country: sub.country });
            }
            continue;
          }
          const place = await reverseGeocode(item.latitude, item.longitude, locale);
          if (!alive || !place) continue;
          if (shouldAcceptRename(item, place, locale)) {
            rename(item.id, { ...place, nameLocale: locale });
          } else {
            const sub = localizeAdminCountry(
              { ...item, admin1: place.admin1 || item.admin1, country: place.country || item.country },
              locale);
            rename(item.id, { admin1: sub.admin1, country: sub.country });
          }
        } catch {
          // 失敗したら従来の名前のまま（次回起動時に再試行）
        }
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locations, settings.locale]);

  const current = weather?.current ?? null;
  const today = weather?.daily?.[0] ?? null;
  const placeName = location
    ? location.id === "current" && (location.name === "現在地" || location.name === "Current location")
      ? t.home.currentLocation
      : location.name
    : t.home.chooseLocation;

  const drying = current ? dryingIndex(current) : null;
  const moon = moonPhase();
  const rain = !PERMIT_REVIEW_HOLD && weather ? rainCountdown(weather.hourly, current.precipitation) : null;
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

  const phase = sunPhase(current?.time, weather?.daily);
  const sky = skyGradient(current?.weatherCode, current?.isDay, phase);
  const scene = skyScene(current?.weatherCode, current?.isDay, phase);
  // PWA standaloneで画面最下部（ホームインジケータ領域）に白帯が出ないよう、
  // 文書背景を空グラデーションの最下色に合わせる。離脱時はテーマ素地に戻る。
  useEffect(() => {
    const bottom = sky.match(/#[0-9a-f]{6}(?=[^#]*$)/i)?.[0];
    if (bottom) document.documentElement.style.setProperty("--mqw-doc-bg", bottom);
    return () => document.documentElement.style.removeProperty("--mqw-doc-bg");
  }, [sky]);

  return (
    <section className="home-page" ref={pageRef}>
      <SkyBackground sky={sky} scene={scene} animationEnabled={settings.skyAnimation !== false} />
      {/* 地点名と警報帯はスクロールしても上部に固定する。背景は
          貼り付いたときだけ空グラデーションを敷き、最上部では透かす */}
      <div className={`home-sticky-head${headStuck ? " is-stuck" : ""}`} ref={headRef} style={{ "--home-sky": sky }}>
        <button type="button" className="home-place" onClick={() => setSheetOpen(true)}>
          {placeName}
          <span className="home-place-chevron" aria-hidden="true">▾</span>
        </button>

        <WarningBanner
          t={t}
          locale={locale}
          location={location}
          onCityResolved={(id, city) => rename(id, { cityCode: city.code, cityNameJa: city.nameJa }, { dedupe: false })}
        />
        {japanLocation && (
          <InformationEntryButton
            t={t}
            locale={locale}
            local={infoLocal}
            total={infoState.value?.items?.length ?? null}
            failed={infoState.failed}
            onOpen={() => setInfoOpen(true)}
          />
        )}
      </div>

      {!location ? (
        <FirstLocationPanel t={t} settings={settings} locationActions={locationActions} />
      ) : !weather ? (
        // 取得中は最終形と同じ列組みでスケルトンを置き、到着時の跳ねをなくす。
        // 公式予報と週間はモデル側と独立して表示する。失敗時は文字で明示する。
        <div className="home-columns">
          <div className="home-col home-col-left">
            {failed
              ? <p className="home-note">{t.weather.unconfirmed}</p>
              : <HomeHeroSkeleton t={t} />}
          </div>
          <div className="home-col">
            <OfficialAndWeekly
              t={t}
              locale={locale}
              location={location}
              settings={settings}
              weather={null}
              weatherFailed={failed}
            />
          </div>
        </div>
      ) : (
        <>
        <div className="home-columns">
          <div className="home-col home-col-left" ref={leftRef}>
          <div className="home-hero">
            <div className="home-hero-main">
              <WeatherIcon code={current.weatherCode} isDay={current.isDay} size={54} alt={weatherCodeLabel(current.weatherCode, locale)} />
              <div className="home-hero-temp">{fmt(convertTemp(current.temperature, settings.tempUnit), "°")}</div>
              <div className="home-hero-hl">
                <span>{t.weather.high} <strong className="home-temp-high">{fmt(convertTemp(today?.tempMax, settings.tempUnit), "°")}</strong></span>
                <span>{t.weather.low} <strong className="home-temp-low">{fmt(convertTemp(today?.tempMin, settings.tempUnit), "°")}</strong></span>
              </div>
            </div>
            <div className="home-hero-sub">
              {weatherCodeLabel(current.weatherCode, locale)} · {todayLabel(locale, current?.time)}
            </div>
          </div>

          <p className="home-conclusion">
            {rainText}
            {advice.length > 0 && (
              <>
                <br />
                {advice.join(locale === "ja" ? "、" : "; ")}
              </>
            )}
          </p>

          <DayBand
            key={`${location.id}:${weather.todayHourly?.[0]?.time?.slice(0, 10) ?? ""}`}
            t={t}
            locale={locale}
            settings={settings}
            weather={weather}
          />

          </div>

          <div className="home-col">
          <OfficialAndWeekly
            t={t}
            locale={locale}
            location={location}
            settings={settings}
            weather={weather}
            weatherFailed={failed}
          />


          <FoldSection
            foldKey="details"
            title={t.tiles.title}
            summary={`${t.weather.wind} ${windDirName(
              current.windDirection == null
                ? null
                : ((Math.round(current.windDirection / 22.5) - 1 + 16) % 16) + 1,
              locale,
            ) ?? ""} ${fmt(convertWind(current.windSpeed, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}`.trim()}
          >
            <ul className="home-details">
              <DetailRow
                label={t.weather.wind}
                value={fmt(convertWind(current.windSpeed, settings.windUnit), ` ${windUnitLabel(settings.windUnit)}`, 1)}
              />
              <DetailRow label={t.weather.humidity} value={fmt(current.humidity, "%")} />
              <DetailRow label={t.weather.pressure} value={fmt(current.pressure, " hPa")} />
              <DetailRow label={t.tiles.uv} value={fmt(weather.hourly[0]?.uvIndex, "", 1)} />
              <DetailRow
                label={t.tiles.visibility}
                value={weather.hourly[0]?.visibility == null ? "—" : `${(weather.hourly[0].visibility / 1000).toFixed(1)} km`}
              />
              <DetailRow
                label={t.tiles.aqi}
                value={air?.usAqi == null ? "—" : `${Math.round(air.usAqi)}`}
                sub={air?.usAqi == null ? "" : `${aqiLabel(air.usAqi, locale)}${air.pm25 == null ? "" : ` · PM2.5 ${air.pm25.toFixed(1)}`}`}
              />
              <DetailRow label={t.tiles.drying} value={dryingLabel(drying, locale)} />
              <DetailRow
                label={t.tiles.moon}
                value={locale === "ja" ? moon.nameJa : `${Math.round(moon.illumination * 100)}%`}
                sub={`${t.tiles.moonAge} ${moon.age.toFixed(1)}`}
              />
              <DetailRow
                label={t.tiles.sun}
                value={today ? `${today.sunrise?.slice(11, 16) ?? "—"} / ${today.sunset?.slice(11, 16) ?? "—"}` : "—"}
              />
            </ul>
          </FoldSection>

          <AmedasCard t={t} locale={locale} location={location} settings={settings} />

          {/* 潮位・全国の記録は設定でオンにしたときだけ表示し、オフ時は取得もしない */}
          {settings.homeTide && (
            <TideCard t={t} locale={locale} location={location} settings={settings} />
          )}

          {settings.homeRecords && (
            <RecordsCard t={t} locale={locale} location={location} settings={settings} />
          )}
          </div>
          </div>

          <p className="home-source">
            {t.weather.source} · {t.weather.fetchedAt} {fetched}
            {weather.stale || failed ? ` · ${t.weather.stale}` : ""}
          </p>
        </>
      )}

      {infoOpen && japanLocation && (
        <InformationScreen
          t={t}
          locale={locale}
          location={location}
          infoState={infoState}
          onClose={() => setInfoOpen(false)}
        />
      )}

      {sheetOpen && (
        <LocationSheet t={t} settings={settings} locationActions={locationActions} onClose={() => setSheetOpen(false)} />
      )}
    </section>
  );
}
