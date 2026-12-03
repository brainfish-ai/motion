"use client"

import { useEffect, useState } from "react"

type Theme = "system" | "light" | "dark"

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system")
  useEffect(() => {
    try {
      const saved = localStorage.getItem("motion-theme")
      if (saved === "light" || saved === "dark") setTheme(saved)
    } catch { /* Storage may be disabled. System theme remains available. */ }
  }, [])
  function choose(value: Theme) {
    setTheme(value)
    document.documentElement.dataset.theme = value
    try { localStorage.setItem("motion-theme", value) } catch { /* In-memory preference still works. */ }
  }
  return (
    <div className="theme-control" role="group" aria-label="Color theme">
      {(["system", "light", "dark"] as const).map((value) => (
        <button key={value} type="button" aria-pressed={theme === value} onClick={() => choose(value)}>
          {value[0].toUpperCase() + value.slice(1)}
        </button>
      ))}
    </div>
  )
}
