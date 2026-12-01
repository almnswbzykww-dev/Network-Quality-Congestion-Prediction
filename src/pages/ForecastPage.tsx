import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Brain, Cpu, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import type { ForecastReport } from '../types/network';
import { CongestionDonutGauge, InteractiveSeriesChart } from '../components/InteractiveCharts';
import { safeIsoDate, safeIsoDateTime } from '../utils/date';

interface ForecastPageProps {
  onDataChanged: () => void;
  onOpenEvaluation?: () => void;
}

export const ForecastPage: React.FC<ForecastPageProps> = ({ onDataChanged, onOpenEvaluation }) => {
  const [report, setReport] = useState<ForecastReport | null>(null);
  const [horizon, setHorizon] = useState(12);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadForecast = async (h?: number) => {
    try {
      setErrorMsg(null);
      const res = await api.getForecast(h);
      setReport(res);
      setHorizon(res.modelMetrics.horizonHours);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل نموذج التنبؤ بالاختناق.');
    }
  };

  useEffect(() => {
    loadForecast();
  }, []);

  const handleRunForecast = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.runForecast(horizon);
      setReport(res);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحديث التنبؤ الزمني.');
    } finally {
      setBusy(false);
    }
  };

  if (errorMsg && !report) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center flex flex-col items-center gap-3 text-sm text-rose-200" dir="rtl">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={() => loadForecast(horizon)}
          className="px-4 py-2 rounded-xl bg-cyan-500/25 border border-cyan-400/50 text-white text-xs font-bold cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-300" dir="rtl">
        جاري تشغيل نموذج السلاسل الزمنية للتنبؤ بالاختناق...
      </div>
    );
  }

  const riskBadgeClass = (lvl: string) =>
    lvl === 'حرج'
      ? 'text-red-300 bg-red-500/20 border-red-400/40'
      : lvl === 'مرتفع'
        ? 'text-orange-300 bg-orange-500/20 border-orange-400/40'
        : lvl === 'متوسط'
          ? 'text-amber-300 bg-amber-500/20 border-amber-400/40'
          : 'text-emerald-300 bg-emerald-500/20 border-emerald-400/40';

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-purple-500/20 border border-purple-400/40 flex items-center justify-center text-purple-300">
            <Brain className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">التنبؤ بالاختناق وهندسة الخصائص (Congestion Forecast &amp; Features)</h1>
            <p className="text-xs text-slate-300">
              النموذج الفائز على Validation:{' '}
              <span className="num-en text-cyan-300 font-bold">{report.selectedModelName}</span> • MAE:{' '}
              <span className="num-en text-emerald-300">{report.modelMetrics.mae}%</span> • RMSE:{' '}
              <span className="num-en text-sky-300">{report.modelMetrics.rmse}%</span> • R²:{' '}
              <span className="num-en text-purple-300">{report.modelMetrics.r2}</span> • F1:{' '}
              <span className="num-en text-amber-300">{report.modelMetrics.f1}%</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <select
            value={horizon}
            onChange={(e) => setHorizon(Number(e.target.value))}
            className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-xs text-slate-200 num-en"
          >
            <option value={6}>أفق 6 ساعات</option>
            <option value={12}>أفق 12 ساعة</option>
            <option value={24}>أفق 24 ساعة</option>
            <option value={48}>أفق 48 ساعة</option>
          </select>
          <button
            type="button"
            onClick={handleRunForecast}
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            <span>تحديث التنبؤ</span>
          </button>
          {onOpenEvaluation && (
            <button
              type="button"
              onClick={onOpenEvaluation}
              className="px-3.5 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span>تقييم النماذج</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-2.5 text-xs font-bold text-rose-200">
          {errorMsg}
        </div>
      )}

      {!report.sufficientData ? (
        <div className="glass-panel rounded-2xl p-6 border-amber-400/45 bg-amber-500/10 flex flex-col gap-2 text-amber-100">
          <div className="flex items-center gap-2 text-base font-extrabold">
            <AlertTriangle className="w-5 h-5 text-amber-300" />
            <span>{report.insufficientMessage || 'لا توجد بيانات كافية لبناء نموذج موثوق'}</span>
          </div>
          <p className="text-xs text-slate-300">
            يلتزم النظام بعدم توليد تنبؤات أو مقاييس دقة وهمية عندما تقل القياسات النظيفة المعتمدة عن الحد الأدنى (20 سجلًا نظيفًا). اجمع بيانات حقيقية أو نظف البيانات المستوردة من صفحة تنظيف البيانات.
          </p>
        </div>
      ) : (
        <>

      {/* Top Forecast KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="glass-panel rounded-2xl p-4 flex items-center justify-center">
          <CongestionDonutGauge probability={report.currentProbability} riskLevel={report.riskLevel} />
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-slate-400">مستوى الخطورة المتوقع (Risk Level)</span>
          <div className={`self-start px-4 py-1.5 rounded-xl border text-lg font-extrabold ${riskBadgeClass(report.riskLevel)}`}>
            {report.riskLevel}
          </div>
          <div className="grid grid-cols-4 gap-1 text-[10px] text-center mt-2">
            <span className="rounded bg-emerald-500/20 text-emerald-300 py-1">منخفض</span>
            <span className="rounded bg-amber-500/20 text-amber-300 py-1">متوسط</span>
            <span className="rounded bg-orange-500/20 text-orange-300 py-1">مرتفع</span>
            <span className="rounded bg-red-500/20 text-red-300 py-1">حرج</span>
          </div>
        </div>

        <div className="kpi-red rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-red-100">الذروة المتوقعة (Expected Peak)</span>
          <div className="text-2xl font-extrabold text-white num-en">{report.expectedPeak.label}</div>
          <span className="text-xs text-red-200 num-en">
            احتمال الاختناق: {report.expectedPeak.probability}%
          </span>
        </div>

        <div className="kpi-green rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-emerald-100">أهدأ فترة متوقعة (Expected Low)</span>
          <div className="text-2xl font-extrabold text-white num-en">{report.expectedLowPeriod.label}</div>
          <span className="text-xs text-emerald-200 num-en">
            احتمال الاختناق: {report.expectedLowPeriod.probability}%
          </span>
        </div>
      </div>

      {/* Forecast with 95% Confidence Interval + Actual vs Forecast Backtest */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <InteractiveSeriesChart
          title="التنبؤ باحتمالية الاختناق مع فاصل الثقة 95% (Forecast + CI)"
          subtitle="المنطقة المظللة توضح الحد الأدنى والأعلى لفترة الثقة الإحصائية"
          data={report.forecast.map((f) => ({
            label: f.label,
            subLabel: `${safeIsoDate(f.timestamp)} ${f.label} (${f.riskLevel})`,
            predicted: f.predictedCongestion,
            bandLow: f.confidenceLower,
            bandHigh: f.confidenceUpper,
          }))}
          series={[{ key: 'predicted', label: 'الاختناق المتوقع', color: '#f87171', unit: '%' }]}
          mode="area"
          showBand={true}
          height={260}
        />

        <InteractiveSeriesChart
          title="الاختبار العكسي: الفعلي مقابل المتنبأ به (Actual vs Forecast)"
          subtitle={`تقييم دقة النموذج على آخر ${report.backtest.length} نقطة تاريخية`}
          data={report.backtest.map((b) => ({
            label: b.label,
            subLabel: safeIsoDateTime(b.timestamp, 16),
            actual: b.actualCongestion,
            forecast: b.forecastCongestion,
          }))}
          series={[
            { key: 'actual', label: 'الفعلي (Actual)', color: '#22d3ee', unit: '%' },
            { key: 'forecast', label: 'المتنبأ (Forecast)', color: '#f59e0b', unit: '%' },
          ]}
          mode="line"
          height={260}
        />
      </div>

      {/* Hourly Forecast Table */}
      <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
        <h3 className="text-sm font-bold text-white mb-3">جدول التوقعات الزمنية التفصيلي</h3>
        <table className="w-full text-xs text-right">
          <thead className="text-slate-400 border-b border-sky-500/20">
            <tr>
              <th className="py-2 px-2">الأفق</th>
              <th className="py-2 px-2">الوقت</th>
              <th className="py-2 px-2">احتمالية الاختناق</th>
              <th className="py-2 px-2">فاصل الثقة (95%)</th>
              <th className="py-2 px-2">Download متوقع</th>
              <th className="py-2 px-2">Ping متوقع</th>
              <th className="py-2 px-2">مستوى الخطورة</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {report.forecast.map((f) => (
              <tr key={f.hourOffset} className="hover:bg-sky-500/5">
                <td className="py-2 px-2 num-en text-slate-400">+{f.hourOffset}h</td>
                <td className="py-2 px-2 num-en text-white font-bold">{f.label}</td>
                <td className="py-2 px-2 num-en text-rose-300 font-bold">{f.predictedCongestion}%</td>
                <td className="py-2 px-2 num-en text-sky-300">
                  {f.confidenceLower}% – {f.confidenceUpper}%
                </td>
                <td className="py-2 px-2 num-en text-cyan-300">{f.predictedDownload} Mbps</td>
                <td className="py-2 px-2 num-en text-amber-300">{f.predictedPing} ms</td>
                <td className="py-2 px-2">
                  <span className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold ${riskBadgeClass(f.riskLevel)}`}>
                    {f.riskLevel}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Explainable Interpretation & Causal Feature Engineering */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-cyan-300 text-sm font-extrabold">
            <Sparkles className="w-5 h-5" />
            <span>التفسير القابل للشرح لقرار التنبؤ (Explainable Forecast)</span>
          </div>
          <div className="rounded-xl bg-slate-900/70 border border-cyan-400/25 p-3 text-sm font-bold text-white">
            {report.interpretation.headline}
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-xl bg-slate-900/60 p-2.5">
              <span className="text-slate-400">حالة الذروة القادمة:</span>
              <div className={`font-bold mt-0.5 ${report.interpretation.willCongest ? 'text-rose-300' : 'text-emerald-300'}`}>
                {report.interpretation.willCongest ? 'يتوقع حدوث اختناق' : 'أداء مستقر دون اختناق حرج'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-900/60 p-2.5">
              <span className="text-slate-400">الوقت المتوقع للذروة:</span>
              <div className="font-bold text-amber-300 num-en mt-0.5">{report.interpretation.expectedTime}</div>
            </div>
          </div>
          <div>
            <div className="text-xs font-bold text-slate-300 mb-1.5">العوامل المفسرة (Key Drivers):</div>
            <ul className="flex flex-col gap-1.5 text-xs text-slate-200">
              {report.interpretation.drivers.map((d, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="text-cyan-400">•</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 p-3 text-xs text-emerald-100">
            <span className="font-bold">التوصية التشغيلية: </span>
            {report.interpretation.recommendation}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-purple-300 text-sm font-extrabold">
            <Cpu className="w-5 h-5" />
            <span>هندسة الخصائص السببية (Feature Engineering — {report.featuresUsed.length} ميزة)</span>
          </div>
          <div className="flex flex-col gap-2 max-h-80 overflow-y-auto pr-1">
            {report.featuresUsed.map((feat) => (
              <div key={feat.name} className="rounded-xl bg-slate-900/65 border border-slate-800 p-2.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">{feat.label}</span>
                  <span className="num-en text-cyan-300 font-bold">
                    وزن: {feat.importanceWeight}% | r = {feat.correlationWithCongestion}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">{feat.description}</div>
                <div className="w-full h-1.5 rounded-full bg-slate-800 mt-1.5 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-cyan-400 to-purple-400"
                    style={{ width: `${Math.min(100, Math.max(4, feat.importanceWeight * 3))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
