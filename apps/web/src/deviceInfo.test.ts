import { describe, expect, it } from "vitest";
import { parseUserAgent, withHighEntropy } from "./deviceInfo";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const MAC_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const ANDROID_WEBVIEW =
  "Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/BP1A.250505.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36";
const ANDROID_FIREFOX =
  "Mozilla/5.0 (Android 15; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0";
const WINDOWS_EDGE =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0";
const WINDOWS_DISCORD =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) discord/1.0.9200 Chrome/138.0.7204.251 Electron/37.6.0 Safari/537.36";

describe("parseUserAgent", () => {
  it("iPhone の Safari", () => {
    expect(parseUserAgent(IPHONE, 5)).toEqual({
      os: "iOS",
      osVersion: "18.5",
      model: "iPhone",
      browser: "Safari",
      browserVersion: "18",
    });
  });

  it("Mac と、Mac と同じ文字列を送る iPad を、タッチの画面で見分ける", () => {
    expect(parseUserAgent(MAC_SAFARI, 0)).toMatchObject({
      os: "macOS",
      browser: "Safari",
    });
    expect(parseUserAgent(MAC_SAFARI, 5).os).toBe("iPadOS");
  });

  it("固定されているバージョンと機種は、本当の値ではないので使わない", () => {
    expect(parseUserAgent(ANDROID_CHROME, 5)).toEqual({
      os: "Android",
      browser: "Chrome",
      browserVersion: "143",
    });
    expect(parseUserAgent(MAC_SAFARI, 0).osVersion).toBeUndefined();
    expect(parseUserAgent(WINDOWS_EDGE, 0).osVersion).toBeUndefined();
  });

  it("Android の機種とバージョンを読む", () => {
    expect(parseUserAgent(ANDROID_WEBVIEW, 5)).toMatchObject({
      os: "Android",
      osVersion: "16",
      model: "Pixel 9",
    });
    expect(parseUserAgent(ANDROID_FIREFOX, 5)).toEqual({
      os: "Android",
      osVersion: "15",
      model: undefined,
      browser: "Firefox",
      browserVersion: "145",
    });
  });

  it("Chrome の文字列も入っているブラウザを、Chrome と間違えない", () => {
    expect(parseUserAgent(WINDOWS_EDGE, 0).browser).toBe("Edge");
    expect(parseUserAgent(WINDOWS_DISCORD, 0)).toMatchObject({
      os: "Windows",
      browser: "Discord",
      browserVersion: "1",
    });
  });

  it("知らないものは Other にする", () => {
    expect(parseUserAgent("", 0)).toEqual({ os: "Other", browser: "Other" });
  });
});

describe("withHighEntropy", () => {
  it("Windows 10 と 11 を見分ける", () => {
    const windows = parseUserAgent(WINDOWS_EDGE, 0);
    const osVersion = (platformVersion: string) =>
      withHighEntropy(windows, { platformVersion }).osVersion;
    expect(osVersion("19.0.0")).toBe("11");
    expect(osVersion("10.0.0")).toBe("10");
    expect(osVersion("0.0.0")).toBeUndefined();
  });

  it("Android の機種とバージョンを足す", () => {
    expect(
      withHighEntropy(parseUserAgent(ANDROID_CHROME, 5), {
        platformVersion: "16.0.0",
        model: "Pixel 9",
      }),
    ).toMatchObject({ osVersion: "16", model: "Pixel 9" });
  });

  it("読めなかったときは、そのままにする", () => {
    const iphone = parseUserAgent(IPHONE, 5);
    expect(withHighEntropy(iphone, {})).toEqual(iphone);
  });
});
