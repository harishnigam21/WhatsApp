export type SiteTheme = "dark" | "light";

const preferenceKey = "whatsapp.site-theme";
const themeEvent = "site-theme-changed";
const darkPreference = "(prefers-color-scheme: dark)";

export const initializeSiteTheme = `(() => {
  let saved;
  try { saved = localStorage.getItem(${JSON.stringify(preferenceKey)}); } catch {}
  document.documentElement.dataset.theme = saved === "dark" || saved === "light"
    ? saved : matchMedia(${JSON.stringify(darkPreference)}).matches ? "dark" : "light";
})()`;

export function getSiteTheme(): SiteTheme {
  const theme = document.documentElement.dataset.theme;
  if (theme === "dark" || theme === "light") return theme;
  return window.matchMedia(darkPreference).matches ? "dark" : "light";
}

export function setSiteTheme(theme: SiteTheme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(preferenceKey, theme); } catch {}
  window.dispatchEvent(new Event(themeEvent));
}

export function subscribeToSiteTheme(listener: () => void) {
  const media = window.matchMedia(darkPreference);
  const syncPreference = () => {
    let saved: string | null;
    try { saved = localStorage.getItem(preferenceKey); } catch { return; }
    document.documentElement.dataset.theme = saved === "light" || saved === "dark"
      ? saved : media.matches ? "dark" : "light";
    listener();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === preferenceKey || event.key === null) syncPreference();
  };

  window.addEventListener(themeEvent, listener);
  window.addEventListener("storage", onStorage);
  media.addEventListener("change", syncPreference);
  return () => {
    window.removeEventListener(themeEvent, listener);
    window.removeEventListener("storage", onStorage);
    media.removeEventListener("change", syncPreference);
  };
}
