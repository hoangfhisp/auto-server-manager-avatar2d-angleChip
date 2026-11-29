/**
 * BiSparkline Component (Presentation Layer)
 * Compact Chart.js sparkline trend component for KPI summary cards.
 */
window.BiSparkline = function BiSparkline({
  values,
  data,
  color,
  className = ''
}) {
  const { useEffect, useRef } = React;
  const canvasRef = useRef(null);
  const chartRef = useRef(null);
  const chartTheme = window.useChartTheme ? window.useChartTheme() : {
    colors: { blue: '#0a84ff' }
  };

  const series = Array.isArray(values) && values.length > 0
    ? values
    : (Array.isArray(data) ? data : []);
  const strokeColor = color || chartTheme.colors?.blue || '#0a84ff';

  useEffect(() => {
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }

    if (!series.length || !window.Chart || !canvasRef.current) {
      return undefined;
    }

    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return undefined;

    chartRef.current = new window.Chart(ctx, {
      type: 'line',
      data: {
        labels: series.map((_, idx) => String(idx + 1)),
        datasets: [
          {
            data: series,
            borderColor: strokeColor,
            backgroundColor: 'transparent',
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.35,
            fill: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: {
          legend: { display: false },
          tooltip: { enabled: false }
        },
        scales: {
          x: { display: false },
          y: { display: false }
        }
      }
    });

    return () => {
      if (chartRef.current) {
        chartRef.current.destroy();
        chartRef.current = null;
      }
    };
  }, [series, strokeColor]);

  if (!series.length) {
    return <div className={`bi-sparkline-wrapper bi-sparkline-empty ${className}`} />;
  }

  return (
    <div className={`bi-sparkline-wrapper ${className}`}>
      <canvas ref={canvasRef} className="bi-sparkline-canvas" />
    </div>
  );
};
