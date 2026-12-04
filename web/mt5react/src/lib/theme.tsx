'use client';
import { createContext, useContext, useEffect } from 'react';

type Theme = 'dark';

interface ThemeCtx {
  theme: Theme;
  toggle: () => void;
  setTheme: (t: Theme) => void;
}

const Ctx = createContext<ThemeCtx>({
  theme: 'dark',
  toggle: () => {},
  setTheme: () => {},
});

// Dark-only mode. Theme is fixed; toggle/setTheme are no-ops.
// Kept as a provider so existing useTheme() callers keep working
// (CandleStickChartComp etc. read `theme === 'dark'` and stay dark).
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    document.documentElement.classList.add('dark');
    try { localStorage.setItem('theme', 'dark'); } catch (e) {}
  }, []);

  return (
    <Ctx.Provider value={{ theme: 'dark', toggle: () => {}, setTheme: () => {} }}>
      {children}
    </Ctx.Provider>
  );
}

export function useTheme() {
  return useContext(Ctx);
}
