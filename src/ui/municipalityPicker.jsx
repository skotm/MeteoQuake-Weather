import { useEffect, useMemo, useState } from "react";
import {
  KANA_ROWS, PREFECTURES, groupMunicipalitiesByKana, loadMunicipalities,
  municipalitiesInPrefecture, municipalityToLocation, prefectureByCode,
} from "../data/municipalities.js";

// 市区町村を都道府県→五十音の行→段→一覧の順で選ぶピッカー。
// 色は currentColor 基準にして、シート（テーマ色）と初回登録パネル
// （空グラデーション上の白文字）のどちらでも使えるようにする。
// onSelect には登録地点の形（municipalityToLocation の結果）を渡す。
// onExit は最初の段階から戻る操作（呼び出し側の表示に戻す）。
export default function MunicipalityPicker({ t, locale, disabled = false, onSelect, onExit }) {
  const [list, setList] = useState(null); // null=未読込
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState("prefectures"); // prefectures | rows | columns | list
  const [prefCode, setPrefCode] = useState(null);
  const [row, setRow] = useState(null);
  const [col, setCol] = useState(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    loadMunicipalities()
      .then((loaded) => { if (alive) setList(loaded); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [attempt]);

  const grouped = useMemo(() => {
    if (!list || !prefCode) return null;
    return groupMunicipalitiesByKana(municipalitiesInPrefecture(list, prefCode));
  }, [list, prefCode]);

  const pref = prefectureByCode(prefCode);
  const prefLabel = pref ? (locale === "en" ? `${pref.nameEn} (${pref.nameJa})` : pref.nameJa) : "";
  const rowDef = KANA_ROWS.find((r) => r.key === row) ?? KANA_ROWS[0];

  const back = () => {
    if (step === "list") setStep("columns");
    else if (step === "columns") setStep("rows");
    else if (step === "rows") setStep("prefectures");
    else onExit?.();
  };
  const title =
    step === "prefectures" ? t.home.selectPrefecture
    : step === "rows" ? prefLabel
    : step === "columns" ? t.home.kanaFrom(row)
    : t.home.kanaFrom(col);

  let body;
  if (failed) {
    body = (
      <div className="municipality-picker-note">
        <p>{t.home.municipalityLoadFailed}</p>
        <button type="button" className="municipality-picker-retry" onClick={() => setAttempt((n) => n + 1)}>
          {t.retry}
        </button>
      </div>
    );
  } else if (!list) {
    body = <p className="municipality-picker-note">{t.home.municipalityLoading}</p>;
  } else if (step === "prefectures") {
    body = (
      <ul className="municipality-picker-list">
        {PREFECTURES.map((item) => (
          <li key={item.code}>
            <button
              type="button"
              className="municipality-picker-item"
              onClick={() => { setPrefCode(item.code); setStep("rows"); }}
            >
              <span>{locale === "en" ? item.nameEn : item.nameJa}</span>
              {locale === "en" && <span className="municipality-picker-sub">{item.nameJa}</span>}
            </button>
          </li>
        ))}
      </ul>
    );
  } else if (step === "rows") {
    body = (
      <div className="municipality-picker-grid">
        {KANA_ROWS.map((item) => {
          const count = Object.values(grouped?.[item.key] ?? {}).reduce((sum, arr) => sum + arr.length, 0);
          return (
            <button
              key={item.key}
              type="button"
              className="municipality-picker-chip"
              disabled={count === 0}
              onClick={() => { setRow(item.key); setStep("columns"); }}
            >
              {item.key}
            </button>
          );
        })}
      </div>
    );
  } else if (step === "columns") {
    body = (
      <div
        className="municipality-picker-grid"
        style={{ gridTemplateColumns: `repeat(${rowDef.columns.length}, 1fr)` }}
      >
        {rowDef.columns.map((item) => {
          const count = grouped?.[row]?.[item]?.length ?? 0;
          return (
            <button
              key={item}
              type="button"
              className="municipality-picker-chip"
              disabled={count === 0}
              onClick={() => { setCol(item); setStep("list"); }}
            >
              {item}
            </button>
          );
        })}
      </div>
    );
  } else {
    const items = grouped?.[row]?.[col] ?? [];
    body = items.length === 0 ? (
      <p className="municipality-picker-note">{t.home.noMunicipalities}</p>
    ) : (
      <ul className="municipality-picker-list">
        {items.map((municipality) => (
          <li key={municipality.code}>
            <button
              type="button"
              className="municipality-picker-item"
              disabled={disabled}
              onClick={() => onSelect(municipalityToLocation(municipality, pref, locale))}
            >
              <span>{municipality.name}</span>
              <span className="municipality-picker-sub">{municipality.kana}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="municipality-picker">
      <div className="municipality-picker-head">
        <button type="button" className="municipality-picker-back" onClick={back} aria-label={t.home.back}>
          ←
        </button>
        <span className="municipality-picker-title">{title}</span>
      </div>
      {body}
    </div>
  );
}
