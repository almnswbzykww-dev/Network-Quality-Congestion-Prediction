export type PageId =
  | 'dashboard'
  | 'live'
  | 'collect'
  | 'data-viewer'
  | 'clean'
  | 'eda'
  | 'anomaly'
  | 'forecast'
  | 'evaluation'
  | 'charts'
  | 'results'
  | 'report'
  | 'networks'
  | 'devices'
  | 'alerts'
  | 'settings'
  | 'about';

export interface TabItem {
  id: PageId;
  title: string;
  parentId?: PageId;
}

export interface NetworkMeasurement {
  id: number;
  timestamp: string;
  download_speed: number | null;
  upload_speed: number | null;
  ping: number | null;
  latency: number | null;
  jitter: number | null;
  packet_loss: number | null;
  network_status: string;
  source_type: string;
  is_synthetic: number;
  is_anomaly: number;
  anomaly_score: number;
  congestion_probability: number;
  prediction: string;
  is_cleaned: number;
  created_at: string;
}

export interface NetworkScanResult {
  online: boolean;
  error?: string;
  probeTarget: string;
  download_speed: number | null;
  upload_speed: number | null;
  ping: number | null;
  latency: number | null;
  packet_loss: number | null;
  congestionProbability: number;
  riskLevel: 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج';
  measurement?: NetworkMeasurement | null;
}

export interface NetworkProfile {
  id: number;
  name: string;
  location: string;
  url: string;
  isp: string;
  sla_min_download: number;
  sla_min_upload: number;
  sla_max_ping: number;
  sla_max_packet_loss: number;
  is_active: number;
  last_download?: number | null;
  last_upload?: number | null;
  last_ping?: number | null;
  last_congestion?: number | null;
  last_scan_at?: string | null;
  created_at: string;
}

export interface AvailableNetworkItem {
  key: string;
  savedId: number | null;
  name: string;
  interfaceName: string;
  ipAddress: string;
  cidr: string;
  mac: string;
  connectionType: string;
  isp: string;
  reachable: boolean;
  isActive: boolean;
  latencyMs?: number | null;
  trafficInfo?: string;
}

export interface DeviceRecord {
  id: number;
  name: string;
  device_type: 'Router' | 'Switch' | 'Access Point' | 'Server' | 'Gateway' | 'Client';
  ip_address: string;
  mac_address: string;
  host_target: string;
  network_name: string;
  status: 'online' | 'degraded' | 'offline' | 'unknown';
  latency_ms: number | null;
  open_ports?: number[];
  weaknesses?: string[];
  faults?: string[];
  solutions?: string[];
  source_mode?: string;
  last_checked: string | null;
}

export interface AlertRecord {
  id: number;
  timestamp: string;
  alert_type: string;
  severity: 'info' | 'warning' | 'critical';
  message: string;
  metric_value: string;
  acknowledged: number;
}

export interface IncidentRecord {
  id: number;
  title: string;
  network_name: string;
  device_name: string;
  severity: 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج';
  cause: string;
  status: 'مفتوحة' | 'قيد المعالجة' | 'تم الحل';
  resolution: string;
  created_at: string;
}

export interface AppSettings {
  collection_interval_min: number;
  ping_warning: number;
  ping_critical: number;
  download_min: number;
  upload_min: number;
  packet_loss_max: number;
  if_contamination: number;
  if_trees: number;
  forecast_horizon_hours: number;
  congestion_threshold: number;
  theme: 'dark' | 'light';
  language: 'ar' | 'ar-en';
  user_name: string;
  user_role: string;
  monitoring_active: number;
}

export interface CleaningLog {
  id: number;
  timestamp: string;
  action: string;
  rows_affected: number;
  details: string;
}

export interface QualitySnapshot {
  totalRows: number;
  cleanedRows: number;
  missingTotal: number;
  duplicateCount: number;
  outlierCount: number;
  invalidCount: number;
  impossibleCount: number;
}

export interface DataQualityReport {
  totalRows: number;
  cleanedRows: number;
  uncleanedRows: number;
  missingValues: {
    total: number;
    download_speed: number;
    upload_speed: number;
    ping: number;
    latency: number;
    jitter: number;
    packet_loss: number;
  };
  duplicateCount: number;
  outlierCount: number;
  outlierIds: number[];
  invalidTypeCount: number;
  impossibleValueCount: number;
  datasetValidated: boolean;
  timeRange: {
    start: string | null;
    end: string | null;
    durationHours: number;
  };
  sourceBreakdown: Record<string, number>;
  logs: CleaningLog[];
}

export interface MetricStats {
  metric: string;
  label: string;
  unit: string;
  count: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  stdDev: number;
  variance: number;
  p25: number;
  p75: number;
  p90: number;
  p95: number;
}

export interface HourlyBucket {
  hour: number;
  label: string;
  count: number;
  avgDownload: number;
  avgUpload: number;
  avgPing: number;
  avgLatency: number;
  avgJitter: number;
  avgPacketLoss: number;
  avgCongestion: number;
  classification: 'أفضل وقت' | 'وقت مقبول' | 'وقت مزدحم' | 'وقت اختناق';
}

export interface DailyBucket {
  dayIndex: number;
  dayName: string;
  count: number;
  avgDownload: number;
  avgUpload: number;
  avgPing: number;
  avgCongestion: number;
}

export interface EDAReport {
  totalAnalyzed: number;
  cleanedUsed: number;
  stats: MetricStats[];
  hourly: HourlyBucket[];
  daily: DailyBucket[];
  correlation: {
    labels: string[];
    keys: string[];
    matrix: number[][];
  };
  distribution: {
    downloadBins: { range: string; count: number }[];
    pingBins: { range: string; count: number }[];
    packetLossBins: { range: string; count: number }[];
  };
  trendAnalysis: {
    downloadSlope: number;
    pingSlope: number;
    congestionSlope: number;
    downloadTrendLabel: string;
    pingTrendLabel: string;
    congestionTrendLabel: string;
    peakHours: {
      hour: number;
      label: string;
      avgCongestion: number;
      avgDownload: number;
      avgPing: number;
    }[];
  };
}

