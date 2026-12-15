import { useContext } from "react";
import { ThemeContext } from "./theme.js";
import { CONSENT_VERSION } from "../state/consent.js";

// 利用条件の本文。同意ゲートと設定画面の再表示で共用し、文面を二重管理しない。
export function ConsentText({ t }) {
  return (
    <div className="consent-text">
      {t.consent.sections.map((section) => (
        <section key={section.heading}>
          <h2>{section.heading}</h2>
          <p>{section.body}</p>
        </section>
      ))}
      <p className="consent-version">
        {t.settings.consentVersion}: {CONSENT_VERSION}
      </p>
    </div>
  );
}

// 初回起動時・文面更新時の同意画面。全画面で覆い、同意するまで
// アプリ本体（データ取得・位置情報の利用を含む）を開始しない。
export function ConsentGate({ t, isUpdate, locale, setLocale, onAgree }) {
  const { tokens } = useContext(ThemeContext);
  return (
    <div
      className="consent-gate"
      role="dialog"
      aria-modal="true"
      aria-label={isUpdate ? t.consent.titleUpdate : t.consent.title}
      style={{ background: tokens.pageBg, color: tokens.text }}
    >
      <div className="consent-gate-inner">
        <div className="consent-gate-head">
          <h1>{isUpdate ? t.consent.titleUpdate : t.consent.title}</h1>
          <div className="segmented consent-locale" style={{ background: tokens.cardBg, borderColor: tokens.cardBorder }}>
            {[
              { value: "ja", label: "日本語" },
              { value: "en", label: "English" },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                className={option.value === locale ? "is-active" : ""}
                style={{ color: option.value === locale ? tokens.text : tokens.textSecondary }}
                onClick={() => setLocale(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <p className="consent-intro" style={{ color: tokens.textSecondary }}>
          {isUpdate ? t.consent.introUpdate : t.consent.intro}
        </p>
        <div className="consent-scroll">
          <ConsentText t={t} />
        </div>
        <div className="consent-gate-foot">
          <button type="button" className="primary-button consent-agree" onClick={onAgree}>
            {t.consent.agree}
          </button>
        </div>
      </div>
    </div>
  );
}
