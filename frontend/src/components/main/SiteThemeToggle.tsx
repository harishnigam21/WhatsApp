"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { getSiteTheme, setSiteTheme, subscribeToSiteTheme, type SiteTheme } from "@/utils/siteTheme";

const serverTheme = (): SiteTheme => "dark";

export default function SiteThemeToggle() {
  const theme = useSyncExternalStore(subscribeToSiteTheme, getSiteTheme, serverTheme);
  const nextTheme = theme === "dark" ? "light" : "dark";
  const label = `Switch to ${nextTheme} mode`;

  return (
    <button type="button" aria-label={label} title={label} onClick={() => setSiteTheme(nextTheme)}
      className="grid size-11 shrink-0 place-items-center rounded-full text-txpri transition-colors hover:bg-borderhl/25 focus-visible:outline-2 focus-visible:outline-pri">
      {theme === "dark" ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}
    </button>
  );
}
