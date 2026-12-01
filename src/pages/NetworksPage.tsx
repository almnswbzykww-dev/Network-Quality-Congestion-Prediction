import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Clock,
  Plus,
  Power,
  Radar,
  RefreshCw,
  Search,
  ShieldCheck,
  Signal,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from '../api/client';
import type { AvailableNetworkItem, NetworkProfile, NetworkScanResult } from '../types/network';

type NetworkWithSLA = NetworkProfile & {
  compliancePct: number;
  violations: number;
  totalEvaluated: number;
};

interface NetworksPageProps {
  onNetworkConnected?: (scan: NetworkScanResult) => void;
  onNetworkPowerChanged?: (active: boolean) => void;
}

function getBrowserConnectionItem(): AvailableNetworkItem | null {
  const nav = navigator as Navigator & {
    connection?: {
      type?: string;
      effectiveType?: string;
      downlink?: number;
      rtt?: number;
    };
  };
  const conn = nav.connection;
  if (!conn) return null;
  const connType = conn.type || conn.effectiveType || 'network';
  const hostName = window.location.hostname || 'localhost';
  const realLabel =
    connType === 'wifi'
      ? `Wi-Fi (${hostName})`
      : connType === 'ethernet'
      ? `Ethernet (${hostName})`
      : `${hostName} (${String(conn.effectiveType || connType).toUpperCase()})`;
  return {
    key: 'browser-active-connection',
    savedId: null,
    name: realLabel,
    interfaceName: connType.toUpperCase(),
    ipAddress: conn.downlink ? `~${conn.downlink} Mbps` : hostName,
    cidr: conn.effectiveType ? String(conn.effectiveType).toUpperCase() : 'Auto',
    mac: '—',
    connectionType: 'Browser Uplink',
    isp: hostName,
    reachable: navigator.onLine,
    isActive: false,
    latencyMs: conn.rtt ?? null,
    trafficInfo:
      conn.rtt !== undefined || conn.downlink !== undefined
        ? `RTT ${conn.rtt ?? 0} ms • ${conn.downlink ?? 0} Mbps`
        : undefined,
  };
}

