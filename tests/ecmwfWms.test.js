import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ecmwfCapabilitiesUrl,
  ecmwfLegendUrl,
  ecmwfRasterOpacity,
  ecmwfStyleFor,
  ecmwfTileUrl,
  ecmwfUsesLegendImage,
  expandTimeDimension,
  nearestEcmwfTimeIndex,
  parseEcmwfCapabilities,
  resolveEcmwfLayer,
} from "../src/data/ecmwfWms.js";

test("変数×種別からWMSレイヤー名を解決する", () => {
  assert.equal(resolveEcmwfLayer("msl", "hres"), "msl_public");
  assert.equal(resolveEcmwfLayer("msl", "mean"), "msl_mean_public");
  assert.equal(resolveEcmwfLayer("z500", "spread"), "z500_spread_public");
  assert.equal(resolveEcmwfLayer("t850", "mean"), "t850_mean_public");
  assert.equal(resolveEcmwfLayer("ws850", "spread"), "ws850_spread_public");
  assert.equal(resolveEcmwfLayer("genesis", "hres", "ifs"), "genesis_ts");
  assert.equal(resolveEcmwfLayer("genesis", "hres", "aifs"), "aifs_ens_genesis_ts");
  assert.equal(resolveEcmwfLayer("pm25"), "composition_pm2p5");
  // 壊れた値は気圧HRESに寄せる
  assert.equal(resolveEcmwfLayer("nope", "nope"), "msl_public");
  assert.equal(resolveEcmwfLayer("genesis", "hres", "nope"), "genesis_ts");
});

test("タイルURLはbboxプレースホルダを残して構築する", () => {
  const url = ecmwfTileUrl("msl_public", "ct_blk_i5_t1_hilo_label", "2026-12-17T06:00:00Z");
  assert.ok(url.startsWith("https://eccharts.ecmwf.int/wms/?token=public&"));
  assert.ok(url.includes("request=GetMap"));
  assert.ok(url.includes("layers=msl_public"));
  assert.ok(url.includes("styles=ct_blk_i5_t1_hilo_label"));
  assert.ok(url.includes("transparent=true"));
  assert.ok(url.includes("crs=EPSG%3A3857"));
  assert.ok(url.includes("width=512&height=512"));
  assert.ok(url.includes("bbox={bbox-epsg-3857}"));
  assert.ok(url.includes("time=2026-12-17T06%3A00%3A00Z"));
});

test("凡例とCapabilitiesのURLを構築する", () => {
  const legend = ecmwfLegendUrl("t850_public", "sh_all_fM52t48i4");
  assert.ok(legend.includes("request=GetLegend"));
  assert.ok(legend.includes("layers=t850_public"));
  assert.ok(legend.includes("width=350&height=50"));
  assert.ok(ecmwfCapabilitiesUrl().includes("request=GetCapabilities"));
});

test("時刻次元を展開する（6時間刻み→12時間刻みの混在）", () => {
  const times = expandTimeDimension(
    "2026-12-16T00:00:00Z/2026-12-16T12:00:00Z/PT6H,2026-12-17T00:00:00Z/2026-12-18T00:00:00Z/PT12H",
  );
  assert.deepEqual(times, [
    "2026-12-16T00:00:00Z",
    "2026-12-16T06:00:00Z",
    "2026-12-16T12:00:00Z",
    "2026-12-17T00:00:00Z",
    "2026-12-17T12:00:00Z",
    "2026-12-18T00:00:00Z",
  ]);
  // 単独時刻と3時間刻み（PM2.5）も扱う
  assert.deepEqual(
    expandTimeDimension("2026-12-16T03:00:00Z,2026-12-16T06:00:00Z/2026-12-16T12:00:00Z/PT3H"),
    ["2026-12-16T03:00:00Z", "2026-12-16T06:00:00Z", "2026-12-16T09:00:00Z", "2026-12-16T12:00:00Z"],
  );
  assert.deepEqual(expandTimeDimension(""), []);
  assert.deepEqual(expandTimeDimension("壊れた値"), []);
});

const CAPS_XML = `
<WMS_Capabilities><Capability>
  <Layer><Name>root</Name><Title>root</Title>
    <Layer queryable="1">
      <Name>msl_public</Name><Title>Mean sea level pressure (Public)</Title>
      <Dimension name="time" default="2026-12-16T06:00:00Z" units="ISO8601">2026-12-11T12:00:00Z/2026-12-22T12:00:00Z/PT6H,2026-12-23T00:00:00Z/2026-12-26T00:00:00Z/PT12H</Dimension>
      <Style><Name>ct_blk_i5_t2</Name></Style>
    </Layer>
    <Layer queryable="1">
      <Name>composition_pm2p5</Name><Title>PM2.5</Title>
      <Dimension name="time" default="2026-12-16T03:00:00Z" units="ISO8601">2026-12-16T03:00:00Z/2026-12-16T09:00:00Z/PT3H</Dimension>
    </Layer>
    <Layer queryable="1">
      <Name>unrelated</Name><Title>other</Title>
      <Dimension name="time" default="2026-12-16T00:00:00Z">2026-12-16T00:00:00Z/2026-12-17T00:00:00Z/PT6H</Dimension>
    </Layer>
  </Layer>
</Capability></WMS_Capabilities>`;

