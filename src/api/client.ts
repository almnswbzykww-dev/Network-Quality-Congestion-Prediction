import type {
  AlertRecord,
  AnomalyReport,
  AppSettings,
  AvailableNetworkItem,
  DashboardPayload,
  DataQualityReport,
  DeviceRecord,
  EDAReport,
  ForecastReport,
  IncidentRecord,
  InsightsReport,
  ModelEvaluationReport,
  NetworkMeasurement,
  NetworkProfile,
  NetworkScanResult,
  QualitySnapshot,
} from '../types/network';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers ?? {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getHealth: () =>
    request<{
      status: string;
      host: string;
      port: number;
      dbConnected: boolean;
      dbRecords: number;
      dbPath?: string;
      internetAvailable: boolean;
      serverTime: string;
    }>('/api/health'),

  getDashboard: (range = '24h') =>
    request<DashboardPayload>(`/api/dashboard?range=${encodeURIComponent(range)}`),

  getMeasurements: (limit = 500, source = 'all') =>
    request<{ count: number; measurements: NetworkMeasurement[] }>(
      `/api/measurements?limit=${limit}&source=${encodeURIComponent(source)}`
    ),

  runLiveProbe: () =>
    request<{
      online: boolean;
      error?: string;
      measuredAt?: string;
      probeTarget?: string;
      measurement?: NetworkMeasurement;
    }>('/api/probe', { method: 'POST' }),

  generateSynthetic: (hours: number, intervalMinutes: number, includeDirty = false) =>
    request<{ inserted: number; includeDirty: boolean; message: string }>(
      '/api/measurements/synthetic',
      {
        method: 'POST',
        body: JSON.stringify({ hours, intervalMinutes, includeDirty }),
      }
    ),

  importFile: (fileName: string, contentBase64: string) =>
    request<{ inserted: number; sourceType: string; message: string }>('/api/import', {
      method: 'POST',
      body: JSON.stringify({ fileName, contentBase64 }),
    }),

  importFileStream: async (file: File) => {
    const res = await fetch(`/api/import-file?fileName=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'x-file-name': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
    }
    return data as { inserted: number; sourceType: string; message: string };
  },

  deleteMeasurements: (scope: 'synthetic' | 'all') =>
    request<{ deleted: number; message: string }>(`/api/measurements?scope=${scope}`, {
      method: 'DELETE',
    }),

  resetAllProgramData: () =>
    request<{ ok: boolean; message: string }>('/api/program/reset', {
      method: 'POST',
    }),

  inspectDataQuality: () => request<DataQualityReport>('/api/clean/inspect'),

  executeCleaning: (
    operation:
      | 'impute_missing'
      | 'remove_duplicates'
      | 'handle_outliers'
      | 'normalize_types'
      | 'correct_invalid'
      | 'validate_dataset'
      | 'mark_cleaned'
      | 'clean_all'
  ) =>
    request<{
      before: QualitySnapshot;
      after: QualitySnapshot;
      changes: {
        imputed: number;
        duplicatesRemoved: number;
        outliersHandled: number;
        typesNormalized: number;
        invalidCorrected: number;
        markedCleaned: number;
      };
      summaryText: string;
      report: DataQualityReport;
    }>('/api/clean/execute', {
      method: 'POST',
      body: JSON.stringify({ operation }),
    }),

  getEDA: () => request<EDAReport>('/api/eda'),

  getAnomalies: () => request<AnomalyReport>('/api/ml/anomalies'),

  runIsolationForest: (contamination?: number, nTrees?: number) =>
    request<AnomalyReport>('/api/ml/isolation-forest', {
      method: 'POST',
      body: JSON.stringify({ contamination, nTrees }),
    }),

  getForecast: (horizon?: number) =>
    request<ForecastReport>(
      horizon ? `/api/ml/forecast?horizon=${horizon}` : '/api/ml/forecast'
    ),

  runForecast: (horizonHours: number) =>
    request<ForecastReport>('/api/ml/forecast', {
      method: 'POST',
      body: JSON.stringify({ horizonHours }),
    }),

  getModelEvaluation: () => request<ModelEvaluationReport>('/api/ml/evaluation'),

  getInsights: () => request<InsightsReport>('/api/insights'),

  reanalyzeAll: () =>
    request<{
      dashboard: DashboardPayload;
      forecast: ForecastReport;
      insights: InsightsReport;
      message: string;
    }>('/api/reanalyze', { method: 'POST' }),

  getSettings: () => request<AppSettings>('/api/settings'),

  saveSettings: (patch: Partial<AppSettings>) =>
    request<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  toggleMonitoring: (active: boolean) =>
    request<{ monitoring_active: number }>('/api/monitoring/toggle', {
      method: 'POST',
      body: JSON.stringify({ active }),
    }),

  downloadBackup: () => request<Record<string, unknown>>('/api/backup'),

  restoreBackup: (payload: Record<string, unknown>) =>
    request<{ restored: number; message: string }>('/api/restore', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  patchMeasurement: (id: number, patch: Partial<NetworkMeasurement>) =>
    request<{ measurement: NetworkMeasurement }>(`/api/measurements/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getNetworks: () =>
    request<{
      networks: (NetworkProfile & {
        compliancePct: number;
        violations: number;
        totalEvaluated: number;
      })[];
    }>('/api/networks'),

  discoverAvailableNetworks: () =>
    request<{
      internetAvailable: boolean;
      available: AvailableNetworkItem[];
    }>('/api/networks/discover', { method: 'POST' }),

  createNetwork: (body: Partial<NetworkProfile>) =>
    request<{ id: number; network: NetworkProfile; scan: NetworkScanResult }>('/api/networks', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  connectAndScanNetwork: (body: { id?: number | null; name: string; isp?: string }) =>
    request<{ id: number; network: NetworkProfile; scan: NetworkScanResult }>('/api/networks/connect-scan', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  activateNetwork: (id: number) =>
    request<{ ok: boolean; scan: NetworkScanResult }>(`/api/networks/${id}/activate`, { method: 'POST' }),

  toggleNetworkPower: (id: number, active?: boolean) =>
    request<{
      ok: boolean;
      is_active: number;
      monitoring_active: number;
      scan: NetworkScanResult | null;
    }>(`/api/networks/${id}/toggle`, {
      method: 'POST',
      body: JSON.stringify(active === undefined ? {} : { active }),
    }),

  deleteNetwork: (id: number) =>
    request<{ ok: boolean; id: number; message: string }>(`/api/networks/${id}`, {
      method: 'DELETE',
    }),

  getDevices: () => request<{ devices: DeviceRecord[] }>('/api/devices'),

  discoverDevices: () =>
    request<{ addedCount: number; devices: DeviceRecord[] }>('/api/devices/discover', {
      method: 'POST',
    }),

  addDevice: (body: Partial<DeviceRecord>) =>
    request<{ id: number; device: DeviceRecord }>('/api/devices', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  checkDevice: (id: number) =>
    request<{ device: DeviceRecord }>(`/api/devices/${id}/check`, { method: 'POST' }),

  getAlertsAndIncidents: () =>
    request<{ alerts: AlertRecord[]; incidents: IncidentRecord[] }>('/api/alerts'),

  createIncident: (body: Partial<IncidentRecord>) =>
    request<{ id: number }>('/api/incidents', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateIncident: (id: number, body: { status: string; resolution: string }) =>
    request<{ ok: boolean }>(`/api/incidents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
};
