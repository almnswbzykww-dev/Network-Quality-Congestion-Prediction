import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AppSettings, CleaningLog, NetworkMeasurement } from '../src/types/network.js';

function resolveDataDir(): string {
  const envDir = process.env.SNQ_DATA_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  const hasLocalWorkspacePkg = fs.existsSync(path.resolve(process.cwd(), 'package.json'));
  if (process.platform === 'win32' && (process.env.NODE_ENV === 'production' || !hasLocalWorkspacePkg)) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'SmartNetworkQualityMonitor', 'data');
  }
  return path.resolve(process.cwd(), 'data');
}

const DATA_DIR = resolveDataDir();
const DB_PATH = path.join(DATA_DIR, 'network_monitor.db');

export function getDatabasePath(): string {
  return DB_PATH;
}

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS measurements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    download_speed REAL,
    upload_speed REAL,
    ping REAL,
    latency REAL,
    jitter REAL,
    packet_loss REAL,
    network_status TEXT NOT NULL DEFAULT 'جيدة',
    source_type TEXT NOT NULL DEFAULT 'live_probe',
    is_synthetic INTEGER NOT NULL DEFAULT 0,
    is_anomaly INTEGER NOT NULL DEFAULT 0,
    anomaly_score REAL NOT NULL DEFAULT 0,
    congestion_probability REAL NOT NULL DEFAULT 0,
    prediction TEXT NOT NULL DEFAULT 'منخفض',
    is_cleaned INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_measurements_timestamp ON measurements(timestamp);
  CREATE INDEX IF NOT EXISTS idx_measurements_source ON measurements(source_type);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cleaning_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    action TEXT NOT NULL,
    rows_affected INTEGER NOT NULL DEFAULT 0,
    details TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS networks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    location TEXT NOT NULL,
    url TEXT NOT NULL DEFAULT '',
    isp TEXT NOT NULL,
    sla_min_download REAL NOT NULL DEFAULT 15,
    sla_min_upload REAL NOT NULL DEFAULT 4,
    sla_max_ping REAL NOT NULL DEFAULT 60,
    sla_max_packet_loss REAL NOT NULL DEFAULT 2.5,
    is_active INTEGER NOT NULL DEFAULT 1,
    last_download REAL,
    last_upload REAL,
    last_ping REAL,
    last_congestion REAL,
    last_scan_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    device_type TEXT NOT NULL,
    ip_address TEXT NOT NULL,
    mac_address TEXT NOT NULL,
    host_target TEXT NOT NULL,
    network_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unknown',
    latency_ms REAL,
    open_ports TEXT NOT NULL DEFAULT '[]',
    weaknesses TEXT NOT NULL DEFAULT '[]',
    faults TEXT NOT NULL DEFAULT '[]',
    solutions TEXT NOT NULL DEFAULT '[]',
    source_mode TEXT NOT NULL DEFAULT 'manual',
    last_checked TEXT
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    alert_type TEXT NOT NULL,
    severity TEXT NOT NULL,
    message TEXT NOT NULL,
    metric_value TEXT NOT NULL,
    acknowledged INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS incidents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    network_name TEXT NOT NULL,
    device_name TEXT NOT NULL,
    severity TEXT NOT NULL,
    cause TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'مفتوحة',
    resolution TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('measurements', 'jitter', 'REAL');
db.exec(`
  UPDATE measurements
  SET jitter = ROUND(MAX(0, latency - ping), 2)
  WHERE jitter IS NULL AND latency IS NOT NULL AND ping IS NOT NULL;
`);

ensureColumn('networks', 'url', "TEXT NOT NULL DEFAULT ''");
ensureColumn('networks', 'last_download', 'REAL');
ensureColumn('networks', 'last_upload', 'REAL');
ensureColumn('networks', 'last_ping', 'REAL');
ensureColumn('networks', 'last_congestion', 'REAL');
ensureColumn('networks', 'last_scan_at', 'TEXT');

