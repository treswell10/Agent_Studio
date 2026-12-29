import type { ChangeEvent } from "react";
import { cn } from "../lib/cn";

export type ThemeMode = "system" | "light" | "dark";

export default function ThemeSelect({
  value,
  onChange,
  className,
}: {
  value: ThemeMode;
  onChange: (theme: ThemeMode) => void;
  className?: string;
}) {
  function handleChange(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.currentTarget.value;
    if (next === "system" || next === "light" || next === "dark") onChange(next);
  }

  return (
    <label className={cn("inline-flex shrink-0", className)}>
      <span className="sr-only">Color theme</span>
      <select
        aria-label="Color theme"
        value={value}
        onChange={handleChange}
        className="h-8 w-24 cursor-pointer rounded-lg border border-border/80 bg-background px-2 text-xs font-medium text-muted-foreground outline-none transition-colors hover:border-primary/60 focus:border-primary"
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
