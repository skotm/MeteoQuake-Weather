import { useContext, useEffect, useRef, useState } from "react";
import { isStandalone, promptInstall, subscribeInstallPrompt } from "../pwa.js";
import { ThemeContext } from "../ui/theme.js";
import { Glass } from "../ui/glass.jsx";
import { ACCENT_PRESETS } from "../ui/accent.js";
import { MAP_COLOR_DEFAULTS, MAP_MAX_ZOOM_OPTIONS } from "../ui/mapDisplay.js";
import { ConsentText } from "../ui/ConsentGate.jsx";
import { loadStoredConsent } from "../state/consent.js";
import { DebugLogPanel } from "../ui/debugLogPanel.jsx";
import { version as APP_VERSION } from "../../package.json";

// バージョン表示をこの回数タップするとデバッグログが開く（隠し導線）。
const DEBUG_LOG_TAP_COUNT = 7;

function Segmented({ value, options, onChange, tokens }) {
  return (
    <div className="segmented" style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? "is-active" : ""}
          style={{ color: option.value === value ? tokens.text : tokens.textSecondary }}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export default function SettingsTab({ t, settings }) {
  const { tokens, mode, modePref, setModePref } = useContext(ThemeContext);
  const [category, setCategory] = useState(null);
  const [canInstall, setCanInstall] = useState(false);
  const versionTaps = useRef({ count: 0, last: 0 });
  useEffect(() => subscribeInstallPrompt(setCanInstall), []);

  const handleVersionTap = () => {
    const now = Date.now();
    if (now - versionTaps.current.last > 2000) versionTaps.current.count = 0;
    versionTaps.current.last = now;
    versionTaps.current.count += 1;
    if (versionTaps.current.count >= DEBUG_LOG_TAP_COUNT) {
      versionTaps.current.count = 0;
      setCategory("debug");
    }
  };

  const categories = [
    { id: "display", label: t.settings.categoryDisplay },
    { id: "map", label: t.settings.categoryMap },
    { id: "language", label: t.settings.categoryLanguage },
    { id: "units", label: t.settings.categoryUnits },
    { id: "customize", label: t.settings.categoryCustomize },
    { id: "app", label: t.settings.categoryApp },
    { id: "terms", label: t.settings.categoryTerms },
  ];

  if (!category) {
    return (
      <section className="tab-page settings-page">
        <h1>{t.tabs.settings}</h1>
        <Glass className="panel" radius={20}>
          {categories.map((item) => (
            <button
              key={item.id}
              type="button"
              className="setting-category"
              style={{ color: tokens.text }}
              onClick={() => setCategory(item.id)}
            >
              <span>{item.label}</span>
              <span aria-hidden="true" style={{ color: tokens.textSecondary }}>›</span>
            </button>
          ))}
        </Glass>
        <button
          type="button"
          className="settings-version"
          style={{ color: tokens.textSecondary }}
          onClick={handleVersionTap}
        >
          {t.settings.version} {APP_VERSION}
        </button>
      </section>
    );
  }

  const title =
    category === "debug"
      ? t.settings.debugTitle
      : (categories.find((item) => item.id === category)?.label ?? t.tabs.settings);
  const storedConsent = category === "terms" ? loadStoredConsent() : null;

  return (
    <section className="tab-page settings-page">
      <div className="settings-header">
        <button
          type="button"
          className="settings-back"
          style={{ color: tokens.text, background: tokens.cardBg, borderColor: tokens.cardBorder }}
          onClick={() => setCategory(null)}
        >
          ‹ {t.settings.back}
        </button>
        <h1>{title}</h1>
      </div>
      <Glass className="panel" radius={20}>
        {category === "display" && (
          <>
            <div className="setting-row">
              <span>{t.settings.theme}</span>
              <Segmented
                tokens={tokens}
                value={modePref}
                onChange={setModePref}
                options={[
                  { value: "system", label: t.settings.themeSystem },
                  { value: "light", label: t.settings.themeLight },
                  { value: "dark", label: t.settings.themeDark },
                ]}
              />
            </div>
            <div className="setting-row">
              <span>{t.settings.accent}</span>
              <div className="accent-row">
                {ACCENT_PRESETS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={color}
                    className={settings.accent === color ? "accent-dot is-active" : "accent-dot"}
                    style={{ background: color }}
                    onClick={() => settings.setAccent(color)}
                  />
                ))}
                <input
                  type="color"
                  value={settings.accent}
                  onChange={(event) => settings.setAccent(event.target.value)}
                  aria-label={t.settings.accent}
                />
              </div>
            </div>
            <div className="setting-row">
              <span>{t.settings.glassBlur}</span>
              <Segmented
                tokens={tokens}
                value={settings.glassBlur ? "on" : "off"}
                onChange={(value) => settings.setGlassBlur(value === "on")}
                options={[
                  { value: "on", label: t.settings.on },
                  { value: "off", label: t.settings.off },
                ]}
              />
            </div>
            <div className="setting-row">
              <span>{t.settings.skyAnimation}</span>
              <Segmented
                tokens={tokens}
                value={settings.skyAnimation ? "on" : "off"}
                onChange={(value) => settings.setSkyAnimation(value === "on")}
                options={[
                  { value: "on", label: t.settings.on },
                  { value: "off", label: t.settings.off },
                ]}
              />
            </div>
            <div className="setting-row">
              <span>{t.settings.panelOpacity}</span>
              <input
                type="range"
                min="0.4"
                max="1"
                step="0.02"
                value={settings.panelOpacity}
                onChange={(event) => settings.setPanelOpacity(Number(event.target.value))}
              />
            </div>
          </>
        )}
        {category === "map" && (
          <>
            {[
              { label: t.settings.seaColor, value: settings.seaColor, set: settings.setSeaColor, fallback: MAP_COLOR_DEFAULTS[mode].sea },
              { label: t.settings.landColor, value: settings.landColor, set: settings.setLandColor, fallback: MAP_COLOR_DEFAULTS[mode].land },
              { label: t.settings.boundaryColor, value: settings.boundaryColor, set: settings.setBoundaryColor, fallback: MAP_COLOR_DEFAULTS[mode].boundary },
            ].map((item) => (
              <div className="setting-row" key={item.label}>
                <span>{item.label}</span>
                <div className="accent-row">
                  <input
                    type="color"
                    value={item.value ?? item.fallback}
                    onChange={(event) => item.set(event.target.value)}
                    aria-label={item.label}
                  />
                  <button
                    type="button"
                    className="settings-reset"
                    style={{ color: tokens.text, background: tokens.cardBg, borderColor: tokens.cardBorder }}
                    onClick={() => item.set(null)}
                    disabled={item.value == null}
                  >
                    {t.settings.mapColorReset}
                  </button>
                </div>
              </div>
            ))}
            <div className="setting-row">
              <span>{t.settings.mapColorResetAll}</span>
              <button
                type="button"
                className="settings-reset"
                style={{ color: tokens.text, background: tokens.cardBg, borderColor: tokens.cardBorder }}
                onClick={() => {
                  settings.setSeaColor(null);
                  settings.setLandColor(null);
                  settings.setBoundaryColor(null);
                }}
                disabled={settings.seaColor == null && settings.landColor == null && settings.boundaryColor == null}
              >
                {t.settings.mapColorReset}
              </button>
            </div>
            <div className="setting-row">
              <span>{t.settings.mapMaxZoom}</span>
              <Segmented
                tokens={tokens}
                value={settings.mapMaxZoom}
                onChange={settings.setMapMaxZoom}
                options={MAP_MAX_ZOOM_OPTIONS.map((zoom) => ({ value: zoom, label: String(zoom) }))}
              />
            </div>
            <div className="setting-row">
              <span style={{ color: tokens.textSecondary, fontSize: 13 }}>{t.settings.mapMaxZoomNote}</span>
            </div>
            <div className="setting-row">
              <span>{t.settings.mapLabels}</span>
              <Segmented
                tokens={tokens}
                value={settings.mapLabels ? "on" : "off"}
                onChange={(value) => settings.setMapLabels(value === "on")}
                options={[
                  { value: "on", label: t.settings.on },
                  { value: "off", label: t.settings.off },
                ]}
              />
            </div>
          </>
        )}
        {category === "units" && (
          <>
            <div className="setting-row">
              <span>{t.settings.tempUnit}</span>
              <Segmented tokens={tokens} value={settings.tempUnit} onChange={settings.setTempUnit}
                options={[{ value: "c", label: "°C" }, { value: "f", label: "°F" }]} />
            </div>
            <div className="setting-row">
              <span>{t.settings.windUnit}</span>
              <Segmented tokens={tokens} value={settings.windUnit} onChange={settings.setWindUnit}
                options={[{ value: "ms", label: "m/s" }, { value: "kmh", label: "km/h" }, { value: "mph", label: "mph" }]} />
            </div>
          </>
        )}
        {category === "customize" && (
          <>
            <div className="setting-row"><span>{t.settings.homeShow}</span></div>
            {[
              { label: t.tide.title, value: settings.homeTide, set: settings.setHomeTide },
              { label: t.records.title, value: settings.homeRecords, set: settings.setHomeRecords },
            ].map((item) => (
              <div className="setting-row" key={item.label}>
                <span>{item.label}</span>
                <Segmented
                  tokens={tokens}
                  value={item.value ? "on" : "off"}
                  onChange={(value) => item.set(value === "on")}
                  options={[
                    { value: "on", label: t.settings.on },
                    { value: "off", label: t.settings.off },
                  ]}
                />
              </div>
            ))}
            <div className="setting-row"><span>{t.settings.tabOrder}</span></div>
            {settings.tabOrder.map((id, index) => (
              <div key={id} className="tab-order-row">
                <span>{t.tabs[id]}</span>
                <button type="button" className="settings-reset" disabled={index === 0}
                  style={{ color: tokens.text, background: tokens.cardBg, borderColor: tokens.cardBorder }}
                  onClick={() => { const next=[...settings.tabOrder]; [next[index-1],next[index]]=[next[index],next[index-1]]; settings.setTabOrder(next); }}>
                  {t.settings.moveUp}
                </button>
                <button type="button" className="settings-reset" disabled={index === settings.tabOrder.length - 1}
                  style={{ color: tokens.text, background: tokens.cardBg, borderColor: tokens.cardBorder }}
                  onClick={() => { const next=[...settings.tabOrder]; [next[index+1],next[index]]=[next[index],next[index+1]]; settings.setTabOrder(next); }}>
                  {t.settings.moveDown}
                </button>
              </div>
            ))}
          </>
        )}
        {category === "app" && (
          <div className="terms-body">
            <p>{t.settings.installNote}</p>
            {isStandalone() ? (
              <p>{t.settings.installDone}</p>
            ) : (
              <>
                {canInstall && (
                  <p>
                    <button type="button" className="primary-button" onClick={() => promptInstall()}>
                      {t.settings.installButton}
                    </button>
                  </p>
                )}
                <p>{t.settings.installIos}</p>
                <p>{t.settings.installChrome}</p>
              </>
            )}
          </div>
        )}
        {category === "terms" && (
          <div className="terms-body">
            <ConsentText t={t} />
            {storedConsent?.agreedAt && (
              <p className="consent-agreed">
                {t.settings.consentAgreedAt}:{" "}
                {new Date(storedConsent.agreedAt).toLocaleString(settings.locale)}
              </p>
            )}
          </div>
        )}
        {category === "debug" && <DebugLogPanel t={t} tokens={tokens} />}
        {category === "language" && (
          <div className="setting-row">
            <span>{t.settings.language}</span>
            <Segmented
              tokens={tokens}
              value={settings.locale}
              onChange={settings.setLocale}
              options={[
                { value: "ja", label: "日本語" },
                { value: "en", label: "English" },
              ]}
            />
          </div>
        )}
      </Glass>
    </section>
  );
}
