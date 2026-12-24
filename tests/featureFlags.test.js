import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PERMIT_REVIEW_HOLD } from "../src/state/featureFlags.js";
import ja from "../src/i18n/ja.js";
import en from "../src/i18n/en.js";

test("許可確認中の一時停止フラグが入口に配線されている", () => {
  assert.equal(typeof PERMIT_REVIEW_HOLD, "boolean");
  for (const rel of ["src/tabs/HomeTab.jsx", "src/tabs/ModelsTab.jsx", "src/tabs/MapTab.jsx"]) {
    const source = readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
    assert.match(source, /PERMIT_REVIEW_HOLD/, rel);
  }
});

test("アンサンブル一時停止の文言が日英にある", () => {
  assert.ok(ja.models.ensembleHold);
  assert.ok(en.models.ensembleHold);
});
