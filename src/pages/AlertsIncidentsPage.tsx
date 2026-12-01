import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Plus,
  Search,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { api } from '../api/client';
import type { AlertRecord, IncidentRecord } from '../types/network';
import { safeIsoDateTime } from '../utils/date';

export const AlertsIncidentsPage: React.FC = () => {
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [alertFilter, setAlertFilter] = useState<'all' | 'critical' | 'warning'>('all');
  const [incidentFilter, setIncidentFilter] = useState<'all' | 'مفتوحة' | 'قيد المعالجة' | 'تم الحل'>('all');
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [cause, setCause] = useState('');
  const [severity, setSeverity] = useState<IncidentRecord['severity']>('مرتفع');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    try {
      setErrorMsg(null);
      const res = await api.getAlertsAndIncidents();
      setAlerts(res.alerts);
      setIncidents(res.incidents);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل سجل التنبيهات والحوادث.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (alertFilter !== 'all' && a.severity !== alertFilter) return false;
      if (q && !a.message.toLowerCase().includes(q) && !a.alert_type.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [alerts, alertFilter, search]);

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => incidentFilter === 'all' || inc.status === incidentFilter);
  }, [incidents, incidentFilter]);

  const criticalCount = alerts.filter((a) => a.severity === 'critical').length;
  const warningCount = alerts.filter((a) => a.severity === 'warning').length;
  const openIncidents = incidents.filter((i) => i.status !== 'تم الحل').length;

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    try {
      setErrorMsg(null);
      await api.createIncident({
        title: title.trim(),
        cause: cause.trim(),
        severity,
        network_name: 'الشبكة العامة الرئيسية',
        device_name: 'Gateway',
      });
      setTitle('');
      setCause('');
      setFeedback('تم تسجيل الحادثة في سجل المتابعة بنجاح.');
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل الحادثة.');
    }
  };

  const handleEscalateAlert = async (a: AlertRecord) => {
    try {
      setErrorMsg(null);
      await api.createIncident({
        title: `${a.alert_type} (${a.metric_value})`,
        cause: a.message,
        severity: a.severity === 'critical' ? 'حرج' : 'متوسط',
        network_name: 'الشبكة العامة الرئيسية',
        device_name: 'Network Monitor',
      });
      setFeedback(`تم تصعيد التنبيه "${a.alert_type}" إلى حادثة مفتوحة للمتابعة.`);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تصعيد التنبيه.');
    }
  };

  const handleStatusUpdate = async (id: number, status: 'قيد المعالجة' | 'تم الحل') => {
    try {
      setErrorMsg(null);
      await api.updateIncident(id, {
        status,
        resolution:
          status === 'تم الحل'
            ? 'تمت معالجة السبب الجذري وتأكيد استقرار جودة الشبكة.'
            : 'جاري فحص المسار وتخفيف الحمل على الشبكة.',
      });
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحديث حالة الحادثة.');
    }
  };

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center text-rose-300">
            <Bell className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">مركز التنبيهات وإدارة الحوادث</h1>
            <p className="text-xs text-slate-300">
              رصد منظم لتجاوز الحدود الحرجة والشذوذ مع تصعيد مباشر وإدارة متكاملة لدورة حل الحوادث
            </p>
          </div>
        </div>
      </div>

      {/* 4 Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="glass-panel rounded-2xl p-4">
          <span className="text-xs text-slate-300">إجمالي التنبيهات المرصودة</span>
          <div className="text-2xl font-extrabold text-white num-en mt-1">{alerts.length}</div>
        </div>
        <div className="kpi-red rounded-2xl p-4">
          <span className="text-xs text-rose-100 flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4" /> تنبيهات حرجة
          </span>
          <div className="text-2xl font-extrabold text-white num-en mt-1">{criticalCount}</div>
        </div>
        <div className="kpi-amber rounded-2xl p-4">
          <span className="text-xs text-amber-100 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> تحذيرات أداء
          </span>
          <div className="text-2xl font-extrabold text-white num-en mt-1">{warningCount}</div>
        </div>
        <div className="kpi-blue rounded-2xl p-4">
          <span className="text-xs text-sky-100 flex items-center gap-1.5">
            <Wrench className="w-4 h-4" /> حوادث مفتوحة للمتابعة
          </span>
          <div className="text-2xl font-extrabold text-white num-en mt-1">{openIncidents}</div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-2.5 text-xs font-bold text-rose-200">
          {errorMsg}
        </div>
      )}

      {feedback && (
        <div className="rounded-xl bg-cyan-500/15 border border-cyan-400/40 px-4 py-2.5 text-xs font-bold text-cyan-100">
          {feedback}
        </div>
      )}

      {/* Structured 2-Column Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: Organized Alerts Feed */}
        <div className="xl:col-span-6 glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-white">سجل التنبيهات الذكية</h2>
            <div className="flex items-center gap-1 bg-slate-900/70 p-1 rounded-xl border border-sky-500/20 text-xs">
              {(['all', 'critical', 'warning'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setAlertFilter(f)}
                  className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                    alertFilter === f ? 'bg-cyan-500/30 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {f === 'all' ? 'الكل' : f === 'critical' ? 'حرجة' : 'تحذيرات'}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث في التنبيهات..."
              className="w-full bg-slate-900/80 border border-sky-400/25 rounded-xl pr-9 pl-3 py-2 text-xs text-white focus:border-cyan-400 focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-2 max-h-[460px] overflow-y-auto pr-0.5">
            {filteredAlerts.length === 0 ? (
              <div className="text-sm text-emerald-300 py-10 text-center">
                لا توجد تنبيهات مطابقة — جميع المؤشرات مستقرة.
              </div>
            ) : (
              filteredAlerts.map((a) => (
                <div
                  key={a.id}
                  className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 ${
                    a.severity === 'critical'
                      ? 'bg-rose-500/12 border-rose-400/35 text-rose-100'
                      : 'bg-amber-500/12 border-amber-400/35 text-amber-100'
                  }`}
                >
                  <div className="flex flex-col gap-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-extrabold num-en">{a.metric_value}</span>
                      <span className="text-xs opacity-70 num-en">· {a.alert_type}</span>
                    </div>
                    <span className="text-sm font-bold leading-snug">{a.message}</span>
                    <span className="text-[11px] opacity-75 num-en">
                      {safeIsoDateTime(a.timestamp)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleEscalateAlert(a)}
                    className="px-3 py-1.5 rounded-lg bg-slate-950/60 border border-white/15 hover:border-cyan-400 text-xs font-bold text-cyan-200 flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    <span>تصعيد</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: Structured Incident Tracker */}
        <div className="xl:col-span-6 glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-white">سجل متابعة الحوادث</h2>
            <div className="flex items-center gap-1 bg-slate-900/70 p-1 rounded-xl border border-sky-500/20 text-xs">
              {(['all', 'مفتوحة', 'قيد المعالجة', 'تم الحل'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setIncidentFilter(st)}
                  className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                    incidentFilter === st ? 'bg-cyan-500/30 text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {st === 'all' ? 'الكل' : st}
                </button>
              ))}
            </div>
          </div>

          <form onSubmit={handleCreateIncident} className="flex flex-col gap-2 bg-slate-900/55 rounded-xl p-3 border border-sky-500/20">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="عنوان الحادثة الجديدة..."
                className="sm:col-span-2 bg-slate-950 border border-sky-400/30 rounded-xl px-3 py-2 text-xs text-white"
              />
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as IncidentRecord['severity'])}
                className="bg-slate-950 border border-sky-400/30 rounded-xl px-3 py-2 text-xs text-white"
              >
                <option value="منخفض">منخفض</option>
                <option value="متوسط">متوسط</option>
                <option value="مرتفع">مرتفع</option>
                <option value="حرج">حرج</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={cause}
                onChange={(e) => setCause(e.target.value)}
                placeholder="وصف المشكلة أو السبب المحتمل..."
                className="flex-1 bg-slate-950 border border-sky-400/30 rounded-xl px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>تسجيل حادثة</span>
              </button>
            </div>
          </form>

          <div className="flex flex-col gap-2.5 max-h-[380px] overflow-y-auto pr-0.5">
            {filteredIncidents.length === 0 ? (
              <div className="text-xs text-slate-400 py-10 text-center">
                لا توجد حوادث في هذا التصنيف.
              </div>
            ) : (
              filteredIncidents.map((inc) => (
                <div
                  key={inc.id}
                  className="rounded-xl bg-slate-900/65 border border-sky-500/20 p-3.5 flex flex-col gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-extrabold text-white">{inc.title}</div>
                      <div className="text-xs text-slate-300 mt-0.5">{inc.cause || 'بانتظار التشخيص'}</div>
                    </div>
                    <span className="text-xs font-bold text-rose-300 shrink-0">{inc.severity}</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-xs">
                    <span className="text-slate-400 num-en">
                      {inc.network_name} · {safeIsoDateTime(inc.created_at)}
                    </span>

                    <div className="flex items-center gap-1.5">
                      {inc.status === 'تم الحل' ? (
                        <span className="text-emerald-300 font-bold flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4" /> تم الحل
                        </span>
                      ) : (
                        <>
                          {inc.status === 'مفتوحة' && (
                            <button
                              type="button"
                              onClick={() => handleStatusUpdate(inc.id, 'قيد المعالجة')}
                              className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 font-bold cursor-pointer"
                            >
                              بدء المعالجة
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleStatusUpdate(inc.id, 'تم الحل')}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600/80 text-white font-bold cursor-pointer"
                          >
                            إغلاق كمحلولة
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
