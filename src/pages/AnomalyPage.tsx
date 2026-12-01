import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Play, ShieldAlert } from 'lucide-react';
import { api } from '../api/client';
import type { AnomalyReport, NetworkMeasurement } from '../types/network';
import { InteractiveSeriesChart } from '../components/InteractiveCharts';
import { safeIsoDate, safeIsoDateTime, safeTimeEnGb } from '../utils/date';

interface AnomalyPageProps {
  onDataChanged: () => void;
  onOpenForecast?: () => void;
}

export const AnomalyPage: React.FC<AnomalyPageProps> = ({ onDataChanged, onOpenForecast }) => {
  const [report, setReport] = useState<AnomalyReport | null>(null);
  const [selectedPoint, setSelectedPoint] = useState<NetworkMeasurement | null>(null);
  const [contamination, setContamination] = useState(0.08);
  const [nTrees, setNTrees] = useState(100);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAnomalies = async () => {
    try {
      setErrorMsg(null);
      const res = await api.getAnomalies();
      setReport(res);
      setContamination(res.contaminationUsed);
      setNTrees(res.nTreesUsed);
      if (!selectedPoint && res.anomalies.length > 0) {
        setSelectedPoint(res.anomalies[0]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل نتائج اكتشاف الشذوذ.');
    }
  };

  useEffect(() => {
    loadAnomalies();
  }, []);

  const handleRunModel = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.runIsolationForest(contamination, nTrees);
      setReport(res);
      setSelectedPoint(res.anomalies[0] ?? null);
      onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تشغيل نموذج Isolation Forest.');
    } finally {
      setBusy(false);
    }
  };

  if (errorMsg && !report) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center flex flex-col items-center gap-3 text-sm text-rose-200" dir="rtl">
        <span>{errorMsg}</span>
        <button
          type="button"
          onClick={loadAnomalies}
          className="px-4 py-2 rounded-xl bg-cyan-500/25 border border-cyan-400/50 text-white text-xs font-bold cursor-pointer"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center text-sm text-slate-300" dir="rtl">
        جاري تحميل نتائج نموذج Isolation Forest...
      </div>
    );
  }

  const chartData = report.points.map((m) => {
    const timeLabel = safeTimeEnGb(m.timestamp, { hour: '2-digit', minute: '2-digit' });
    return {
      id: m.id,
      label: timeLabel,
      subLabel: `${safeIsoDate(m.timestamp)} ${safeTimeEnGb(m.timestamp)}`,
      download: Number((m.download_speed ?? 0).toFixed(2)),
      ping: Number((m.ping ?? 0).toFixed(1)),
      scorePct: Number((m.anomaly_score * 100).toFixed(1)),
      isAnomaly: m.is_anomaly === 1,
      anomalyScore: m.anomaly_score,
    };
  });

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header & Model Parameters */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-rose-500/20 border border-rose-400/40 flex items-center justify-center text-rose-300">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">اكتشاف الشذوذ (Anomaly Detection)</h1>
            <p className="text-xs text-slate-300">
              نموذج <span className="num-en text-cyan-300">Isolation Forest</span> متعدد الأشجار لاكتشاف التدهور المفاجئ والشذوذ في أداء الشبكة
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-slate-200">
            <span>Contamination:</span>
            <input
              type="number"
              min={0.02}
              max={0.35}
              step={0.01}
              value={contamination}
              onChange={(e) => setContamination(Number(e.target.value))}
              className="w-16 bg-slate-900 border border-sky-400/30 rounded-lg px-2 py-1 num-en text-white"
            />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-slate-200">
            <span>Trees:</span>
            <input
              type="number"
              min={20}
              max={200}
              step={10}
              value={nTrees}
              onChange={(e) => setNTrees(Number(e.target.value))}
              className="w-16 bg-slate-900 border border-sky-400/30 rounded-lg px-2 py-1 num-en text-white"
            />
          </label>
          <button
            type="button"
            onClick={handleRunModel}
            disabled={busy}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-orange-600 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg cursor-pointer disabled:opacity-50"
          >
            <Play className="w-4 h-4" />
            <span>{busy ? 'جاري التحليل...' : 'تشغيل Isolation Forest'}</span>
          </button>
          {onOpenForecast && (
            <button
              type="button"
              onClick={onOpenForecast}
              className="px-3.5 py-2 rounded-xl bg-purple-500/20 border border-purple-400/45 text-purple-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <span>التنبؤ بالاختناق</span>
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

      {!report.sufficientData && (
        <div className="rounded-2xl bg-amber-500/15 border border-amber-400/45 p-4 text-sm font-bold text-amber-100 flex items-center gap-2.5">
          <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0" />
          <span>{report.insufficientMessage || 'لا توجد بيانات نظيفة كافية لبناء نموذج اكتشاف الشذوذ.'}</span>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="glass-panel rounded-xl p-3.5">
          <span className="text-[11px] text-slate-400">إجمالي القياسات</span>
          <div className="text-2xl font-extrabold text-white num-en mt-1">{report.total}</div>
        </div>
        <div className="kpi-green rounded-xl p-3.5">
          <span className="text-[11px] text-emerald-100">Normal (طبيعي)</span>
          <div className="text-2xl font-extrabold text-white num-en mt-1">{report.normalCount}</div>
        </div>
        <div className="kpi-red rounded-xl p-3.5">
          <span className="text-[11px] text-red-100">Anomaly (شذوذ)</span>
          <div className="text-2xl font-extrabold text-white num-en mt-1">{report.anomalyCount}</div>
        </div>
        <div className="glass-panel rounded-xl p-3.5">
          <span className="text-[11px] text-slate-400">Anomaly Percentage</span>
          <div className="text-2xl font-extrabold text-rose-300 num-en mt-1">{report.anomalyPercentage}%</div>
        </div>
        <div className="glass-panel rounded-xl p-3.5">
          <span className="text-[11px] text-slate-400">Avg / Max Anomaly Score</span>
          <div className="text-lg font-extrabold text-amber-300 num-en mt-1">
            {report.avgScore} / {report.maxScore}
          </div>
        </div>
      </div>

      {/* Interactive Chart + Selected Anomaly Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        <div className="xl:col-span-8">
          <InteractiveSeriesChart
            title="خريطة الشذوذ الزمنية (اضغط على أي نقطة حمراء لعرض التفاصيل)"
            subtitle="النقاط الحمراء تمثل القيم الشاذة المكتشفة بواسطة Isolation Forest"
            data={chartData}
            series={[
              { key: 'download', label: 'Download', color: '#22d3ee', unit: 'Mbps' },
              { key: 'ping', label: 'Ping', color: '#f59e0b', unit: 'ms' },
            ]}
            mode="line"
            height={280}
            onPointClick={(pt) => {
              const found = report.points.find((p) => p.id === pt.id);
              if (found) setSelectedPoint(found);
            }}
          />
        </div>

        {/* Selected Point Details Panel */}
        <div className="xl:col-span-4 glass-panel rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-rose-400" />
            <h2 className="text-base font-bold text-white">تفاصيل النقطة المحددة</h2>
          </div>

          {selectedPoint ? (
            <div className="flex flex-col gap-2.5 text-xs">
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">التاريخ:</span>
                <span className="num-en text-white font-bold">
                  {safeIsoDate(selectedPoint.timestamp)}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">الوقت:</span>
                <span className="num-en text-white font-bold">
                  {safeTimeEnGb(selectedPoint.timestamp)}
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">Download:</span>
                <span className="num-en text-cyan-300 font-bold">
                  {selectedPoint.download_speed?.toFixed(2) ?? '—'} Mbps
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">Upload:</span>
                <span className="num-en text-purple-300 font-bold">
                  {selectedPoint.upload_speed?.toFixed(2) ?? '—'} Mbps
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">Ping:</span>
                <span className="num-en text-amber-300 font-bold">
                  {selectedPoint.ping?.toFixed(1) ?? '—'} ms
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">Latency:</span>
                <span className="num-en text-sky-300 font-bold">
                  {selectedPoint.latency?.toFixed(1) ?? '—'} ms
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">Jitter:</span>
                <span className="num-en text-teal-300 font-bold">
                  {selectedPoint.jitter?.toFixed(2) ?? '—'} ms
                </span>
              </div>
              <div className="flex justify-between border-b border-slate-800 pb-2">
                <span className="text-slate-400">Packet Loss:</span>
                <span className="num-en text-rose-300 font-bold">
                  {selectedPoint.packet_loss?.toFixed(2) ?? '0.00'}%
                </span>
              </div>
              <div className="flex justify-between pt-1">
                <span className="text-slate-400">Anomaly Score:</span>
                <span className="num-en text-red-400 font-extrabold text-sm">
                  {selectedPoint.anomaly_score.toFixed(4)}
                </span>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400 py-8 text-center">
              اضغط على أي نقطة في الرسم أو الجدول لعرض تفاصيلها الكاملة.
            </div>
          )}
        </div>
      </div>

      {/* Detected Anomalies List */}
      <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
        <h3 className="text-sm font-bold text-white mb-3">قائمة نقاط الشذوذ المكتشفة ({report.anomalies.length})</h3>
        <table className="w-full text-xs text-right">
          <thead className="text-slate-400 border-b border-sky-500/20">
            <tr>
              <th className="py-2 px-2">التاريخ والوقت</th>
              <th className="py-2 px-2">Download</th>
              <th className="py-2 px-2">Upload</th>
              <th className="py-2 px-2">Ping</th>
              <th className="py-2 px-2">Latency</th>
              <th className="py-2 px-2">Jitter</th>
              <th className="py-2 px-2">Packet Loss</th>
              <th className="py-2 px-2">Anomaly Score</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {report.anomalies.map((a) => (
              <tr
                key={a.id}
                onClick={() => setSelectedPoint(a)}
                className={`cursor-pointer hover:bg-rose-500/10 ${
                  selectedPoint?.id === a.id ? 'bg-rose-500/15' : ''
                }`}
              >
                <td className="py-2 px-2 num-en text-slate-200">
                  {safeIsoDateTime(a.timestamp)}
                </td>
                <td className="py-2 px-2 num-en text-cyan-300">{a.download_speed?.toFixed(2)} Mbps</td>
                <td className="py-2 px-2 num-en text-purple-300">{a.upload_speed?.toFixed(2)} Mbps</td>
                <td className="py-2 px-2 num-en text-amber-300">{a.ping?.toFixed(1)} ms</td>
                <td className="py-2 px-2 num-en text-sky-300">{a.latency?.toFixed(1)} ms</td>
                <td className="py-2 px-2 num-en text-teal-300">{a.jitter?.toFixed(2) ?? '—'} ms</td>
                <td className="py-2 px-2 num-en text-rose-300">{a.packet_loss?.toFixed(2)}%</td>
                <td className="py-2 px-2 num-en text-red-400 font-bold">{a.anomaly_score.toFixed(4)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
