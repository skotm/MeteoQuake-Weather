import { test } from "node:test";
import assert from "node:assert/strict";
import ja from "../src/i18n/ja.js";
import en from "../src/i18n/en.js";

test("ja/en のタブ文言が揃っている", () => {
  assert.deepEqual(Object.keys(ja.tabs).sort(), Object.keys(en.tabs).sort());
});
