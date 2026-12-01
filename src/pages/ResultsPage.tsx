import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Award,
  CheckCircle2,
  Clock,
  Lightbulb,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type { InsightsReport } from '../types/network';
import { safeIsoDateTime } from '../utils/date';

interface ResultsPageProps {
  onOpenReport?: () => void;
}

export const ResultsPage: React.FC<ResultsPageProps> = ({ onOpenReport }) => {
  const [insights, setInsights] = useState<InsightsReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hourFilter, setHourFilter] = useState<'all' | 'أفضل وقت' | 'وقت مقبول' | 'وقت مزدحم' | 'وقت اختناق'>('all');

  const loadInsights = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await api.getInsights();
      setInsights(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر استخراج النتائج والتوصيات.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInsights();
  }, []);

  const filteredHours = useMemo(() => {
    if (!insights) return [];
    return insights.hourlyClassification
      .filter((h) => h.count > 0)
      .filter((h) => hourFilter === 'all' || h.classification === hourFilter);
  }, [insights, hourFilter]);

  if (errorMsg && !insights) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center flex flex-col items-center gap-3 text-sm text-rose-200" dir="rtl">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={loadInsights}
          className="px-4 py-2 rounded-xl bg-cyan-500/25 border border-cyan-400/50 text-white text-xs font-bold cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!insights) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-300" dir="rtl">
        جاري استخراج النتائج والتوصيات من قاعدة البيانات...
      </div>
    );
  }

  const classStyle = (c: string) => {
    if (c === 'أفضل وقت') return 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200';
    if (c === 'وقت مقبول') return 'bg-sky-500/15 border-sky-400/45 text-sky-200';
    if (c === 'وقت مزدحم') return 'bg-amber-500/15 border-amber-400/45 text-amber-200';
    return 'bg-rose-500/15 border-rose-400/45 text-rose-200';
  };

  const priorityLabel = (p: 'high' | 'medium' | 'low') => {
    if (p === 'high') return { text: 'أولوية عالية', cls: 'text-rose-300 bg-rose-500/15 border-rose-400/35' };
    if (p === 'medium') return { text: 'أولوية متوسطة', cls: 'text-amber-300 bg-amber-500/15 border-amber-400/35' };
    return { text: 'وقائية', cls: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35' };
  };

  return (
    <div className="flex flex-col gap-5 w-full" dir="rtl">
      {/* Header Toolbar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
            <Lightbulb className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">النتائج والتوصيات التنفيذية</h1>
            <p className="text-xs text-slate-300">
              تحليل تشخيصي آلي مبني على <span className="num-en text-cyan-300 font-bold">{insights.totalRecords}</span> قياس في SQLite
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadInsights}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث التحليل والنتائج</span>
          </button>
          {onOpenReport && (
            <button
              type="button"
              onClick={onOpenReport}
              className="px-3.5 py-2 rounded-xl bg-sky-500/20 border border-sky-400/45 text-sky-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span>التقرير النهائي</span>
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

      {/* Hero Executive Decision & Best Task Window */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-8 glass-panel rounded-2xl p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-cyan-300 text-xs font-bold">
              <Award className="w-4 h-4" />
              <span>النتيجة الرئيسية المستخلصة من سلوك الشبكة</span>
            </div>
            <h2 className="text-lg font-extrabold text-white leading-relaxed">{insights.primaryFinding}</h2>
          </div>

          <div className="pt-3 border-t border-sky-400/20 flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
              <ShieldCheck className="w-4 h-4" />
              <span>القرار التشغيلي النهائي</span>
            </div>
            <p className="text-sm text-slate-100 leading-relaxed">{insights.finalDecision}</p>
          </div>
        </div>

        <div className="lg:col-span-4 kpi-green rounded-2xl p-5 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-extrabold text-emerald-100 flex items-center gap-2">
              <Clock className="w-5 h-5" />
              <span>أفضل نافذة للمهام الحساسة</span>
            </span>
          </div>
          <div className="text-3xl font-extrabold text-white num-en tracking-tight my-1">
            {insights.bestTaskWindow.rangeText}
          </div>
          <div className="grid grid-cols-3 gap-2 pt-3 border-t border-emerald-300/25 text-center text-xs">
            <div>
              <div className="text-emerald-100/80">متوسط التحميل</div>
              <div className="font-extrabold text-white num-en mt-0.5">{insights.bestTaskWindow.avgDownload} Mbps</div>
            </div>
            <div>
              <div className="text-emerald-100/80">متوسط Ping</div>
              <div className="font-extrabold text-white num-en mt-0.5">{insights.bestTaskWindow.avgPing} ms</div>
            </div>
            <div>
              <div className="text-emerald-100/80">الاختناق</div>
              <div className="font-extrabold text-white num-en mt-0.5">{insights.bestTaskWindow.avgCongestion}%</div>
            </div>
          </div>
        </div>
      </div>

      {/* 5 Key Performance Findings Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-slate-300 flex items-center gap-1.5">
            <TrendingDown className="w-4 h-4 text-rose-400" /> فترة الهبوط الأكبر
          </span>
          <div className="text-xl font-extrabold text-rose-300 num-en mt-2">{insights.dropPeriod.label}</div>
          <div className="text-xs text-slate-400 mt-1 num-en">
            تحميل {insights.dropPeriod.avgDownload} Mbps · اختناق {insights.dropPeriod.avgCongestion}%
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-slate-300">أعلى Ping مسجل</span>
          <div className="text-xl font-extrabold text-amber-300 num-en mt-2">{insights.highestPing.value} ms</div>
          <div className="text-xs text-slate-400 mt-1 num-en">
            {insights.highestPing.timestamp
              ? safeIsoDateTime(insights.highestPing.timestamp, 16)
              : '—'}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-slate-300">أقل سرعة تحميل</span>
          <div className="text-xl font-extrabold text-red-300 num-en mt-2">{insights.lowestDownload.value} Mbps</div>
          <div className="text-xs text-slate-400 mt-1 num-en">
            {insights.lowestDownload.timestamp
              ? safeIsoDateTime(insights.lowestDownload.timestamp, 16)
              : '—'}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-slate-300 flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-emerald-400" /> أكثر فترة استقراراً
          </span>
          <div className="text-xl font-extrabold text-emerald-300 num-en mt-2">{insights.mostStablePeriod.label}</div>
          <div className="text-xs text-slate-400 mt-1 num-en">
            تذبذب {insights.mostStablePeriod.pingStdDev} ms · {insights.mostStablePeriod.avgDownload} Mbps
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col justify-between">
          <span className="text-xs text-slate-300 flex items-center gap-1.5">
            <Zap className="w-4 h-4 text-orange-400" /> ذروة الاختناق
          </span>
          <div className="text-xl font-extrabold text-orange-300 num-en mt-2">{insights.highestCongestion.probability}%</div>
          <div className="text-xs text-slate-400 mt-1 num-en">حول الساعة {insights.highestCongestion.label}</div>
        </div>
      </div>

      {/* Recommendations + Observations Side by Side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            <span>خطة التوصيات العملية لتحسين الأداء</span>
          </h2>
          <div className="flex flex-col gap-2.5">
            {insights.recommendations.map((rec, i) => {
              const p = priorityLabel(rec.priority);
              return (
                <div
                  key={i}
                  className="rounded-xl bg-slate-900/65 border border-sky-500/20 p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 text-sm text-slate-100">
                    <span className="w-6 h-6 rounded-lg bg-cyan-500/20 text-cyan-300 font-extrabold text-xs flex items-center justify-center shrink-0 num-en">
                      {i + 1}
                    </span>
                    <span className="leading-relaxed">{rec.text}</span>
                  </div>
                  <span className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${p.cls}`}>
                    {p.text}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            <Lightbulb className="w-5 h-5 text-amber-400" />
            <span>الملاحظات التشخيصية المفصلة</span>
          </h2>
          <div className="flex flex-col gap-2.5">
            {insights.observations.map((obs, i) => (
              <div
                key={i}
                className={`rounded-xl border p-3.5 text-sm flex items-start gap-2.5 ${
                  obs.severity === 'critical'
                    ? 'bg-rose-500/10 border-rose-400/35 text-rose-100'
                    : obs.severity === 'warn'
                      ? 'bg-amber-500/10 border-amber-400/35 text-amber-100'
                      : 'bg-emerald-500/10 border-emerald-400/35 text-emerald-100'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{obs.text}</span>
              </div>
            ))}
          </div>
          <div className="mt-auto pt-2 text-xs text-slate-400 num-en">
            مصادر السجلات المحللة: قياس مباشر ({insights.realCount}) / مستورد ({insights.importedCount}) / تجريبي ({insights.syntheticCount})
          </div>
        </div>
      </div>

      {/* Interactive 24-Hour Task Suitability Schedule */}
      <div className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-white">خريطة ساعات اليوم وتصنيف الملاءمة للمهام الحساسة</h2>
            <p className="text-xs text-slate-400">اضغط لتصفية الساعات حسب تصنيف جودة الشبكة</p>
          </div>
          <div className="flex flex-wrap gap-1.5 bg-slate-900/70 p-1 rounded-xl border border-sky-500/20">
            {(['all', 'أفضل وقت', 'وقت مقبول', 'وقت مزدحم', 'وقت اختناق'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setHourFilter(tab)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  hourFilter === tab
                    ? 'bg-cyan-500/30 text-white border border-cyan-400/50'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab === 'all' ? 'كل الساعات' : tab}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2.5">
          {filteredHours.map((h) => (
            <div key={h.hour} className={`rounded-xl border p-3 flex flex-col gap-2 ${classStyle(h.classification)}`}>
              <div className="flex items-center justify-between">
                <span className="font-extrabold num-en text-sm">{h.label}</span>
                <span className="text-[11px] font-bold">{h.classification}</span>
              </div>
              <div className="text-xs num-en opacity-95">
                DL: {h.avgDownload} Mbps · Ping: {h.avgPing} ms
              </div>
              <div className="w-full h-1.5 rounded-full bg-slate-950/50 overflow-hidden">
                <div
                  className="h-full bg-current opacity-85"
                  style={{ width: `${Math.min(100, Math.max(8, h.avgCongestion))}%` }}
                />
              </div>
              <div className="text-[11px] num-en opacity-85">الاختناق: {h.avgCongestion}%</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
