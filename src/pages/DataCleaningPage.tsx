import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CopyX,
  Eraser,
  FileCheck2,
  Filter,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/client';
import type { DataQualityReport, QualitySnapshot } from '../types/network';
import { safeIsoDateTime } from '../utils/date';

interface DataCleaningPageProps {
  onDataChanged: () => void;
  onOpenEDA?: () => void;
}

export const DataCleaningPage: React.FC<DataCleaningPageProps> = ({ onDataChanged, onOpenEDA }) => {
  const [report, setReport] = useState<DataQualityReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    before: QualitySnapshot;
    after: QualitySnapshot;
    summaryText: string;
    changes: {
      imputed: number;
      duplicatesRemoved: number;
      outliersHandled: number;
      typesNormalized: number;
      invalidCorrected: number;
      markedCleaned: number;
    };
  } | null>(null);

  const loadInspection = async () => {
    try {
      setErrorMsg(null);
      const res = await api.inspectDataQuality();
      setReport(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر فحص جودة البيانات.');
    }
  };

  useEffect(() => {
    loadInspection();
  }, []);

  const runAction = async (
    operation:
      | 'impute_missing'
      | 'remove_duplicates'
      | 'handle_outliers'
      | 'normalize_types'
      | 'correct_invalid'
      | 'validate_dataset'
      | 'mark_cleaned'
      | 'clean_all'
  ) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.executeCleaning(operation);
      setReport(res.report);
      setLastResult({
        before: res.before,
        after: res.after,
        summaryText: res.summaryText,
        changes: res.changes,
      });
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تنفيذ عملية التنظيف.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-amber-300">
            <Eraser className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">تنظيف وتجهيز البيانات</h1>
            <p className="text-xs text-slate-300">
              Data Cleaning &amp; Preprocessing • فحص الجودة، معالجة القيم الناقصة، إزالة التكرار، ومعالجة القيم المتطرفة
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {report && (
            <span
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 ${
                report.datasetValidated
                  ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                  : 'bg-amber-500/20 border-amber-400/50 text-amber-200'
              }`}
            >
              {report.datasetValidated ? <ShieldCheck className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
              <span>{report.datasetValidated ? 'Dataset نظيف ومعتمد للتحليل' : 'يحتاج مراجعة وتنظيف'}</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => runAction('clean_all')}
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-4 h-4" />
            <span>تنظيف البيانات بالكامل</span>
          </button>
          {onOpenEDA && (
            <button
              type="button"
              onClick={onOpenEDA}
              className="px-3.5 py-2 rounded-xl bg-sky-500/25 border border-sky-400/50 text-sky-100 text-xs font-bold cursor-pointer hover:bg-sky-500/40"
            >
              التالي: التحليل الاستكشافي ←
            </button>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-2.5 text-xs font-bold text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Diagnostic Cards */}
      {report && (
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">عدد الصفوف</span>
            <div className="text-2xl font-extrabold text-white num-en mt-1">{report.totalRows}</div>
          </div>
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">القيم الناقصة</span>
            <div className="text-2xl font-extrabold text-amber-300 num-en mt-1">
              {report.missingValues.total}
            </div>
          </div>
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">التكرارات</span>
            <div className="text-2xl font-extrabold text-rose-300 num-en mt-1">
              {report.duplicateCount}
            </div>
          </div>
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">القيم المتطرفة (IQR)</span>
            <div className="text-2xl font-extrabold text-purple-300 num-en mt-1">
              {report.outlierCount}
            </div>
          </div>
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">القيم المستحيلة</span>
            <div className="text-2xl font-extrabold text-orange-300 num-en mt-1">
              {report.impossibleValueCount}
            </div>
          </div>
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">أخطاء أنواع البيانات</span>
            <div className="text-2xl font-extrabold text-sky-300 num-en mt-1">
              {report.invalidTypeCount}
            </div>
          </div>
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">الفترة الزمنية</span>
            <div className="text-lg font-extrabold text-cyan-300 num-en mt-1">
              {report.timeRange.durationHours} ساعة
            </div>
          </div>
          <div className="glass-panel rounded-xl p-3.5">
            <span className="text-[11px] text-slate-400">القياسات النظيفة</span>
            <div className="text-2xl font-extrabold text-emerald-300 num-en mt-1">
              {report.cleanedRows}
            </div>
          </div>
        </div>
      )}

      {/* Action Buttons */}
      <div className="glass-panel rounded-2xl p-4">
        <h2 className="text-sm font-bold text-white mb-3">عمليات التجهيز والمعالجة الفردية</h2>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => runAction('impute_missing')}
            className="px-4 py-2 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-100 text-xs font-bold flex items-center gap-1.5 hover:bg-amber-500/30 cursor-pointer"
          >
            <Filter className="w-4 h-4" />
            <span>معالجة القيم الناقصة</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runAction('remove_duplicates')}
            className="px-4 py-2 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-100 text-xs font-bold flex items-center gap-1.5 hover:bg-rose-500/30 cursor-pointer"
          >
            <CopyX className="w-4 h-4" />
            <span>إزالة التكرار</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runAction('handle_outliers')}
            className="px-4 py-2 rounded-xl bg-purple-500/20 border border-purple-400/40 text-purple-100 text-xs font-bold flex items-center gap-1.5 hover:bg-purple-500/30 cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>فحص القيم المتطرفة</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runAction('normalize_types')}
            className="px-4 py-2 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-100 text-xs font-bold flex items-center gap-1.5 hover:bg-sky-500/30 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>تحويل أنواع البيانات</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runAction('correct_invalid')}
            className="px-4 py-2 rounded-xl bg-orange-500/20 border border-orange-400/40 text-orange-100 text-xs font-bold flex items-center gap-1.5 hover:bg-orange-500/30 cursor-pointer"
          >
            <AlertTriangle className="w-4 h-4" />
            <span>تصحيح القيم المستحيلة والخطأ</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runAction('validate_dataset')}
            className="px-4 py-2 rounded-xl bg-teal-500/20 border border-teal-400/40 text-teal-100 text-xs font-bold flex items-center gap-1.5 hover:bg-teal-500/30 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>التحقق من صحة Dataset</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runAction('mark_cleaned')}
            className="px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-100 text-xs font-bold flex items-center gap-1.5 hover:bg-emerald-500/30 cursor-pointer"
          >
            <FileCheck2 className="w-4 h-4" />
            <span>حفظ Dataset النظيف</span>
          </button>
        </div>
      </div>

      {/* Before vs After Comparison Report */}
      {lastResult && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-400/40 p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-emerald-200 font-bold text-sm">
            <CheckCircle2 className="w-5 h-5" />
            <span>{lastResult.summaryText}</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs num-en text-slate-200">
            <div>تعويض قيم ناقصة: {lastResult.changes.imputed}</div>
            <div>تكرارات محذوفة: {lastResult.changes.duplicatesRemoved}</div>
            <div>قيم متطرفة مهذبة: {lastResult.changes.outliersHandled}</div>
            <div>توحيد أنواع: {lastResult.changes.typesNormalized}</div>
            <div>قيم مستحيلة مصححة: {lastResult.changes.invalidCorrected}</div>
            <div>سجلات معتمدة: {lastResult.changes.markedCleaned}</div>
          </div>

          <div className="overflow-x-auto bg-slate-950/60 rounded-xl border border-emerald-400/20 p-3">
            <h3 className="text-xs font-extrabold text-cyan-200 mb-2">
              تقرير المقارنة: قبل التنظيف vs بعد التنظيف
            </h3>
            <table className="w-full text-xs text-right num-en">
              <thead className="text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5 px-2">المعيار</th>
                  <th className="py-1.5 px-2 text-amber-300">قبل التنظيف (Before)</th>
                  <th className="py-1.5 px-2 text-emerald-300">بعد التنظيف (After)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                <tr>
                  <td className="py-1.5 px-2 text-slate-200 font-sans">إجمالي الصفوف</td>
                  <td className="py-1.5 px-2">{lastResult.before.totalRows}</td>
                  <td className="py-1.5 px-2 text-emerald-300 font-bold">{lastResult.after.totalRows}</td>
                </tr>
                <tr>
                  <td className="py-1.5 px-2 text-slate-200 font-sans">الصفوف النظيفة المعتمدة</td>
                  <td className="py-1.5 px-2">{lastResult.before.cleanedRows}</td>
                  <td className="py-1.5 px-2 text-emerald-300 font-bold">{lastResult.after.cleanedRows}</td>
                </tr>
                <tr>
                  <td className="py-1.5 px-2 text-slate-200 font-sans">القيم الناقصة (Missing)</td>
                  <td className="py-1.5 px-2 text-amber-300">{lastResult.before.missingTotal}</td>
                  <td className="py-1.5 px-2 text-emerald-300 font-bold">{lastResult.after.missingTotal}</td>
                </tr>
                <tr>
                  <td className="py-1.5 px-2 text-slate-200 font-sans">التكرارات (Duplicates)</td>
                  <td className="py-1.5 px-2 text-rose-300">{lastResult.before.duplicateCount}</td>
                  <td className="py-1.5 px-2 text-emerald-300 font-bold">{lastResult.after.duplicateCount}</td>
                </tr>
                <tr>
                  <td className="py-1.5 px-2 text-slate-200 font-sans">القيم المتطرفة (Outliers)</td>
                  <td className="py-1.5 px-2 text-purple-300">{lastResult.before.outlierCount}</td>
                  <td className="py-1.5 px-2 text-emerald-300 font-bold">{lastResult.after.outlierCount}</td>
                </tr>
                <tr>
                  <td className="py-1.5 px-2 text-slate-200 font-sans">القيم المستحيلة والخطأ</td>
                  <td className="py-1.5 px-2 text-orange-300">{lastResult.before.impossibleCount}</td>
                  <td className="py-1.5 px-2 text-emerald-300 font-bold">{lastResult.after.impossibleCount}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detailed Schema & Missing Breakdown + Audit Log */}
      {report && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="glass-panel rounded-2xl p-4">
            <h3 className="text-sm font-bold text-white mb-3">فحص الأعمدة وأنواع البيانات</h3>
            <table className="w-full text-xs text-right">
              <thead className="text-slate-400 border-b border-sky-500/20">
                <tr>
                  <th className="py-2">الحقل</th>
                  <th className="py-2">النوع</th>
                  <th className="py-2">القيم الناقصة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                <tr>
                  <td className="py-2 num-en text-cyan-300">timestamp</td>
                  <td className="py-2 num-en">ISO-8601 DateTime</td>
                  <td className="py-2 num-en">{report.invalidTypeCount}</td>
                </tr>
                <tr>
                  <td className="py-2 num-en text-cyan-300">download_speed</td>
                  <td className="py-2 num-en">REAL (Mbps)</td>
                  <td className="py-2 num-en">{report.missingValues.download_speed}</td>
                </tr>
                <tr>
                  <td className="py-2 num-en text-cyan-300">upload_speed</td>
                  <td className="py-2 num-en">REAL (Mbps)</td>
                  <td className="py-2 num-en">{report.missingValues.upload_speed}</td>
                </tr>
                <tr>
                  <td className="py-2 num-en text-cyan-300">ping</td>
                  <td className="py-2 num-en">REAL (ms)</td>
                  <td className="py-2 num-en">{report.missingValues.ping}</td>
                </tr>
                <tr>
                  <td className="py-2 num-en text-cyan-300">latency</td>
                  <td className="py-2 num-en">REAL (ms)</td>
                  <td className="py-2 num-en">{report.missingValues.latency}</td>
                </tr>
                <tr>
                  <td className="py-2 num-en text-cyan-300">jitter</td>
                  <td className="py-2 num-en">REAL (ms)</td>
                  <td className="py-2 num-en">{report.missingValues.jitter}</td>
                </tr>
                <tr>
                  <td className="py-2 num-en text-cyan-300">packet_loss</td>
                  <td className="py-2 num-en">REAL (%)</td>
                  <td className="py-2 num-en">{report.missingValues.packet_loss}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="glass-panel rounded-2xl p-4">
            <h3 className="text-sm font-bold text-white mb-3">سجل عمليات التنظيف المنفذة</h3>
            {report.logs.length === 0 ? (
              <div className="text-xs text-slate-400 py-6 text-center">
                لم يتم تنفيذ عمليات تنظيف يدوية بعد.
              </div>
            ) : (
              <div className="flex flex-col gap-2 max-h-60 overflow-y-auto">
                {report.logs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl bg-slate-900/60 border border-sky-500/20 px-3 py-2 text-xs flex flex-col gap-0.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-cyan-300">{log.action}</span>
                      <span className="num-en text-slate-400">
                        {safeIsoDateTime(log.timestamp)}
                      </span>
                    </div>
                    <span className="text-slate-200">{log.details}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
