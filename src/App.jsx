import { Component, Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { detectLocale, loadMessages } from "./i18n/index.js";
import {
  THEME_TOKENS,
  ThemeContext,
  computeGlareGuard,
  loadStoredThemeModePref,
  saveThemeModePref,
  useSystemThemeMode,
} from "./ui/theme.js";
import {
  GlassOpaqueContext,
  useGlassSurface,
  detectSuspectedBackdropFilterBreakage,
  loadGlassOpaqueOverride,
  saveGlassOpaqueOverride,
} from "./ui/glass.jsx";
import { accentPalette } from "./ui/accent.js";
import { settings } from "./state/settings.js";
import {
  buildConsent,
  isConsentUpToDate,
  isConsentUpdate,
  loadStoredConsent,
  saveConsent,
} from "./state/consent.js";
import { ConsentGate } from "./ui/ConsentGate.jsx";
import { applyUpdate, initPwa, subscribeNeedRefresh } from "./pwa.js";
import {
  addLocation,
  isSamePlace,
  loadLocations,
  loadSelectedLocationId,
  removeLocation,
  saveLocations,
  renameLocation,
  saveSelectedLocationId,
} from "./state/locations.js";

// タブ単位の遅延読み込みを最初から入れる（軽量化前提）。
// chunk取得に失敗したら一度だけ再読み込みする（デプロイ直後の古いHTML対策）。
function lazyTab(loader) {
  return lazy(() =>
    loader().catch((error) => {
      const key = "mqw.chunkReload";
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, "1");
        window.location.reload();
        return new Promise(() => {});
      }
      throw error;
    }),
  );
}
const TABS = [
  { id: "home", Component: lazyTab(() => import("./tabs/HomeTab.jsx")) },
  { id: "models", Component: lazyTab(() => import("./tabs/ModelsTab.jsx")) },
  { id: "map", Component: lazyTab(() => import("./tabs/MapTab.jsx")) },
  { id: "settings", Component: lazyTab(() => import("./tabs/SettingsTab.jsx")) },
];

// タブ内の例外でアプリ全体が落ちないようにする境界。
class TabErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    // デバッグログに残す（記録時に個人情報らしき値は伏せられる）。
    console.error("tab render error:", error);
  }
  componentDidUpdate(prev) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }
  render() {
    if (this.state.error) {
      return (
        <div className="tab-error" role="alert">
          <p>{this.props.message}</p>
          <button type="button" className="primary-button" onClick={this.props.onRetry}>
            {this.props.retryLabel}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function TabBar({ t, tab, setTab, tokens, tabs, attached = false, narrow = false }) {
  const surface = useGlassSurface({ blur: 16 });
  const barRef = useRef(null);
  const dragRef = useRef(null);
  const [dragIndex, setDragIndex] = useState(null);
  const activeIndex = tabs.findIndex((item) => item.id === tab);
  const shownIndex = dragIndex ?? activeIndex;

  const indexFromClientX = (clientX) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect) return activeIndex;
    const inner = rect.width - 12;
    const ratio = (clientX - rect.left - 6) / inner;
    return Math.max(0, Math.min(tabs.length - 1, ratio * tabs.length - 0.5));
  };

  // タップではピルを滑らせ、6px以上動いたらドラッグとして指に追従させる。
  const onPointerDown = (event) => {
    barRef.current?.setPointerCapture?.(event.pointerId);
    dragRef.current = { startX: event.clientX, dragging: false };
  };
  const onPointerMove = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (!drag.dragging && Math.abs(event.clientX - drag.startX) < 6) return;
    drag.dragging = true;
    setDragIndex(indexFromClientX(event.clientX));
  };
  const finishDrag = (event) => {
    const wasDragging = dragRef.current?.dragging;
    dragRef.current = null;
    if (dragIndex == null) {
      // ポインタキャプチャ中はボタンのclickが届かないことがあるため、
      // タップ位置のタブへここで切り替える（ピルはtransitionで滑る）。
      if (!wasDragging && event?.clientX != null) {
        const next = tabs[Math.round(indexFromClientX(event.clientX))];
        if (next) setTab(next.id);
      }
      return;
    }
    const next = tabs[Math.round(dragIndex)];
    setDragIndex(null);
    if (next) setTab(next.id);
  };
  const cancelDrag = () => {
    dragRef.current = null;
    if (dragIndex == null) return;
    const next = tabs[Math.round(dragIndex)];
    setDragIndex(null);
    if (next) setTab(next.id);
  };

  return (
    <nav
      className={`tab-bar-nav${attached ? " is-attached" : ""}${narrow ? " is-narrow" : ""}`}
      ref={barRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={cancelDrag}
      style={{
        position: "fixed",
        left: "50%",
        transform: "translateX(-50%)",
        width: "min(560px, calc(100% - 24px))",
        bottom: "calc(12px + env(safe-area-inset-bottom))",
        zIndex: 10,
        borderRadius: 22,
        padding: 6,
        background: surface.background,
        backdropFilter: surface.backdropFilter,
        WebkitBackdropFilter: surface.backdropFilter,
        boxShadow: `inset 0 0 0 0.75px ${tokens.rimLight}, inset 0 1px 0 ${tokens.rimHighlight}`,
        // 地図シートと連結する時の継ぎ目処理（styles.css）で使う縁の色。
        "--mqw-rim": tokens.rimLight,
        "--mqw-rim-hi": tokens.rimHighlight,
        "--mqw-ink": tokens.ink,
        transition: "border-radius 300ms var(--ease-drawer)",
        touchAction: "none",
        userSelect: "none",
        WebkitUserSelect: "none",
        cursor: "grab",
      }}
    >
      <div style={{ position: "relative" }}>
        <div
          aria-hidden="true"
          className="tab-pill"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: `calc((100% - ${(tabs.length - 1) * 4}px) / ${tabs.length})`,
            transform: `translateX(calc(${shownIndex} * (100% + 4px)))`,
            transition: dragIndex == null ? "transform 260ms var(--ease-out)" : "none",
            borderRadius: 16,
            background: tokens.navPillBg,
            boxShadow: tokens.navPillShadow,
          }}
        />
        <div style={{ position: "relative", display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 4 }}>
          {tabs.map(({ id }, index) => (
            <button
              key={id}
              type="button"
              className="tab-nav-button"
              onClick={() => setTab(id)}
              style={{
                appearance: "none",
                border: 0,
                borderRadius: 16,
                padding: "9px 4px",
                fontSize: 13,
                lineHeight: "16px",
                fontWeight: 600,
                whiteSpace: "nowrap",
                minWidth: 0,
                color: Math.round(shownIndex) === index ? tokens.text : tokens.textSecondary,
                transition: "color 200ms ease, opacity 160ms ease",
                background: "transparent",
              }}
            >
              {t.tabs[id]}
            </button>
          ))}
        </div>
      </div>
    </nav>
  );
}

