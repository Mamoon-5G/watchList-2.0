"use client"

import React, { useSyncExternalStore } from "react"
import { Moon, Sun } from "lucide-react"
import { useTheme } from "next-themes"

const emptySubscribe = () => () => {}

export function ThemeToggle() {
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )
  const { resolvedTheme, setTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  return (
    <button
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="p-2 hover:bg-neutral-100 dark:hover:bg-neutral-800 rounded-lg transition-all flex items-center justify-center cursor-pointer"
      aria-label="Toggle theme"
      title="Toggle theme"
    >
      {mounted ? (
        <>
          {isDark ? (
            <Sun className="w-4 h-4 text-yellow-500 transition-all" />
          ) : (
            <Moon className="w-4 h-4 text-indigo-500 transition-all" />
          )}
        </>
      ) : (
        <div className="w-4 h-4" />
      )}
    </button>
  )
}