export interface AnomalyReport {
  sufficientData: boolean;
  insufficientMessage?: string;
  total: number;
  normalCount: number;
  anomalyCount: number;
  anomalyPercentage: number;
  avgScore: number;
  maxScore: number;
  contaminationUsed: number;
  nTreesUsed: number;
  points: NetworkMeasurement[];
  anomalies: NetworkMeasurement[];
}

export interface ForecastPoint {
  hourOffset: number;
  timestamp: string;
  label: string;
  predictedCongestion: number;
  confidenceLower: number;
  confidenceUpper: number;
  predictedDownload: number;
  predictedPing: number;
  riskLevel: 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج';
}

export interface BacktestPoint {
  timestamp: string;
  label: string;
  split: 'validation' | 'test';
  actualCongestion: number;
  forecastCongestion: number;
  error: number;
}

export interface FeatureInfo {
  name: string;
  label: string;
  description: string;
  correlationWithCongestion: number;
  importanceWeight: number;
}

export interface ConfusionMatrixCounts {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  threshold: number;
}

export interface ModelBenchmarkResult {
  id: 'moving_average' | 'exponential_smoothing' | 'ridge_features' | 'gradient_boosting';
  name: string;
  arabicName: string;
  family: string;
  valMae: number;
  valRmse: number;
  mae: number;
  rmse: number;
  mape: number;
  r2: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  confusionMatrix: ConfusionMatrixCounts;
  selected: boolean;
}

export interface ModelEvaluationReport {
  sufficientData: boolean;
  insufficientMessage?: string;
  totalCleanRows: number;
  splitSizes: {
    train: number;
    validation: number;
    test: number;
  };
  features: FeatureInfo[];
  models: ModelBenchmarkResult[];
  winningModelId: string;
  winningModelName: string;
  regressionMetrics: {
    mae: number;
    rmse: number;
    mape: number;
    r2: number;
  };
  classificationMetrics: {
    accuracy: number;
    precision: number;
    recall: number;
    f1: number;
    confusionMatrix: ConfusionMatrixCounts;
  };
  actualVsPredictedTest: BacktestPoint[];
  explanation: string;
}

export interface ForecastInterpretation {
  headline: string;
  willCongest: boolean;
  expectedTime: string;
  probability: number;
  riskLevel: 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج';
  drivers: string[];
  recommendation: string;
}

export interface ForecastReport {
  sufficientData: boolean;
  insufficientMessage?: string;
  selectedModelName: string;
  currentProbability: number;
  riskLevel: 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج';
  expectedPeak: {
    label: string;
    timestamp: string;
    probability: number;
  };
  expectedLowPeriod: {
    label: string;
    timestamp: string;
    probability: number;
  };
  modelMetrics: {
    mae: number;
    rmse: number;
    mape: number;
    r2: number;
    accuracy: number;
    f1: number;
    horizonHours: number;
    sampleSize: number;
  };
  featuresUsed: FeatureInfo[];
  interpretation: ForecastInterpretation;
  evaluation: ModelEvaluationReport;
  forecast: ForecastPoint[];
  backtest: BacktestPoint[];
}

export interface InsightsReport {
  hasData: boolean;
  totalRecords: number;
  realCount: number;
  importedCount: number;
  syntheticCount: number;
  primaryFinding: string;
  dropPeriod: {
    label: string;
    avgDownload: number;
    avgCongestion: number;
  };
  highestPing: {
    value: number;
    timestamp: string;
  };
  lowestDownload: {
    value: number;
    timestamp: string;
  };
  mostStablePeriod: {
    label: string;
    pingStdDev: number;
    avgDownload: number;
  };
  highestCongestion: {
    probability: number;
    label: string;
  };
  bestTaskWindow: {
    startLabel: string;
    endLabel: string;
    rangeText: string;
    avgDownload: number;
    avgPing: number;
    avgCongestion: number;
  };
  hourlyClassification: HourlyBucket[];
  observations: { text: string; severity: 'good' | 'warn' | 'critical' }[];
  recommendations: { text: string; priority: 'high' | 'medium' | 'low' }[];
  finalDecision: string;
}

export interface DashboardPayload {
  server: {
    status: 'running';
    host: string;
    port: number;
    internetAvailable: boolean;
    lastChecked: string;
  };
  latest: NetworkMeasurement | null;
  deltas: {
    downloadPct: number;
    uploadPct: number;
    pingPct: number;
  };
  series24h: {
    timestamp: string;
    label: string;
    download: number;
    upload: number;
    ping: number;
    congestion: number;
  }[];
  congestionProbability: number;
  riskLevel: 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج';
  sufficientModelData: boolean;
  anomalyCount: number;
  modelPerformance: {
    sufficientData: boolean;
    modelName: string;
    mae: number;
    rmse: number;
    r2: number;
    accuracy: number;
    f1: number;
  };
  timeForecast: ForecastPoint[];
  expectedPeak: {
    label: string;
    probability: number;
  };
  observations: { text: string; severity: 'good' | 'warn' | 'critical' }[];
  bestTaskWindow: {
    rangeText: string;
    label: string;
  };
  recommendations: { text: string; priority: 'high' | 'medium' | 'low' }[];
  dataSummary: {
    total: number;
    cleanedCount: number;
    realCount: number;
    importedCount: number;
    syntheticCount: number;
    durationHours: number;
    lastTimestamp: string | null;
  };
  settings: AppSettings;
}
