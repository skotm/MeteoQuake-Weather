import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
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
  addLocation,
  loadLocations,
  loadSelectedLocationId,
  removeLocation,
  saveLocations,
  saveSelectedLocationId,
} from "./state/locations.js";

// タブ単位の遅延読み込みを最初から入れる（軽量化前提）。
const TABS = [
  { id: "home", Component: lazy(() => import("./tabs/HomeTab.jsx")) },
  { id: "models", Component: lazy(() => import("./tabs/ModelsTab.jsx")) },
  { id: "map", Component: lazy(() => import("./tabs/MapTab.jsx")) },
  { id: "settings", Component: lazy(() => import("./tabs/SettingsTab.jsx")) },
];

function TabBar({ t, tab, setTab, tokens, tabs }) {
  const surface = useGlassSurface({ blur: 16 });
  const barRef = useRef(null);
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

  const onPointerDown = (event) => {
    barRef.current?.setPointerCapture?.(event.pointerId);
    setDragIndex(indexFromClientX(event.clientX));
  };
  const onPointerMove = (event) => {
    if (dragIndex == null) return;
    setDragIndex(indexFromClientX(event.clientX));
  };
  const finishDrag = () => {
    if (dragIndex == null) return;
    const next = tabs[Math.round(dragIndex)];
    setDragIndex(null);
    if (next) setTab(next.id);
  };

  return (
    <nav
      ref={barRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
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
        touchAction: "none",
        userSelect: "none",
        WebkitUserSelect: "none",
        cursor: "grab",
      }}
    >
      <div style={{ position: "relative" }}>
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: `calc((100% - ${(tabs.length - 1) * 4}px) / ${tabs.length})`,
            transform: `translateX(calc(${shownIndex} * (100% + 4px)))`,
            transition: dragIndex == null ? "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)" : "none",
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
              onClick={() => setTab(id)}
              style={{
                appearance: "none",
                border: 0,
                borderRadius: 16,
                padding: "9px 4px",
                fontSize: 13,
                fontWeight: 600,
                whiteSpace: "nowrap",
                minWidth: 0,
                color: Math.round(shownIndex) === index ? tokens.text : tokens.textSecondary,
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
  const [tab, setTab] = useState("home");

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
  const [seaColor, setSeaColorState] = useState(() => settings.seaColor.load());
  const [tempUnit, setTempUnitState] = useState(() => settings.tempUnit.load());
  const [windUnit, setWindUnitState] = useState(() => settings.windUnit.load());
  const [tabOrder, setTabOrderState] = useState(() => settings.tabOrder.load() ?? TABS.map((item) => item.id));
  const orderedTabs = tabOrder.map((id) => TABS.find((item) => item.id === id)).filter(Boolean);
  const palette = useMemo(() => accentPalette(accent, mode), [accent, mode]);

  const [locations, setLocations] = useState(loadLocations);
  const [selectedId, setSelectedId] = useState(loadSelectedLocationId);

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
    document.body.style.background = tokens.pageBg;
    document.body.style.color = tokens.text;
  }, [tokens]);

  if (!t) return null;
  const Active = TABS.find((item) => item.id === tab).Component;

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
      setSelectedId(id);
      saveSelectedLocationId(id);
    },
    add: (location) => {
      const next = addLocation(locations, location);
      setLocations(next);
      saveLocations(next);
      if (next.length > locations.length) {
        setSelectedId(location.id ?? next[next.length - 1].id);
        saveSelectedLocationId(location.id ?? next[next.length - 1].id);
      }
    },
    rename: (id, patch) => {
      // 複数地点を連続で更新しても上書きし合わないよう関数型更新にする。
      setLocations((prev) => {
        const next = prev.map((item) => (item.id === id ? { ...item, ...patch } : item));
        saveLocations(next);
        return next;
      });
    },
    remove: (id) => {
      const next = removeLocation(locations, id);
      setLocations(next);
      saveLocations(next);
      if (selectedId === id) {
        const fallback = next[0]?.id ?? null;
        setSelectedId(fallback);
        saveSelectedLocationId(fallback);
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
            <Suspense fallback={null}>
              <Active t={t} settings={appSettings} locationActions={locationActions} />
            </Suspense>
            {tab !== "map" && (
              <footer className="attribution-footer" style={{ color: tokens.textTertiary }}>
                {t.footer}
              </footer>
            )}
          </main>
          <TabBar t={t} tab={tab} setTab={setTab} tokens={tokens} tabs={orderedTabs} />
        </div>
      </GlassOpaqueContext.Provider>
    </ThemeContext.Provider>
  );
}
