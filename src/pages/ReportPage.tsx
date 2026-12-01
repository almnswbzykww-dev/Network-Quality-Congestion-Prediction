import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Brain,
  CheckCircle2,
  Database,
  FileText,
  Printer,
  RefreshCw,
  ShieldCheck,
  Target,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AnomalyReport,
  DataQualityReport,
  EDAReport,
  ForecastReport,
  InsightsReport,
  ModelEvaluationReport,
} from '../types/network';

export const ReportPage: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [quality, setQuality] = useState<DataQualityReport | null>(null);
  const [eda, setEda] = useState<EDAReport | null>(null);
  const [anomalies, setAnomalies] = useState<AnomalyReport | null>(null);
  const [forecast, setForecast] = useState<ForecastReport | null>(null);
  const [evaluation, setEvaluation] = useState<ModelEvaluationReport | null>(null);
  const [insights, setInsights] = useState<InsightsReport | null>(null);
  const [generatedAt, setGeneratedAt] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const generateReport = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [q, e, a, f, ev, i] = await Promise.all([
        api.inspectDataQuality(),
        api.getEDA(),
        api.getAnomalies(),
        api.getForecast(),
        api.getModelEvaluation(),
        api.getInsights(),
      ]);
      setQuality(q);
      setEda(e);
      setAnomalies(a);
      setForecast(f);
      setEvaluation(ev);
      setInsights(i);
      setGeneratedAt(new Date().toISOString().replace('T', ' ').slice(0, 19));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إعداد التقرير النهائي من قاعدة البيانات.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    generateReport();
  }, []);

  const dlStat = eda?.stats.find((s) => s.metric === 'download_speed');
  const pingStat = eda?.stats.find((s) => s.metric === 'ping');
  const jitterStat = eda?.stats.find((s) => s.metric === 'jitter');

  return (
    <div className="flex flex-col gap-5 w-full print-area" dir="rtl">
      {/* Toolbar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
            <FileText className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">التقرير النهائي الشامل</h1>
            <p className="text-xs text-slate-300">
              وثيقة تحليلية منظمة جاهزة للعرض والطباعة والتصدير بصيغة PDF
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={generateReport}
            disabled={loading}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث التقرير</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2 rounded-xl bg-emerald-600/90 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>طباعة / تصدير PDF</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-3 text-xs font-bold text-rose-200 flex items-center justify-between no-print">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={generateReport}
            className="px-3 py-1 rounded-lg bg-rose-500/30 text-white cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {loading || !quality || !eda || !anomalies || !forecast || !evaluation || !insights ? (
        <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-300">
          {errorMsg ? 'تعذر عرض التقرير بسبب خطأ في الاتصال بالخادم.' : 'جاري إعداد وتنسيق التقرير النهائي من كافة النماذج...'}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          {/* Formal Cover Card */}
          <div className="glass-panel print-card rounded-2xl p-6 flex flex-col gap-4">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-sky-400/20 pb-4">
              <div>
                <div className="text-xs font-bold text-cyan-300 mb-1">التقرير التقني والتحليلي النهائي</div>
                <h2 className="text-2xl font-extrabold text-white num-en">
                  Smart Network Quality Monitor &amp; Congestion Predictor
                </h2>
                <p className="text-base font-bold text-sky-200 mt-0.5">
                  نظام مراقبة جودة الشبكة والإنترنت والتنبؤ بالاختناق
                </p>
              </div>
              <div className="text-left text-xs text-slate-300 num-en space-y-1">
                <div>تاريخ الإصدار: {generatedAt}</div>
                <div>إجمالي / نظيف: {quality.totalRows} / {quality.cleanedRows}</div>
                <div>فترة البيانات: {quality.timeRange.durationHours} ساعة</div>
              </div>
            </div>

            {/* Executive KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-center">
              <div className="rounded-xl bg-slate-900/60 border border-sky-500/20 p-3">
                <div className="text-[11px] text-slate-400">متوسط التحميل</div>
                <div className="text-lg font-extrabold text-cyan-300 num-en mt-1">{dlStat?.mean ?? 0} Mbps</div>
              </div>
              <div className="rounded-xl bg-slate-900/60 border border-sky-500/20 p-3">
                <div className="text-[11px] text-slate-400">Ping / Jitter</div>
                <div className="text-base font-extrabold text-amber-300 num-en mt-1">
                  {pingStat?.mean ?? 0} / {jitterStat?.mean ?? 0} ms
                </div>
              </div>
              <div className="rounded-xl bg-slate-900/60 border border-sky-500/20 p-3">
                <div className="text-[11px] text-slate-400">نسبة الشذوذ</div>
                <div className="text-lg font-extrabold text-rose-300 num-en mt-1">{anomalies.anomalyPercentage}%</div>
              </div>
              <div className="rounded-xl bg-slate-900/60 border border-sky-500/20 p-3">
                <div className="text-[11px] text-slate-400">احتمال الاختناق</div>
                <div className="text-lg font-extrabold text-purple-300 num-en mt-1">{forecast.currentProbability}%</div>
              </div>
              <div className="rounded-xl bg-slate-900/60 border border-sky-500/20 p-3">
                <div className="text-[11px] text-slate-400">دقة التنبؤ MAE</div>
                <div className="text-lg font-extrabold text-emerald-300 num-en mt-1">{forecast.modelMetrics.mae}%</div>
              </div>
              <div className="rounded-xl bg-slate-900/60 border border-sky-500/20 p-3">
                <div className="text-[11px] text-slate-400">أفضل وقت</div>
                <div className="text-sm font-extrabold text-emerald-200 num-en mt-1.5">{insights.bestTaskWindow.rangeText}</div>
              </div>
            </div>
          </div>

          {/* Section 1 & 2: Problem & Objective */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="glass-panel print-card rounded-2xl p-5">
              <h3 className="text-sm font-extrabold text-cyan-300 mb-2">01. مشكلة الدراسة (Problem Statement)</h3>
              <p className="text-sm text-slate-200 leading-relaxed">
                تعاني شبكات البيانات من تقلبات حادة في سرعة التحميل والرفع وارتفاع زمن الاستجابة (Ping/Latency) خلال ساعات الذروة، مما يؤدي إلى اختناق مفاجئ وانخفاض كفاءة الخدمات الحساسة دون وجود نظام استباقي للتشخيص والتنبؤ.
              </p>
            </div>
            <div className="glass-panel print-card rounded-2xl p-5">
              <h3 className="text-sm font-extrabold text-cyan-300 mb-2">02. هدف المشروع (Project Objective)</h3>
              <p className="text-sm text-slate-200 leading-relaxed">
                بناء منظومة متكاملة لجمع القياسات الحقيقية وتخزينها في SQLite، ومعالجتها إحصائياً، ثم تطبيق خوارزمية Isolation Forest لاكتشاف الشذوذ ونموذج السلاسل الزمنية Holt-Winters للتنبؤ باحتمال الاختناق وتوجيه التوصيات التشغيلية.
              </p>
            </div>
          </div>

          {/* Section 3: Data Pipeline & Quality */}
          <div className="glass-panel print-card rounded-2xl p-5 flex flex-col gap-3">
            <h3 className="text-sm font-extrabold text-cyan-300 flex items-center gap-2">
              <Database className="w-4 h-4" />
              <span>03. دورة البيانات: الجمع، المصادر، وجودة التنظيف</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
              <div className="rounded-xl bg-slate-900/55 border border-sky-500/15 p-3.5">
                <div className="font-bold text-white mb-1">مصادر البيانات</div>
                <p className="text-sm text-slate-200 num-en">
                  قياس مباشر: {insights.realCount} · استيراد (CSV/Excel/PDF): {insights.importedCount} · مرجع تجريبي: {insights.syntheticCount}
                </p>
              </div>
              <div className="rounded-xl bg-slate-900/55 border border-sky-500/15 p-3.5">
                <div className="font-bold text-white mb-1">آلية القياس</div>
                <p className="text-xs text-slate-300">
                  فحص حي عبر بروتوكول HTTP/RTT و TCP Socket مع حفظ فوري في قاعدة SQLite WAL.
                </p>
              </div>
              <div className="rounded-xl bg-slate-900/55 border border-sky-500/15 p-3.5">
                <div className="font-bold text-white mb-1">فحص الجودة</div>
                <p className="text-xs text-slate-300 num-en">
                  ناقص: {quality.missingValues.total} · تكرار: {quality.duplicateCount} · متطرف IQR: {quality.outlierCount}
                </p>
              </div>
            </div>
          </div>

          {/* Section 4: Exploratory Descriptive Stats */}
          <div className="glass-panel print-card rounded-2xl p-5 overflow-x-auto">
            <h3 className="text-sm font-extrabold text-cyan-300 mb-3 flex items-center gap-2">
              <Activity className="w-4 h-4" />
              <span>04. ملخص الإحصاءات الوصفية (EDA)</span>
            </h3>
            <table className="w-full text-xs text-right num-en">
              <thead className="text-slate-300 border-b border-sky-500/25">
                <tr>
                  <th className="py-2 px-2">المتغير</th>
                  <th className="py-2 px-2">Mean</th>
                  <th className="py-2 px-2">Median</th>
                  <th className="py-2 px-2">Min</th>
                  <th className="py-2 px-2">Max</th>
                  <th className="py-2 px-2">Std Dev</th>
                  <th className="py-2 px-2">P95</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {eda.stats.map((s) => (
                  <tr key={s.metric} className="hover:bg-sky-500/5">
                    <td className="py-2 px-2 font-bold text-white">{s.label}</td>
                    <td className="py-2 px-2 text-cyan-300 font-bold">{s.mean} {s.unit}</td>
                    <td className="py-2 px-2 text-emerald-300">{s.median}</td>
                    <td className="py-2 px-2 text-slate-300">{s.min}</td>
                    <td className="py-2 px-2 text-slate-300">{s.max}</td>
                    <td className="py-2 px-2 text-amber-300">{s.stdDev}</td>
                    <td className="py-2 px-2 text-rose-300">{s.p95}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Section 5 & 6: ML Models */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="glass-panel print-card rounded-2xl p-5 flex flex-col gap-2">
              <h3 className="text-sm font-extrabold text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                <span>05. نتائج اكتشاف الشذوذ (Isolation Forest)</span>
              </h3>
              <div className="grid grid-cols-2 gap-2.5 text-xs num-en mt-1">
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">حالات الشذوذ</div>
                  <div className="text-base font-extrabold text-rose-300">{anomalies.anomalyCount} ({anomalies.anomalyPercentage}%)</div>
                </div>
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">القياسات الطبيعية</div>
                  <div className="text-base font-extrabold text-emerald-300">{anomalies.normalCount}</div>
                </div>
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">أقصى درجة شذوذ</div>
                  <div className="text-base font-extrabold text-white">{anomalies.maxScore}</div>
                </div>
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">الأشجار / التلوث</div>
                  <div className="text-base font-extrabold text-cyan-300">{anomalies.nTreesUsed} / {anomalies.contaminationUsed}</div>
                </div>
              </div>
            </div>

            <div className="glass-panel print-card rounded-2xl p-5 flex flex-col gap-2">
              <h3 className="text-sm font-extrabold text-purple-300 flex items-center gap-2">
                <Brain className="w-4 h-4" />
                <span>06. نتائج التنبؤ بالاختناق ({forecast.selectedModelName})</span>
              </h3>
              <div className="grid grid-cols-2 gap-2.5 text-xs num-en mt-1">
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">احتمالية الاختناق القادمة</div>
                  <div className="text-base font-extrabold text-purple-300">{forecast.currentProbability}% ({forecast.riskLevel})</div>
                </div>
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">الذروة المتوقعة</div>
                  <div className="text-base font-extrabold text-rose-300">{forecast.expectedPeak.label} ({forecast.expectedPeak.probability}%)</div>
                </div>
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">أهدأ فترة متوقعة</div>
                  <div className="text-base font-extrabold text-emerald-300">{forecast.expectedLowPeriod.label} ({forecast.expectedLowPeriod.probability}%)</div>
                </div>
                <div className="rounded-lg bg-slate-900/55 p-2.5">
                  <div className="text-slate-400">دقة Test Holdout</div>
                  <div className="text-base font-extrabold text-cyan-300">
                    MAE {forecast.modelMetrics.mae}% · RMSE {forecast.modelMetrics.rmse}% · R² {forecast.modelMetrics.r2}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 6B: Model Selection, Chronological Split & Evaluation */}
          <div className="glass-panel print-card rounded-2xl p-5 flex flex-col gap-3">
            <h3 className="text-sm font-extrabold text-emerald-300 flex items-center gap-2">
              <Target className="w-4 h-4" />
              <span>06B. مقارنة النماذج ومقاييس التقييم ومصفوفة الارتباك (Train / Validation / Test)</span>
            </h3>
            {!evaluation.sufficientData ? (
              <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded-xl p-3">
                {evaluation.insufficientMessage || 'لا توجد بيانات كافية لبناء نموذج موثوق'}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs num-en text-center">
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">Split (T/V/Ts)</div>
                    <div className="font-bold text-white">{evaluation.splitSizes.train}/{evaluation.splitSizes.validation}/{evaluation.splitSizes.test}</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">MAE</div>
                    <div className="font-bold text-cyan-300">{evaluation.regressionMetrics.mae}%</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">RMSE</div>
                    <div className="font-bold text-sky-300">{evaluation.regressionMetrics.rmse}%</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">MAPE</div>
                    <div className="font-bold text-amber-300">{evaluation.regressionMetrics.mape}%</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">R²</div>
                    <div className="font-bold text-purple-300">{evaluation.regressionMetrics.r2}</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">Accuracy</div>
                    <div className="font-bold text-emerald-300">{evaluation.classificationMetrics.accuracy}%</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">F1-Score</div>
                    <div className="font-bold text-emerald-200">{evaluation.classificationMetrics.f1}%</div>
                  </div>
                  <div className="rounded-lg bg-slate-900/55 p-2">
                    <div className="text-slate-400">CM (TP/FP/FN/TN)</div>
                    <div className="font-bold text-slate-200">
                      {evaluation.classificationMetrics.confusionMatrix.tp}/{evaluation.classificationMetrics.confusionMatrix.fp}/{evaluation.classificationMetrics.confusionMatrix.fn}/{evaluation.classificationMetrics.confusionMatrix.tn}
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right num-en">
                    <thead className="text-slate-400 border-b border-sky-500/20">
                      <tr>
                        <th className="py-1.5 px-2 font-sans">النموذج</th>
                        <th className="py-1.5 px-2">Val RMSE</th>
                        <th className="py-1.5 px-2">Test MAE</th>
                        <th className="py-1.5 px-2">Test RMSE</th>
                        <th className="py-1.5 px-2">R²</th>
                        <th className="py-1.5 px-2">Accuracy</th>
                        <th className="py-1.5 px-2">F1</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {evaluation.models.map((m) => (
                        <tr key={m.id} className={m.selected ? 'bg-emerald-500/10' : ''}>
                          <td className="py-1.5 px-2 font-sans font-bold text-white">
                            {m.arabicName} {m.selected ? '★' : ''}
                          </td>
                          <td className="py-1.5 px-2 text-amber-300">{m.valRmse}%</td>
                          <td className="py-1.5 px-2 text-cyan-300">{m.mae}%</td>
                          <td className="py-1.5 px-2 text-sky-300">{m.rmse}%</td>
                          <td className="py-1.5 px-2 text-purple-300">{m.r2}</td>
                          <td className="py-1.5 px-2 text-emerald-300">{m.accuracy}%</td>
                          <td className="py-1.5 px-2 text-emerald-200">{m.f1}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Section 7: Final Findings, Recommendations & Decision */}
          <div className="glass-panel print-card rounded-2xl p-5 flex flex-col gap-3">
            <h3 className="text-sm font-extrabold text-emerald-300 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" />
              <span>07. الاستنتاج النهائي والتوصيات المعتمدة</span>
            </h3>
            <p className="text-sm font-bold text-white leading-relaxed">{insights.primaryFinding}</p>
            <div className="rounded-xl bg-cyan-500/10 border border-cyan-400/30 p-3.5 text-sm text-cyan-100">
              {insights.finalDecision}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 mt-1">
              {insights.recommendations.map((r, idx) => (
                <div key={idx} className="flex items-start gap-2 text-xs text-slate-200 bg-slate-900/55 rounded-xl p-3">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{r.text}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Section 8 & 9: Limitations & Future Work */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="glass-panel print-card rounded-2xl p-5">
              <h3 className="text-sm font-extrabold text-amber-300 mb-2">08. حدود الدراسة (Model Limitations)</h3>
              <ul className="text-xs text-slate-200 list-disc pr-5 space-y-1.5 leading-relaxed">
                <li>تتحسن دقة التنبؤ الزمني كلما زادت مدة القياسات الحقيقية المسجلة عبر عدة أيام متواصلة.</li>
                <li>يعتمد القياس المباشر لروابط الشبكة على استجابة الخادم المستهدف وتوفر الاتصال بالإنترنت.</li>
                <li>الاضطرابات المفاجئة من مزود الخدمة تُصنف كشذوذ لحظي وليست سلوكاً دورياً ثابتاً.</li>
              </ul>
            </div>
            <div className="glass-panel print-card rounded-2xl p-5">
              <h3 className="text-sm font-extrabold text-cyan-300 mb-2">09. التطوير المستقبلي (Future Work)</h3>
              <ul className="text-xs text-slate-200 list-disc pr-5 space-y-1.5 leading-relaxed">
                <li>توسيع دعم بروتوكولات SNMP و NetFlow لجمع مؤشرات المنافذ الداخلية على مستوى الموجهات.</li>
                <li>دمج نماذج التنبؤ العميق LSTM عند توفر سلاسل زمنية طويلة تمتد لشهور.</li>
                <li>إرسال تقارير أسبوعية وتنبيهات تلقائية فورية عند تجاوز عتبة SLA الحرجة.</li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
