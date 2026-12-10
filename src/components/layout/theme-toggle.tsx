"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === "dark";

  return (
    <Button
      type="button"
      variant="outline"
      size="touch"
      aria-label="切换深浅主题"
      title="切换深浅主题"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="px-2.5 sm:px-3"
    >
      {mounted ? (
        isDark ? (
          <Sun className="h-4 w-4 text-amber-400" />
        ) : (
          <Moon className="h-4 w-4 text-slate-600" />
        )
      ) : (
        <Sun className="h-4 w-4 opacity-50" />
      )}
      <span className="hidden md:inline">{isDark ? "浅色" : "深色"}</span>
    </Button>
  );
}
