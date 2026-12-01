import React from 'react';
import { Info, Layers, Cpu, Database, ShieldCheck, Code2, Sparkles } from 'lucide-react';
import { NetworkGlobeEmblem } from '../components/Graphics';

export const AboutPage: React.FC = () => {
  const steps = [
    'لوحة التحكم (Dashboard)',
    'مراقبة الشبكة المباشرة',
    'جمع البيانات (Live / CSV / Excel)',
    'تنظيف وتجهيز البيانات',
    'التحليل الاستكشافي (EDA)',
    'اكتشاف الشذوذ (Isolation Forest)',
    'التنبؤ بالاختناق (Time Series)',
    'الرسوم والتصورات التفاعلية',
    'النتائج والتوصيات والقرار',
    'التقرير النهائي الشامل (PDF)',
  ];

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      <div className="glass-panel rounded-2xl p-6 flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <NetworkGlobeEmblem className="w-20 h-20 shrink-0" />
          <div>
            <div className="flex items-center gap-2 text-cyan-300 text-xs font-bold mb-1">
              <Info className="w-4 h-4" />
              <span>حول المشروع</span>
            </div>
            <h1 className="text-2xl font-extrabold text-white">
              نظام مراقبة جودة الشبكة والإنترنت والتنبؤ بالاختناق
            </h1>
            <p className="text-sm text-sky-200 num-en mt-0.5">
              Smart Network Quality Monitor &amp; Congestion Predictor
            </p>
            <p className="text-xs text-slate-300 mt-2 max-w-2xl leading-relaxed">
              منصة متكاملة لتحليل البيانات وتعلم الآلة (Data Analysis &amp; Visualization Platform) مصممة لمراقبة جودة الشبكة فعليًا، واكتشاف الحالات الشاذة باستخدام Isolation Forest، والتنبؤ بالاختناق عبر السلاسل الزمنية مع تحديد أفضل الأوقات للمهام الحساسة.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2 text-cyan-300 font-bold text-sm">
            <Database className="w-5 h-5" />
            <span>قاعدة البيانات والتخزين</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            يعمل النظام محليًا بالكامل (Python / Node.js + Express) مع قاعدة بيانات SQLite WAL دائمة مع دعم استيراد ملفات CSV و Excel و PDF وتصدير النسخ الاحتياطية بدون إنترنت.
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2 text-purple-300 font-bold text-sm">
            <Cpu className="w-5 h-5" />
            <span>الذكاء والتحليل الرياضي</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            خوارزمية Isolation Forest متعددة الأشجار لاكتشاف الشذوذ، ونموذج Holt-Winters الموسمي للسلاسل الزمنية للتنبؤ بالاختناق وحساب فترات الثقة.
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-2">
          <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
            <ShieldCheck className="w-5 h-5" />
            <span>الشفافية والموثوقية</span>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            يتم تمييز مصدر كل قياس بوضوح (قياس مباشر / مستورد / بيانات تجريبية) وتعمل جميع التحليلات والتقارير حتى في حال عدم توفر الاتصال بالإنترنت.
          </p>
        </div>
      </div>

      <div className="glass-panel rounded-2xl p-5">
        <h2 className="text-sm font-bold text-white flex items-center gap-2 mb-3">
          <Layers className="w-4 h-4 text-cyan-300" />
          <span>سير عمل المنظومة (End-to-End Pipeline)</span>
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          {steps.map((s, idx) => (
            <div
              key={idx}
              className="rounded-xl bg-slate-900/65 border border-sky-500/20 px-3 py-2.5 text-xs text-slate-200 flex items-center gap-2"
            >
              <span className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-300 font-bold flex items-center justify-center shrink-0 num-en">
                {idx + 1}
              </span>
              <span>{s}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Developer Attribution Tab at End of About Page */}
      <div className="glass-panel rounded-2xl p-6 border border-cyan-400/45 bg-gradient-to-l from-[#061c4b]/90 via-[#041438]/95 to-[#081c4c]/90 flex flex-col items-center text-center gap-3 relative overflow-hidden">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-cyan-500/20 border border-cyan-400/45 text-cyan-200 text-xs font-extrabold">
          <Code2 className="w-4 h-4 text-cyan-300" />
          <span>برمجة وتطوير</span>
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
        </div>
        <div className="title-ornate-animated text-2xl md:text-3xl font-extrabold tracking-wide py-1 font-['Tajawal','Cairo',sans-serif]">
          المهندس / زكريا فيصل العزعزي
        </div>
        <div className="flex items-center justify-center gap-3 w-full max-w-sm">
          <span className="ornate-divider-line flex-1 h-[2px] rounded-full bg-gradient-to-l from-cyan-400 via-sky-400 to-transparent" />
          <span className="text-amber-300 text-xs">✦</span>
          <span className="ornate-divider-line flex-1 h-[2px] rounded-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-transparent" />
        </div>
      </div>
    </div>
  );
};
