import { PRIVACY_UPDATED_ON } from "./layout/PrivacyPolicy";
import { TERMS_UPDATED_ON } from "./layout/TermsOfService";

// Discord 版で、利用規約とプライバシーポリシーに同意したことを、端末（Discord の中のブラウザ）に保存する（#171）。
// 同意した版（両方の最終更新日）を保存し、どちらかを変えたら、次に開いたときにもう一度聞く。
// サーバーには送らない（プライバシーポリシーの「5. Cookieとアクセス解析」）

const CONSENT_KEY = "mikata:consent";

/** いまの利用規約とプライバシーポリシーの版 */
const CONSENT_VERSION = `terms:${TERMS_UPDATED_ON}/privacy:${PRIVACY_UPDATED_ON}`;

/** いまの版に同意しているか。保存を読めないときは、同意していないとして聞く */
export function hasConsented(): boolean {
  try {
    return window.localStorage.getItem(CONSENT_KEY) === CONSENT_VERSION;
  } catch {
    return false;
  }
}

/** いまの版に同意したことを保存する。保存できなくても、このあいだは遊べる（次に開いたときにもう一度聞くだけ） */
export function saveConsent() {
  try {
    window.localStorage.setItem(CONSENT_KEY, CONSENT_VERSION);
  } catch {
    // プライベートブラウズや容量の上限で保存できないときは、何もしない
  }
}
