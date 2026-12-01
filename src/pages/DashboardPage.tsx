import React from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Lightbulb,
  ShieldCheck,
  Star,
  TrendingUp,
} from 'lucide-react';
import type { DashboardPayload, PageId } from '../types/network';
import {
  CongestionDonutGauge,
  MultiLinePerformanceChart,
  RedPeakForecastChart,
  SparklineSVG,
} from '../components/InteractiveCharts';
import { RouterIllustration, ShieldGlobeIllustration } from '../components/Graphics';

interface DashboardPageProps {
  data: DashboardPayload;
  range: string;
  onRangeChange: (r: string) => void;
  onOpenPage: (id: PageId) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  data,
  range,
  onRangeChange,
  onOpenPage,
}) => {
  const latest = data.latest;
  const isEmpty = !latest && data.dataSummary.total === 0;
  const dlVal = latest?.download_speed ?? 0;
  const ulVal = latest?.upload_speed ?? 0;
  const pingVal = latest?.ping ?? 0;
  const statusVal = isEmpty ? 'لا توجد بيانات' : (latest?.network_status ?? 'جيدة');

  const dlSeries = data.series24h.map((p) => p.download);
  const ulSeries = data.series24h.map((p) => p.upload);
  const pingSeries = data.series24h.map((p) => p.ping);
  const healthSeries = data.series24h.map((p) => Math.max(5, 100 - p.congestion));

  const statusCardClass = isEmpty
    ? 'kpi-blue'
    : statusVal === 'اختناق حرج'
      ? 'kpi-red'
      : statusVal === 'مزدحمة'
        ? 'kpi-amber'
        : 'kpi-green';

  const formatDelta = (pct: number) => {
    const abs = Math.abs(pct);
    const up = pct >= 0;
    return (
      <span
        className={`flex items-center gap-1 text-sm font-extrabold num-en ${
          up ? 'text-emerald-300' : 'text-sky-300'
        }`}
      >
        <span>{up ? '↑' : '↓'}</span>
        <span>{abs}%</span>
      </span>
    );
  };

  return (
    <div className="flex flex-col justify-between gap-3.5 w-full min-h-full" dir="ltr">
      {/* Row 1: 4 KPI Cards Exact Layout Matching Reference Image */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {/* 1. Download Speed (Teal) */}
        <button
          type="button"
          onClick={() => onOpenPage('live')}
          className="kpi-teal rounded-2xl p-4 flex flex-col justify-between min-h-[128px] transition-transform hover:-translate-y-0.5 cursor-pointer"
          dir="ltr"
        >
          <div className="flex items-start justify-between gap-2.5 w-full">
            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-teal-300/35 to-cyan-500/25 border-2 border-teal-300/55 flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(45,212,191,0.45)]">
              <ArrowDown className="w-6 h-6 text-teal-50 stroke-[2.6]" />
            </div>
            <div className="flex flex-col items-end text-right flex-1">
              <span className="text-sm xl:text-[15px] font-extrabold text-teal-100">
                سرعة التحميل
              </span>
              <span className="text-2xl xl:text-[28px] font-extrabold text-white num-en mt-1 tracking-tight">
                {dlVal.toFixed(1)} Mbps
              </span>
            </div>
          </div>
          <div className="flex items-end justify-between gap-2 w-full mt-2">
            {formatDelta(data.deltas.downloadPct)}
            <SparklineSVG values={dlSeries} strokeColor="#2dd4bf" fillId="dlSpark" />
          </div>
        </button>

        {/* 2. Upload Speed (Purple) */}
        <button
          type="button"
          onClick={() => onOpenPage('live')}
          className="kpi-purple rounded-2xl p-4 flex flex-col justify-between min-h-[128px] transition-transform hover:-translate-y-0.5 cursor-pointer"
          dir="ltr"
        >
          <div className="flex items-start justify-between gap-2.5 w-full">
            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-purple-300/35 to-fuchsia-500/25 border-2 border-purple-300/55 flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(192,132,252,0.45)]">
              <ArrowUp className="w-6 h-6 text-purple-50 stroke-[2.6]" />
            </div>
            <div className="flex flex-col items-end text-right flex-1">
              <span className="text-sm xl:text-[15px] font-extrabold text-purple-100">
                سرعة الرفع
              </span>
              <span className="text-2xl xl:text-[28px] font-extrabold text-white num-en mt-1 tracking-tight">
                {ulVal.toFixed(1)} Mbps
              </span>
            </div>
          </div>
          <div className="flex items-end justify-between gap-2 w-full mt-2">
            {formatDelta(data.deltas.uploadPct)}
            <SparklineSVG values={ulSeries} strokeColor="#c084fc" fillId="ulSpark" />
          </div>
        </button>

        {/* 3. Ping (Blue) */}
        <button
          type="button"
          onClick={() => onOpenPage('live')}
          className="kpi-blue rounded-2xl p-4 flex flex-col justify-between min-h-[128px] transition-transform hover:-translate-y-0.5 cursor-pointer"
          dir="ltr"
        >
          <div className="flex items-start justify-between gap-2.5 w-full">
            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-sky-300/35 to-blue-500/25 border-2 border-sky-300/55 flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(56,189,248,0.45)]">
              <Clock className="w-6 h-6 text-sky-50 stroke-[2.5]" />
            </div>
            <div className="flex flex-col items-end text-right flex-1">
              <span className="text-sm xl:text-[15px] font-extrabold text-sky-100 num-en">
                Ping
              </span>
              <span className="text-2xl xl:text-[28px] font-extrabold text-white num-en mt-1 tracking-tight">
                {Math.round(pingVal)} ms
              </span>
            </div>
          </div>
          <div className="flex items-end justify-between gap-2 w-full mt-2">
            {formatDelta(data.deltas.pingPct)}
            <SparklineSVG values={pingSeries} strokeColor="#38bdf8" fillId="pingSpark" />
          </div>
        </button>

        {/* 4. Network Status (Green/Amber/Red) */}
        <button
          type="button"
          onClick={() => onOpenPage('results')}
          className={`${statusCardClass} rounded-2xl p-4 flex flex-col justify-between min-h-[128px] transition-transform hover:-translate-y-0.5 cursor-pointer`}
          dir="ltr"
        >
          <div className="flex items-start justify-between gap-2.5 w-full">
            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-emerald-300/35 to-green-500/25 border-2 border-emerald-300/55 flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(52,211,153,0.5)]">
              <ShieldCheck className="w-6 h-6 text-emerald-50 stroke-[2.5]" />
            </div>
            <div className="flex flex-col items-end text-right flex-1">
              <span className="text-sm xl:text-[15px] font-extrabold text-emerald-100">
                حالة الشبكة
              </span>
              <span className="text-2xl xl:text-[28px] font-extrabold text-white mt-1">
                {statusVal}
              </span>
            </div>
          </div>
          <div className="flex items-end justify-end w-full mt-2">
            <SparklineSVG values={healthSeries} strokeColor="#34d399" fillId="statusSpark" />
          </div>
        </button>
      </div>

      {/* Row 2: 24h Network Performance Chart | Colored Congestion Probability | Time Forecast */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-stretch flex-1">
        {/* Wide Chart (Left, 6 cols) */}
        <div className="lg:col-span-6 glass-panel rounded-2xl p-4 flex flex-col justify-between">
          <MultiLinePerformanceChart
            data={data.series24h}
            height={220}
            headerRange={
              <select
                value={range}
                onChange={(e) => onRangeChange(e.target.value)}
                className="bg-slate-900/90 border border-sky-400/40 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-100 focus:outline-none focus:border-cyan-400 cursor-pointer"
                aria-label="نطاق الرسم البياني"
                dir="rtl"
              >
                <option value="24h">آخر 24 ساعة</option>
                <option value="48h">آخر 48 ساعة</option>
                <option value="7d">آخر 7 أيام</option>
                <option value="all">كل البيانات</option>
              </select>
            }
            headerTitle={
              <div className="flex items-center gap-2.5" dir="rtl">
                <div className="w-8 h-8 rounded-xl bg-sky-500/25 border border-sky-400/45 flex items-center justify-center text-cyan-300 shadow-[0_0_12px_rgba(56,189,248,0.3)]">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <h2 className="text-base xl:text-[17px] font-extrabold text-white">أداء الشبكة خلال 24 ساعة</h2>
              </div>
            }
          />
        </div>

        {/* Congestion Probability Gauge (Center, 3 cols) */}
        <div
          className="lg:col-span-3 glass-panel rounded-2xl p-4 flex flex-col justify-between cursor-pointer hover:border-cyan-400/50 transition-colors"
          dir="rtl"
          onClick={() => onOpenPage('forecast')}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-cyan-500/25 border border-cyan-400/45 flex items-center justify-center text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.3)]">
              <BarChart3 className="w-4 h-4" />
            </div>
            <h2 className="text-base xl:text-[17px] font-extrabold text-white">احتمالية الإختناق القادم</h2>
          </div>

          <div className="my-auto py-2">
            <CongestionDonutGauge
              probability={data.congestionProbability}
              riskLevel={data.riskLevel}
              compact
            />
          </div>
        </div>

        {/* Time Forecast Red Curve (Right, 3 cols) */}
        <div
          className="lg:col-span-3 glass-panel rounded-2xl p-4 flex flex-col justify-between cursor-pointer hover:border-cyan-400/50 transition-colors"
          dir="rtl"
          onClick={() => onOpenPage('forecast')}
        >
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-8 h-8 rounded-xl bg-sky-500/25 border border-sky-400/45 flex items-center justify-center text-cyan-300 shadow-[0_0_12px_rgba(56,189,248,0.3)]">
              <TrendingUp className="w-4 h-4" />
            </div>
            <h2 className="text-base xl:text-[17px] font-extrabold text-white">التوقعات الزمنية</h2>
          </div>

          <div className="my-auto">
            <RedPeakForecastChart forecast={data.timeForecast} />
          </div>
        </div>
      </div>

      {/* Row 3: Key Observations | Best Times for Sensitive Tasks | Recommendations */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 items-stretch">
        {/* 1. Key Observations */}
        <div className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-2.5" dir="ltr">
          <div className="hidden sm:flex shrink-0 self-end">
            <RouterIllustration className="w-28 h-24" />
          </div>
          <div className="flex flex-col gap-2.5 flex-1" dir="rtl">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500/25 border border-amber-400/45 flex items-center justify-center text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.3)]">
                <Lightbulb className="w-4 h-4" />
              </div>
              <h2 className="text-base xl:text-[17px] font-extrabold text-white">أهم الملاحظات</h2>
            </div>
            <ul className="flex flex-col gap-2 text-[13px] xl:text-sm font-semibold text-slate-100">
              {data.observations.length > 0 ? (
                data.observations.map((obs, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    {obs.severity === 'good' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 mt-0.5 ${
                          obs.severity === 'critical' ? 'text-red-400' : 'text-amber-400'
                        }`}
                      />
                    )}
                    <span className="leading-snug">{obs.text}</span>
                  </li>
                ))
              ) : (
                <li className="flex items-start gap-2 text-slate-300">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span className="leading-snug">لا توجد قياسات محفوظة حاليًا — ابدأ بالمراقبة الحية أو استيراد ملف بيانات.</span>
                </li>
              )}
            </ul>
          </div>
        </div>

        {/* 2. Best Times for Sensitive Tasks */}
        <div
          onClick={() => onOpenPage('results')}
          className="glass-panel rounded-2xl p-4 flex flex-col justify-between items-center text-center gap-2.5 cursor-pointer hover:border-emerald-400/50 transition-colors"
          dir="rtl"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-sky-500/25 border border-sky-400/45 flex items-center justify-center text-sky-300 shadow-[0_0_12px_rgba(56,189,248,0.3)]">
              <Calendar className="w-4 h-4" />
            </div>
            <h2 className="text-base xl:text-[17px] font-extrabold text-white">أفضل الأوقات للمهام الحساسة</h2>
          </div>

          <div className="flex items-center gap-3 my-0.5" dir="ltr">
            <div className="w-11 h-11 rounded-full bg-emerald-500/85 border-2 border-emerald-300/70 flex items-center justify-center shadow-[0_0_18px_rgba(16,185,129,0.45)]">
              <Clock className="w-6 h-6 text-slate-950 stroke-[2.5]" />
            </div>
            <span className="text-xl xl:text-2xl font-extrabold text-white num-en">
              {data.bestTaskWindow.rangeText}
            </span>
          </div>

          <span className="px-6 py-1.5 rounded-xl bg-gradient-to-r from-emerald-700/80 to-green-600/80 border border-emerald-400/60 text-white text-xs font-extrabold shadow-[0_0_14px_rgba(16,185,129,0.28)]">
            {data.bestTaskWindow.label}
          </span>
        </div>

        {/* 3. Recommendations */}
        <div className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-2.5" dir="ltr">
          <div className="hidden sm:flex shrink-0 self-end">
            <ShieldGlobeIllustration className="w-28 h-24" />
          </div>
          <div className="flex flex-col gap-2.5 flex-1" dir="rtl">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-amber-500/25 border border-amber-400/45 flex items-center justify-center text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.3)]">
                <Star className="w-4 h-4 fill-amber-400" />
              </div>
              <h2 className="text-base xl:text-[17px] font-extrabold text-white">التوصيات</h2>
            </div>
            <ul className="flex flex-col gap-2 text-[13px] xl:text-sm font-semibold text-slate-100">
              {data.recommendations.length > 0 ? (
                data.recommendations.map((rec, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span className="leading-snug">{rec.text}</span>
                  </li>
                ))
              ) : (
                <li className="flex items-start gap-2 text-slate-300">
                  <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                  <span className="leading-snug">توجه إلى «جمع البيانات» لإجراء قياس جديد أو استيراد ملف CSV/Excel.</span>
                </li>
              )}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
