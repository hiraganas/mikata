import { useSyncExternalStore } from "react";

// 設定（トップ画面と、ヘッダーの「設定」。layout/SettingsDialog.tsx）。
// この端末だけのもので、ブラウザの localStorage に保存する。サーバーにも、ほかの人の画面にも送らない
// （プライバシーポリシーの「5. Cookieとアクセス解析」）

export type Settings = {
  /** プライバシーモード。ルーム ID を、参加の入力欄でも、部屋に入ったあとでも隠す（配信や画面共有で見えないように） */
  privacyMode: boolean;
  /** 高コントラストモード（色は styles.css の「高コントラストモード」） */
  highContrast: boolean;
};

const DEFAULT_SETTINGS: Settings = { privacyMode: false, highContrast: false };

const SETTINGS_KEY = "mikata:settings";

/** 保存していた文字列を設定にする。壊れているもの・足りないものは、はじめの値にする */
export function parseSettings(saved: string | null): Settings {
  let json: unknown;
  try {
    json = JSON.parse(saved ?? "null");
  } catch {
    return DEFAULT_SETTINGS;
  }
  if (typeof json !== "object" || json === null) return DEFAULT_SETTINGS;
  const { privacyMode, highContrast } = json as Record<string, unknown>;
  return {
    privacyMode: privacyMode === true,
    highContrast: highContrast === true,
  };
}

function load(): Settings {
  try {
    return parseSettings(window.localStorage.getItem(SETTINGS_KEY));
  } catch {
    // プライベートブラウズなどで使えないとき
    return DEFAULT_SETTINGS;
  }
}

let current = load();
const listeners = new Set<() => void>();

/** 高コントラストモードを画面に反映する。色がちらつかないよう、main.tsx で画面を出す前にも呼ぶ */
export function applySettings() {
  document.documentElement.toggleAttribute(
    "data-high-contrast",
    current.highContrast,
  );
}

/** 設定を変えて保存する。保存できなくても、開いているあいだは変えた設定で動く */
export function updateSettings(change: Partial<Settings>) {
  current = { ...current, ...change };
  applySettings();
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(current));
  } catch {
    // プライベートブラウズや容量の上限で保存できないときは、何もしない
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** いまの設定。変わったら、使っている画面を描き直す */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, () => current);
}
