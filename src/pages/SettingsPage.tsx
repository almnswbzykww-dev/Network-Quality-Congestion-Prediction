import React, { useEffect, useRef, useState } from 'react';
import { Database, Download, RotateCcw, Save, Settings as SettingsIcon, Trash2, Upload } from 'lucide-react';
import { api } from '../api/client';
import type { AppSettings } from '../types/network';

interface SettingsPageProps {
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
  onDataChanged: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  onSettingsUpdated,
  onDataChanged,
}) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dbPath, setDbPath] = useState<string>('data/network_monitor.db');
  const restoreInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    api
      .getHealth()
      .then((h) => {
        if (h.dbPath) setDbPath(h.dbPath);
      })
      .catch(() => {});
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const updated = await api.saveSettings(form);
      onSettingsUpdated(updated);
      setFeedback('تم حفظ الإعدادات وتطبيقها بنجاح في قاعدة البيانات SQLite.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.');
    } finally {
      setSaving(false);
    }
  };

  const handleBackup = async () => {
    setErrorMsg(null);
    try {
      const data = await api.downloadBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `smart_network_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback('تم تحميل ملف النسخة الاحتياطية بنجاح.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إنشاء النسخة الاحتياطية.');
    }
  };

  const handleRestore = async (file: File | undefined) => {
    if (!file) return;
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;
      const res = await api.restoreBackup(parsed);
      setFeedback(res.message);
      const fresh = await api.getSettings();
      onSettingsUpdated(fresh);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشلت استعادة النسخة الاحتياطية.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetDB = async () => {
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const res = await api.deleteMeasurements('all');
      setFeedback(res.message);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تفريغ القياسات.');
    } finally {
      setSaving(false);
    }
  };

  const handleReanalyzeModels = async () => {
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const res = await api.reanalyzeAll();
      setFeedback(res.message);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إعادة حساب النماذج.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetEntireProgram = async () => {
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const res = await api.resetAllProgramData();
      setConfirmClearAll(false);
      setFeedback(res.message);
      const fresh = await api.getSettings();
      onSettingsUpdated(fresh);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر مسح بيانات البرنامج.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-4 w-full" dir="rtl">
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
            <SettingsIcon className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">الإعدادات (Settings)</h1>
            <p className="text-xs text-slate-300">
              ضبط حدود جودة الشبكة، معاملات Isolation Forest و Forecast، النسخ الاحتياطي، والمظهر
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</span>
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 px-4 py-2.5 text-xs font-bold text-emerald-200">
          {feedback}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-2.5 text-xs font-bold text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Collection & Network Thresholds */}
        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <h2 className="text-sm font-bold text-cyan-300">إعدادات الجمع وحدود جودة الشبكة</h2>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-slate-300">فترة القياس (دقائق)</span>
              <select
                value={form.collection_interval_min}
                onChange={(e) => setForm({ ...form, collection_interval_min: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              >
                {[1, 5, 10, 15, 30, 60].map((v) => (
                  <option key={v} value={v}>
                    {v} دقيقة
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">حد Ping التحذيري (ms)</span>
              <input
                type="number"
                value={form.ping_warning}
                onChange={(e) => setForm({ ...form, ping_warning: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">حد Ping الحرج (ms)</span>
              <input
                type="number"
                value={form.ping_critical}
                onChange={(e) => setForm({ ...form, ping_critical: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">الحد الأدنى لـ Download (Mbps)</span>
              <input
                type="number"
                value={form.download_min}
                onChange={(e) => setForm({ ...form, download_min: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">الحد الأدنى لـ Upload (Mbps)</span>
              <input
                type="number"
                value={form.upload_min}
                onChange={(e) => setForm({ ...form, upload_min: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">أقصى Packet Loss مسموح (%)</span>
              <input
                type="number"
                step="0.1"
                value={form.packet_loss_max}
                onChange={(e) => setForm({ ...form, packet_loss_max: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>
          </div>
        </div>

        {/* ML & Forecast Settings */}
        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <h2 className="text-sm font-bold text-cyan-300">إعدادات Isolation Forest والتنبؤ والمظهر</h2>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="flex flex-col gap-1">
              <span className="text-slate-300">IF Contamination (نسبة الشذوذ)</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max="0.4"
                value={form.if_contamination}
                onChange={(e) => setForm({ ...form, if_contamination: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">IF Number of Trees</span>
              <input
                type="number"
                step="10"
                min="20"
                max="200"
                value={form.if_trees}
                onChange={(e) => setForm({ ...form, if_trees: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">أفق التنبؤ (ساعات)</span>
              <input
                type="number"
                min="4"
                max="48"
                value={form.forecast_horizon_hours}
                onChange={(e) => setForm({ ...form, forecast_horizon_hours: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">عتبة التنبيه بالاختناق (%)</span>
              <input
                type="number"
                min="20"
                max="95"
                value={form.congestion_threshold}
                onChange={(e) => setForm({ ...form, congestion_threshold: Number(e.target.value) })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white num-en"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">المظهر (Theme)</span>
              <select
                value={form.theme}
                onChange={(e) => setForm({ ...form, theme: e.target.value as 'dark' | 'light' })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white"
              >
                <option value="dark">الوضع الداكن الزجاجي (Dark)</option>
                <option value="light">الوضع الفاتح (Light)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-slate-300">لغة المصطلحات (Language)</span>
              <select
                value={form.language}
                onChange={(e) => setForm({ ...form, language: e.target.value as 'ar' | 'ar-en' })}
                className="bg-slate-900 border border-sky-400/30 rounded-xl px-3 py-2 text-white"
              >
                <option value="ar">العربية + مصطلحات تقنية</option>
                <option value="ar-en">ثنائي اللغة (AR / EN)</option>
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* Database Backup & Restore */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Database className="w-5 h-5 text-cyan-300" />
          <div>
            <h2 className="text-sm font-bold text-white">إدارة قاعدة البيانات والنسخ الاحتياطي (Backup &amp; Restore)</h2>
            <p className="text-xs text-slate-400">
              ملف قاعدة البيانات المحلي: <span className="num-en text-cyan-300">{dbPath}</span> (SQLite WAL)
            </p>
          </div>
        </div>

        <input
          ref={restoreInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => handleRestore(e.target.files?.[0])}
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleBackup}
            className="px-4 py-2 rounded-xl bg-sky-500/20 border border-sky-400/40 text-sky-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>تنزيل Backup</span>
          </button>

          <button
            type="button"
            onClick={() => restoreInputRef.current?.click()}
            className="px-4 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>استعادة Restore</span>
          </button>

          <button
            type="button"
            onClick={handleReanalyzeModels}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-purple-500/20 border border-purple-400/40 text-purple-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
            <span>إعادة حساب النماذج</span>
          </button>

          <button
            type="button"
            onClick={handleResetDB}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
            <span>تفريغ القياسات فقط</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmClearAll(true)}
            disabled={saving}
            className="px-4 py-2 rounded-xl bg-rose-600/30 border border-rose-400/60 hover:bg-rose-600/45 text-rose-100 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-4 h-4" />
            <span>مسح جميع البيانات والبدء من جديد</span>
          </button>
        </div>
      </div>

      {confirmClearAll && (
        <div className="glass-panel rounded-2xl p-4 border-2 border-rose-400/65 bg-rose-950/35 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-bold text-rose-100 leading-relaxed">
            تحذير: سيتم حذف جميع البيانات المدخلة والمستوردة نهائيًا (القياسات، سجلات التنظيف، الشبكات، الأجهزة، التنبيهات، والحوادث) وإعادة تصفير قاعدة البيانات للبدء من الصفر، مع الإبقاء على إعدادات النظام وكود البرنامج والمكتبات دون تغيير. هل تريد المتابعة؟
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetEntireProgram}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'جاري المسح...' : 'نعم، مسح جميع البيانات والبدء من جديد'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearAll(false)}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </form>
  );
};
