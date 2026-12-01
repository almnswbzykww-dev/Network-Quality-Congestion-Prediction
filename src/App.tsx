import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Globe,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Router,
  Table,
  Target,
  User,
  Wifi,
  X,
} from 'lucide-react';
import { api } from './api/client';
import type { DashboardPayload, NetworkMeasurement, PageId } from './types/network';
import { safeDateTimeEnGb } from './utils/date';
import {
  CitySkylineVector,
  NetworkGlobeEmblem,
  SidebarIconAnomalyTriangle,
  SidebarIconBars,
  SidebarIconBrain,
  SidebarIconBroom,
  SidebarIconDatabase,
  SidebarIconGear,
  SidebarIconHome,
  SidebarIconInfo,
  SidebarIconLightbulb,
  SidebarIconLiveTower,
  SidebarIconPieChart,
  SidebarIconReport,
} from './components/Graphics';
import { DashboardPage } from './pages/DashboardPage';
import { LiveMonitoringPage } from './pages/LiveMonitoringPage';
import { DataCollectionPage } from './pages/DataCollectionPage';
import { DataViewerPage } from './pages/DataViewerPage';
import { DataCleaningPage } from './pages/DataCleaningPage';
import { EDAPage } from './pages/EDAPage';
import { AnomalyPage } from './pages/AnomalyPage';
import { ForecastPage } from './pages/ForecastPage';
import { ModelEvaluationPage } from './pages/ModelEvaluationPage';
import { VisualizationsPage } from './pages/VisualizationsPage';
import { ResultsPage } from './pages/ResultsPage';
import { ReportPage } from './pages/ReportPage';
import { NetworksPage } from './pages/NetworksPage';
import { DevicesClientsPage } from './pages/DevicesClientsPage';
import { AlertsIncidentsPage } from './pages/AlertsIncidentsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AboutPage } from './pages/AboutPage';

interface NavEntry {
  id: PageId;
  label: string;
  tabTitle: string;
  icon: React.ReactNode;
  showInSidebar?: boolean;
}

const NAV_ITEMS: NavEntry[] = [
  {
    id: 'dashboard',
    label: 'لوحة التحكم',
    tabTitle: 'لوحة التحكم',
    icon: <SidebarIconHome className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'live',
    label: 'مراقبة الشبكة المباشرة',
    tabTitle: 'مراقبة الشبكة المباشرة',
    icon: <SidebarIconLiveTower className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'collect',
    label: 'جمع البيانات',
    tabTitle: 'جمع البيانات',
    icon: <SidebarIconDatabase className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'data-viewer',
    label: 'عارض البيانات',
    tabTitle: 'عارض البيانات',
    icon: <Table className="w-5 h-5 text-cyan-300" />,
    showInSidebar: false,
  },
  {
    id: 'clean',
    label: 'تنظيف وتجهيز البيانات',
    tabTitle: 'تنظيف وتصحيح البيانات',
    icon: <SidebarIconBroom className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'eda',
    label: 'التحليل الاستكشافي',
    tabTitle: 'التحليل الاستكشافي',
    icon: <SidebarIconBars className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'anomaly',
    label: 'اكتشاف الشذوذ',
    tabTitle: 'اكتشاف الشذوذ',
    icon: <SidebarIconAnomalyTriangle className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'forecast',
    label: 'التنبؤ بالاختناق',
    tabTitle: 'التنبؤ بالاختناق',
    icon: <SidebarIconBrain className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'charts',
    label: 'الرسوم والتصورات',
    tabTitle: 'الرسوم والتصورات',
    icon: <SidebarIconPieChart className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'results',
    label: 'النتائج والتوصيات',
    tabTitle: 'النتائج والتوصيات',
    icon: <SidebarIconLightbulb className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'report',
    label: 'التقرير النهائي',
    tabTitle: 'التقرير النهائي',
    icon: <SidebarIconReport className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'evaluation',
    label: 'تقييم النماذج',
    tabTitle: 'تقييم ومقارنة النماذج',
    icon: <Target className="w-5 h-5 text-emerald-400" />,
    showInSidebar: true,
  },
  {
    id: 'networks',
    label: 'إدارة الشبكات و SLA',
    tabTitle: 'إدارة الشبكات',
    icon: <Globe className="w-5 h-5 text-sky-400" />,
    showInSidebar: true,
  },
  {
    id: 'devices',
    label: 'الأجهزة والعملاء',
    tabTitle: 'الأجهزة والعملاء',
    icon: <Router className="w-5 h-5 text-cyan-300" />,
    showInSidebar: true,
  },
  {
    id: 'alerts',
    label: 'التنبيهات والحوادث',
    tabTitle: 'التنبيهات والحوادث',
    icon: <Bell className="w-5 h-5 text-amber-400" />,
    showInSidebar: true,
  },
  {
    id: 'settings',
    label: 'الإعدادات',
    tabTitle: 'الإعدادات',
    icon: <SidebarIconGear className="w-6 h-6" />,
    showInSidebar: true,
  },
  {
    id: 'about',
    label: 'حول المشروع',
    tabTitle: 'حول المشروع',
    icon: <SidebarIconInfo className="w-6 h-6" />,
    showInSidebar: true,
  },
];

