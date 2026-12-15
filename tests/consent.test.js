import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONSENT_VERSION,
  buildConsent,
  isConsentUpToDate,
  isConsentUpdate,
  loadStoredConsent,
  saveConsent,
} from "../src/state/consent.js";
import ja from "../src/i18n/ja.js";
import en from "../src/i18n/en.js";

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, value),
  };
}

test("未同意ではゲートが必要で、更新案内にはならない", () => {
  assert.equal(loadStoredConsent(fakeStorage()), null);
  assert.equal(isConsentUpToDate(null), false);
  assert.equal(isConsentUpdate(null), false);
});

test("同意を保存すると現行版で有効になる", () => {
  const storage = fakeStorage();
  const consent = buildConsent(new Date("2026-12-16T00:00:00.000Z"));
  assert.equal(consent.version, CONSENT_VERSION);
  assert.equal(saveConsent(consent, storage), true);
  const loaded = loadStoredConsent(storage);
  assert.deepEqual(loaded, consent);
  assert.equal(isConsentUpToDate(loaded), true);
  assert.equal(isConsentUpdate(loaded), false);
});

test("版が上がると再同意が必要で、更新案内になる", () => {
  const old = { version: "2000-01-01", agreedAt: "2000-01-01T00:00:00.000Z" };
  assert.equal(isConsentUpToDate(old), false);
  assert.equal(isConsentUpdate(old), true);
  // 将来の版でも同じ判定になる
  assert.equal(isConsentUpToDate(buildConsent(), "2999-01-01"), false);
  assert.equal(isConsentUpdate(buildConsent(), "2999-01-01"), true);
});

test("壊れた保存値は未同意として扱う", () => {
  assert.equal(loadStoredConsent(fakeStorage({ "mqw.consent": "not json" })), null);
  assert.equal(loadStoredConsent(fakeStorage({ "mqw.consent": "{}" })), null);
  assert.equal(loadStoredConsent(fakeStorage({ "mqw.consent": '{"version":1}' })), null);
  assert.equal(loadStoredConsent(null), null);
});

test("日英の同意文面と設定文言が揃っている", () => {
  assert.deepEqual(Object.keys(ja.consent).sort(), Object.keys(en.consent).sort());
  assert.equal(ja.consent.sections.length, en.consent.sections.length);
  for (const section of [...ja.consent.sections, ...en.consent.sections]) {
    assert.ok(section.heading.length > 0);
    assert.ok(section.body.length > 0);
  }
  assert.deepEqual(Object.keys(ja.settings).sort(), Object.keys(en.settings).sort());
});
