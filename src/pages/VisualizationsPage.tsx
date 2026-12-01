import React, { useEffect, useState } from 'react';
import { PieChart } from 'lucide-react';
import { api } from '../api/client';
import type {
  AnomalyReport,
  EDAReport,
  ForecastReport,
  ModelEvaluationReport,
  NetworkMeasurement,
} from '../types/network';
import { InteractiveSeriesChart } from '../components/InteractiveCharts';
import { safeIsoDate, safeTimeEnGb } from '../utils/date';

const DAY_NAMES_SHORT = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export const VisualizationsPage: React.FC = () => {
  const [measurements, setMeasurements] = useState<NetworkMeasurement[]>([]);
  const [eda, setEda] = useState<EDAReport | null>(null);
  const [anomalies, setAnomalies] = useState<AnomalyReport | null>(null);
  const [forecast, setForecast] = useState<ForecastReport | null>(null);
  const [evaluation, setEvaluation] = useState<ModelEvaluationReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAllCharts = () => {
    setErrorMsg(null);
    Promise.all([
      api.getMeasurements(250, 'all'),
      api.getEDA(),
      api.getAnomalies(),
      api.getForecast(),
      api.getModelEvaluation(),
    ])
      .then(([m, e, a, f, ev]) => {
        setMeasurements([...m.measurements].reverse());
        setEda(e);
        setAnomalies(a);
        setForecast(f);
        setEvaluation(ev);
      })
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل الرسوم والتصورات التفاعلية.');
      });
  };

  useEffect(() => {
    loadAllCharts();
  }, []);

  if (errorMsg) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center flex flex-col items-center gap-3 text-sm text-rose-200" dir="rtl">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={loadAllCharts}
          className="px-4 py-2 rounded-xl bg-cyan-500/25 border border-cyan-400/50 text-white text-xs font-bold cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!eda || !anomalies || !forecast || !evaluation) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-300" dir="rtl">
        جاري تحميل مكتبة الرسوم والتصورات التفاعلية...
      </div>
    );
  }

  const seriesPoints = measurements.map((m) => {
    return {
      id: m.id,
      label: safeTimeEnGb(m.timestamp, { hour: '2-digit', minute: '2-digit' }),
      subLabel: `${safeIsoDate(m.timestamp)} ${safeTimeEnGb(m.timestamp)}`,
      download: Number((m.download_speed ?? 0).toFixed(2)),
      upload: Number((m.upload_speed ?? 0).toFixed(2)),
      ping: Number((m.ping ?? 0).toFixed(1)),
      congestion: Number((m.congestion_probability ?? 0).toFixed(1)),
      health: Number(Math.max(0, 100 - (m.congestion_probability ?? 0)).toFixed(1)),
      isAnomaly: m.is_anomaly === 1,
      anomalyScore: m.anomaly_score,
    };
  });

  // Compute 7x8 Congestion Heatmap (Day of Week x 3-hour time blocks) from real SQLite measurements
  const timeBlocks = ['12-3AM', '3-6AM', '6-9AM', '9-12PM', '12-3PM', '3-6PM', '6-9PM', '9-12AM'];
  const heatmapGrid: { count: number; avg: number | null }[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 8 }, () => ({ count: 0, avg: null }))
  );
  const sums: number[][] = Array.from({ length: 7 }, () => Array(8).fill(0));
  for (const m of measurements) {
    const dt = new Date(m.timestamp);
    if (Number.isNaN(dt.getTime())) continue;
    const d = dt.getDay();
    const b = Math.min(7, Math.floor(dt.getHours() / 3));
    sums[d][b] += m.congestion_probability ?? 0;
    heatmapGrid[d][b].count += 1;
  }
  for (let d = 0; d < 7; d++) {
    for (let b = 0; b < 8; b++) {
      if (heatmapGrid[d][b].count > 0) {
        heatmapGrid[d][b].avg = Number((sums[d][b] / heatmapGrid[d][b].count).toFixed(1));
      }
    }
  }

  const hourlyPoints = eda.hourly
    .filter((h) => h.count > 0)
    .map((h) => ({
      label: h.label,
      download: h.avgDownload,
      upload: h.avgUpload,
      ping: h.avgPing,
      congestion: h.avgCongestion,
    }));

  const dailyPoints = eda.daily
    .filter((d) => d.count > 0)
    .map((d) => ({
      label: d.dayName,
      download: d.avgDownload,
      upload: d.avgUpload,
      ping: d.avgPing,
      congestion: d.avgCongestion,
    }));

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      <div className="glass-panel rounded-2xl p-4 flex items-center gap-3">
        <div className="w-11 h-11 rounded-xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
          <PieChart className="w-6 h-6" />
        </div>
        <div>
          <h1 className="text-xl font-extrabold text-white">الرسوم والتصورات التفاعلية (Visualizations)</h1>
          <p className="text-xs text-slate-300">
            تصورات تفاعلية متكاملة تدعم التكبير (Zoom) والتمرير وتلميحات القيم وتبديل السلاسل
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* 1. Network Performance */}
        <InteractiveSeriesChart
          title="1. الأداء الشامل للشبكة (Network Performance)"
          subtitle="مقارنة Download و Upload و Ping عبر الزمن"
          data={seriesPoints}
          series={[
            { key: 'download', label: 'Download', color: '#22d3ee', unit: 'Mbps' },
            { key: 'upload', label: 'Upload', color: '#c084fc', unit: 'Mbps' },
            { key: 'ping', label: 'Ping', color: '#f59e0b', unit: 'ms' },
          ]}
          mode="line"
          height={230}
        />

        {/* 2. Download Chart */}
        <InteractiveSeriesChart
          title="2. مخطط سرعة التحميل (Download Speed Chart)"
          subtitle="الوحدة: Megabits per second (Mbps)"
          data={seriesPoints}
          series={[{ key: 'download', label: 'Download Speed', color: '#14b8a6', unit: 'Mbps' }]}
          mode="area"
          height={230}
        />

        {/* 3. Upload Chart */}
        <InteractiveSeriesChart
          title="3. مخطط سرعة الرفع (Upload Speed Chart)"
          subtitle="الوحدة: Megabits per second (Mbps)"
          data={seriesPoints}
          series={[{ key: 'upload', label: 'Upload Speed', color: '#a855f7', unit: 'Mbps' }]}
          mode="area"
          height={230}
        />

        {/* 4. Ping Chart */}
        <InteractiveSeriesChart
          title="4. مخطط زمن الاستجابة (Ping Chart)"
          subtitle="الوحدة: Milliseconds (ms)"
          data={seriesPoints}
          series={[{ key: 'ping', label: 'Ping RTT', color: '#38bdf8', unit: 'ms' }]}
          mode="line"
          height={230}
        />

        {/* 5. Hourly Performance */}
        <InteractiveSeriesChart
          title="5. الأداء حسب الساعة (Hourly Performance)"
          subtitle="متوسط سرعة التحميل ومؤشر الاختناق لكل ساعة"
          data={hourlyPoints}
          series={[
            { key: 'download', label: 'Download', color: '#22d3ee', unit: 'Mbps' },
            { key: 'congestion', label: 'Congestion', color: '#f87171', unit: '%' },
          ]}
          mode="bar"
          height={230}
        />

        {/* 6. Daily Performance */}
        <InteractiveSeriesChart
          title="6. الأداء حسب اليوم (Daily Performance)"
          subtitle="مقارنة متوسط الأداء عبر أيام الأسبوع"
          data={dailyPoints}
          series={[
            { key: 'download', label: 'Download', color: '#34d399', unit: 'Mbps' },
            { key: 'upload', label: 'Upload', color: '#c084fc', unit: 'Mbps' },
          ]}
          mode="bar"
          height={230}
        />

        {/* 7. Anomaly Visualization */}
        <InteractiveSeriesChart
          title="7. تصور الشذوذ (Anomaly Visualization)"
          subtitle="النقاط الحمراء توضح حالات الشذوذ المكتشفة بنموذج Isolation Forest"
          data={anomalies.points.map((m) => ({
            id: m.id,
            label: safeTimeEnGb(m.timestamp, { hour: '2-digit', minute: '2-digit' }),
            download: Number((m.download_speed ?? 0).toFixed(2)),
            isAnomaly: m.is_anomaly === 1,
            anomalyScore: m.anomaly_score,
          }))}
          series={[{ key: 'download', label: 'Download', color: '#22d3ee', unit: 'Mbps' }]}
          mode="line"
          height={230}
        />

        {/* 8. Congestion Visualization */}
        <InteractiveSeriesChart
          title="8. تصور احتمالية الاختناق التاريخية (Congestion Visualization)"
          subtitle="نسبة الاختناق المحسوبة عبر القياسات (%)"
          data={seriesPoints}
          series={[{ key: 'congestion', label: 'Congestion %', color: '#fb7185', unit: '%' }]}
          mode="area"
          height={230}
        />

        {/* 9. Forecast Chart */}
        <InteractiveSeriesChart
          title="9. مخطط التنبؤ بالاختناق المستقبلي (Forecast Chart)"
          subtitle="التنبؤ بالاختناق مع نطاق الثقة 95%"
          data={forecast.forecast.map((f) => ({
            label: f.label,
            predicted: f.predictedCongestion,
            bandLow: f.confidenceLower,
            bandHigh: f.confidenceUpper,
          }))}
          series={[{ key: 'predicted', label: 'Predicted Congestion', color: '#ef4444', unit: '%' }]}
          mode="area"
          showBand={true}
          height={230}
        />

        {/* 10. Network Health Over Time */}
        <InteractiveSeriesChart
          title="10. مؤشر صحة الشبكة عبر الزمن (Network Health Over Time)"
          subtitle="نسبة استقرار وجودة الشبكة (100 - احتمالية الاختناق %)"
          data={seriesPoints}
          series={[{ key: 'health', label: 'Network Health %', color: '#10b981', unit: '%' }]}
          mode="area"
          height={230}
        />

        {/* 11. Actual vs Predicted (Holdout Evaluation) */}
        <InteractiveSeriesChart
          title="11. الفعلي مقابل المتنبأ به (Actual vs Predicted)"
          subtitle={
            evaluation.sufficientData
              ? `تقييم ${evaluation.winningModelName} على بيانات التحقق والاختبار`
              : 'لا توجد بيانات كافية لبناء نموذج موثوق'
          }
          data={evaluation.actualVsPredictedTest.map((p) => ({
            label: p.label,
            actual: p.actualCongestion,
            predicted: p.forecastCongestion,
          }))}
          series={[
            { key: 'actual', label: 'الفعلي (Actual)', color: '#22d3ee', unit: '%' },
            { key: 'predicted', label: 'المتنبأ (Predicted)', color: '#f59e0b', unit: '%' },
          ]}
          mode="line"
          height={230}
        />

        {/* 12. Comparison Chart: Download vs Ping vs Congestion */}
        <InteractiveSeriesChart
          title="12. مقارنة السرعة وزمن الاستجابة مقابل الاختناق"
          subtitle="العلاقة العكسية بين سرعة التحميل وارتفاع احتمالية الاختناق"
          data={hourlyPoints}
          series={[
            { key: 'download', label: 'Download', color: '#2dd4bf', unit: 'Mbps' },
            { key: 'ping', label: 'Ping', color: '#fbbf24', unit: 'ms' },
            { key: 'congestion', label: 'Congestion', color: '#ef4444', unit: '%' },
          ]}
          mode="line"
          height={230}
        />
      </div>

      {/* 13. Congestion Heatmap (Day of Week x Time Block) */}
      <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
        <h3 className="text-sm font-bold text-white mb-2">13. خريطة الاختناق الحرارية الأسبوعية (Congestion Heatmap)</h3>
        <p className="text-xs text-slate-400 mb-3">
          متوسط احتمالية الاختناق (%) حسب اليوم والفترة الزمنية من البيانات المخزنة
        </p>
        <table className="w-full text-xs text-center num-en">
          <thead>
            <tr>
              <th className="py-2 text-right text-slate-400 font-sans">اليوم / الفترة</th>
              {timeBlocks.map((tb) => (
                <th key={tb} className="py-2 px-1 text-slate-300">{tb}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAY_NAMES_SHORT.map((dayName, dIdx) => (
              <tr key={dayName}>
                <td className="py-2 text-right font-bold text-white font-sans">{dayName}</td>
                {heatmapGrid[dIdx].map((cell, bIdx) => {
                  const v = cell.avg;
                  const cls =
                    v === null
                      ? 'bg-slate-900/50 text-slate-500'
                      : v >= 70
                        ? 'bg-red-500/45 text-red-100'
                        : v >= 50
                          ? 'bg-amber-500/35 text-amber-100'
                          : v >= 30
                            ? 'bg-cyan-500/25 text-cyan-100'
                            : 'bg-emerald-500/30 text-emerald-100';
                  return (
                    <td key={bIdx} className="p-1">
                      <div className={`rounded-lg py-2 font-bold ${cls}`}>
                        {v !== null ? `${v}%` : '—'}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 14. Correlation Heatmap */}
      <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
        <h3 className="text-sm font-bold text-white mb-2">14. مصفوفة الارتباط الحرارية (Correlation Chart)</h3>
        <table className="w-full text-xs text-center num-en">
          <thead>
            <tr>
              <th className="py-2 text-right text-slate-400">Variable</th>
              {eda.correlation.labels.map((l) => (
                <th key={l} className="py-2 text-slate-300">{l}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {eda.correlation.labels.map((rLabel, ri) => (
              <tr key={rLabel}>
                <td className="py-2 text-right font-bold text-white">{rLabel}</td>
                {eda.correlation.matrix[ri].map((val, ci) => {
                  const bg =
                    val >= 0.5
                      ? 'bg-emerald-500/35 text-emerald-100'
                      : val <= -0.5
                        ? 'bg-rose-500/35 text-rose-100'
                        : 'bg-slate-800/70 text-slate-200';
                  return (
                    <td key={ci} className="p-1">
                      <div className={`rounded-lg py-2 font-bold ${bg}`}>{val.toFixed(2)}</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
