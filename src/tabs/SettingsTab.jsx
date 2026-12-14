import { useContext } from "react";
import { ThemeContext } from "../ui/theme.js";
import { Glass } from "../ui/glass.jsx";
import { ACCENT_PRESETS } from "../ui/accent.js";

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
  const { tokens, modePref, setModePref } = useContext(ThemeContext);

  return (
    <section className="tab-page">
      <h1>{t.tabs.settings}</h1>
      <Glass className="panel" radius={20}>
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
      </Glass>
    </section>
  );
}
