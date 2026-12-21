import { useState } from 'react';
import { useTheme } from '../contexts/ThemeContext';
import type { ColorMode } from '../components/ThemeColorPicker';

export function useColorMode() {
  const { resolvedTheme } = useTheme();
  // A manual pick only holds until the console's own light or dark mode changes.
  const [choice, setChoice] = useState<{ mode: ColorMode; consoleTheme: ColorMode } | null>(null);
  const mode = choice?.consoleTheme === resolvedTheme ? choice.mode : resolvedTheme;
  const setMode = (next: ColorMode) => setChoice({ mode: next, consoleTheme: resolvedTheme });
  return [mode, setMode] as const;
}
