import { type DeviceInfo, DeviceInfoSchema } from "@repo/shared";
import { BUILD_NUMBER } from "./build";
import { APP_VERSION } from "./version";

// 利用状況の統計に使う、端末の情報（apps/web/CLAUDE.md の「利用状況の統計」）。部屋につないだときに、サーバーに送る

type ParsedUserAgent = Pick<
  DeviceInfo,
  "os" | "osVersion" | "model" | "browser" | "browserVersion"
>;

/** navigator.userAgentData（Chrome・Edge など）から読むもの。TypeScript の型にまだない */
type HighEntropyValues = { platformVersion?: string; model?: string };
type UserAgentData = {
  getHighEntropyValues?: (hints: string[]) => Promise<HighEntropyValues>;
};

/** "18_5" や "15.0.0" を、"18.5" や "15" にする */
function version(text: string | undefined): string | undefined {
  return text?.replaceAll("_", ".").replace(/(\.0)+$/, "") || undefined;
}

function parseOs(
  ua: string,
  maxTouchPoints: number,
): Pick<DeviceInfo, "os" | "osVersion" | "model"> {
  if (/iPhone|iPod/.test(ua)) {
    const os = version(/ OS (\d+(?:_\d+)*)/.exec(ua)?.[1]);
    return { os: "iOS", osVersion: os, model: "iPhone" };
  }
  if (/iPad/.test(ua)) {
    const os = version(/ OS (\d+(?:_\d+)*)/.exec(ua)?.[1]);
    return { os: "iPadOS", osVersion: os, model: "iPad" };
  }
  if (/Android/.test(ua)) {
    const os = version(/Android (\d+(?:\.\d+)*)/.exec(ua)?.[1]);
    const model = /Android [\d.]+; ([^;)]+?)(?: Build\/[^;)]*)?[;)]/.exec(
      ua,
    )?.[1];
    // Chrome は、Android のバージョンを 10、機種を K に固定している
    if (model === "K") return { os: "Android" };
    // Firefox は、機種の代わりに Mobile などが入っている
    const known = model && !/^(Mobile|Tablet|rv:)/.test(model);
    return { os: "Android", osVersion: os, model: known ? model : undefined };
  }
  // Windows 11 も「Windows NT 10.0」になるので、バージョンは分からない（下の userAgentData で分かることがある）
  if (/Windows/.test(ua)) return { os: "Windows" };
  // iPad の Safari は、ふつうは Mac と同じ文字列を送る。Mac にはタッチの画面がないので、それで見分ける。
  // Mac のバージョンは、10.15.7 に固定されているので読まない
  if (/Macintosh/.test(ua)) {
    return maxTouchPoints > 1
      ? { os: "iPadOS", model: "iPad" }
      : { os: "macOS", model: "Mac" };
  }
  if (/CrOS/.test(ua)) return { os: "ChromeOS" };
  if (/Linux/.test(ua)) return { os: "Linux" };
  return { os: "Other" };
}

/** 上から順に見て、はじめに当たったもの。Chrome の文字列は Edge などにも入っているので、後ろに置く */
const BROWSERS: [DeviceInfo["browser"], RegExp][] = [
  ["Discord", /\bdiscord\/(\d+)/i],
  ["Edge", /\b(?:Edg|EdgA|EdgiOS)\/(\d+)/],
  ["Samsung Internet", /\bSamsungBrowser\/(\d+)/],
  ["Firefox", /\b(?:Firefox|FxiOS)\/(\d+)/],
  ["Chrome", /\b(?:Chrome|CriOS)\/(\d+)/],
  ["Safari", /\bVersion\/(\d+).*\bSafari\//],
];

export function parseUserAgent(
  ua: string,
  maxTouchPoints: number,
): ParsedUserAgent {
  const os = parseOs(ua, maxTouchPoints);
  for (const [browser, pattern] of BROWSERS) {
    const match = pattern.exec(ua);
    if (match) return { ...os, browser, browserVersion: match[1] };
  }
  return { ...os, browser: "Other" };
}

/** userAgentData で分かったものを足す。ユーザーエージェントの文字列では隠されている、OS のバージョンと機種が分かる */
export function withHighEntropy(
  parsed: ParsedUserAgent,
  values: HighEntropyValues,
): ParsedUserAgent {
  const platformVersion = version(values.platformVersion);
  const major = Number(platformVersion?.split(".")[0]);
  let osVersion = platformVersion ?? parsed.osVersion;
  if (parsed.os === "Windows") {
    // Windows の値は、Windows のバージョンとは違う番号。13 から上が Windows 11、1〜10 が Windows 10
    osVersion = major >= 13 ? "11" : major >= 1 ? "10" : undefined;
  }
  // Linux では空のことが多く、入っていてもカーネルのバージョンなので使わない
  if (parsed.os === "Linux") osVersion = undefined;
  return { ...parsed, osVersion, model: values.model || parsed.model };
}

let highEntropy: HighEntropyValues = {};

/** userAgentData を読んでおく。読み終わるまでに時間がかかるので、アプリを開いたときに呼ぶ */
export async function prepareDeviceInfo() {
  const data = (navigator as { userAgentData?: UserAgentData }).userAgentData;
  try {
    highEntropy =
      (await data?.getHighEntropyValues?.(["platformVersion", "model"])) ?? {};
  } catch {
    // 読めないときは、ユーザーエージェントの文字列で分かるものだけにする
  }
}

/** 端末の言語の、言語と地域（ja-JP なら ja と JP） */
function readLocale(locale: string) {
  try {
    const { language, region } = new Intl.Locale(locale);
    return { locale, language, region };
  } catch {
    return {};
  }
}

/** いまの端末の情報。形が正しくなければ（知らない形の機種の名前など）、その項目だけを外す */
export function deviceInfo(): DeviceInfo | undefined {
  const parsed = withHighEntropy(
    parseUserAgent(navigator.userAgent, navigator.maxTouchPoints),
    highEntropy,
  );
  const matches = (query: string) => window.matchMedia(query).matches;
  const info: Record<string, unknown> = {
    ...parsed,
    ...readLocale(navigator.language),
    screenWidth: Math.round(window.screen.width),
    screenHeight: Math.round(window.screen.height),
    screenScale: Math.round(window.devicePixelRatio * 100) / 100,
    orientation: matches("(orientation: portrait)") ? "Portrait" : "Landscape",
    colorScheme: matches("(prefers-color-scheme: dark)") ? "Dark" : "Light",
    appVersion: APP_VERSION,
    buildNumber: BUILD_NUMBER,
  };
  const result = DeviceInfoSchema.safeParse(info);
  if (result.success) return result.data;
  for (const issue of result.error.issues) delete info[String(issue.path[0])];
  return DeviceInfoSchema.safeParse(info).data;
}