test("GetCapabilitiesから対象レイヤーの時刻だけを解析する", () => {
  const layers = parseEcmwfCapabilities(CAPS_XML);
  assert.equal(layers.msl_public.defaultTime, "2026-12-16T06:00:00Z");
  assert.equal(layers.msl_public.times[0], "2026-12-11T12:00:00Z");
  assert.equal(layers.msl_public.times.at(-1), "2026-12-26T00:00:00Z");
  // 6時間刻み 2026-12-11T12〜12-22T12 は45件、12時間刻みは7件
  assert.equal(layers.msl_public.times.length, 52);
  assert.deepEqual(layers.composition_pm2p5.times, [
    "2026-12-16T03:00:00Z", "2026-12-16T06:00:00Z", "2026-12-16T09:00:00Z",
  ]);
  assert.equal(layers.unrelated, undefined);
  assert.deepEqual(parseEcmwfCapabilities(""), {});
  assert.deepEqual(parseEcmwfCapabilities("<ServiceExceptionReport/>"), {});
});

test("最も近いコマへ丸める", () => {
  const times = [
    "2026-12-16T00:00:00Z", "2026-12-16T06:00:00Z", "2026-12-16T12:00:00Z",
  ];
  assert.equal(nearestEcmwfTimeIndex(times, Date.parse("2026-12-16T04:00:00Z")), 1);
  assert.equal(nearestEcmwfTimeIndex(times, Date.parse("2026-12-16T02:00:00Z")), 0);
  assert.equal(nearestEcmwfTimeIndex(times, Date.parse("2026-12-20T00:00:00Z")), 2);
  assert.equal(nearestEcmwfTimeIndex([], Date.now()), 0);
});

test("スタイルはライト/ダークで切り替わる", () => {
  assert.equal(ecmwfStyleFor("msl", "hres", "light"), "ct_blk_i5_t1_hilo_label");
  assert.equal(ecmwfStyleFor("msl", "hres", "dark"), "ct_red_i5_t2");
  assert.equal(ecmwfStyleFor("z500", "hres", "light"), "ct_blk_i5_t2");
  assert.equal(ecmwfStyleFor("z500", "hres", "dark"), "ct_red_i5_t2");
  assert.equal(ecmwfStyleFor("t850", "hres", "light"), "sh_all_fM52t48i4");
  assert.equal(ecmwfStyleFor("t850", "hres", "dark"), "sh_all_fM52t48i4_light");
  assert.equal(ecmwfStyleFor("ws850", "hres", "dark"), "sh_red_f5t70lst");
  assert.equal(ecmwfStyleFor("msl", "mean", "light"), "ct_blk_i5_t2");
  assert.equal(ecmwfStyleFor("msl", "mean", "dark"), "ct_red_i5_t2");
  assert.equal(ecmwfStyleFor("t850", "mean", "dark"), "ct_blue_i5_t2");
  assert.equal(ecmwfStyleFor("ws850", "mean", "dark"), "ct_blue_i5_t2");
  assert.equal(ecmwfStyleFor("t850", "spread", "light"), "sh_blu_f008t25");
  assert.equal(ecmwfStyleFor("genesis", "hres", "light"), "genesis_prob_dark");
  assert.equal(ecmwfStyleFor("genesis", "hres", "dark"), "genesis_prob_light");
  assert.equal(ecmwfStyleFor("pm25", "hres", "dark"), "sh_all_pm2p5_defra_daqi");
});

test("面塗りは不透明度を抑え、凡例画像は面塗りだけに使う", () => {
  assert.equal(ecmwfRasterOpacity("msl", "hres"), 1);
  assert.equal(ecmwfRasterOpacity("t850", "hres"), 0.85);
  assert.equal(ecmwfRasterOpacity("msl", "spread"), 0.9);
  assert.equal(ecmwfUsesLegendImage("msl", "hres"), false);
  assert.equal(ecmwfUsesLegendImage("t850", "mean"), false);
  assert.equal(ecmwfUsesLegendImage("t850", "hres"), true);
  assert.equal(ecmwfUsesLegendImage("z500", "spread"), true);
  assert.equal(ecmwfUsesLegendImage("genesis"), true);
  assert.equal(ecmwfUsesLegendImage("pm25"), true);
});