ensureColumn('devices', 'open_ports', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('devices', 'weaknesses', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('devices', 'faults', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('devices', 'solutions', "TEXT NOT NULL DEFAULT '[]'");
ensureColumn('devices', 'source_mode', "TEXT NOT NULL DEFAULT 'manual'");

export const DEFAULT_SETTINGS: AppSettings = {
  collection_interval_min: 5,
  ping_warning: 60,
  ping_critical: 120,
  download_min: 15,
  upload_min: 4,
  packet_loss_max: 2.5,
  if_contamination: 0.08,
  if_trees: 100,
  forecast_horizon_hours: 12,
  congestion_threshold: 65,
  theme: 'dark',
  language: 'ar',
  user_name: 'المهندس زكريا',
  user_role: 'مدير النظام',
  monitoring_active: 0,
};

function initDefaultSettings(): void {
  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    stmt.run(k, String(v));
  }

  const netCnt = (db.prepare('SELECT COUNT(*) AS cnt FROM networks').get() as { cnt: number }).cnt;
  if (netCnt === 0) {
    const now = new Date().toISOString();
    const insNet = db.prepare(
      'INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insNet.run('الشبكة العامة الرئيسية', 'https://www.cloudflare.com', 'https://www.cloudflare.com', 'Public Fiber ISP', 20, 6, 55, 1.5, 1, now);
    insNet.run('شبكة الاختبار السحابية', 'https://www.google.com', 'https://www.google.com', 'Global CDN', 25, 8, 45, 1.0, 0, now);
  }

  const devCnt = (db.prepare('SELECT COUNT(*) AS cnt FROM devices').get() as { cnt: number }).cnt;
  if (devCnt === 0) {
    const insDev = db.prepare(
      'INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insDev.run('Localhost App Server', 'Server', '127.0.0.1', '00:1A:2B:3C:4D:01', '127.0.0.1:3000', 'شبكة الفرع الرئيسي', 'online', 1.2, new Date().toISOString());
    insDev.run('Cloudflare DNS Resolver', 'Gateway', '1.1.1.1', '00:1A:2B:3C:4D:02', '1.1.1.1:443', 'شبكة الفرع الرئيسي', 'unknown', null, null);
    insDev.run('Google Public DNS', 'Gateway', '8.8.8.8', '00:1A:2B:3C:4D:03', '8.8.8.8:443', 'شبكة الفرع الرئيسي', 'unknown', null, null);
  }
}

initDefaultSettings();

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const map = new Map<string, string>(rows.map((r) => [r.key, r.value]));
  const num = (key: keyof AppSettings, fallback: number): number => {
    const val = Number(map.get(key));
    return Number.isFinite(val) ? val : fallback;
  };
  return {
    collection_interval_min: num('collection_interval_min', DEFAULT_SETTINGS.collection_interval_min),
    ping_warning: num('ping_warning', DEFAULT_SETTINGS.ping_warning),
    ping_critical: num('ping_critical', DEFAULT_SETTINGS.ping_critical),
    download_min: num('download_min', DEFAULT_SETTINGS.download_min),
    upload_min: num('upload_min', DEFAULT_SETTINGS.upload_min),
    packet_loss_max: num('packet_loss_max', DEFAULT_SETTINGS.packet_loss_max),
    if_contamination: num('if_contamination', DEFAULT_SETTINGS.if_contamination),
    if_trees: num('if_trees', DEFAULT_SETTINGS.if_trees),
    forecast_horizon_hours: num('forecast_horizon_hours', DEFAULT_SETTINGS.forecast_horizon_hours),
    congestion_threshold: num('congestion_threshold', DEFAULT_SETTINGS.congestion_threshold),
    theme: map.get('theme') === 'light' ? 'light' : 'dark',
    language: map.get('language') === 'ar-en' ? 'ar-en' : 'ar',
    user_name: map.get('user_name') ?? DEFAULT_SETTINGS.user_name,
    user_role: map.get('user_role') ?? DEFAULT_SETTINGS.user_role,
    monitoring_active: num('monitoring_active', 0),
  };
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const allowedKeys = new Set<string>(Object.keys(DEFAULT_SETTINGS));
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(patch)) {
    if (allowedKeys.has(key) && value !== undefined && value !== null) {
      stmt.run(key, String(value));
    }
  }
  return getSettings();
}

export function computeNetworkStatus(
  download: number | null,
  ping: number | null,
  packetLoss: number | null,
  settings: AppSettings
): string {
  const dl = download ?? 0;
  const p = ping ?? 999;
  const pl = packetLoss ?? 0;

  if (p >= settings.ping_critical || dl < settings.download_min * 0.45 || pl > settings.packet_loss_max * 2) {
    return 'اختناق حرج';
  }
  if (p >= settings.ping_warning || dl < settings.download_min * 0.75 || pl > settings.packet_loss_max) {
    return 'مزدحمة';
  }
  if (p <= settings.ping_warning * 0.65 && dl >= settings.download_min * 1.4 && pl < 0.5) {
    return 'ممتازة';
  }
  return 'جيدة';
}

export function classifyRiskLevel(prob: number): 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج' {
  if (prob >= 75) return 'حرج';
  if (prob >= 55) return 'مرتفع';
  if (prob >= 35) return 'متوسط';
  return 'منخفض';
}

export function getAllMeasurements(limit?: number): NetworkMeasurement[] {
  if (limit && limit > 0) {
    return db
      .prepare('SELECT * FROM measurements ORDER BY timestamp DESC, id DESC LIMIT ?')
      .all(limit) as unknown as NetworkMeasurement[];
  }
  return db
    .prepare('SELECT * FROM measurements ORDER BY timestamp ASC, id ASC')
    .all() as unknown as NetworkMeasurement[];
}

export function getCleanedMeasurements(): NetworkMeasurement[] {
  const cleaned = db
    .prepare(
      'SELECT * FROM measurements WHERE is_cleaned = 1 AND download_speed IS NOT NULL AND upload_speed IS NOT NULL AND ping IS NOT NULL AND latency IS NOT NULL ORDER BY timestamp ASC, id ASC'
    )
    .all() as unknown as NetworkMeasurement[];
  return cleaned;
}

export function getLatestMeasurement(): NetworkMeasurement | null {
  const row = db
    .prepare('SELECT * FROM measurements ORDER BY timestamp DESC, id DESC LIMIT 1')
    .get();
  return (row as unknown as NetworkMeasurement) ?? null;
}

export interface InsertMeasurementInput {
  timestamp: string;
  download_speed: number | null;
  upload_speed: number | null;
  ping: number | null;
  latency: number | null;
  jitter?: number | null;
  packet_loss: number | null;
  network_status?: string;
  source_type: string;
  is_synthetic?: number;
  is_anomaly?: number;
  anomaly_score?: number;
  congestion_probability?: number;
  prediction?: string;
  is_cleaned?: number;
}

function deriveJitter(input: InsertMeasurementInput): number | null {
  if (input.jitter !== undefined) return input.jitter;
  if (input.latency !== null && input.ping !== null) {
    return Number(Math.max(0, input.latency - input.ping).toFixed(2));
  }
  return null;
}

export function insertMeasurement(input: InsertMeasurementInput): NetworkMeasurement {
  const settings = getSettings();
  const status =
    input.network_status ??
    computeNetworkStatus(input.download_speed, input.ping, input.packet_loss, settings);
  const nowIso = new Date().toISOString();
  const jitterVal = deriveJitter(input);

  const stmt = db.prepare(`
    INSERT INTO measurements (
      timestamp, download_speed, upload_speed, ping, latency, jitter, packet_loss,
      network_status, source_type, is_synthetic, is_anomaly, anomaly_score,
      congestion_probability, prediction, is_cleaned, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    input.timestamp,
    input.download_speed,
    input.upload_speed,
    input.ping,
    input.latency,
    jitterVal,
    input.packet_loss,
    status,
    input.source_type,
    input.is_synthetic ?? 0,
    input.is_anomaly ?? 0,
    input.anomaly_score ?? 0,
    input.congestion_probability ?? 0,
    input.prediction ?? classifyRiskLevel(input.congestion_probability ?? 0),
    input.is_cleaned ?? 1,
    nowIso
  );

  return db
    .prepare('SELECT * FROM measurements WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as unknown as NetworkMeasurement;
}

export function insertManyMeasurements(items: InsertMeasurementInput[]): number {
  const settings = getSettings();
  const nowIso = new Date().toISOString();
  const stmt = db.prepare(`
    INSERT INTO measurements (
      timestamp, download_speed, upload_speed, ping, latency, jitter, packet_loss,
      network_status, source_type, is_synthetic, is_anomaly, anomaly_score,
      congestion_probability, prediction, is_cleaned, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN IMMEDIATE');
  try {
    let count = 0;
    for (const item of items) {
      const status =
        item.network_status ??
        computeNetworkStatus(item.download_speed, item.ping, item.packet_loss, settings);
      stmt.run(
        item.timestamp,
        item.download_speed,
        item.upload_speed,
        item.ping,
        item.latency,
        deriveJitter(item),
        item.packet_loss,
        status,
        item.source_type,
        item.is_synthetic ?? 0,
        item.is_anomaly ?? 0,
        item.anomaly_score ?? 0,
        item.congestion_probability ?? 0,
        item.prediction ?? classifyRiskLevel(item.congestion_probability ?? 0),
        item.is_cleaned ?? 1,
        nowIso
      );
      count++;
    }
    db.exec('COMMIT');
    return count;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function addCleaningLog(action: string, rowsAffected: number, details: string): void {
  db.prepare(
    'INSERT INTO cleaning_logs (timestamp, action, rows_affected, details) VALUES (?, ?, ?, ?)'
  ).run(new Date().toISOString(), action, rowsAffected, details);
}

export function getCleaningLogs(limit = 30): CleaningLog[] {
  return db
    .prepare('SELECT * FROM cleaning_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as unknown as CleaningLog[];
}

export function generateSyntheticRows(hours = 48, intervalMinutes = 60, includeDirty = false): InsertMeasurementInput[] {
  const rows: InsertMeasurementInput[] = [];
  const now = Date.now();
  const totalSteps = Math.max(12, Math.round((hours * 60) / intervalMinutes));
  const startMs = now - totalSteps * intervalMinutes * 60_000;

  // Deterministic pseudo-random helper seeded per index for reproducible realistic variation
  const pseudo = (seed: number): number => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };

  for (let i = 0; i <= totalSteps; i++) {
    const tMs = startMs + i * intervalMinutes * 60_000;
    const d = new Date(tMs);
    const hour = d.getHours() + d.getMinutes() / 60;

    // Realistic diurnal pattern:
    // Morning 06:00-11:00 = cleanest & highest throughput
    // Afternoon/Evening 13:00-16:00 & 19:00-23:00 = heavier load & peak congestion around 14:00-15:00 & 20:00-22:00
    const morningBoost = Math.exp(-Math.pow((hour - 9) / 2.6, 2)) * 14;
    const afternoonLoad = Math.exp(-Math.pow((hour - 14.5) / 2.2, 2)) * 12;
    const eveningLoad = Math.exp(-Math.pow((hour - 21) / 2.5, 2)) * 14;
    const nightCalm = hour >= 1 && hour <= 6 ? 6 : 0;

    const noise1 = (pseudo(i + 1) - 0.5) * 4.5;
    const noise2 = (pseudo(i + 101) - 0.5) * 2.2;
    const noise3 = (pseudo(i + 203) - 0.5) * 9;

    let download = 26 + morningBoost + nightCalm - afternoonLoad - eveningLoad + noise1;
    let upload = 8.4 + morningBoost * 0.28 - (afternoonLoad + eveningLoad) * 0.22 + noise2 * 0.6;
    let ping = 32 - morningBoost * 0.6 + afternoonLoad * 2.1 + eveningLoad * 2.4 + noise3;
    let latency = ping + 6 + pseudo(i + 307) * 8;
    let packetLoss = Math.max(0, (afternoonLoad + eveningLoad - 10) * 0.09 + pseudo(i + 409) * 0.45);

    // Inject occasional realistic network anomalies (~6% of points)
    const anomalyRoll = pseudo(i + 991);
    if (anomalyRoll > 0.935 && i > 3) {
      download *= 0.38;
      upload *= 0.45;
      ping *= 2.45;
      latency = ping + 34;
      packetLoss = Math.min(9.5, packetLoss + 3.6);
    }

    let jitterVal = Number(Math.max(1.2, latency - ping).toFixed(2));
    download = Number(Math.max(2.1, download).toFixed(2));
    upload = Number(Math.max(0.8, upload).toFixed(2));
    ping = Number(Math.max(12, ping).toFixed(1));
    latency = Number(Math.max(ping + 2, latency).toFixed(1));
    packetLoss = Number(Math.min(15, Math.max(0, packetLoss)).toFixed(2));

    const congestionProb = Number(
      Math.min(
        98,
        Math.max(
          5,
          100 -
            download * 1.9 +
            (ping - 25) * 0.78 +
            packetLoss * 7.5
        )
      ).toFixed(1)
    );

    const row: InsertMeasurementInput = {
      timestamp: d.toISOString(),
      download_speed: download,
      upload_speed: upload,
      ping,
      latency,
      jitter: jitterVal,
      packet_loss: packetLoss,
      source_type: 'synthetic_baseline',
      is_synthetic: 1,
      congestion_probability: congestionProb,
      prediction: classifyRiskLevel(congestionProb),
      is_cleaned: 1,
    };

    if (includeDirty && i === 5) {
      row.ping = null;
      row.jitter = null;
      row.is_cleaned = 0;
    }
    if (includeDirty && i === 12) {
      row.download_speed = null;
      row.is_cleaned = 0;
    }
    if (includeDirty && i === 16) {
      row.packet_loss = 135; // Impossible value (>100%) for cleaning test
      row.is_cleaned = 0;
    }

    rows.push(row);

    if (includeDirty && i === 8) {
      rows.push({ ...row, is_cleaned: 0 });
    }
  }

  return rows;
}

export function ensureInitialSeed(): boolean {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM measurements').get() as { cnt: number };
  if (countRow.cnt === 0) {
    const seed = generateSyntheticRows(48, 60, false);
    insertManyMeasurements(seed);
    return true;
  }
  return false;
}
