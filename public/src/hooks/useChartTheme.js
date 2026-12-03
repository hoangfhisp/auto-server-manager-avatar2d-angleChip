/**
 * useChartTheme (Frontend Hook)
 * Reads Apple Liquid Glass design tokens via getComputedStyle and reacts to data-theme changes.
 */
window.useChartTheme = function useChartTheme() {
  const { useState, useEffect, useMemo } = React;

  const readThemeState = () => {
    const root = document.documentElement;
    const theme = root.getAttribute('data-theme') || 'dark';
    const styles = getComputedStyle(root);
    const val = (name, fallback) => (styles.getPropertyValue(name) || '').trim() || fallback;
    const isDark = theme !== 'light';

    return {
      theme,
      isDark,
      textPrimary: val('--text-primary', isDark ? '#f8fafc' : '#1d1d1f'),
      textSecondary: val('--text-secondary', isDark ? '#94a3b8' : '#515154'),
      tooltipBg: isDark ? 'rgba(18, 24, 36, 0.94)' : 'rgba(255, 255, 255, 0.96)',
      gridColor: val('--glass-border-subtle', isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)'),
      borderColor: val('--glass-border', isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)'),
      fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif",
      colors: {
        blue: val('--apple-blue', isDark ? '#0a84ff' : '#0071e3'),
        green: val('--apple-green', isDark ? '#30d158' : '#28cd41'),
        orange: val('--apple-orange', isDark ? '#ff9f0a' : '#ff9500'),
        red: val('--apple-red', isDark ? '#ff453a' : '#ff3b30'),
        purple: val('--apple-purple', isDark ? '#bf5af2' : '#af52de'),
        teal: val('--apple-teal', isDark ? '#64d2ff' : '#007aff'),
        gold: val('--apple-gold', isDark ? '#ffd60a' : '#c68a00')
      }
    };
  };

  const [chartTheme, setChartTheme] = useState(readThemeState);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setChartTheme(readThemeState());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
    return () => observer.disconnect();
  }, []);

  return useMemo(() => chartTheme, [chartTheme]);
};