export default function App() {
  const [windowStack, setWindowStack] = useState<PageId[]>(['dashboard']);
  const activePage = windowStack[windowStack.length - 1] ?? 'dashboard';
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [range, setRange] = useState<string>('24h');
  const [serverOnline, setServerOnline] = useState<boolean>(true);
  const [isMonitoring, setIsMonitoring] = useState<boolean>(false);
  const [reanalyzing, setReanalyzing] = useState<boolean>(false);
  const [clock, setClock] = useState<Date>(() => new Date());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState<number>(0);

  const monitorTimerRef = useRef<number | null>(null);
  const autoConnectedRef = useRef<boolean>(false);
  const userManuallyStoppedRef = useRef<boolean>(false);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3800);
  };

  const fetchDashboard = useCallback(
    async (selectedRange = range) => {
      try {
        const payload = await api.getDashboard(selectedRange);
        setDashboard(payload);
        setServerOnline(true);
        setIsMonitoring(payload.settings.monitoring_active === 1);
        if (payload.settings.theme === 'light') {
          document.documentElement.classList.remove('dark');
        } else {
          document.documentElement.classList.add('dark');
        }
        return payload;
      } catch {
        setServerOnline(false);
        return null;
      }
    },
    [range]
  );

  useEffect(() => {
    fetchDashboard(range);
  }, [fetchDashboard, range, dataVersion]);

  const runProbeOnce = useCallback(async (): Promise<{
    online: boolean;
    error?: string;
    measurement?: NetworkMeasurement;
  }> => {
    const res = await api.runLiveProbe();
    await fetchDashboard(range);
    setDataVersion((v) => v + 1);
    return res;
  }, [fetchDashboard, range]);

  // Auto-start live monitoring immediately when connected to a network
  useEffect(() => {
    if (
      dashboard &&
      dashboard.server.internetAvailable &&
      !autoConnectedRef.current &&
      !userManuallyStoppedRef.current
    ) {
      autoConnectedRef.current = true;
      setIsMonitoring(true);
      api.toggleMonitoring(true).catch(() => {});
      const lastTs = dashboard.dataSummary.lastTimestamp
        ? Date.parse(dashboard.dataSummary.lastTimestamp)
        : 0;
      if (!lastTs || Date.now() - lastTs > 90_000) {
        runProbeOnce().catch(() => {});
      }
    }
  }, [dashboard, runProbeOnce]);

  useEffect(() => {
    const clockTimer = window.setInterval(() => setClock(new Date()), 1000);
    const healthTimer = window.setInterval(async () => {
      try {
        await api.getHealth();
        setServerOnline(true);
      } catch {
        setServerOnline(false);
      }
    }, 20_000);
    return () => {
      window.clearInterval(clockTimer);
      window.clearInterval(healthTimer);
    };
  }, []);

  useEffect(() => {
    if (monitorTimerRef.current) {
      window.clearInterval(monitorTimerRef.current);
      monitorTimerRef.current = null;
    }
    if (isMonitoring) {
      const intervalMs = Math.max(10_000, (dashboard?.settings.collection_interval_min ?? 1) * 60_000);
      const effectiveMs = activePage === 'live' ? Math.min(15_000, intervalMs) : intervalMs;
      monitorTimerRef.current = window.setInterval(() => {
        runProbeOnce().catch(() => {});
      }, effectiveMs);
    }
    return () => {
      if (monitorTimerRef.current) {
        window.clearInterval(monitorTimerRef.current);
        monitorTimerRef.current = null;
      }
    };
  }, [isMonitoring, activePage, dashboard?.settings.collection_interval_min, runProbeOnce]);

  // Direct root page switch: clears child stack without accumulating unrelated sidebar tabs
  const openPage = (id: PageId) => {
    setWindowStack([id]);
  };

  // Parent -> Child drilldown preserving parent state and preventing duplicate windows for the same PageId
  const openChildWindow = (childId: PageId, parentId: PageId) => {
    setWindowStack((prev) => {
      const existingIdx = prev.indexOf(childId);
      if (existingIdx !== -1) {
        return prev.slice(0, existingIdx + 1);
      }
      const parentIdx = prev.indexOf(parentId);
      const base = parentIdx !== -1 ? prev.slice(0, parentIdx + 1) : [...prev, parentId];
      return [...base, childId];
    });
  };

  const navigateBack = () => {
    setWindowStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : ['dashboard']));
  };

  const jumpToStackIndex = (idx: number) => {
    setWindowStack((prev) => prev.slice(0, idx + 1));
  };

  const handleStartMonitoring = async () => {
    userManuallyStoppedRef.current = false;
    setIsMonitoring(true);
    try {
      await api.toggleMonitoring(true);
      showToast('تم بدء المراقبة المباشرة وتفعيل القياس الدوري.');
      const probeRes = await runProbeOnce();
      if (!probeRes.online) {
        showToast(probeRes.error || 'يعمل النظام محلياً بدون إنترنت.');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر بدء المراقبة.');
    }
  };

  const handleStopMonitoring = async () => {
    userManuallyStoppedRef.current = true;
    setIsMonitoring(false);
    try {
      await api.toggleMonitoring(false);
      showToast('تم إيقاف المراقبة الدورية.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إيقاف المراقبة.');
    }
  };

  const handleReanalyze = async () => {
    setReanalyzing(true);
    try {
      const res = await api.reanalyzeAll();
      setDashboard(res.dashboard);
      setDataVersion((v) => v + 1);
      showToast(res.message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إعادة تشغيل التحليل.');
    } finally {
      setReanalyzing(false);
    }
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const isDark = (dashboard?.settings.theme ?? 'dark') === 'dark';

  const dateStr = clock.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const timeStr = clock.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  const lastUpdateStr = dashboard?.dataSummary.lastTimestamp
    ? safeDateTimeEnGb(dashboard.dataSummary.lastTimestamp, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
      })
    : `${dateStr} ${timeStr}`;

  const currentNavTitle = NAV_ITEMS.find((n) => n.id === activePage)?.tabTitle ?? activePage;

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden select-none relative ${
        isDark ? 'app-canvas-dark text-slate-100' : 'app-canvas-light text-slate-900'
      }`}
      dir="ltr"
    >
      {/* Fixed Full-Viewport Reference Background Layer */}
      {isDark && (
        <div className="fixed inset-0 pointer-events-none z-0 overflow-hidden" aria-hidden="true">
          <div className="absolute -top-24 left-1/4 w-[760px] h-[380px] rounded-full bg-sky-500/20 blur-[125px]" />
          <div className="absolute top-10 right-10 w-[560px] h-[320px] rounded-full bg-blue-600/18 blur-[115px]" />
          <div className="absolute bottom-0 left-1/3 w-[780px] h-[280px] rounded-full bg-cyan-500/15 blur-[125px]" />
          <svg
            className="absolute inset-0 w-full h-full opacity-25"
            viewBox="0 0 1600 900"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id="bgWave1" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0" />
                <stop offset="45%" stopColor="#22d3ee" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M 0 140 Q 420 40 820 130 T 1600 85"
              fill="none"
              stroke="url(#bgWave1)"
              strokeWidth="2.5"
            />
            <path
              d="M 0 175 Q 460 75 860 155 T 1600 115"
              fill="none"
              stroke="url(#bgWave1)"
              strokeWidth="1.5"
            />
          </svg>
        </div>
      )}

      {/* Top Window Chrome Bar */}
      <div className="relative z-10 h-10 shrink-0 px-4 flex items-center justify-between border-b border-sky-400/25 bg-[#020a1f]/90 backdrop-blur-md no-print">
        <div className="flex items-center gap-3">
          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-cyan-500/35 to-blue-600/35 border border-cyan-400/60 flex items-center justify-center text-cyan-200 shadow-[0_0_12px_rgba(34,211,238,0.45)]">
            <Wifi className="w-4 h-4 wifi-wave-animated" />
          </div>
          <span className="text-sm font-extrabold tracking-wide bg-gradient-to-r from-cyan-300 via-sky-200 to-indigo-300 bg-clip-text text-transparent num-en">
            Smart Network Quality Monitor &amp; Congestion Predictor
          </span>
          {isMonitoring && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[11px] font-extrabold num-en flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              LIVE MONITORING
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-slate-300">
          <button
            type="button"
            onClick={handleToggleFullscreen}
            title="ملء الشاشة"
            className="btn-fx p-1.5 rounded-lg bg-sky-500/15 border border-sky-400/30 hover:bg-sky-500/30 hover:border-cyan-400 text-cyan-200 hover:text-white cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Main Body: Collapsible Left Sidebar + Right Workspace */}
      <div className="relative z-10 flex-1 flex overflow-hidden p-3 gap-4">
        {/* LEFT SIDEBAR — Smooth Single Container Matching Reference Design + Opposite Top-Corner Toggle */}
        <aside
          className={`relative shrink-0 overflow-visible no-print transition-[width] duration-300 ease-in-out ${
            sidebarOpen ? 'w-[250px] xl:w-[268px]' : 'w-[68px]'
          }`}
        >
          {/* Connected Toggle Button in Opposite Top Corner of Sidebar Frame */}
          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            title={sidebarOpen ? 'إغلاق القائمة الجانبية' : 'فتح القائمة الجانبية'}
            aria-label={sidebarOpen ? 'إغلاق القائمة الجانبية' : 'فتح القائمة الجانبية'}
            aria-expanded={sidebarOpen}
            className="btn-fx absolute -right-3.5 top-3.5 z-30 w-7 h-7 rounded-full bg-[#061d4f] border border-cyan-400/75 hover:border-cyan-200 hover:bg-sky-500/45 text-cyan-200 hover:text-white flex items-center justify-center shadow-[0_0_14px_rgba(34,211,238,0.45)] cursor-pointer"
          >
            {sidebarOpen ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>

          <div className="h-full w-full rounded-[24px] flex flex-col justify-between overflow-hidden bg-gradient-to-b from-[#041848]/95 via-[#031136]/96 to-[#020a24]/98 border border-cyan-400/50 shadow-[0_0_26px_rgba(14,165,233,0.32),inset_0_1px_0_rgba(125,211,252,0.28)]">
            {/* Top Glowing Globe Emblem + Smart Network Title */}
            {sidebarOpen ? (
              <div className="shrink-0 pt-3 pb-2.5 px-3 flex flex-col items-center text-center">
                <NetworkGlobeEmblem className="w-[74px] h-[74px] -my-1" />
                <div className="text-[17px] font-extrabold text-white tracking-tight num-en leading-tight mt-0.5">
                  Smart Network
                </div>
                <div className="text-xs font-bold text-[#22d3ee] num-en">
                  Monitor &amp; Predict
                </div>
              </div>
            ) : (
              <div className="shrink-0 pt-3 pb-2 flex flex-col items-center">
                <NetworkGlobeEmblem className="w-10 h-10" />
                <div className="w-8 h-px bg-sky-400/25 mt-2" />
              </div>
            )}

            {/* Navigation List matching exact reference icons & order (normal font weight) */}
            <nav
              className={`flex-1 overflow-y-auto flex flex-col ${
                sidebarOpen ? 'px-3 py-1 gap-0.5' : 'items-center px-1.5 py-1 gap-1'
              }`}
            >
              {NAV_ITEMS.filter((n) => n.showInSidebar).map((item) => {
                const isActive = activePage === item.id;
                if (!sidebarOpen) {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openPage(item.id)}
                      title={item.label}
                      className={`btn-fx w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer transition-all shrink-0 ${
                        isActive
                          ? 'bg-gradient-to-r from-[#22e5ff] via-[#0ea5e9] to-[#024ed8] text-white shadow-[0_4px_14px_rgba(34,211,238,0.45)]'
                          : 'hover:bg-sky-500/20'
                      }`}
                    >
                      {item.icon}
                    </button>
                  );
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openPage(item.id)}
                    className={`nav-btn-fx w-full px-3.5 py-2 flex items-center gap-3 cursor-pointer whitespace-nowrap transition-all font-normal ${
                      isActive
                        ? 'rounded-2xl bg-gradient-to-r from-[#22e5ff] via-[#0ea5e9] to-[#024ed8] text-white text-[15px] shadow-[0_4px_20px_rgba(34,211,238,0.48)] border border-cyan-300/60 my-0.5'
                        : 'rounded-xl text-white/95 hover:bg-sky-500/18 hover:text-white text-[14.5px] border border-transparent'
                    }`}
                  >
                    <span className="w-6 h-6 flex items-center justify-center shrink-0">
                      {item.icon}
                    </span>
                    <span className="flex-1 text-center truncate pr-1 font-normal" dir="rtl">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </nav>

            {/* Bottom Glowing Neon City Skyline */}
            {sidebarOpen && (
              <div className="shrink-0 pointer-events-none overflow-hidden rounded-b-[24px] -mt-1">
                <CitySkylineVector className="w-full h-16" />
              </div>
            )}
          </div>
        </aside>

        {/* RIGHT MAIN CONTENT AREA */}
        <main className="flex-1 flex flex-col min-w-0 overflow-hidden gap-2.5">
          {/* Header Banner: Animated Ornate Gradient App Name + TOP Date & Timestamp + Profile */}
          <header className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-2 pt-0.5 no-print">
            {/* Decorative Left Globe */}
            <div className="hidden xl:flex items-center opacity-95">
              <NetworkGlobeEmblem className="w-16 h-16" />
            </div>

            {/* Center Title with Animated Intertwined Colors & Decorative Filigree */}
            <div className="flex-1 text-center min-w-[260px] flex flex-col items-center justify-center relative py-0.5" dir="rtl">
              <h1 className="title-ornate-animated text-xl md:text-2xl xl:text-[29px] font-extrabold leading-tight tracking-wide px-3">
                نظام مراقبة جودة الشبكة والإنترنت
              </h1>
              <div className="flex items-center justify-center gap-2.5 mt-0.5 w-full max-w-md">
                <span className="ornate-divider-line flex-1 h-[2px] rounded-full bg-gradient-to-l from-cyan-400 via-purple-400 to-transparent" />
                <span className="text-cyan-300 text-xs animate-pulse">✦</span>
                <div className="subtitle-ornate-animated text-base md:text-lg xl:text-xl font-extrabold leading-tight">
                  والتنبؤ بالإختناق
                </div>
                <span className="text-fuchsia-300 text-xs animate-pulse">✦</span>
                <span className="ornate-divider-line flex-1 h-[2px] rounded-full bg-gradient-to-r from-emerald-400 via-sky-400 to-transparent" />
              </div>
            </div>

            {/* Right Top Cards: Full Date/Time/Last-Update + Engineer Profile */}
            <div className="flex items-center gap-2.5 shrink-0">
              <div className="glass-panel rounded-2xl px-3.5 py-2 flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/25 border border-sky-400/40 flex items-center justify-center text-cyan-300">
                  <Calendar className="w-5 h-5" />
                </div>
                <div className="flex flex-col text-right">
                  <span className="text-xs font-extrabold text-white num-en">
                    {dateStr} • {timeStr}
                  </span>
                  <span className="text-[11px] font-semibold text-cyan-300 num-en">
                    آخر قياس: {lastUpdateStr}
                  </span>
                </div>
              </div>

              <div className="glass-panel rounded-2xl px-3.5 py-2 flex items-center gap-2.5" dir="rtl">
                <div className="flex flex-col text-right">
                  <span className="text-xs font-extrabold text-white">
                    {dashboard?.settings.user_name ?? 'المهندس زكريا'}
                  </span>
                  <span className="text-[11px] font-semibold text-slate-300">
                    {dashboard?.settings.user_role ?? 'مدير النظام'}
                  </span>
                </div>
                <div className="relative w-9 h-9 rounded-full bg-gradient-to-br from-cyan-400 to-blue-600 p-0.5 flex items-center justify-center">
                  <div className="w-full h-full rounded-full bg-slate-900 flex items-center justify-center text-cyan-200">
                    <User className="w-5 h-5" />
                  </div>
                  <span
                    className={`absolute -bottom-0.5 -left-0.5 w-3 h-3 rounded-full border-2 border-slate-950 ${
                      serverOnline ? 'bg-emerald-400' : 'bg-red-500'
                    }`}
                  />
                </div>
              </div>
            </div>
          </header>

          {/* Parent -> Child Breadcrumb & Navigation Bar */}
          {(activePage !== 'dashboard' || windowStack.length > 1) && (
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 glass-panel rounded-xl no-print" dir="rtl">
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-white">
                <button
                  type="button"
                  onClick={() => openPage('dashboard')}
                  className="text-cyan-300 hover:text-white cursor-pointer"
                >
                  الرئيسية
                </button>
                {windowStack.map((pageId, idx) => {
                  const title = NAV_ITEMS.find((n) => n.id === pageId)?.tabTitle ?? pageId;
                  const isCurrent = idx === windowStack.length - 1;
                  return (
                    <React.Fragment key={`${pageId}-${idx}`}>
                      <ChevronLeft className="w-3.5 h-3.5 text-slate-500" />
                      <button
                        type="button"
                        onClick={() => jumpToStackIndex(idx)}
                        disabled={isCurrent}
                        className={
                          isCurrent
                            ? 'text-white font-extrabold cursor-default'
                            : 'text-sky-300 hover:text-white cursor-pointer'
                        }
                      >
                        {title}
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                {windowStack.length > 1 && (
                  <button
                    type="button"
                    onClick={navigateBack}
                    className="px-3 py-1 rounded-lg bg-sky-500/20 border border-sky-400/40 text-cyan-200 hover:text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                    <span>رجوع للنافذة الأم</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openPage('dashboard')}
                  className="px-2.5 py-1 rounded-lg bg-slate-900/75 border border-slate-700 hover:border-rose-400/60 text-slate-300 hover:text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                  title="إغلاق والعودة للرئيسية"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{windowStack.length > 1 ? 'إغلاق للرئيسية' : currentNavTitle === 'لوحة التحكم' ? 'الرئيسية' : 'العودة للرئيسية'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Toast Feedback Banner */}
          {toast && (
            <div
              className="shrink-0 mx-1 rounded-xl bg-cyan-500/20 border border-cyan-400/50 px-4 py-2 text-xs font-bold text-cyan-100 no-print"
              dir="rtl"
            >
              {toast}
            </div>
          )}

          {/* Active Page Viewport (Preserves mounted Parent Windows in windowStack while showing active window) */}
          <div className="flex-1 overflow-y-auto px-1 pb-2 min-h-0">
            {windowStack.map((pageId) => {
              const isVisible = pageId === activePage;
              return (
                <div key={pageId} className={isVisible ? 'block' : 'hidden'}>
                  {pageId === 'dashboard' &&
                    (dashboard ? (
                      <DashboardPage
                        data={dashboard}
                        range={range}
                        onRangeChange={setRange}
                        onOpenPage={openPage}
                      />
                    ) : (
                      <div className="glass-panel rounded-2xl p-10 text-center text-base text-slate-300" dir="rtl">
                        جاري الاتصال بالخادم المحلي وتحميل البيانات من SQLite...
                      </div>
                    ))}

                  {pageId === 'live' && (
                    <LiveMonitoringPage
                      isMonitoring={isMonitoring}
                      onStartMonitoring={handleStartMonitoring}
                      onStopMonitoring={handleStopMonitoring}
                      onMeasureNow={runProbeOnce}
                      onOpenSettings={openPage}
                      latestMeasurement={dashboard?.latest ?? null}
                      internetAvailable={dashboard?.server.internetAvailable ?? true}
                    />
                  )}

                  {pageId === 'collect' && (
                    <DataCollectionPage
                      intervalMin={dashboard?.settings.collection_interval_min ?? 5}
                      isCollecting={isMonitoring}
                      onIntervalChange={async (min) => {
                        await api.saveSettings({ collection_interval_min: min });
                        setDataVersion((v) => v + 1);
                        showToast(`تم ضبط فترة الجمع إلى ${min} دقيقة.`);
                      }}
                      onStartCollecting={handleStartMonitoring}
                      onStopCollecting={handleStopMonitoring}
                      onMeasureNow={runProbeOnce}
                      onOpenViewer={() => openChildWindow('data-viewer', 'collect')}
                      onDataChanged={() => setDataVersion((v) => v + 1)}
                    />
                  )}

                  {pageId === 'data-viewer' && (
                    <DataViewerPage
                      onOpenCorrection={() => openChildWindow('clean', 'data-viewer')}
                      onDataChanged={() => setDataVersion((v) => v + 1)}
                    />
                  )}

                  {pageId === 'clean' && (
                    <DataCleaningPage
                      onDataChanged={() => setDataVersion((v) => v + 1)}
                      onOpenEDA={() => openChildWindow('eda', 'clean')}
                    />
                  )}

                  {pageId === 'eda' && (
                    <EDAPage
                      key={`eda-${dataVersion}`}
                      onOpenAnomaly={() => openChildWindow('anomaly', 'eda')}
                    />
                  )}

                  {pageId === 'anomaly' && (
                    <AnomalyPage
                      key={`anom-${dataVersion}`}
                      onDataChanged={() => setDataVersion((v) => v + 1)}
                      onOpenForecast={() => openChildWindow('forecast', 'anomaly')}
                    />
                  )}

                  {pageId === 'forecast' && (
                    <ForecastPage
                      key={`fc-${dataVersion}`}
                      onDataChanged={() => setDataVersion((v) => v + 1)}
                      onOpenEvaluation={() => openChildWindow('evaluation', 'forecast')}
                    />
                  )}

                  {pageId === 'evaluation' && (
                    <ModelEvaluationPage
                      key={`eval-${dataVersion}`}
                      onOpenResults={() => openChildWindow('results', 'evaluation')}
                    />
                  )}

                  {pageId === 'charts' && <VisualizationsPage key={`vis-${dataVersion}`} />}

                  {pageId === 'results' && (
                    <ResultsPage
                      key={`res-${dataVersion}`}
                      onOpenReport={() => openChildWindow('report', 'results')}
                    />
                  )}

                  {pageId === 'report' && <ReportPage key={`rep-${dataVersion}`} />}

                  {pageId === 'networks' && (
                    <NetworksPage
                      onNetworkConnected={(scan) => {
                        userManuallyStoppedRef.current = false;
                        setIsMonitoring(true);
                        setDataVersion((v) => v + 1);
                        if (scan.online) {
                          showToast(
                            `تم الاتصال بالشبكة وفحصها: التحميل ${scan.download_speed} Mbps • الرفع ${scan.upload_speed} Mbps • الاختناق ${scan.congestionProbability}%`
                          );
                        }
                      }}
                      onNetworkPowerChanged={(active) => {
                        userManuallyStoppedRef.current = !active;
                        setIsMonitoring(active);
                        setDataVersion((v) => v + 1);
                        showToast(
                          active
                            ? 'تم تشغيل الشبكة وتفعيل المراقبة المباشرة.'
                            : 'تم إيقاف الشبكة وإيقاف المراقبة مؤقتاً.'
                        );
                      }}
                    />
                  )}

                  {pageId === 'devices' && <DevicesClientsPage />}

                  {pageId === 'alerts' && <AlertsIncidentsPage key={`al-${dataVersion}`} />}

                  {pageId === 'settings' && dashboard && (
                    <SettingsPage
                      settings={dashboard.settings}
                      onSettingsUpdated={(s) => {
                        setDashboard((prev) => (prev ? { ...prev, settings: s } : prev));
                        setDataVersion((v) => v + 1);
                      }}
                      onDataChanged={() => setDataVersion((v) => v + 1)}
                    />
                  )}

                  {pageId === 'about' && <AboutPage />}
                </div>
              );
            })}
          </div>

          {/* Bottom Footer: Connection & Offline Mode + Animated Action Controls */}
          <footer className="shrink-0 glass-panel rounded-2xl px-4 py-2 flex flex-wrap items-center justify-between gap-3 no-print">
            <div className="flex flex-wrap items-center gap-3 text-xs sm:text-sm">
              <div className="flex items-center gap-2 font-bold text-slate-100">
                <span
                  className={`w-2.5 h-2.5 rounded-full animate-pulse ${
                    dashboard?.server.internetAvailable ? 'bg-emerald-400' : 'bg-cyan-400'
                  }`}
                />
                <span>
                  {dashboard?.server.internetAvailable
                    ? 'متصل بالشبكة — المراقبة المباشرة نشطة'
                    : 'يعمل محلياً بدون إنترنت (Offline Ready)'}
                </span>
              </div>

              <span className="text-slate-600 hidden sm:inline">|</span>

              <span className="text-slate-200 font-bold hidden sm:inline" dir="rtl">
                مدة المراقبة:{' '}
                <span className="num-en text-cyan-300 font-extrabold">
                  {dashboard?.dataSummary.durationHours ?? 0}
                </span>{' '}
                ساعة
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleReanalyze}
                disabled={reanalyzing}
                className="btn-fx px-3.5 py-1.5 rounded-xl bg-slate-900/90 border border-sky-400/50 hover:border-cyan-400 text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-300 ${reanalyzing ? 'animate-spin' : ''}`} />
                <span>إعادة التحليل</span>
              </button>

              <button
                type="button"
                onClick={handleStopMonitoring}
                disabled={!isMonitoring}
                className="btn-fx px-3.5 py-1.5 rounded-xl bg-slate-900/90 border border-sky-400/50 hover:border-rose-400/70 text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                <Pause className="w-3.5 h-3.5 text-sky-300" />
                <span>إيقاف</span>
              </button>

              <button
                type="button"
                onClick={handleStartMonitoring}
                disabled={isMonitoring}
                className="btn-fx px-4 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500 via-sky-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-[0_0_18px_rgba(14,165,233,0.5)] cursor-pointer disabled:opacity-55"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>بدء المراقبة</span>
              </button>
            </div>
          </footer>
        </main>
      </div>
    </div>
  );
}
