import test from "node:test";
import assert from "node:assert/strict";
import {
  informationForLocation, informationKind, normalizeInformation, normalizeInformationBody,
} from "../src/data/information.js";

const NOW = Date.parse("2026-12-18T16:30:00+09:00");

function entry(overrides = {}) {
  return {
    controlTitle: "府県気象解説情報",
    headTitle: "埼玉県気象解説情報（大雪）",
    reportDatetime: "2026-12-18T15:47:00+09:00",
    validDatetime: null,
    valid: "2026-12-25T06:47:00+00:00",
    eventId: "FJPTC260024",
    serial: "2",
    areaType: "offices",
    areaCode: "110000",
    areaCodes: ["110000"],
    jsonName: "20261218064714_0_VPFJ51_110000",
    header: "VPFJ51",
    publishingOffice: "熊谷地方気象台",
    ...overrides,
  };
}

test("normalizeInformation keeps latest serial per event and drops expired", () => {
  const items = normalizeInformation([
    entry({ serial: "1", reportDatetime: "2026-12-18T10:51:00+09:00", jsonName: "old" }),
    entry(),
    entry({
      headTitle: "期限切れ", eventId: "EXPIRED", jsonName: "expired",
      valid: "2026-12-18T00:00:00+00:00",
    }),
  ], NOW);
  assert.equal(items.length, 1);
  assert.equal(items[0].serial, "2");
  assert.equal(items[0].kind, "office");
});

test("tornado expiry uses validDatetime and sorts first", () => {
  const tornado = entry({
    controlTitle: "竜巻注意情報（目撃情報付き）",
    headTitle: "秋田県気象防災速報（竜巻注意）",
    header: "VPHW51", eventId: "", areaCode: "050000", areaCodes: ["050000"],
    reportDatetime: "2026-12-18T16:02:00+09:00",
    validDatetime: "2026-12-18T17:10:00+09:00",
    valid: "2026-12-19T22:10:00+00:00",
    jsonName: "tornado",
  });
  const expiredTornado = {
    ...tornado, reportDatetime: "2026-12-18T06:02:00+09:00",
    validDatetime: "2026-12-18T07:10:00+09:00", jsonName: "tornado-old",
  };
  const items = normalizeInformation([entry(), expiredTornado, tornado], NOW);
  assert.deepEqual(items.map((item) => item.kind), ["tornado", "office"]);
  assert.equal(informationKind(tornado), "tornado");
});

test("informationForLocation matches office and its center, tornado first", () => {
  const items = normalizeInformation([
    entry(),
    entry({
      controlTitle: "地方気象解説情報", headTitle: "関東甲信地方気象解説情報（大雪）",
      header: "VPCJ51", eventId: "CENTER", areaType: "centers",
      areaCode: "010300", areaCodes: ["010300"], jsonName: "center",
    }),
    entry({
      controlTitle: "府県気象解説情報（潮位）", headTitle: "福井県気象解説情報（副振動）",
      header: "VMCJ55", eventId: "TIDE", areaCode: "180000", areaCodes: ["180000"],
      jsonName: "tide",
    }),
    entry({
      controlTitle: "竜巻注意情報（目撃情報付き）", headTitle: "埼玉県気象防災速報（竜巻注意）",
      header: "VPHW51", eventId: "", jsonName: "tornado",
      validDatetime: "2026-12-18T17:10:00+09:00",
    }),
  ], NOW);
  const { office, local } = informationForLocation(items, {
    admin1: "埼玉県", latitude: 35.9, longitude: 139.6,
  });
  assert.equal(office.code, "110000");
  assert.deepEqual(local.map((item) => item.kind), ["tornado", "office", "center"]);
});

test("normalizeInformationBody strips br tags into plain text", () => {
  const body = normalizeInformationBody({
    headTitle: "埼玉県気象解説情報（大雪）",
    serial: "2",
    reportDatetime: "2026-12-18T15:47:00+09:00",
    publishingOffice: "熊谷地方気象台",
    headlineText: "大雪となる所があるでしょう。",
    commentText: "［気象概況］<br>前線がのびます。<br><br>［雪の予想］<br>　　南部　　５センチ<br>",
  });
  assert.equal(body.headlineText, "大雪となる所があるでしょう。");
  assert.equal(body.commentText, "［気象概況］\n前線がのびます。\n\n［雪の予想］\n　　南部　　５センチ");
  assert.equal(normalizeInformationBody(null), null);
});

import { informationTitle } from "../src/data/information.js";

test("informationTitle builds an English title from area and phenomenon", () => {
  assert.equal(informationTitle(entry(), "ja"), "埼玉県気象解説情報（大雪）");
  assert.equal(informationTitle(entry(), "en"), "Saitama weather commentary (heavy snow)");
  const center = entry({
    kind: "center", areaType: "centers", areaCode: "010300", areaCodes: ["010300"],
    headTitle: "関東甲信地方気象解説情報（大雨）",
  });
  assert.equal(informationTitle(center, "en"), "Kanto-Koshin weather commentary (heavy rain)");
  const tornado = entry({
    kind: "tornado", headTitle: "秋田県気象防災速報（竜巻注意）",
    areaCode: "050000", areaCodes: ["050000"],
  });
  assert.equal(informationTitle(tornado, "en"), "Akita tornado advisory");
  const tide = entry({
    kind: "tide", headTitle: "福井県気象解説情報（副振動）",
    areaCode: "180000", areaCodes: ["180000"],
  });
  assert.equal(informationTitle(tide, "en"), "Fukui tide commentary");
  // 未知の区域・現象でも日本語を出さない
  const unknown = entry({ areaCode: "999000", areaCodes: ["999000"], headTitle: "未知の解説" });
  assert.equal(informationTitle(unknown, "en"), "weather commentary");
});
