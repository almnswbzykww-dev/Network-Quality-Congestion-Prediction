import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Clock,
  Pause,
  Play,
  RefreshCw,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api/client';
import type { NetworkMeasurement, PageId } from '../types/network';
import { InteractiveSeriesChart } from '../components/InteractiveCharts';
import { safeIsoDate, safeIsoDateTime, safeTimeEnGb } from '../utils/date';

interface LiveMonitoringPageProps {
  isMonitoring: boolean;
  onStartMonitoring: () => void;
  onStopMonitoring: () => void;
  onMeasureNow: () => Promise<{ online: boolean; error?: string; measurement?: NetworkMeasurement }>;
  onOpenSettings: (id: PageId) => void;
  latestMeasurement: NetworkMeasurement | null;
  internetAvailable: boolean;
}

export const LiveMonitoringPage: React.FC<LiveMonitoringPageProps> = ({
  isMonitoring,
  onStartMonitoring,
  onStopMonitoring,
  onMeasureNow,
  onOpenSettings,
  latestMeasurement,
  internetAvailable,
}) => {
  const [liveRows, setLiveRows] = useState<NetworkMeasurement[]>([]);
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(() => new Date());

  const loadRecent = async () => {
    try {
      const res = await api.getMeasurements(40, 'all');
      setLiveRows([...res.measurements].reverse());
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : 'تعذر تحميل سجل القياسات الأخيرة.');
    }
  };

  useEffect(() => {
    loadRecent();
  }, [latestMeasurement?.id]);

  useEffect(() => {
    const t = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const handleMeasureClick = async () => {
    setProbing(true);
    setProbeError(null);
    try {
      const res = await onMeasureNow();
      if (!res.online) {
        setProbeError(res.error || 'الاتصال بالإنترنت غير متاح حاليًا للقياس المباشر.');
      }
      await loadRecent();
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : 'تعذر إجراء القياس.');
    } finally {
      setProbing(false);
    }
  };

  const active = latestMeasurement ?? liveRows[liveRows.length - 1] ?? null;

  const chartData = liveRows.map((m) => {
    return {
      id: m.id,
      label: safeTimeEnGb(m.timestamp, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      subLabel: `${safeIsoDate(m.timestamp)} ${safeTimeEnGb(m.timestamp)}`,
      download: Number((m.download_speed ?? 0).toFixed(2)),
      upload: Number((m.upload_speed ?? 0).toFixed(2)),
      ping: Number((m.ping ?? 0).toFixed(1)),
      latency: Number((m.latency ?? 0).toFixed(1)),
      packet_loss: Number((m.packet_loss ?? 0).toFixed(2)),
      isAnomaly: m.is_anomaly === 1,
      anomalyScore: m.anomaly_score,
    };
  });

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header Toolbar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
            <Activity className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">مراقبة الشبكة المباشرة</h1>
            <p className="text-xs text-slate-300">
              Live Network Monitoring • قياس فعلي لسرعة التحميل والرفع وزمن الاستجابة وفقدان الحزم
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onStartMonitoring}
            disabled={isMonitoring}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg disabled:opacity-45 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            <span>بدء المراقبة</span>
          </button>

          <button
            type="button"
            onClick={onStopMonitoring}
            disabled={!isMonitoring}
            className="px-4 py-2 rounded-xl bg-slate-800/90 border border-sky-400/30 text-slate-200 text-xs font-bold flex items-center gap-1.5 disabled:opacity-45 cursor-pointer hover:bg-slate-700"
          >
            <Pause className="w-4 h-4" />
            <span>إيقاف المراقبة</span>
          </button>

          <button
            type="button"
            onClick={handleMeasureClick}
            disabled={probing}
            className="px-4 py-2 rounded-xl bg-emerald-600/85 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${probing ? 'animate-spin' : ''}`} />
            <span>{probing ? 'جاري القياس...' : 'قياس الآن'}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenSettings('settings')}
            className="px-4 py-2 rounded-xl bg-slate-900/80 border border-sky-400/30 text-sky-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer hover:border-cyan-400"
          >
            <Settings className="w-4 h-4" />
            <span>إعدادات المراقبة</span>
          </button>
        </div>
      </div>

      {(!internetAvailable || probeError) && (
        <div className="rounded-xl bg-cyan-500/15 border border-cyan-400/40 px-4 py-3 flex items-center gap-3 text-sm text-cyan-100">
          <ShieldCheck className="w-5 h-5 text-cyan-300 shrink-0" />
          <span>
            {probeError ||
              'النظام يعمل الآن بالكامل بدون إنترنت (Offline Mode) — الفحص المحلي، قاعدة البيانات، التحليلات، النماذج، والتقارير نشطة بالكامل.'}
          </span>
        </div>
      )}

      {/* Live Metrics Grid */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
        <div className="kpi-teal rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-teal-100 flex items-center gap-1">
            <ArrowDown className="w-3.5 h-3.5" /> سرعة التحميل (Download)
          </span>
          <span className="text-xl font-extrabold text-white num-en">
            {active?.download_speed?.toFixed(2) ?? '0.00'} Mbps
          </span>
        </div>

        <div className="kpi-purple rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-purple-100 flex items-center gap-1">
            <ArrowUp className="w-3.5 h-3.5" /> سرعة الرفع / التفريغ (Upload)
          </span>
          <span className="text-xl font-extrabold text-white num-en">
            {active?.upload_speed?.toFixed(2) ?? '0.00'} Mbps
          </span>
        </div>

        <div className="kpi-blue rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-sky-100 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5" /> Ping
          </span>
          <span className="text-xl font-extrabold text-white num-en">
            {active?.ping?.toFixed(1) ?? '0.0'} ms
          </span>
        </div>

        <div className="glass-panel rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-slate-300">Latency</span>
          <span className="text-xl font-extrabold text-cyan-300 num-en">
            {active?.latency?.toFixed(1) ?? '0.0'} ms
          </span>
        </div>

        <div className="glass-panel rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-slate-300">Packet Loss</span>
          <span className="text-xl font-extrabold text-amber-300 num-en">
            {active?.packet_loss?.toFixed(2) ?? '0.00'}%
          </span>
        </div>

        <div className="kpi-green rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-emerald-100 flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5" /> Network Status
          </span>
          <span className="text-lg font-extrabold text-white">
            {active?.network_status ?? '—'}
          </span>
        </div>

        <div className="glass-panel rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-slate-300">Last Measurement</span>
          <span className="text-xs font-bold text-white num-en mt-1">
            {active ? safeTimeEnGb(active.timestamp, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—'}
          </span>
          <span className="text-[10px] text-slate-400">
            {active?.source_type === 'live_probe' ? 'قياس مباشر حقيقي' : 'بيانات محفوظة'}
          </span>
        </div>

        <div className="glass-panel rounded-xl p-3.5 flex flex-col gap-1">
          <span className="text-[11px] text-slate-300">Current Time</span>
          <span className="text-sm font-bold text-cyan-300 num-en mt-1">
            {currentTime.toLocaleTimeString('en-GB')}
          </span>
          <span className="text-[10px] text-slate-400 num-en">
            {currentTime.toISOString().slice(0, 10)}
          </span>
        </div>
      </div>

      {/* Live Updating Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <InteractiveSeriesChart
          title="الرسم الحي لسرعة التحميل والرفع (Mbps)"
          subtitle={isMonitoring ? 'يتم التحديث تلقائيًا أثناء المراقبة المباشرة' : 'اضغط بدء المراقبة أو قياس الآن لتسجيل قراءة جديدة'}
          data={chartData}
          series={[
            { key: 'download', label: 'Download', color: '#22d3ee', unit: 'Mbps' },
            { key: 'upload', label: 'Upload', color: '#c084fc', unit: 'Mbps' },
          ]}
          mode="area"
          height={250}
        />

        <InteractiveSeriesChart
          title="الرسم الحي لزمن الاستجابة والتأخر (ms)"
          subtitle="مراقبة التغيرات اللحظية في Ping و Latency"
          data={chartData}
          series={[
            { key: 'ping', label: 'Ping', color: '#f59e0b', unit: 'ms' },
            { key: 'latency', label: 'Latency', color: '#38bdf8', unit: 'ms' },
          ]}
          mode="line"
          height={250}
        />
      </div>

      {/* Recent Live Table */}
      <div className="glass-panel rounded-2xl p-4">
        <h3 className="text-sm font-bold text-white mb-3">سجل القياسات الأخيرة</h3>
        <div className="overflow-x-auto max-h-64">
          <table className="w-full text-xs text-right">
            <thead className="text-slate-400 border-b border-sky-500/20">
              <tr>
                <th className="py-2 px-3">التاريخ والوقت</th>
                <th className="py-2 px-3">Download</th>
                <th className="py-2 px-3">Upload</th>
                <th className="py-2 px-3">Ping</th>
                <th className="py-2 px-3">Latency</th>
                <th className="py-2 px-3">Packet Loss</th>
                <th className="py-2 px-3">الحالة</th>
                <th className="py-2 px-3">المصدر</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {[...liveRows].reverse().slice(0, 12).map((row) => (
                <tr key={row.id} className="hover:bg-sky-500/5">
                  <td className="py-2 px-3 num-en text-slate-200">
                    {safeIsoDateTime(row.timestamp)}
                  </td>
                  <td className="py-2 px-3 num-en text-cyan-300 font-semibold">
                    {row.download_speed?.toFixed(2) ?? '—'} Mbps
                  </td>
                  <td className="py-2 px-3 num-en text-purple-300 font-semibold">
                    {row.upload_speed?.toFixed(2) ?? '—'} Mbps
                  </td>
                  <td className="py-2 px-3 num-en text-amber-300">{row.ping?.toFixed(1) ?? '—'} ms</td>
                  <td className="py-2 px-3 num-en text-sky-300">{row.latency?.toFixed(1) ?? '—'} ms</td>
                  <td className="py-2 px-3 num-en text-slate-300">{row.packet_loss?.toFixed(2) ?? '0.00'}%</td>
                  <td className="py-2 px-3">{row.network_status}</td>
                  <td className="py-2 px-3 text-slate-300">
                    {row.source_type === 'live_probe'
                      ? 'قياس مباشر'
                      : row.source_type === 'csv_import'
                        ? 'ملف CSV'
                        : row.source_type === 'excel_import'
                          ? 'ملف Excel'
                          : row.source_type === 'pdf_import'
                            ? 'ملف PDF'
                            : row.source_type === 'restored_backup'
                              ? 'نسخة مستعادة'
                              : 'تجريبية'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
