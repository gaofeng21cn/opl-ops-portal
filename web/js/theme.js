const mqDark = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set();

export function effectiveTheme() {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "light" || explicit === "dark") return explicit;
  return mqDark.matches ? "dark" : "light";
}

export function setExplicitTheme(next) {
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;
  try {
    localStorage.setItem("opl-theme", next);
    localStorage.setItem("opl_theme", next);
  } catch (_e) {
    // ignore storage quota errors
  }
  notifyThemeListeners();
}

export function toggleTheme() {
  const next = effectiveTheme() === "dark" ? "light" : "dark";
  setExplicitTheme(next);
  return next;
}

export function onThemeChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notifyThemeListeners() {
  const theme = effectiveTheme();
  for (const fn of listeners) {
    try {
      fn(theme);
    } catch (_e) {
      // ignore listener errors
    }
  }
}

mqDark.addEventListener("change", () => {
  if (!document.documentElement.dataset.theme) {
    notifyThemeListeners();
  }
});
