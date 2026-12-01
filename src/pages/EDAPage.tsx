import React, { useEffect, useState } from 'react';
import { BarChart3, Clock, TrendingUp } from 'lucide-react';
import { api } from '../api/client';
import type { EDAReport } from '../types/network';
import { InteractiveSeriesChart } from '../components/InteractiveCharts';

interface EDAPageProps {
  onOpenAnomaly?: () => void;
}

export const EDAPage: React.FC<EDAPageProps> = ({ onOpenAnomaly }) => {
  const [eda, setEda] = useState<EDAReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedMetric, setSelectedMetric] = useState<'download' | 'upload' | 'ping' | 'latency' | 'jitter' | 'packet_loss'>('download');

  const loadEDA = () => {
    setErrorMsg(null);
    api
      .getEDA()
      .then(setEda)
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل التحليل الاستكشافي.');
      });
  };

  useEffect(() => {
    loadEDA();
  }, []);

  if (errorMsg) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center flex flex-col items-center gap-3 text-sm text-rose-200" dir="rtl">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={loadEDA}
          className="px-4 py-2 rounded-xl bg-cyan-500/25 border border-cyan-400/50 text-white text-xs font-bold cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!eda) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-300" dir="rtl">
        جاري حساب الإحصاءات الوصفية والتحليل الاستكشافي...
      </div>
    );
  }

  const hourlyChartData = eda.hourly
    .filter((h) => h.count > 0)
    .map((h) => ({
      label: h.label,
      subLabel: `الساعة ${h.label} (${h.count} قياس)`,
      download: h.avgDownload,
      upload: h.avgUpload,
      ping: h.avgPing,
      latency: h.avgLatency,
      jitter: h.avgJitter,
      packet_loss: h.avgPacketLoss,
      congestion: h.avgCongestion,
    }));

  const dailyChartData = eda.daily
    .filter((d) => d.count > 0)
    .map((d) => ({
      label: d.dayName,
      subLabel: `${d.dayName} (${d.count} قياس)`,
      download: d.avgDownload,
      upload: d.avgUpload,
      ping: d.avgPing,
      congestion: d.avgCongestion,
    }));

  const metricConfig = {
    download: { key: 'download', label: 'سرعة التحميل (Mbps)', color: '#22d3ee', unit: 'Mbps' },
    upload: { key: 'upload', label: 'سرعة الرفع (Mbps)', color: '#c084fc', unit: 'Mbps' },
    ping: { key: 'ping', label: 'Ping (ms)', color: '#f59e0b', unit: 'ms' },
    latency: { key: 'latency', label: 'Latency (ms)', color: '#38bdf8', unit: 'ms' },
    jitter: { key: 'jitter', label: 'Jitter (ms)', color: '#14b8a6', unit: 'ms' },
    packet_loss: { key: 'packet_loss', label: 'Packet Loss (%)', color: '#ef4444', unit: '%' },
  }[selectedMetric];

  const corrColor = (val: number) => {
    if (val >= 0.6) return 'bg-emerald-500/35 text-emerald-100';
    if (val >= 0.25) return 'bg-cyan-500/25 text-cyan-100';
    if (val <= -0.6) return 'bg-rose-500/40 text-rose-100';
    if (val <= -0.25) return 'bg-amber-500/25 text-amber-100';
    return 'bg-slate-800/70 text-slate-300';
  };

  return (
    <div className="flex flex-col gap-5 w-full" dir="rtl">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
            <BarChart3 className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">التحليل الاستكشافي (Exploratory Data Analysis)</h1>
            <p className="text-xs text-slate-300">
              تحليل إحصائي على Clean Dataset لـ{' '}
              <span className="num-en text-emerald-300 font-bold">{eda.cleanedUsed}</span> قياس نظيف من أصل{' '}
              <span className="num-en text-cyan-300 font-bold">{eda.totalAnalyzed}</span> سجل
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['download', 'upload', 'ping', 'latency', 'jitter', 'packet_loss'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSelectedMetric(m)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer num-en ${
                selectedMetric === m
                  ? 'bg-cyan-500/30 border-cyan-400 text-white shadow-[0_0_12px_rgba(34,211,238,0.25)]'
                  : 'bg-slate-900/60 border-slate-700 text-slate-300 hover:border-sky-400/40'
              }`}
            >
              {m === 'packet_loss' ? 'Packet Loss' : m.toUpperCase()}
            </button>
          ))}
          {onOpenAnomaly && (
            <button
              type="button"
              onClick={onOpenAnomaly}
              className="px-3.5 py-2 rounded-xl bg-rose-500/25 border border-rose-400/50 text-rose-100 text-xs font-bold cursor-pointer hover:bg-rose-500/40"
            >
              التالي: اكتشاف الشذوذ ←
            </button>
          )}
        </div>
      </div>

      {/* Trend Analysis & Peak Hours */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2 text-cyan-300 text-xs font-bold">
            <TrendingUp className="w-4 h-4" />
            <span>تحليل الاتجاه الزمني (Trend Analysis)</span>
          </div>
          <div className="text-xs text-slate-200">• {eda.trendAnalysis.downloadTrendLabel} (<span className="num-en text-cyan-300">{eda.trendAnalysis.downloadSlope}</span>)</div>
          <div className="text-xs text-slate-200">• {eda.trendAnalysis.pingTrendLabel} (<span className="num-en text-amber-300">{eda.trendAnalysis.pingSlope}</span>)</div>
          <div className="text-xs text-slate-200">• {eda.trendAnalysis.congestionTrendLabel} (<span className="num-en text-rose-300">{eda.trendAnalysis.congestionSlope}</span>)</div>
        </div>

        <div className="glass-panel rounded-2xl p-4 lg:col-span-2 flex flex-col gap-2">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
            <Clock className="w-4 h-4" />
            <span>ساعات الذروة الأعلى ازدحامًا (Top Peak Hours)</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {eda.trendAnalysis.peakHours.map((ph) => (
              <div key={ph.hour} className="rounded-xl bg-slate-900/70 border border-amber-400/30 p-2.5 text-xs">
                <div className="font-bold text-amber-300 num-en">{ph.label}</div>
                <div className="text-slate-300 num-en">اختناق: {ph.avgCongestion}%</div>
                <div className="text-cyan-300 num-en">DL: {ph.avgDownload} Mbps</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Large Full-Width Primary Hourly Chart for Maximum Clarity */}
      <InteractiveSeriesChart
        title={`تحليل الأداء المفصل حسب الساعة: ${metricConfig.label}`}
        subtitle="رسم بياني موسع يوضح متوسط الأداء وتذبذب الشبكة على مدار ساعات اليوم الـ 24"
        data={hourlyChartData}
        series={[metricConfig]}
        mode="bar"
        height={340}
      />

      {/* Large Full-Width Daily Comparison & Distribution Charts */}
      <div className="grid grid-cols-1 gap-5">
        <InteractiveSeriesChart
          title="مقارنة الأداء اليومي الشاملة (سرعة التحميل مقابل زمن الاستجابة)"
          subtitle="مقارنة واضحة ومكبرة لمتوسط السرعة وزمن الاستجابة عبر أيام الأسبوع"
          data={dailyChartData}
          series={[
            { key: 'download', label: 'Download (Mbps)', color: '#22d3ee', unit: 'Mbps' },
            { key: 'upload', label: 'Upload (Mbps)', color: '#c084fc', unit: 'Mbps' },
            { key: 'ping', label: 'Ping (ms)', color: '#f59e0b', unit: 'ms' },
          ]}
          mode="bar"
          height={320}
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <InteractiveSeriesChart
            title="التوزيع التكراري لسرعة التحميل (Download Distribution)"
            subtitle="توزيع عدد القياسات الفعلية عبر نطاقات السرعة المختلفة"
            data={eda.distribution.downloadBins.map((b) => ({
              label: b.range,
              count: b.count,
            }))}
            series={[{ key: 'count', label: 'عدد القياسات', color: '#2dd4bf', unit: 'قياس' }]}
            mode="bar"
            height={280}
          />
          <InteractiveSeriesChart
            title="توزيع فقدان الحزم (Packet Loss Distribution)"
            subtitle="توزيع عدد القياسات عبر نطاقات Packet Loss"
            data={eda.distribution.packetLossBins.map((b) => ({
              label: b.range,
              count: b.count,
            }))}
            series={[{ key: 'count', label: 'عدد القياسات', color: '#f97316', unit: 'قياس' }]}
            mode="bar"
            height={280}
          />
        </div>
      </div>

      {/* Descriptive Statistics Table */}
      <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
        <h2 className="text-base font-extrabold text-white mb-3">الإحصاءات الوصفية الكاملة</h2>
        <table className="w-full text-xs text-right">
          <thead className="text-slate-400 border-b border-sky-500/20">
            <tr>
              <th className="py-2 px-2">المتغير</th>
              <th className="py-2 px-2">Count</th>
              <th className="py-2 px-2">Mean</th>
              <th className="py-2 px-2">Median</th>
              <th className="py-2 px-2">Min</th>
              <th className="py-2 px-2">Max</th>
              <th className="py-2 px-2">Std Dev</th>
              <th className="py-2 px-2">Variance</th>
              <th className="py-2 px-2">P25</th>
              <th className="py-2 px-2">P75</th>
              <th className="py-2 px-2">P90</th>
              <th className="py-2 px-2">P95</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {eda.stats.map((s) => (
              <tr key={s.metric} className="hover:bg-sky-500/5">
                <td className="py-2 px-2 font-bold text-white">{s.label}</td>
                <td className="py-2 px-2 num-en text-slate-300">{s.count}</td>
                <td className="py-2 px-2 num-en text-cyan-300 font-bold">{s.mean} {s.unit}</td>
                <td className="py-2 px-2 num-en text-emerald-300">{s.median}</td>
                <td className="py-2 px-2 num-en text-slate-300">{s.min}</td>
                <td className="py-2 px-2 num-en text-slate-300">{s.max}</td>
                <td className="py-2 px-2 num-en text-amber-300">{s.stdDev}</td>
                <td className="py-2 px-2 num-en text-purple-300">{s.variance}</td>
                <td className="py-2 px-2 num-en text-slate-300">{s.p25}</td>
                <td className="py-2 px-2 num-en text-slate-300">{s.p75}</td>
                <td className="py-2 px-2 num-en text-slate-300">{s.p90}</td>
                <td className="py-2 px-2 num-en text-rose-300">{s.p95}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Correlation Matrix */}
      <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
        <h3 className="text-base font-extrabold text-white mb-1">مصفوفة الارتباط (Pearson Correlation 6×6)</h3>
        <p className="text-xs text-slate-400 mb-3">
          العلاقة الإحصائية بين متغيرات الشبكة الستة (Download, Upload, Ping, Latency, Jitter, Packet Loss)
        </p>
        <table className="w-full text-xs text-center num-en">
          <thead>
            <tr>
              <th className="py-2 text-right text-slate-400">Metric</th>
              {eda.correlation.labels.map((lbl) => (
                <th key={lbl} className="py-2 px-1 text-slate-300">
                  {lbl}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {eda.correlation.labels.map((rowLbl, rIdx) => (
              <tr key={rowLbl}>
                <td className="py-2 text-right font-bold text-slate-200">{rowLbl}</td>
                {eda.correlation.matrix[rIdx].map((val, cIdx) => (
                  <td key={cIdx} className="p-1">
                    <div className={`rounded-lg py-1.5 px-2 font-bold ${corrColor(val)}`}>
                      {val.toFixed(2)}
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
