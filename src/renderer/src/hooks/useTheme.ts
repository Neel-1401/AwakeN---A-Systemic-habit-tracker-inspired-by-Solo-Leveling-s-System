import { useEffect, useMemo, useState } from 'react';
import { themeOf, type Look, type Theme } from '../../../core/theme';

/**
 * Works out every colour from the five in the look and puts them on the page as CSS variables.
 * Light or dark comes from prefers-color-scheme, which main sets from the theme setting, so
 * "System" needs nothing extra here.
 */
export function useTheme(look: Look): Theme & { dark: boolean } {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setDark(query.matches);
    onChange();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const theme = useMemo(() => themeOf(look.colors, dark, look.glass), [look.colors, dark, look.glass]);

  useEffect(() => {
    const { style } = document.documentElement;
    for (const [name, value] of Object.entries(theme.vars)) style.setProperty(`--${name}`, value);
    for (const [id, value] of Object.entries(theme.areas)) style.setProperty(`--area-${id}`, value);
  }, [theme]);

  return useMemo(() => ({ ...theme, dark }), [theme, dark]);
}
