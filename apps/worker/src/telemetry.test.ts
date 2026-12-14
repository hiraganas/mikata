import type { DeviceInfo } from "@repo/shared";
import { describe, expect, it } from "vitest";
import {
  buildEvents,
  deviceParameters,
  type TelemetryGame,
  type TelemetryPlayer,
  telemetryHashKey,
} from "./telemetry";

const device: DeviceInfo = {
  os: "iOS",
  osVersion: "18.5",
  model: "iPhone",
  browser: "Safari",
  browserVersion: "18",
  screenWidth: 393,
  screenHeight: 852,
  screenScale: 3,
  orientation: "Portrait",
  colorScheme: "Light",
  locale: "ja-JP",
  language: "ja",
  region: "JP",
  appVersion: "1.1",
  buildNumber: "abc1234",
};

const player = (over: Partial<TelemetryPlayer>): TelemetryPlayer => ({
  id: "p1",
  isHost: false,
  discordUserId: null,
  clientId: null,
  device: null,
  ...over,
});

const CLIENT_ID = "0123456789abcdef0123456789abcdef";
const DISCORD_ID = "123456789012345678";
const NOW = new Date("2026-12-15T03:00:00Z");

const game: TelemetryGame = {
  edition: "web",
  mode: "casual",
  players: [
    player({ id: "guest", discordUserId: DISCORD_ID }),
    player({ id: "host", isHost: true, clientId: CLIENT_ID, device }),
  ],
};

describe("telemetryHashKey", () => {
  it("鍵がなければ null（統計を送らない）", () => {
    expect(telemetryHashKey({})).toBeNull();
    expect(telemetryHashKey({ TELEMETRY_HASH_KEY: " " })).toBeNull();
    expect(telemetryHashKey({ TELEMETRY_HASH_KEY: "key\n" })).toBe("key");
  });
});

describe("buildEvents", () => {
  it("始まったときは、ゲームの 1 件と、参加した人ごとの 1 件を送る", async () => {
    const events = await buildEvents("started", game, "key", NOW);
    expect(events.map((e) => e.type)).toEqual([
      "Game.started",
      "Game.played",
      "Game.played",
    ]);
    expect(events[0]).toMatchObject({
      receivedAt: "2026-12-15T03:00:00.000Z",
      isTestMode: "false",
      "Game.edition": "web",
      "Game.mode": "casual",
      "Game.playerCount": "2",
      "TelemetryDeck.Device.platform": "iOS",
    });
    // ゲームの 1 件はホストの分として送り、利用者の数を増やさない
    expect(events[0]?.clientUser).toBe(events[2]?.clientUser);
    expect(new Set(events.map((e) => e.clientUser)).size).toBe(2);
  });

  it("ふりかえりに進んだときは、ゲームの 1 件だけを送る", async () => {
    const events = await buildEvents("finished", game, "key", NOW);
    expect(events.map((e) => e.type)).toEqual(["Game.finished"]);
  });

  it("元の ID を送らず、同じ人は、いつも同じ文字列にする", async () => {
    const first = await buildEvents("started", game, "key", NOW);
    const json = JSON.stringify(first);
    for (const id of [CLIENT_ID, DISCORD_ID, "guest", "host"]) {
      expect(json).not.toContain(id);
    }
    const again = await buildEvents("started", game, "key", NOW);
    expect(again).toEqual(first);
    const otherKey = await buildEvents("started", game, "other", NOW);
    expect(otherKey[0]?.clientUser).not.toBe(first[0]?.clientUser);
  });
});

describe("deviceParameters", () => {
  it("TelemetryDeck に用意されている項目の名前にする", () => {
    expect(deviceParameters(device)).toMatchObject({
      "TelemetryDeck.Device.operatingSystem": "iOS",
      "TelemetryDeck.Device.systemVersion": "iOS 18.5",
      "TelemetryDeck.Device.systemMajorVersion": "iOS 18",
      "TelemetryDeck.Device.systemMajorMinorVersion": "iOS 18.5",
      "TelemetryDeck.AppInfo.versionAndBuildNumber": "1.1 abc1234",
      "TelemetryDeck.RunContext.locale": "ja_JP",
    });
  });

  it("分からないものは入れない", () => {
    expect(deviceParameters(null)).toEqual({});
    const { osVersion: _, ...unknownVersion } = device;
    const keys = Object.keys(deviceParameters(unknownVersion));
    expect(keys.filter((k) => k.includes("system"))).toEqual([]);
  });
});
