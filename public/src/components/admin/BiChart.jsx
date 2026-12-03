/**
 * BiChart Component (Presentation Layer)
 * Reusable Chart.js v4 wrapper integrated with useChartTheme and automatic instance cleanup.
 */
const DEFAULT_CHART_OPTIONS = {};
const DEFAULT_CHART_THEME = {
  textPrimary: '#f8fafc',
  textSecondary: '#94a3b8',
  tooltipBg: 'rgba(18, 24, 36, 0.94)',
  gridColor: 'rgba(255, 255, 255, 0.06)',
  borderColor: 'rgba(255, 255, 255, 0.1)',
  fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif",
  colors: {
    blue: '#0a84ff',
    green: '#30d158',
    orange: '#ff9f0a',
    red: '#ff453a',
    purple: '#bf5af2',
    teal: '#64d2ff',
    gold: '#ffd60a'
  }
};

window.BiChart = function BiChart({
  type = 'line',
  data,
  options = DEFAULT_CHART_OPTIONS,
  className = '',
  emptyText = 'Chưa có dữ liệu'
}) {
  const { useEffect, useRef } = React;
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const chartTheme = window.useChartTheme ? window.useChartTheme() : DEFAULT_CHART_THEME;

  const hasData = Boolean(
    data &&
    Array.isArray(data.datasets) &&
    data.datasets.length > 0 &&
    (!Array.isArray(data.labels) || data.labels.length > 0) &&
    data.datasets.some(ds => Boolean(ds && Array.isArray(ds.data) && ds.data.length > 0))
  );

  useEffect(() => {
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    if (!hasData || !window.Chart || !canvasRef.current) {
      return undefined;
    }

    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return undefined;

    const isPieLike = type === 'doughnut' || type === 'pie' || type === 'polarArea';
    const baseOptions = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: {
            color: chartTheme.textSecondary,
            font: {
              family: chartTheme.fontFamily,
              size: 12
            }
          }
        },
        tooltip: {
          backgroundColor: chartTheme.tooltipBg || (chartTheme.isDark === false ? 'rgba(255, 255, 255, 0.96)' : 'rgba(18, 24, 36, 0.94)'),
          titleColor: chartTheme.textPrimary,
          bodyColor: chartTheme.textSecondary,
          borderColor: chartTheme.borderColor,
          borderWidth: 1,
          padding: 10,
          cornerRadius: 8
        }
      },
      ...(isPieLike ? {} : {
        scales: {
          x: {
            ticks: {
              color: chartTheme.textSecondary,
              font: { family: chartTheme.fontFamily, size: 11 }
            },
            grid: { color: chartTheme.gridColor }
          },
          y: {
            ticks: {
              color: chartTheme.textSecondary,
              font: { family: chartTheme.fontFamily, size: 11 }
            },
            grid: { color: chartTheme.gridColor }
          }
        }
      })
    };

    const userPlugins = options?.plugins || {};
    const userScales = options?.scales || {};
    const mergedOptions = {
      ...baseOptions,
      ...options,
      plugins: {
        ...baseOptions.plugins,
        ...userPlugins,
        legend: {
          ...baseOptions.plugins.legend,
          ...(userPlugins.legend || {}),
          labels: {
            ...baseOptions.plugins.legend.labels,
            ...(userPlugins.legend?.labels || {})
          }
        },
        tooltip: {
          ...baseOptions.plugins.tooltip,
          ...(userPlugins.tooltip || {})
        }
      },
      ...(isPieLike ? {} : {
        scales: {
          x: {
            ...baseOptions.scales.x,
            ...(userScales.x || {}),
            ticks: {
              ...baseOptions.scales.x.ticks,
              ...(userScales.x?.ticks || {})
            },
            grid: {
              ...baseOptions.scales.x.grid,
              ...(userScales.x?.grid || {})
            }
          },
          y: {
            ...baseOptions.scales.y,
            ...(userScales.y || {}),
            ticks: {
              ...baseOptions.scales.y.ticks,
              ...(userScales.y?.ticks || {})
            },
            grid: {
              ...baseOptions.scales.y.grid,
              ...(userScales.y?.grid || {})
            }
          },
          ...Object.keys(userScales).reduce((acc, key) => {
            if (key !== 'x' && key !== 'y') acc[key] = userScales[key];
            return acc;
          }, {})
        }
      })
    };

    chartRef.current = new window.Chart(ctx, {
      type,
      data,
      options: mergedOptions
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [type, data, options, hasData, chartTheme]);

  if (!hasData) {
    return (
      <div className={`bi-chart-wrapper ${className}`}>
        <div className="bi-chart-empty">
          <window.Icon name="bar-chart-2" size={24} />
          <span>{emptyText}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`bi-chart-wrapper ${className}`}>
      <canvas ref={canvasRef} className="bi-chart-canvas" />
    </div>
  );
};
