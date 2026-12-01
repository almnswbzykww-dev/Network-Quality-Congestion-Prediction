import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Plus,
  RefreshCw,
  Router,
  Server,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { api } from '../api/client';
import type { DeviceRecord } from '../types/network';

export const DevicesClientsPage: React.FC = () => {
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [deviceType, setDeviceType] = useState<DeviceRecord['device_type']>('Router');
  const [ipAddress, setIpAddress] = useState('');
  const [hostTarget, setHostTarget] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async () => {
    const res = await api.getDevices();
    setDevices(res.devices);
  };

  useEffect(() => {
    load();
  }, []);

  const handleAutoDiscoverCable = async () => {
    setDiscovering(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await api.discoverDevices();
      setDevices(res.devices);
      setFeedback(
        res.addedCount > 0
          ? `تم الكشف التلقائي عن ${res.addedCount} جهاز / كابل شبكة جديد وفحص نقاط الضعف والخلل بالكامل.`
          : 'تم فحص جميع الواجهات والكابلات المتصلة وتحديث تشخيص نقاط الضعف والحلول.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إجراء الكشف التلقائي.');
    } finally {
      setDiscovering(false);
    }
  };

  const handleCheck = async (id: number) => {
    setCheckingId(id);
    setErrorMsg(null);
    try {
      await api.checkDevice(id);
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'فشل فحص الجهاز.');
    } finally {
      setCheckingId(null);
    }
  };

  const handleCheckAll = async () => {
    for (const d of devices) {
      setCheckingId(d.id);
      await api.checkDevice(d.id).catch(() => {});
    }
    setCheckingId(null);
    await load();
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() && !ipAddress.trim()) {
      setErrorMsg('أدخل اسم الجهاز أو عنوان IP لإجراء التعرف والفحص التلقائي.');
      return;
    }
    setAdding(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await api.addDevice({
        name: name.trim(),
        device_type: deviceType,
        ip_address: ipAddress.trim(),
        host_target: hostTarget.trim(),
        mac_address: '00:1B:44:11:3A:B7',
        network_name: 'الشبكة العامة الرئيسية',
        source_mode: 'manual',
      });
      setFeedback(
        `تم التعرف على "${res.device.name}" (${res.device.ip_address}) وإجراء الفحص الشامل لنقاط الضعف والخلل تلقائياً.`
      );
      setName('');
      setIpAddress('');
      setHostTarget('');
      await load();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل وفحص الجهاز.');
    } finally {
      setAdding(false);
    }
  };

  const statusBadge = (s: DeviceRecord['status']) => {
    if (s === 'online') return 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200';
    if (s === 'degraded') return 'bg-amber-500/20 border-amber-400/45 text-amber-200';
    if (s === 'offline') return 'bg-red-500/20 border-red-400/45 text-red-200';
    return 'bg-slate-700/50 border-slate-500/40 text-slate-300';
  };

  const statusLabel = (s: DeviceRecord['status']) => {
    if (s === 'online') return 'متصل وسليم';
    if (s === 'degraded') return 'بطء / تدهور';
    if (s === 'offline') return 'غير متصل';
    return 'قيد الفحص';
  };

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header Toolbar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-300">
            <Router className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">الأجهزة والعملاء والتشخيص التلقائي</h1>
            <p className="text-xs text-slate-300">
              كشف تلقائي عبر الكابل/الواجهات أو بإدخال اسم الجهاز أو عنوان IP مع تحليل نقاط الضعف والخلل والحلول
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleAutoDiscoverCable}
            disabled={discovering}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer shadow-lg disabled:opacity-50"
          >
            <Cable className={`w-4 h-4 ${discovering ? 'animate-pulse' : ''}`} />
            <span>{discovering ? 'جاري الكشف والفحص...' : 'كشف تلقائي (توصيل كابل / شبكة)'}</span>
          </button>

          <button
            type="button"
            onClick={handleCheckAll}
            disabled={checkingId !== null}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${checkingId !== null ? 'animate-spin' : ''}`} />
            <span>فحص شامل لكل الأجهزة</span>
          </button>
        </div>
      </div>

      {/* Add by Name OR IP Form */}
      <form onSubmit={handleAdd} className="glass-panel rounded-2xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <label className="flex flex-col gap-1 text-xs md:col-span-4">
          <span className="font-bold text-slate-200">اسم الجهاز أو المضيف (يكفي الاسم وحده)</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="مثال: dns.google أو راوتر الإدارة"
            className="bg-slate-900 border border-sky-400/35 rounded-xl px-3 py-2 text-sm text-white"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs md:col-span-3">
          <span className="font-bold text-slate-200">أو عنوان IP مباشر</span>
          <input
            type="text"
            value={ipAddress}
            onChange={(e) => setIpAddress(e.target.value)}
            placeholder="1.1.1.1"
            className="bg-slate-900 border border-sky-400/35 rounded-xl px-3 py-2 text-sm text-white num-en"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs md:col-span-2">
          <span className="font-bold text-slate-200">نوع الجهاز</span>
          <select
            value={deviceType}
            onChange={(e) => setDeviceType(e.target.value as DeviceRecord['device_type'])}
            className="bg-slate-900 border border-sky-400/35 rounded-xl px-3 py-2 text-sm text-white"
          >
            <option value="Router">Router</option>
            <option value="Switch">Switch</option>
            <option value="Access Point">Access Point</option>
            <option value="Server">Server</option>
            <option value="Gateway">Gateway</option>
            <option value="Client">Client</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs md:col-span-1">
          <span className="font-bold text-slate-200">المنفذ</span>
          <input
            type="text"
            value={hostTarget}
            onChange={(e) => setHostTarget(e.target.value)}
            placeholder="443"
            className="bg-slate-900 border border-sky-400/35 rounded-xl px-2 py-2 text-sm text-white num-en"
          />
        </label>
        <button
          type="submit"
          disabled={adding}
          className="md:col-span-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {adding ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
          <span>{adding ? 'جاري الفحص...' : 'تعرف وفحص فوري'}</span>
        </button>
      </form>

      {feedback && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/45 px-4 py-2.5 text-xs font-bold text-emerald-100">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-2.5 text-xs font-bold text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Diagnostic Cards per Device */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {devices.map((d) => {
          const weaknesses = d.weaknesses ?? [];
          const faults = d.faults ?? [];
          const solutions = d.solutions ?? [];
          const openPorts = d.open_ports ?? [];

          return (
            <div key={d.id} className="glass-panel rounded-2xl p-5 flex flex-col gap-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-sky-400/20 pb-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-cyan-300">
                    <Server className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-extrabold text-white">{d.name}</h2>
                      <span className="text-xs text-cyan-300 num-en">({d.device_type})</span>
                    </div>
                    <div className="text-xs text-slate-300 num-en mt-0.5">
                      IP: {d.ip_address} · Target: {d.host_target} · MAC: {d.mac_address}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className={`px-2.5 py-1 rounded-lg border text-xs font-bold ${statusBadge(d.status)}`}>
                    {statusLabel(d.status)} {d.latency_ms !== null ? `· ${d.latency_ms} ms` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCheck(d.id)}
                    disabled={checkingId === d.id}
                    className="px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-400/40 text-sky-100 text-xs font-bold cursor-pointer hover:bg-sky-500/35"
                  >
                    {checkingId === d.id ? 'يفحص...' : 'فحص شامل'}
                  </button>
                </div>
              </div>

              <div className="text-xs text-slate-300 num-en">
                المنافذ المفتوحة المكتشفة:{' '}
                <span className="text-cyan-300 font-bold">
                  {openPorts.length > 0 ? openPorts.join(', ') : 'لم تُفحص بعد أو مغلقة'}
                </span>
              </div>

              {/* Weaknesses, Faults & Solutions */}
              <div className="grid grid-cols-1 gap-2.5 text-xs">
                <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3">
                  <div className="font-extrabold text-amber-300 flex items-center gap-1.5 mb-1">
                    <ShieldAlert className="w-4 h-4" />
                    <span>نقاط الضعف</span>
                  </div>
                  <ul className="space-y-1 text-amber-100">
                    {(weaknesses.length > 0 ? weaknesses : ['اضغط فحص شامل لتحليل المنافذ ونقاط الضعف']).map((w, i) => (
                      <li key={i}>• {w}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl bg-rose-500/10 border border-rose-400/30 p-3">
                  <div className="font-extrabold text-rose-300 flex items-center gap-1.5 mb-1">
                    <AlertTriangle className="w-4 h-4" />
                    <span>الخلل التشغيلي</span>
                  </div>
                  <ul className="space-y-1 text-rose-100">
                    {(faults.length > 0 ? faults : ['بانتظار نتيجة الفحص']).map((f, i) => (
                      <li key={i}>• {f}</li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 p-3">
                  <div className="font-extrabold text-emerald-300 flex items-center gap-1.5 mb-1">
                    <Wrench className="w-4 h-4" />
                    <span>الحل المقترح</span>
                  </div>
                  <ul className="space-y-1 text-emerald-100">
                    {(solutions.length > 0 ? solutions : ['إجراء فحص أولي للجهاز']).map((s, i) => (
                      <li key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
