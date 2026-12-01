import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Award, CheckCircle2, Cpu, GitBranch, Target } from 'lucide-react';
import { api } from '../api/client';
import type { ModelEvaluationReport } from '../types/network';
import { InteractiveSeriesChart } from '../components/InteractiveCharts';
import { safeIsoDateTime } from '../utils/date';

interface ModelEvaluationPageProps {
  onOpenResults?: () => void;
}

export const ModelEvaluationPage: React.FC<ModelEvaluationPageProps> = ({ onOpenResults }) => {
  const [evaluation, setEvaluation] = useState<ModelEvaluationReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadEvaluation = () => {
    setErrorMsg(null);
    api
      .getModelEvaluation()
      .then(setEvaluation)
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'تعذر حساب تقييم ومقارنة النماذج.');
      });
  };

  useEffect(() => {
    loadEvaluation();
  }, []);

  if (errorMsg) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center flex flex-col items-center gap-3 text-sm text-rose-200" dir="rtl">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={loadEvaluation}
          className="px-4 py-2 rounded-xl bg-cyan-500/25 border border-cyan-400/50 text-white text-xs font-bold cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!evaluation) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-300" dir="rtl">
        جاري حساب مصفوفة مقارنة النماذج ومقاييس التقييم الزمني...
      </div>
    );
  }

  const cm = evaluation.classificationMetrics.confusionMatrix;

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
            <Target className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">تقييم ومقارنة النماذج (Model Selection &amp; Evaluation)</h1>
            <p className="text-xs text-slate-300">
              تقسيم زمني صارم (Train 60% / Validation 20% / Test 20%) بدون تسريب بيانات + اختيار النموذج الأفضل موضوعيًا
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {evaluation.sufficientData && (
            <div className="px-3.5 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 text-xs font-extrabold flex items-center gap-2">
              <Award className="w-4 h-4" />
              <span>النموذج الفائز: {evaluation.winningModelName}</span>
            </div>
          )}
          {onOpenResults && (
            <button
              type="button"
              onClick={onOpenResults}
              className="px-3.5 py-2 rounded-xl bg-amber-500/20 border border-amber-400/45 text-amber-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span>النتائج والتوصيات</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {!evaluation.sufficientData ? (
        <div className="glass-panel rounded-2xl p-6 border-amber-400/45 bg-amber-500/10 flex flex-col gap-2 text-amber-100">
          <div className="flex items-center gap-2 text-base font-extrabold">
            <AlertTriangle className="w-5 h-5 text-amber-300" />
            <span>{evaluation.insufficientMessage || 'لا توجد بيانات كافية لبناء نموذج موثوق'}</span>
          </div>
          <p className="text-xs text-slate-300">
            عدد القياسات النظيفة المتوفرة حاليًا: <span className="num-en font-bold text-white">{evaluation.totalCleanRows}</span> (الحد الأدنى الأكاديمي للتدريب والتحقق والاختبار هو 20 سجلًا نظيفًا).
          </p>
        </div>
      ) : (
        <>
          {/* Chronological Split Cards */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="glass-panel rounded-xl p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <GitBranch className="w-3.5 h-3.5 text-cyan-400" />
                <span>مجموعة التدريب (Train 60%)</span>
              </div>
              <div className="text-2xl font-extrabold text-cyan-300 num-en mt-1">{evaluation.splitSizes.train} عينة</div>
            </div>
            <div className="glass-panel rounded-xl p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <GitBranch className="w-3.5 h-3.5 text-amber-400" />
                <span>مجموعة التحقق (Validation 20%)</span>
              </div>
              <div className="text-2xl font-extrabold text-amber-300 num-en mt-1">{evaluation.splitSizes.validation} عينة</div>
            </div>
            <div className="glass-panel rounded-xl p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <GitBranch className="w-3.5 h-3.5 text-emerald-400" />
                <span>مجموعة الاختبار النهائية (Test 20%)</span>
              </div>
              <div className="text-2xl font-extrabold text-emerald-300 num-en mt-1">{evaluation.splitSizes.test} عينة</div>
            </div>
            <div className="glass-panel rounded-xl p-3.5">
              <span className="text-[11px] text-slate-400">إجمالي Clean Dataset</span>
              <div className="text-2xl font-extrabold text-white num-en mt-1">{evaluation.totalCleanRows} سجل</div>
            </div>
          </div>

          <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 px-4 py-2.5 text-xs text-sky-100">
            {evaluation.explanation}
          </div>

          {/* Holdout Test Regression + Classification Metrics + Confusion Matrix */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-4 glass-panel rounded-2xl p-4 flex flex-col gap-3">
              <h2 className="text-sm font-extrabold text-white">مقاييس الانحدار على Test Set</h2>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">MAE</div>
                  <div className="text-xl font-extrabold text-cyan-300 num-en mt-0.5">{evaluation.regressionMetrics.mae}%</div>
                </div>
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">RMSE</div>
                  <div className="text-xl font-extrabold text-sky-300 num-en mt-0.5">{evaluation.regressionMetrics.rmse}%</div>
                </div>
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">MAPE</div>
                  <div className="text-xl font-extrabold text-amber-300 num-en mt-0.5">{evaluation.regressionMetrics.mape}%</div>
                </div>
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">R² Score</div>
                  <div className="text-xl font-extrabold text-emerald-300 num-en mt-0.5">{evaluation.regressionMetrics.r2}</div>
                </div>
              </div>
            </div>

            <div className="xl:col-span-4 glass-panel rounded-2xl p-4 flex flex-col gap-3">
              <h2 className="text-sm font-extrabold text-white">مقاييس التصنيف على Test Set (حد الاختناق ≥ {cm.threshold}%)</h2>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">Accuracy</div>
                  <div className="text-xl font-extrabold text-emerald-300 num-en mt-0.5">{evaluation.classificationMetrics.accuracy}%</div>
                </div>
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">Precision</div>
                  <div className="text-xl font-extrabold text-cyan-300 num-en mt-0.5">{evaluation.classificationMetrics.precision}%</div>
                </div>
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">Recall</div>
                  <div className="text-xl font-extrabold text-purple-300 num-en mt-0.5">{evaluation.classificationMetrics.recall}%</div>
                </div>
                <div className="rounded-xl bg-slate-900/70 p-3 border border-slate-800">
                  <div className="text-slate-400">F1-Score</div>
                  <div className="text-xl font-extrabold text-amber-300 num-en mt-0.5">{evaluation.classificationMetrics.f1}%</div>
                </div>
              </div>
            </div>

            {/* 2x2 Confusion Matrix */}
            <div className="xl:col-span-4 glass-panel rounded-2xl p-4 flex flex-col gap-3">
              <h2 className="text-sm font-extrabold text-white">مصفوفة الارتباك (Confusion Matrix 2×2)</h2>
              <div className="grid grid-cols-2 gap-2.5 text-center num-en flex-1">
                <div className="rounded-xl bg-emerald-500/20 border border-emerald-400/40 p-3 flex flex-col justify-center">
                  <span className="text-[11px] text-emerald-200">True Positive (TP)</span>
                  <span className="text-2xl font-extrabold text-white">{cm.tp}</span>
                </div>
                <div className="rounded-xl bg-amber-500/20 border border-amber-400/40 p-3 flex flex-col justify-center">
                  <span className="text-[11px] text-amber-200">False Positive (FP)</span>
                  <span className="text-2xl font-extrabold text-white">{cm.fp}</span>
                </div>
                <div className="rounded-xl bg-rose-500/20 border border-rose-400/40 p-3 flex flex-col justify-center">
                  <span className="text-[11px] text-rose-200">False Negative (FN)</span>
                  <span className="text-2xl font-extrabold text-white">{cm.fn}</span>
                </div>
                <div className="rounded-xl bg-cyan-500/20 border border-cyan-400/40 p-3 flex flex-col justify-center">
                  <span className="text-[11px] text-cyan-200">True Negative (TN)</span>
                  <span className="text-2xl font-extrabold text-white">{cm.tn}</span>
                </div>
              </div>
            </div>
          </div>

          {/* 4-Model Benchmark Table */}
          <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
            <h2 className="text-base font-extrabold text-white mb-3">مقارنة النماذج المرشحة (4 نماذج على Train / Validation / Test)</h2>
            <table className="w-full text-xs text-right num-en">
              <thead className="text-slate-400 border-b border-sky-500/20">
                <tr>
                  <th className="py-2 px-2 font-sans">النموذج</th>
                  <th className="py-2 px-2">Val MAE</th>
                  <th className="py-2 px-2">Val RMSE</th>
                  <th className="py-2 px-2">Test MAE</th>
                  <th className="py-2 px-2">Test RMSE</th>
                  <th className="py-2 px-2">Test MAPE</th>
                  <th className="py-2 px-2">R²</th>
                  <th className="py-2 px-2">Accuracy</th>
                  <th className="py-2 px-2">F1</th>
                  <th className="py-2 px-2 font-sans">الاختيار</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {evaluation.models.map((m) => (
                  <tr key={m.id} className={m.selected ? 'bg-emerald-500/10' : 'hover:bg-sky-500/5'}>
                    <td className="py-2.5 px-2 font-sans">
                      <div className="font-bold text-white">{m.arabicName}</div>
                      <div className="text-[11px] text-slate-400 num-en">{m.name}</div>
                    </td>
                    <td className="py-2.5 px-2 text-amber-300">{m.valMae}%</td>
                    <td className="py-2.5 px-2 text-amber-200 font-bold">{m.valRmse}%</td>
                    <td className="py-2.5 px-2 text-cyan-300">{m.mae}%</td>
                    <td className="py-2.5 px-2 text-sky-300 font-bold">{m.rmse}%</td>
                    <td className="py-2.5 px-2 text-slate-300">{m.mape}%</td>
                    <td className="py-2.5 px-2 text-purple-300">{m.r2}</td>
                    <td className="py-2.5 px-2 text-emerald-300">{m.accuracy}%</td>
                    <td className="py-2.5 px-2 text-emerald-200 font-bold">{m.f1}%</td>
                    <td className="py-2.5 px-2 font-sans">
                      {m.selected ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/25 border border-emerald-400/50 text-emerald-200 text-[11px] font-bold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>فائز</span>
                        </span>
                      ) : (
                        <span className="text-slate-400 text-[11px]">مرشح</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Actual vs Predicted Chart + Feature Importance */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-7">
              <InteractiveSeriesChart
                title="الفعلي مقابل المتنبأ به (Actual vs Predicted — Validation &amp; Test)"
                subtitle="مقارنة القيم الحقيقية مع تنبؤات النموذج الفائز خارج عينة التدريب"
                data={evaluation.actualVsPredictedTest.map((p) => ({
                  label: p.label,
                  subLabel: `${p.split === 'test' ? 'Test Holdout' : 'Validation'} • ${safeIsoDateTime(p.timestamp, 16)}`,
                  actual: p.actualCongestion,
                  predicted: p.forecastCongestion,
                }))}
                series={[
                  { key: 'actual', label: 'الفعلي (Actual)', color: '#22d3ee', unit: '%' },
                  { key: 'predicted', label: 'المتنبأ (Predicted)', color: '#f59e0b', unit: '%' },
                ]}
                mode="line"
                height={300}
              />
            </div>

            <div className="xl:col-span-5 glass-panel rounded-2xl p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-purple-300 text-sm font-extrabold">
                <Cpu className="w-5 h-5" />
                <span>أهمية الخصائص السببية (Feature Importance)</span>
              </div>
              <div className="flex flex-col gap-2 max-h-72 overflow-y-auto pr-1">
                {evaluation.features.map((f) => (
                  <div key={f.name} className="text-xs">
                    <div className="flex justify-between mb-1">
                      <span className="text-slate-200 font-bold">{f.label}</span>
                      <span className="num-en text-cyan-300">{f.importanceWeight}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400"
                        style={{ width: `${Math.min(100, Math.max(4, f.importanceWeight * 3.5))}%` }}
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
