"use client";

import { Moon, Sun } from "lucide-react";
import { THEME_STORAGE_KEY } from "@/lib/theme";

function toggleTheme() {
  const root = document.documentElement;
  const nextTheme = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = nextTheme;

  try {
    localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
  } catch {
    // The current page still supports theme switching when storage is blocked.
  }
}

export function ThemeToggle() {
  return (
    <div className="workspace-tool">
      <button
        type="button"
        className="btn-icon workspace-tool-button workspace-theme-toggle"
        title="Toggle color theme"
        onClick={toggleTheme}
      >
        <span className="workspace-theme-dark-action">
          <Moon size={16} aria-hidden="true" />
          <span className="sr-only">Switch to dark theme</span>
        </span>
        <span className="workspace-theme-light-action">
          <Sun size={16} aria-hidden="true" />
          <span className="sr-only">Switch to light theme</span>
        </span>
      </button>
    </div>
  );
}
