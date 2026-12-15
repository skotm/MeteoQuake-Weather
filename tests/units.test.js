import test from "node:test";
import assert from "node:assert/strict";
import { convertTemp, convertWind } from "../src/data/units.js";

test("単位換算", () => {
  assert.equal(convertTemp(0, "f"), 32);
  assert.equal(convertTemp(20, "c"), 20);
  assert.equal(convertTemp(null, "f"), null);
  assert.ok(Math.abs(convertWind(10, "kmh") - 36) < 1e-9);
  assert.ok(Math.abs(convertWind(10, "mph") - 22.36936) < 1e-4);
  assert.equal(convertWind(10, "ms"), 10);
});