export default function App() {
  const [locale, setLocale] = useState(() => settings.locale.load() ?? detectLocale());
  const [t, setT] = useState(null);
  // ショートカット（?tab=map など）から開かれた場合はそのタブで始める。
  const [tab, setTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    return TABS.some((item) => item.id === requested) ? requested : "home";
  });
  const [consent, setConsent] = useState(loadStoredConsent);
  const [needRefresh, setNeedRefresh] = useState(false);
  useEffect(() => {
    initPwa();
    return subscribeNeedRefresh(setNeedRefresh);
  }, []);
  // 地図は一度開いたら保持する。タブ切替のたびにWebGLコンテキストを
  // 作り直すと、モバイルSafariでメモリ圧迫・クラッシュの原因になる。
  const [mapVisited, setMapVisited] = useState(false);
  // 地図の時刻バー／詳細パネルが実際に表示されている時だけ、タブバーを
  // 連結形状にする。何も出ていない時は他タブと同じピル形状。
  // 横画面で詳細パネルが出ている間は、タブバー幅もパネルに合わせる。
  const [mapChrome, setMapChrome] = useState({ attached: false, detail: false });
  const [boundaryKey, setBoundaryKey] = useState(0);
  useEffect(() => {
    if (tab === "map") setMapVisited(true);
  }, [tab]);

  const systemMode = useSystemThemeMode();
  const [modePref, setModePrefState] = useState(loadStoredThemeModePref);
  const mode = modePref === "system" ? systemMode : modePref;
  const tokens = THEME_TOKENS[mode];
  const glare = useMemo(() => computeGlareGuard(mode, tokens), [mode, tokens]);

  const [glassOverride, setGlassOverrideState] = useState(loadGlassOpaqueOverride);
  const [suspectedBroken] = useState(detectSuspectedBackdropFilterBreakage);
  const [glassBlur, setGlassBlurState] = useState(() => settings.glassBlur.load());
  const glassOpaque =
    !glassBlur || glassOverride === "on" || (glassOverride === "auto" && suspectedBroken);

  const [accent, setAccentState] = useState(() => settings.accent.load());
  const [panelOpacity, setPanelOpacityState] = useState(() => settings.panelOpacity.load());
  const [skyAnimation, setSkyAnimationState] = useState(() => settings.skyAnimation.load());
  const [seaColor, setSeaColorState] = useState(() => settings.seaColor.load());
  const [landColor, setLandColorState] = useState(() => settings.landColor.load());
  const [boundaryColor, setBoundaryColorState] = useState(() => settings.boundaryColor.load());
  const [mapMaxZoom, setMapMaxZoomState] = useState(() => settings.mapMaxZoom.load());
  const [mapLabels, setMapLabelsState] = useState(() => settings.mapLabels.load());
  const [homeTide, setHomeTideState] = useState(() => settings.homeTide.load());
  const [homeRecords, setHomeRecordsState] = useState(() => settings.homeRecords.load());
  const [tempUnit, setTempUnitState] = useState(() => settings.tempUnit.load());
  const [windUnit, setWindUnitState] = useState(() => settings.windUnit.load());
  const [tabOrder, setTabOrderState] = useState(() => settings.tabOrder.load() ?? TABS.map((item) => item.id));
  const orderedTabs = tabOrder.map((id) => TABS.find((item) => item.id === id)).filter(Boolean);
  const palette = useMemo(() => accentPalette(accent, mode), [accent, mode]);

  const [locations, setLocations] = useState(loadLocations);
  const [selectedId, setSelectedId] = useState(loadSelectedLocationId);
  // 非同期の言語追従リネームが古い selectedId を掴んで、切り替えた
  // ばかりの選択を巻き戻さないよう、最新値を ref でも持つ。
  const selectedIdRef = useRef(selectedId);
  const applySelectedId = (id) => {
    selectedIdRef.current = id;
    setSelectedId(id);
    saveSelectedLocationId(id);
  };

  useEffect(() => {
    let alive = true;
    loadMessages(locale).then((messages) => {
      if (alive) setT(messages);
    });
    document.documentElement.lang = locale;
    return () => {
      alive = false;
    };
  }, [locale]);

  useEffect(() => {
    // 文書背景はCSS変数経由（ホーム表示中は空の色が --mqw-doc-bg で上書きする）
    document.documentElement.style.setProperty("--mqw-page-bg", tokens.pageBg);
    document.body.style.color = tokens.text;
  }, [tokens]);

  if (!t) return null;
  const Active = TABS.find((item) => item.id === tab).Component;
  const MapComponent = TABS.find((item) => item.id === "map").Component;

  const themeValue = {
    mode,
    tokens,
    glare,
    modePref,
    setModePref: (next) => {
      setModePrefState(next);
      saveThemeModePref(next);
    },
  };
  const glassValue = {
    opaque: glassOpaque,
    override: glassOverride,
    suspectedBroken,
    setOverride: (next) => {
      setGlassOverrideState(next);
      saveGlassOpaqueOverride(next);
    },
  };

  // 未同意・旧版の間は本体をマウントしない（データ取得・位置情報も始まらない）。
  if (!isConsentUpToDate(consent)) {
    return (
      <ThemeContext.Provider value={themeValue}>
        <GlassOpaqueContext.Provider value={glassValue}>
          <div
            style={{
              "--mqw-accent": palette.accent,
              "--mqw-accent-soft": palette.accentSoft,
              "--mqw-accent-text": palette.accentText,
            }}
          >
            <ConsentGate
              t={t}
              isUpdate={isConsentUpdate(consent)}
              locale={locale}
              setLocale={(next) => {
                setLocale(next);
                settings.locale.save(next);
              }}
              onAgree={() => {
                const next = buildConsent();
                saveConsent(next);
                setConsent(next);
              }}
            />
          </div>
        </GlassOpaqueContext.Provider>
      </ThemeContext.Provider>
    );
  }

  const appSettings = {
    locale,
    setLocale: (next) => {
      setLocale(next);
      settings.locale.save(next);
    },
    accent,
    setAccent: (next) => {
      setAccentState(next);
      settings.accent.save(next);
    },
    glassBlur,
    setGlassBlur: (next) => {
      setGlassBlurState(next);
      settings.glassBlur.save(next);
    },
    seaColor,
    setSeaColor: (next) => {
      setSeaColorState(next);
      settings.seaColor.save(next);
    },
    landColor,
    setLandColor: (next) => {
      setLandColorState(next);
      settings.landColor.save(next);
    },
    boundaryColor,
    setBoundaryColor: (next) => {
      setBoundaryColorState(next);
      settings.boundaryColor.save(next);
    },
    mapMaxZoom,
    setMapMaxZoom: (next) => {
      setMapMaxZoomState(next);
      settings.mapMaxZoom.save(next);
    },
    tempUnit,
    setTempUnit: (next) => {
      setTempUnitState(next);
      settings.tempUnit.save(next);
    },
    windUnit,
    setWindUnit: (next) => {
      setWindUnitState(next);
      settings.windUnit.save(next);
    },
    tabOrder,
    setTabOrder: (next) => {
      setTabOrderState(next);
      settings.tabOrder.save(next);
    },
    mapLabels,
    setMapLabels: (next) => {
      setMapLabelsState(next);
      settings.mapLabels.save(next);
    },
    skyAnimation,
    setSkyAnimation: (next) => {
      setSkyAnimationState(next);
      settings.skyAnimation.save(next);
    },
    homeTide,
    setHomeTide: (next) => {
      setHomeTideState(next);
      settings.homeTide.save(next);
    },
    homeRecords,
    setHomeRecords: (next) => {
      setHomeRecordsState(next);
      settings.homeRecords.save(next);
    },
    panelOpacity,
    setPanelOpacity: (next) => {
      setPanelOpacityState(next);
      settings.panelOpacity.save(next);
    },
  };

  const locationActions = {
    locations,
    selectedId,
    select: (id) => {
      applySelectedId(id);
    },
    add: (location) => {
      const next = addLocation(locations, location);
      setLocations(next);
      saveLocations(next);
      // 新規追加でも既存への統合でも、結果として残った地点を選択する。
      const target = next.find((item) => isSamePlace(item, location));
      if (target) applySelectedId(target.id);
    },
    rename: (id, patch, options) => {
      // 複数地点を連続で更新しても上書きし合わないよう関数型更新にする。
      // 言語追従リネームで生じた重複は統合するが、選択中地点のIDは
      // 残し（選んだ地点が消えて見えないように）、選択の付け替えは
      // 最新の selectedId（ref）で判定する。
      const preferredId = selectedIdRef.current;
      setLocations((prev) => {
        const { locations: next, remappedIds } =
          renameLocation(prev, id, patch, { ...options, preferredId });
        saveLocations(next);
        const current = selectedIdRef.current;
        const remapped = remappedIds[current];
        if (remapped && remapped !== current) applySelectedId(remapped);
        return next;
      });
    },
    remove: (id) => {
      const next = removeLocation(locations, id);
      setLocations(next);
      saveLocations(next);
      if (selectedIdRef.current === id) {
        applySelectedId(next[0]?.id ?? null);
      }
    },
  };

  return (
    <ThemeContext.Provider value={themeValue}>
      <GlassOpaqueContext.Provider value={glassValue}>
        <div
          className="app"
          style={{
            "--mqw-accent": palette.accent,
            "--mqw-accent-soft": palette.accentSoft,
            "--mqw-accent-text": palette.accentText,
            "--mqw-panel-opacity": panelOpacity,
            background: tokens.pageBg,
            color: tokens.text,
          }}
        >
          <main className="app-main">
            <TabErrorBoundary
              key={boundaryKey}
              resetKey={tab}
              message={t.tabError}
              retryLabel={t.retry}
              onRetry={() => setBoundaryKey((value) => value + 1)}
            >
              <Suspense fallback={null}>
                {tab !== "map" && (
                  <Active t={t} settings={appSettings} locationActions={locationActions} />
                )}
                {mapVisited && (
                  <div style={{ display: tab === "map" ? "block" : "none" }}>
                    <MapComponent
                      t={t}
                      settings={appSettings}
                      locationActions={locationActions}
                      visible={tab === "map"}
                      onAttachedChange={setMapChrome}
                    />
                  </div>
                )}
              </Suspense>
            </TabErrorBoundary>
            {tab !== "map" && (
              <footer className="attribution-footer" style={{ color: tokens.textTertiary }}>
                {t.footer}
              </footer>
            )}
          </main>
          {needRefresh && (
            <div className="update-banner" role="status">
              <span>{t.updateAvailable}</span>
              <button type="button" className="update-banner-button" onClick={applyUpdate}>
                {t.updateReload}
              </button>
              <button
                type="button"
                className="update-banner-close"
                aria-label={t.home.close}
                onClick={() => setNeedRefresh(false)}
              >
                ×
              </button>
            </div>
          )}
          <TabBar t={t} tab={tab} setTab={setTab} tokens={tokens} tabs={orderedTabs} attached={tab === "map" && mapChrome.attached} narrow={tab === "map" && mapChrome.detail} />
        </div>
      </GlassOpaqueContext.Provider>
    </ThemeContext.Provider>
  );
}
