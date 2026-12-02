import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import {
  applyTheme,
  readTheme,
  saveTheme,
  THEME_STORAGE_KEY,
} from '../lib/theme';

export function ThemeToggle() {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const syncTheme = (event: StorageEvent) => {
      if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
      const next = readTheme();
      applyTheme(next);
      setTheme(next);
    };
    window.addEventListener('storage', syncTheme);
    return () => window.removeEventListener('storage', syncTheme);
  }, []);
  return (
    <button
      type="button"
      className="theme-toggle"
      aria-label="다크 모드"
      aria-pressed={theme === 'dark'}
      title={theme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'}
      onClick={() => {
        const next = theme === 'dark' ? 'light' : 'dark';
        saveTheme(next);
        setTheme(next);
      }}
    >
      {theme === 'dark' ? <Sun size={19} /> : <Moon size={19} />}
      <span className="theme-toggle-label">
        {theme === 'dark' ? '라이트 모드' : '다크 모드'}
      </span>
    </button>
  );
}