export const NetworksPage: React.FC<NetworksPageProps> = ({
  onNetworkConnected,
  onNetworkPowerChanged,
}) => {
  const [networks, setNetworks] = useState<NetworkWithSLA[]>([]);
  const [availableNetworks, setAvailableNetworks] = useState<AvailableNetworkItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [hasSearchedNearby, setHasSearchedNearby] = useState(true);
  const [scanningKey, setScanningKey] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState<{ networkName: string; scan: NetworkScanResult } | null>(
    null
  );
  const scanResultRef = useRef<HTMLDivElement | null>(null);

  const loadNetworksAndDiscover = async (runDiscover = true) => {
    try {
      const [savedRes, discRes] = await Promise.all([
        api.getNetworks(),
        runDiscover ? api.discoverAvailableNetworks() : Promise.resolve(null),
      ]);
      setNetworks(savedRes.networks);
      if (discRes) {
        const browserItem = getBrowserConnectionItem();
        const merged = browserItem
          ? [browserItem, ...discRes.available.filter((a) => a.key !== browserItem.key)]
          : discRes.available;
        setAvailableNetworks(merged);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل قائمة الشبكات.');
    }
  };

  useEffect(() => {
    loadNetworksAndDiscover(true);
  }, []);

  const handleDiscoverAvailable = async () => {
    setDiscovering(true);
    setHasSearchedNearby(true);
    setErrorMsg(null);
    try {
      const [res, saved] = await Promise.all([
        api.discoverAvailableNetworks(),
        api.getNetworks(),
      ]);
      const browserItem = getBrowserConnectionItem();
      const merged = browserItem
        ? [browserItem, ...res.available.filter((a) => a.key !== browserItem.key)]
        : res.available;
      setAvailableNetworks(merged);
      setNetworks(saved.networks);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر البحث عن الشبكات القريبة والمتاحة.');
    } finally {
      setDiscovering(false);
    }
  };

  const handleClickNetworkScan = async (item: {
    key: string;
    id?: number | null;
    name: string;
    isp?: string;
  }) => {
    setScanningKey(item.key);
    setErrorMsg(null);
    try {
      const res = await api.connectAndScanNetwork({
        id: item.id ?? null,
        name: item.name,
        isp: item.isp || 'شبكة عامة',
      });
      const scannedName = res.network?.name || item.name;
      setLastScan({ networkName: scannedName, scan: res.scan });
      await loadNetworksAndDiscover(true);
      onNetworkConnected?.(res.scan);
      window.setTimeout(() => {
        scanResultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر الاتصال بالشبكة وفحصها.');
    } finally {
      setScanningKey(null);
    }
  };

  const handleSearchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      await handleDiscoverAvailable();
      return;
    }
    await handleClickNetworkScan({
      key: `search-${q}`,
      name: q,
      isp: 'شبكة عامة',
    });
  };

  const handleToggleNetwork = async (
    netId: number,
    desiredActive?: boolean,
    e?: React.MouseEvent
  ) => {
    e?.stopPropagation();
    setTogglingId(netId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.toggleNetworkPower(netId, desiredActive);
      const targetNet = networks.find((n) => n.id === netId);
      if (res.is_active === 1 && res.scan) {
        setLastScan({ networkName: targetNet?.name || 'الشبكة النشطة', scan: res.scan });
      }
      await loadNetworksAndDiscover(true);
      onNetworkPowerChanged?.(res.is_active === 1);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تغيير حالة تشغيل الشبكة.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteNetwork = async (
    netId: number,
    netName: string,
    e?: React.MouseEvent
  ) => {
    e?.stopPropagation();
    setDeletingId(netId);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.deleteNetwork(netId);
      if (lastScan?.networkName.trim().toLowerCase() === netName.trim().toLowerCase()) {
        setLastScan(null);
      }
      setStatusMsg(res.message);
      await loadNetworksAndDiscover(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر حذف الشبكة.');
    } finally {
      setDeletingId(null);
    }
  };

  const activeNetwork = useMemo(() => networks.find((n) => n.is_active === 1) ?? null, [networks]);
  const primaryNetwork = activeNetwork ?? networks[0] ?? null;

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredAvailable = useMemo(() => {
    if (!normalizedQuery) return availableNetworks;
    return availableNetworks.filter(
      (n) =>
        n.name.toLowerCase().includes(normalizedQuery) ||
        n.interfaceName.toLowerCase().includes(normalizedQuery) ||
        n.ipAddress.toLowerCase().includes(normalizedQuery) ||
        n.connectionType.toLowerCase().includes(normalizedQuery) ||
        n.isp.toLowerCase().includes(normalizedQuery)
    );
  }, [availableNetworks, normalizedQuery]);

  const filteredSaved = useMemo(() => {
    if (!normalizedQuery) return networks;
    return networks.filter(
      (n) =>
        n.name.toLowerCase().includes(normalizedQuery) ||
        (n.isp || '').toLowerCase().includes(normalizedQuery)
    );
  }, [networks, normalizedQuery]);

  const exactMatchExists = useMemo(() => {
    if (!normalizedQuery) return true;
    return (
      availableNetworks.some((n) => n.name.trim().toLowerCase() === normalizedQuery) ||
      networks.some((n) => n.name.trim().toLowerCase() === normalizedQuery)
    );
  }, [availableNetworks, networks, normalizedQuery]);

  return (
    <div className="flex flex-col gap-4 w-full" dir="rtl">
      {/* Header with Network Icon, Search Available/Nearby Button, and Network Power Toggle */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`w-12 h-12 rounded-2xl border flex items-center justify-center transition-colors ${
              activeNetwork
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                : 'bg-rose-500/15 border-rose-400/40 text-rose-300'
            }`}
          >
            {activeNetwork ? <Wifi className="w-6 h-6" /> : <WifiOff className="w-6 h-6" />}
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-white">
              إدارة الشبكات والبحث عن الشبكات القريبة والمتاحة
            </h1>
            <p className="text-xs text-slate-300">
              {activeNetwork
                ? `الشبكة المتصلة حالياً: ${activeNetwork.name} • اضغط على أي شبكة ظاهرة ليتم فحصها بالكامل وعرض اسمها ونتائجها`
                : 'الشبكة متوقفة حالياً • اضغط بحث عن الشبكات القريبة أو تشغيل الشبكة'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleDiscoverAvailable}
            disabled={discovering}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-sky-500/35 to-cyan-500/35 border border-cyan-400/60 hover:from-sky-500/50 hover:to-cyan-500/50 text-white text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-md"
          >
            {discovering ? (
              <RefreshCw className="w-4 h-4 animate-spin text-cyan-200" />
            ) : (
              <Radar className="w-4 h-4 text-cyan-200" />
            )}
            <span>{discovering ? 'جاري البحث عن الشبكات القريبة...' : 'بحث عن الشبكات المتاحة والقريبة'}</span>
          </button>

          {primaryNetwork && (
            <button
              type="button"
              onClick={() => handleToggleNetwork(primaryNetwork.id, activeNetwork ? false : true)}
              disabled={togglingId === primaryNetwork.id}
              className={`px-4 py-2.5 rounded-xl border text-xs font-extrabold flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-md transition-all ${
                activeNetwork
                  ? 'bg-rose-500/25 border-rose-400/60 hover:bg-rose-500/40 text-rose-100'
                  : 'bg-emerald-500/25 border-emerald-400/60 hover:bg-emerald-500/40 text-emerald-100'
              }`}
            >
              {togglingId === primaryNetwork.id ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Power className="w-4 h-4" />
              )}
              <span>{activeNetwork ? 'إيقاف الشبكة' : 'تشغيل الشبكة'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Network Icon + Live Search Bar */}
      <form
        onSubmit={handleSearchSubmit}
        className="glass-panel rounded-2xl p-4 flex flex-col md:flex-row items-stretch md:items-center gap-3"
      >
        <div className="flex items-center gap-3 flex-1 bg-slate-900/90 border border-sky-400/35 focus-within:border-cyan-400 rounded-xl px-3.5 py-2.5">
          <div className="w-9 h-9 rounded-lg bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300 shrink-0">
            <Wifi className="w-5 h-5" />
          </div>
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث عن الشبكات القريبة والمتاحة أو اكتب اسم شبكة للاتصال وفحصها..."
            className="w-full bg-transparent text-sm text-white placeholder:text-slate-400 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-xs text-slate-400 hover:text-white px-2 py-1 cursor-pointer"
            >
              مسح
            </button>
          )}
        </div>

        <button
          type="submit"
          disabled={Boolean(scanningKey) || discovering}
          className="px-5 py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-lg shrink-0"
        >
          {scanningKey || discovering ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : searchQuery.trim() && !exactMatchExists ? (
            <Plus className="w-4 h-4" />
          ) : (
            <Search className="w-4 h-4" />
          )}
          <span>
            {scanningKey
              ? 'جاري فحص الشبكة...'
              : discovering
              ? 'جاري البحث...'
              : searchQuery.trim() && !exactMatchExists
              ? `اتصال وفحص "${searchQuery.trim()}"`
              : searchQuery.trim()
              ? 'فحص الشبكة المطابقة'
              : 'بحث عن الشبكات'}
          </span>
        </button>
      </form>

      {errorMsg && (
        <div className="rounded-xl bg-rose-500/15 border border-rose-400/45 px-4 py-3 text-sm font-bold text-rose-200">
          {errorMsg}
        </div>
      )}

      {statusMsg && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/45 px-4 py-3 text-sm font-bold text-emerald-200">
          {statusMsg}
        </div>
      )}

      {/* Prominent Scanned Available Network Name + Full Scan Result Card */}
      {lastScan && (
        <div
          ref={scanResultRef}
          className="glass-panel rounded-2xl p-5 border-2 border-emerald-400/60 bg-emerald-950/20 flex flex-col gap-4 shadow-[0_0_28px_rgba(16,185,129,0.2)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-500/25 border border-emerald-400/55 flex items-center justify-center text-emerald-300">
                <Wifi className="w-6 h-6" />
              </div>
              <div>
                <div className="text-xs font-bold text-emerald-300">
                  اسم الشبكة المتاحة التي تم فحصها الآن:
                </div>
                <h2 className="text-xl font-extrabold text-white mt-0.5">
                  {lastScan.networkName}
                </h2>
              </div>
            </div>
            <span
              className={`px-3.5 py-1.5 rounded-xl border text-xs font-extrabold ${
                lastScan.scan.online
                  ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-100'
                  : 'bg-rose-500/20 border-rose-400/50 text-rose-200'
              }`}
            >
              {lastScan.scan.online ? 'تم الفحص الكامل بنجاح ✓' : 'تعذر الاتصال'}
            </span>
          </div>

          {lastScan.scan.online ? (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
              <div className="kpi-teal rounded-xl p-3">
                <div className="text-xs text-teal-100 flex items-center justify-center gap-1">
                  <ArrowDown className="w-3.5 h-3.5" /> سرعة التحميل
                </div>
                <div className="text-xl font-extrabold text-white num-en mt-1">
                  {lastScan.scan.download_speed?.toFixed(2)} Mbps
                </div>
              </div>
              <div className="kpi-purple rounded-xl p-3">
                <div className="text-xs text-purple-100 flex items-center justify-center gap-1">
                  <ArrowUp className="w-3.5 h-3.5" /> سرعة الرفع / التفريغ
                </div>
                <div className="text-xl font-extrabold text-white num-en mt-1">
                  {lastScan.scan.upload_speed?.toFixed(2)} Mbps
                </div>
              </div>
              <div className="kpi-blue rounded-xl p-3">
                <div className="text-xs text-sky-100 flex items-center justify-center gap-1">
                  <Clock className="w-3.5 h-3.5" /> زمن الاستجابة Ping
                </div>
                <div className="text-xl font-extrabold text-white num-en mt-1">
                  {lastScan.scan.ping?.toFixed(1)} ms
                </div>
              </div>
              <div className="glass-panel rounded-xl p-3">
                <div className="text-xs text-slate-300">فقدان الحزم</div>
                <div className="text-xl font-extrabold text-amber-300 num-en mt-1">
                  {lastScan.scan.packet_loss?.toFixed(2)}%
                </div>
              </div>
              <div className="glass-panel rounded-xl p-3">
                <div className="text-xs text-slate-300 flex items-center justify-center gap-1">
                  <Activity className="w-3.5 h-3.5 text-cyan-300" /> التنبؤ بالاختناق
                </div>
                <div className="text-xl font-extrabold text-cyan-300 num-en mt-1">
                  {lastScan.scan.congestionProbability}% ({lastScan.scan.riskLevel})
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-amber-200">{lastScan.scan.error}</p>
          )}
        </div>
      )}

      {/* Nearby & Available Networks Section */}
      {hasSearchedNearby && (
        <div className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radar className={`w-5 h-5 text-cyan-300 ${discovering ? 'animate-spin' : ''}`} />
              <h2 className="text-base font-extrabold text-white">
                الشبكات القريبة والمتاحة حولك ({filteredAvailable.length})
              </h2>
            </div>
            <span className="text-xs text-cyan-300 font-bold">
              اضغط على أي شبكة لفحصها فوراً وإظهار اسمها ونتائجها
            </span>
          </div>

          {filteredAvailable.length === 0 ? (
            <div className="rounded-xl bg-slate-900/50 border border-slate-700/60 p-6 text-center text-sm text-slate-300">
              لا توجد شبكة مطابقة للبحث «{searchQuery}». اضغط الزر أعلاه للاتصال بها وفحصها.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {filteredAvailable.map((item) => {
                const isScanningThis = scanningKey === item.key;
                const wasJustScanned =
                  lastScan?.networkName.trim().toLowerCase() === item.name.trim().toLowerCase();
                return (
                  <div
                    key={item.key}
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (!scanningKey) {
                        handleClickNetworkScan({
                          key: item.key,
                          id: item.savedId,
                          name: item.name,
                          isp: item.isp,
                        });
                      }
                    }}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && !scanningKey) {
                        e.preventDefault();
                        handleClickNetworkScan({
                          key: item.key,
                          id: item.savedId,
                          name: item.name,
                          isp: item.isp,
                        });
                      }
                    }}
                    className={`text-right rounded-2xl p-4 border transition-all cursor-pointer flex flex-col gap-2.5 ${
                      wasJustScanned
                        ? 'bg-emerald-500/20 border-emerald-400/75 shadow-[0_0_22px_rgba(16,185,129,0.25)]'
                        : item.isActive
                        ? 'bg-emerald-500/15 border-emerald-400/55 shadow-[0_0_18px_rgba(16,185,129,0.16)]'
                        : 'bg-slate-900/70 border-sky-400/25 hover:border-cyan-400/75 hover:bg-sky-500/15'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 w-full">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            item.isActive || wasJustScanned
                              ? 'bg-emerald-500/25 text-emerald-300'
                              : 'bg-cyan-500/20 text-cyan-300'
                          }`}
                        >
                          {isScanningThis ? (
                            <RefreshCw className="w-5 h-5 animate-spin" />
                          ) : (
                            <Wifi className="w-5 h-5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-white truncate num-en" dir="ltr">
                            {item.name}
                          </div>
                          <div className="text-xs text-slate-300 num-en truncate">
                            {item.interfaceName} • {item.ipAddress}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.savedId && (
                          <button
                            type="button"
                            onClick={(e) => handleDeleteNetwork(item.savedId!, item.name, e)}
                            disabled={deletingId === item.savedId}
                            title="مسح الشبكة"
                            className="p-1.5 rounded-lg bg-rose-500/20 border border-rose-400/45 hover:bg-rose-500/35 text-rose-200 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <span
                          className={`px-2.5 py-1 rounded-lg text-xs font-extrabold shrink-0 ${
                            isScanningThis
                              ? 'bg-cyan-500/30 text-cyan-100'
                              : wasJustScanned
                              ? 'bg-emerald-500/30 text-emerald-100'
                              : item.isActive
                              ? 'bg-emerald-500/25 text-emerald-200'
                              : 'bg-sky-500/20 text-sky-200'
                          }`}
                        >
                          {isScanningThis
                            ? 'جاري الفحص...'
                            : wasJustScanned
                            ? 'تم فحصها الآن ✓'
                            : item.isActive
                            ? 'متصلة • فحص'
                            : 'فحص كامل'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-300 w-full pt-1.5 border-t border-slate-700/50">
                      <span className="flex items-center gap-1">
                        <Signal className="w-3.5 h-3.5 text-emerald-400" />
                        {item.connectionType}
                      </span>
                      <span className="num-en text-cyan-300">
                        {item.trafficInfo || item.cidr}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Saved Networks & Live SLA Cards (Clickable to Scan + Power ON/OFF Button) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredSaved.map((net) => {
          const cardKey = `saved-card-${net.id}`;
          const isScanningThis = scanningKey === cardKey;
          const isTogglingThis = togglingId === net.id;
          return (
            <div
              key={net.id}
              onClick={() =>
                handleClickNetworkScan({
                  key: cardKey,
                  id: net.id,
                  name: net.name,
                  isp: net.isp,
                })
              }
              className={`glass-panel rounded-2xl p-5 flex flex-col gap-3 cursor-pointer transition-all border ${
                net.is_active
                  ? 'border-emerald-400/55 shadow-[0_0_24px_rgba(16,185,129,0.16)]'
                  : 'border-sky-400/20 hover:border-cyan-400/60'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      net.is_active
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {net.is_active ? <Wifi className="w-5 h-5" /> : <WifiOff className="w-5 h-5" />}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg font-extrabold text-white truncate">{net.name}</h2>
                    <p className="text-xs text-slate-300 mt-0.5">{net.isp || 'شبكة عامة'}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {net.is_active ? (
                    <span className="px-2.5 py-1 rounded-xl bg-emerald-500/20 border border-emerald-400/45 text-emerald-200 text-xs font-bold flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> تعمل الآن
                    </span>
                  ) : (
                    <span className="px-2.5 py-1 rounded-xl bg-slate-800/80 border border-slate-600/60 text-slate-300 text-xs font-bold">
                      متوقفة
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={(e) => handleToggleNetwork(net.id, net.is_active === 1 ? false : true, e)}
                    disabled={isTogglingThis}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                      net.is_active
                        ? 'bg-rose-500/20 border-rose-400/50 text-rose-100 hover:bg-rose-500/35'
                        : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-100 hover:bg-emerald-500/35'
                    }`}
                  >
                    <Power className={`w-3.5 h-3.5 ${isTogglingThis ? 'animate-spin' : ''}`} />
                    <span>{net.is_active ? 'إيقاف' : 'تشغيل'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleClickNetworkScan({
                        key: cardKey,
                        id: net.id,
                        name: net.name,
                        isp: net.isp,
                      });
                    }}
                    disabled={Boolean(scanningKey)}
                    className="px-3 py-1.5 rounded-xl bg-sky-500/25 border border-sky-400/45 text-sky-100 text-xs font-bold cursor-pointer hover:bg-sky-500/40 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isScanningThis ? 'animate-spin' : ''}`} />
                    <span>{isScanningThis ? 'جاري الفحص...' : 'فحص كامل'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => handleDeleteNetwork(net.id, net.name, e)}
                    disabled={deletingId === net.id}
                    className="px-3 py-1.5 rounded-xl bg-rose-500/20 border border-rose-400/50 text-rose-100 text-xs font-bold cursor-pointer hover:bg-rose-500/35 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{deletingId === net.id ? 'جاري الحذف...' : 'مسح الشبكة'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded-xl bg-slate-900/60 p-3">
                  <div className="text-slate-400">نسبة التزام SLA</div>
                  <div className="text-lg font-extrabold text-emerald-300 num-en mt-1">
                    {net.compliancePct}%
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900/60 p-3">
                  <div className="text-slate-400">آخر تحميل / رفع</div>
                  <div className="text-xs font-extrabold text-cyan-300 num-en mt-1.5">
                    {net.last_download
                      ? `${net.last_download} / ${net.last_upload ?? 0} Mbps`
                      : 'اضغط للفحص'}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900/60 p-3">
                  <div className="text-slate-400">آخر Ping / تنبؤ</div>
                  <div className="text-xs font-extrabold text-amber-300 num-en mt-1.5">
                    {net.last_ping ? `${net.last_ping} ms · ${net.last_congestion ?? 0}%` : '—'}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-900/60 p-3">
                  <div className="text-slate-400">الانتهاكات</div>
                  <div className="text-lg font-extrabold text-rose-300 num-en mt-1">
                    {net.violations}
                  </div>
                </div>
              </div>

              <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400"
                  style={{ width: `${Math.min(100, net.compliancePct)}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-cyan-400" />
                  <span className="num-en">
                    SLA: DL ≥ {net.sla_min_download} Mbps | Ping ≤ {net.sla_max_ping} ms
                  </span>
                </span>
                <span className="num-en">{net.totalEvaluated} سجل</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
