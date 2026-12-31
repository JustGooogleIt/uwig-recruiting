// Remembers, for the length of a sign-in, that the person came from the application page.
const KEY = 'uwig-return-to-apply';
export const returnToApply = {
  set() { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* they can open /apply again */ } },
  /** True once, within 30 minutes of set(). */
  take() { try { const t = Number(localStorage.getItem(KEY)); localStorage.removeItem(KEY); return !!t && Date.now() - t < 30 * 60_000; } catch { return false; } },
};
