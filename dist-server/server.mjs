// server.ts
import express2 from "express";
import fs3 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// server/routes.ts
import { execFile } from "node:child_process";
import dns2 from "node:dns/promises";
import fs2 from "node:fs";
import net2 from "node:net";
import os2 from "node:os";
import { promisify } from "node:util";
import express from "express";
import * as XLSX from "xlsx";
import { extractText, extractTextItems } from "unpdf";

// server/db.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
function resolveDataDir() {
  const envDir = process.env.SNQ_DATA_DIR?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  const hasLocalWorkspacePkg = fs.existsSync(path.resolve(process.cwd(), "package.json"));
  if (process.platform === "win32" && (process.env.NODE_ENV === "production" || !hasLocalWorkspacePkg)) {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "SmartNetworkQualityMonitor", "data");
  }
  return path.resolve(process.cwd(), "data");
}
var DATA_DIR = resolveDataDir();
var DB_PATH = path.join(DATA_DIR, "network_monitor.db");
function getDatabasePath() {
  return DB_PATH;
}
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
var db = new DatabaseSync(DB_PATH);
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
    network_status TEXT NOT NULL DEFAULT '\u062C\u064A\u062F\u0629',
    source_type TEXT NOT NULL DEFAULT 'live_probe',
    is_synthetic INTEGER NOT NULL DEFAULT 0,
    is_anomaly INTEGER NOT NULL DEFAULT 0,
    anomaly_score REAL NOT NULL DEFAULT 0,
    congestion_probability REAL NOT NULL DEFAULT 0,
    prediction TEXT NOT NULL DEFAULT '\u0645\u0646\u062E\u0641\u0636',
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
    status TEXT NOT NULL DEFAULT '\u0645\u0641\u062A\u0648\u062D\u0629',
    resolution TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}
ensureColumn("measurements", "jitter", "REAL");
db.exec(`
  UPDATE measurements
  SET jitter = ROUND(MAX(0, latency - ping), 2)
  WHERE jitter IS NULL AND latency IS NOT NULL AND ping IS NOT NULL;
`);
ensureColumn("networks", "url", "TEXT NOT NULL DEFAULT ''");
ensureColumn("networks", "last_download", "REAL");
ensureColumn("networks", "last_upload", "REAL");
ensureColumn("networks", "last_ping", "REAL");
ensureColumn("networks", "last_congestion", "REAL");
ensureColumn("networks", "last_scan_at", "TEXT");
ensureColumn("devices", "open_ports", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("devices", "weaknesses", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("devices", "faults", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("devices", "solutions", "TEXT NOT NULL DEFAULT '[]'");
ensureColumn("devices", "source_mode", "TEXT NOT NULL DEFAULT 'manual'");
var DEFAULT_SETTINGS = {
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
  theme: "dark",
  language: "ar",
  user_name: "\u0627\u0644\u0645\u0647\u0646\u062F\u0633 \u0632\u0643\u0631\u064A\u0627",
  user_role: "\u0645\u062F\u064A\u0631 \u0627\u0644\u0646\u0638\u0627\u0645",
  monitoring_active: 0
};
function initDefaultSettings() {
  const stmt = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    stmt.run(k, String(v));
  }
  const netCnt = db.prepare("SELECT COUNT(*) AS cnt FROM networks").get().cnt;
  if (netCnt === 0) {
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const insNet = db.prepare(
      "INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    insNet.run("\u0627\u0644\u0634\u0628\u0643\u0629 \u0627\u0644\u0639\u0627\u0645\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629", "https://www.cloudflare.com", "https://www.cloudflare.com", "Public Fiber ISP", 20, 6, 55, 1.5, 1, now);
    insNet.run("\u0634\u0628\u0643\u0629 \u0627\u0644\u0627\u062E\u062A\u0628\u0627\u0631 \u0627\u0644\u0633\u062D\u0627\u0628\u064A\u0629", "https://www.google.com", "https://www.google.com", "Global CDN", 25, 8, 45, 1, 0, now);
  }
  const devCnt = db.prepare("SELECT COUNT(*) AS cnt FROM devices").get().cnt;
  if (devCnt === 0) {
    const insDev = db.prepare(
      "INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    );
    insDev.run("Localhost App Server", "Server", "127.0.0.1", "00:1A:2B:3C:4D:01", "127.0.0.1:3000", "\u0634\u0628\u0643\u0629 \u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A", "online", 1.2, (/* @__PURE__ */ new Date()).toISOString());
    insDev.run("Cloudflare DNS Resolver", "Gateway", "1.1.1.1", "00:1A:2B:3C:4D:02", "1.1.1.1:443", "\u0634\u0628\u0643\u0629 \u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A", "unknown", null, null);
    insDev.run("Google Public DNS", "Gateway", "8.8.8.8", "00:1A:2B:3C:4D:03", "8.8.8.8:443", "\u0634\u0628\u0643\u0629 \u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A", "unknown", null, null);
  }
}
initDefaultSettings();
function getSettings() {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const num = (key, fallback) => {
    const val = Number(map.get(key));
    return Number.isFinite(val) ? val : fallback;
  };
  return {
    collection_interval_min: num("collection_interval_min", DEFAULT_SETTINGS.collection_interval_min),
    ping_warning: num("ping_warning", DEFAULT_SETTINGS.ping_warning),
    ping_critical: num("ping_critical", DEFAULT_SETTINGS.ping_critical),
    download_min: num("download_min", DEFAULT_SETTINGS.download_min),
    upload_min: num("upload_min", DEFAULT_SETTINGS.upload_min),
    packet_loss_max: num("packet_loss_max", DEFAULT_SETTINGS.packet_loss_max),
    if_contamination: num("if_contamination", DEFAULT_SETTINGS.if_contamination),
    if_trees: num("if_trees", DEFAULT_SETTINGS.if_trees),
    forecast_horizon_hours: num("forecast_horizon_hours", DEFAULT_SETTINGS.forecast_horizon_hours),
    congestion_threshold: num("congestion_threshold", DEFAULT_SETTINGS.congestion_threshold),
    theme: map.get("theme") === "light" ? "light" : "dark",
    language: map.get("language") === "ar-en" ? "ar-en" : "ar",
    user_name: map.get("user_name") ?? DEFAULT_SETTINGS.user_name,
    user_role: map.get("user_role") ?? DEFAULT_SETTINGS.user_role,
    monitoring_active: num("monitoring_active", 0)
  };
}
function updateSettings(patch) {
  const allowedKeys = new Set(Object.keys(DEFAULT_SETTINGS));
  const stmt = db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)");
  for (const [key, value] of Object.entries(patch)) {
    if (allowedKeys.has(key) && value !== void 0 && value !== null) {
      stmt.run(key, String(value));
    }
  }
  return getSettings();
}
function computeNetworkStatus(download, ping, packetLoss, settings) {
  const dl = download ?? 0;
  const p = ping ?? 999;
  const pl = packetLoss ?? 0;
  if (p >= settings.ping_critical || dl < settings.download_min * 0.45 || pl > settings.packet_loss_max * 2) {
    return "\u0627\u062E\u062A\u0646\u0627\u0642 \u062D\u0631\u062C";
  }
  if (p >= settings.ping_warning || dl < settings.download_min * 0.75 || pl > settings.packet_loss_max) {
    return "\u0645\u0632\u062F\u062D\u0645\u0629";
  }
  if (p <= settings.ping_warning * 0.65 && dl >= settings.download_min * 1.4 && pl < 0.5) {
    return "\u0645\u0645\u062A\u0627\u0632\u0629";
  }
  return "\u062C\u064A\u062F\u0629";
}
function classifyRiskLevel(prob) {
  if (prob >= 75) return "\u062D\u0631\u062C";
  if (prob >= 55) return "\u0645\u0631\u062A\u0641\u0639";
  if (prob >= 35) return "\u0645\u062A\u0648\u0633\u0637";
  return "\u0645\u0646\u062E\u0641\u0636";
}
function getAllMeasurements(limit) {
  if (limit && limit > 0) {
    return db.prepare("SELECT * FROM measurements ORDER BY timestamp DESC, id DESC LIMIT ?").all(limit);
  }
  return db.prepare("SELECT * FROM measurements ORDER BY timestamp ASC, id ASC").all();
}
function getCleanedMeasurements() {
  const cleaned = db.prepare(
    "SELECT * FROM measurements WHERE is_cleaned = 1 AND download_speed IS NOT NULL AND upload_speed IS NOT NULL AND ping IS NOT NULL AND latency IS NOT NULL ORDER BY timestamp ASC, id ASC"
  ).all();
  return cleaned;
}
function getLatestMeasurement() {
  const row = db.prepare("SELECT * FROM measurements ORDER BY timestamp DESC, id DESC LIMIT 1").get();
  return row ?? null;
}
function deriveJitter(input) {
  if (input.jitter !== void 0) return input.jitter;
  if (input.latency !== null && input.ping !== null) {
    return Number(Math.max(0, input.latency - input.ping).toFixed(2));
  }
  return null;
}
function insertMeasurement(input) {
  const settings = getSettings();
  const status = input.network_status ?? computeNetworkStatus(input.download_speed, input.ping, input.packet_loss, settings);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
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
  return db.prepare("SELECT * FROM measurements WHERE id = ?").get(Number(info.lastInsertRowid));
}
function insertManyMeasurements(items) {
  const settings = getSettings();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const stmt = db.prepare(`
    INSERT INTO measurements (
      timestamp, download_speed, upload_speed, ping, latency, jitter, packet_loss,
      network_status, source_type, is_synthetic, is_anomaly, anomaly_score,
      congestion_probability, prediction, is_cleaned, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  db.exec("BEGIN IMMEDIATE");
  try {
    let count = 0;
    for (const item of items) {
      const status = item.network_status ?? computeNetworkStatus(item.download_speed, item.ping, item.packet_loss, settings);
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
    db.exec("COMMIT");
    return count;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
function addCleaningLog(action, rowsAffected, details) {
  db.prepare(
    "INSERT INTO cleaning_logs (timestamp, action, rows_affected, details) VALUES (?, ?, ?, ?)"
  ).run((/* @__PURE__ */ new Date()).toISOString(), action, rowsAffected, details);
}
function getCleaningLogs(limit = 30) {
  return db.prepare("SELECT * FROM cleaning_logs ORDER BY id DESC LIMIT ?").all(limit);
}
function generateSyntheticRows(hours = 48, intervalMinutes = 60, includeDirty = false) {
  const rows = [];
  const now = Date.now();
  const totalSteps = Math.max(12, Math.round(hours * 60 / intervalMinutes));
  const startMs = now - totalSteps * intervalMinutes * 6e4;
  const pseudo = (seed) => {
    const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  for (let i = 0; i <= totalSteps; i++) {
    const tMs = startMs + i * intervalMinutes * 6e4;
    const d = new Date(tMs);
    const hour = d.getHours() + d.getMinutes() / 60;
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
          100 - download * 1.9 + (ping - 25) * 0.78 + packetLoss * 7.5
        )
      ).toFixed(1)
    );
    const row = {
      timestamp: d.toISOString(),
      download_speed: download,
      upload_speed: upload,
      ping,
      latency,
      jitter: jitterVal,
      packet_loss: packetLoss,
      source_type: "synthetic_baseline",
      is_synthetic: 1,
      congestion_probability: congestionProb,
      prediction: classifyRiskLevel(congestionProb),
      is_cleaned: 1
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
      row.packet_loss = 135;
      row.is_cleaned = 0;
    }
    rows.push(row);
    if (includeDirty && i === 8) {
      rows.push({ ...row, is_cleaned: 0 });
    }
  }
  return rows;
}
function ensureInitialSeed() {
  const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM measurements").get();
  if (countRow.cnt === 0) {
    const seed = generateSyntheticRows(48, 60, false);
    insertManyMeasurements(seed);
    return true;
  }
  return false;
}

// server/analytics.ts
function validNums(arr) {
  return arr.filter((v) => typeof v === "number" && Number.isFinite(v));
}
function mean(arr) {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = p / 100 * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}
function stdDevAndVariance(arr) {
  if (arr.length < 2) return { stdDev: 0, variance: 0 };
  const m = mean(arr);
  const variance = arr.reduce((acc, v) => acc + Math.pow(v - m, 2), 0) / arr.length;
  return { variance, stdDev: Math.sqrt(variance) };
}
function formatHourAmPm(hour) {
  const h = (hour % 24 + 24) % 24;
  if (h === 0) return "12:00 AM";
  if (h < 12) return `${h}:00 AM`;
  if (h === 12) return "12:00 PM";
  return `${h - 12}:00 PM`;
}
function formatHourShort(hour) {
  const h = (hour % 24 + 24) % 24;
  if (h === 0) return "12AM";
  if (h < 12) return `${h}AM`;
  if (h === 12) return "12PM";
  return `${h - 12}PM`;
}
function getRowJitter(r) {
  if (typeof r.jitter === "number" && Number.isFinite(r.jitter)) return Math.max(0, r.jitter);
  if (r.latency !== null && r.ping !== null) return Math.max(0, r.latency - r.ping);
  return 0;
}
function computeRecordCongestionScore(m, baselineDl, baselinePing) {
  const dl = m.download_speed ?? baselineDl * 0.5;
  const ping = m.ping ?? baselinePing * 1.5;
  const jitter = getRowJitter(m);
  const pl = m.packet_loss ?? 0;
  const dlDeficit = Math.max(0, (baselineDl - dl) / Math.max(1, baselineDl));
  const pingElevation = Math.max(0, (ping - baselinePing * 0.75) / Math.max(10, baselinePing));
  const score = dlDeficit * 48 + pingElevation * 32 + Math.min(20, jitter * 0.6) + pl * 8.5;
  return Number(Math.min(99, Math.max(4, score)).toFixed(1));
}
function getBaselineMetrics(rows) {
  const dls = validNums(rows.map((r) => r.download_speed)).sort((a, b) => a - b);
  const pings = validNums(rows.map((r) => r.ping)).sort((a, b) => a - b);
  return {
    baselineDl: dls.length ? percentile(dls, 75) : 30,
    baselinePing: pings.length ? percentile(pings, 35) : 35
  };
}
function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return 0;
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i] - mx;
    const b = ys[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const denom = Math.sqrt(dx * dy);
  return denom === 0 ? 0 : Number((num / denom).toFixed(3));
}
function inspectDataQuality() {
  const rows = getAllMeasurements();
  const missing = {
    total: 0,
    download_speed: 0,
    upload_speed: 0,
    ping: 0,
    latency: 0,
    jitter: 0,
    packet_loss: 0
  };
  let cleanedRows = 0;
  let uncleanedRows = 0;
  let invalidTypeCount = 0;
  let impossibleValueCount = 0;
  const seenTimestamps = /* @__PURE__ */ new Set();
  let duplicateCount = 0;
  const sourceBreakdown = {};
  for (const r of rows) {
    if (r.is_cleaned) cleanedRows++;
    else uncleanedRows++;
    sourceBreakdown[r.source_type] = (sourceBreakdown[r.source_type] ?? 0) + 1;
    if (r.download_speed === null || !Number.isFinite(r.download_speed)) missing.download_speed++;
    if (r.upload_speed === null || !Number.isFinite(r.upload_speed)) missing.upload_speed++;
    if (r.ping === null || !Number.isFinite(r.ping)) missing.ping++;
    if (r.latency === null || !Number.isFinite(r.latency)) missing.latency++;
    if (r.jitter === null || !Number.isFinite(r.jitter)) missing.jitter++;
    if (r.packet_loss === null || !Number.isFinite(r.packet_loss)) missing.packet_loss++;
    if (Number.isNaN(Date.parse(r.timestamp))) {
      invalidTypeCount++;
    }
    if (r.download_speed !== null && r.download_speed <= 0 || r.upload_speed !== null && r.upload_speed <= 0 || r.ping !== null && r.ping <= 0 || r.latency !== null && r.ping !== null && r.latency < r.ping || r.jitter !== null && r.jitter < 0 || r.packet_loss !== null && (r.packet_loss < 0 || r.packet_loss > 100)) {
      impossibleValueCount++;
    }
    const tsKey = `${r.timestamp.slice(0, 19)}|${r.download_speed ?? ""}|${r.upload_speed ?? ""}|${r.ping ?? ""}|${r.latency ?? ""}`;
    if (seenTimestamps.has(tsKey)) {
      duplicateCount++;
    } else {
      seenTimestamps.add(tsKey);
    }
  }
  missing.total = missing.download_speed + missing.upload_speed + missing.ping + missing.latency + missing.jitter + missing.packet_loss;
  const dlSorted = validNums(rows.map((r) => r.download_speed)).sort((a, b) => a - b);
  const pingSorted = validNums(rows.map((r) => r.ping)).sort((a, b) => a - b);
  const dlQ1 = percentile(dlSorted, 25);
  const dlQ3 = percentile(dlSorted, 75);
  const dlIqr = Math.max(1, dlQ3 - dlQ1);
  const pingQ1 = percentile(pingSorted, 25);
  const pingQ3 = percentile(pingSorted, 75);
  const pingIqr = Math.max(5, pingQ3 - pingQ1);
  const outlierIds = [];
  for (const r of rows) {
    const dlOut = r.download_speed !== null && (r.download_speed < dlQ1 - 2 * dlIqr || r.download_speed > dlQ3 + 2 * dlIqr);
    const pingOut = r.ping !== null && (r.ping < pingQ1 - 2 * pingIqr || r.ping > pingQ3 + 2.5 * pingIqr);
    if (dlOut || pingOut) {
      outlierIds.push(r.id);
    }
  }
  const timestamps = rows.map((r) => Date.parse(r.timestamp)).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const start = timestamps.length ? new Date(timestamps[0]).toISOString() : null;
  const end = timestamps.length ? new Date(timestamps[timestamps.length - 1]).toISOString() : null;
  const durationHours = timestamps.length >= 2 ? Number(((timestamps[timestamps.length - 1] - timestamps[0]) / 36e5).toFixed(1)) : 0;
  const datasetValidated = rows.length > 0 && missing.total === 0 && duplicateCount === 0 && invalidTypeCount === 0 && impossibleValueCount === 0 && uncleanedRows === 0;
  return {
    totalRows: rows.length,
    cleanedRows,
    uncleanedRows,
    missingValues: missing,
    duplicateCount,
    outlierCount: outlierIds.length,
    outlierIds,
    invalidTypeCount,
    impossibleValueCount,
    datasetValidated,
    timeRange: { start, end, durationHours },
    sourceBreakdown,
    logs: getCleaningLogs(20)
  };
}
function toSnapshot(q) {
  return {
    totalRows: q.totalRows,
    cleanedRows: q.cleanedRows,
    missingTotal: q.missingValues.total,
    duplicateCount: q.duplicateCount,
    outlierCount: q.outlierCount,
    invalidCount: q.invalidTypeCount,
    impossibleCount: q.impossibleValueCount
  };
}
function executeDataCleaning(operation) {
  const settings = getSettings();
  const before = toSnapshot(inspectDataQuality());
  const changes = {
    imputed: 0,
    duplicatesRemoved: 0,
    invalidCorrected: 0,
    outliersHandled: 0,
    typesNormalized: 0,
    markedCleaned: 0
  };
  let rows = getAllMeasurements();
  if (operation === "remove_duplicates" || operation === "clean_all") {
    const seen = /* @__PURE__ */ new Set();
    const dupIds = [];
    for (const r of rows) {
      const key = `${r.timestamp.slice(0, 19)}|${r.download_speed ?? ""}|${r.upload_speed ?? ""}|${r.ping ?? ""}|${r.latency ?? ""}`;
      if (seen.has(key)) {
        dupIds.push(r.id);
      } else {
        seen.add(key);
      }
    }
    if (dupIds.length > 0) {
      const delStmt = db.prepare("DELETE FROM measurements WHERE id = ?");
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const id of dupIds) delStmt.run(id);
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      changes.duplicatesRemoved = dupIds.length;
      addCleaningLog("\u0625\u0632\u0627\u0644\u0629 \u0627\u0644\u062A\u0643\u0631\u0627\u0631", dupIds.length, `\u062A\u0645 \u062D\u0630\u0641 ${dupIds.length} \u0633\u062C\u0644 \u0645\u0643\u0631\u0631 \u062D\u0633\u0628 \u0627\u0644\u0637\u0627\u0628\u0639 \u0627\u0644\u0632\u0645\u0646\u064A`);
      rows = getAllMeasurements();
    }
  }
  if (operation === "correct_invalid" || operation === "clean_all") {
    const updStmt = db.prepare(`
      UPDATE measurements
      SET download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?,
          network_status = ?, is_cleaned = ?
      WHERE id = ?
    `);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const r of rows) {
        let dl = r.download_speed;
        let ul = r.upload_speed;
        let p = r.ping;
        let lat = r.latency;
        let jit = r.jitter;
        let pl = r.packet_loss;
        let changed = false;
        if (dl !== null && dl <= 0) {
          dl = 1;
          changed = true;
        }
        if (ul !== null && ul <= 0) {
          ul = 0.5;
          changed = true;
        }
        if (p !== null && p <= 0) {
          p = 15;
          changed = true;
        }
        if (p !== null && lat !== null && lat < p) {
          lat = Number((p + 3).toFixed(1));
          changed = true;
        }
        if (jit !== null && jit < 0) {
          jit = lat !== null && p !== null ? Number(Math.max(0, lat - p).toFixed(2)) : 0;
          changed = true;
        }
        if (pl !== null && (pl < 0 || pl > 100)) {
          pl = Number(Math.min(100, Math.max(0, pl)).toFixed(2));
          changed = true;
        }
        if (changed) {
          const status = computeNetworkStatus(dl, p, pl, settings);
          const rowClean = dl !== null && ul !== null && p !== null && lat !== null && jit !== null && pl !== null ? 1 : 0;
          updStmt.run(dl, ul, p, lat, jit, pl, status, rowClean, r.id);
          changes.invalidCorrected++;
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    if (changes.invalidCorrected > 0) {
      addCleaningLog("\u062A\u0635\u062D\u064A\u062D \u0627\u0644\u0642\u064A\u0645 \u0627\u0644\u0645\u0633\u062A\u062D\u064A\u0644\u0629 \u0648\u0627\u0644\u062E\u0637\u0623", changes.invalidCorrected, `\u062A\u0645 \u062A\u0635\u062D\u064A\u062D ${changes.invalidCorrected} \u0633\u062C\u0644 \u0628\u0642\u064A\u0645 \u063A\u064A\u0631 \u0645\u0646\u0637\u0642\u064A\u0629`);
      rows = getAllMeasurements();
    }
  }
  if (operation === "impute_missing" || operation === "clean_all") {
    const medDl = percentile(validNums(rows.map((r) => r.download_speed)).sort((a, b) => a - b), 50) || 22;
    const medUl = percentile(validNums(rows.map((r) => r.upload_speed)).sort((a, b) => a - b), 50) || 6.5;
    const medPing = percentile(validNums(rows.map((r) => r.ping)).sort((a, b) => a - b), 50) || 40;
    const medLat = percentile(validNums(rows.map((r) => r.latency)).sort((a, b) => a - b), 50) || 48;
    const medJit = percentile(validNums(rows.map((r) => r.jitter)).sort((a, b) => a - b), 50) || 6;
    const medPl = percentile(validNums(rows.map((r) => r.packet_loss)).sort((a, b) => a - b), 50) || 0.2;
    const updStmt = db.prepare(`
      UPDATE measurements
      SET download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?,
          network_status = ?, is_cleaned = 1
      WHERE id = ?
    `);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const r of rows) {
        const hasMissing = r.download_speed === null || r.upload_speed === null || r.ping === null || r.latency === null || r.jitter === null || r.packet_loss === null;
        if (hasMissing) {
          const dl = r.download_speed ?? Number(medDl.toFixed(2));
          const ul = r.upload_speed ?? Number(medUl.toFixed(2));
          const p = r.ping ?? Number(medPing.toFixed(1));
          const l = r.latency ?? Number(Math.max(p + 2, medLat).toFixed(1));
          const jit = r.jitter ?? Number((l - p > 0 ? l - p : medJit).toFixed(2));
          const pl = r.packet_loss ?? Number(medPl.toFixed(2));
          const status = computeNetworkStatus(dl, p, pl, settings);
          updStmt.run(dl, ul, p, l, jit, pl, status, r.id);
          changes.imputed++;
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    if (changes.imputed > 0) {
      addCleaningLog("\u0645\u0639\u0627\u0644\u062C\u0629 \u0627\u0644\u0642\u064A\u0645 \u0627\u0644\u0646\u0627\u0642\u0635\u0629", changes.imputed, `\u062A\u0645 \u062A\u0639\u0648\u064A\u0636 \u0627\u0644\u0642\u064A\u0645 \u0627\u0644\u0645\u0641\u0642\u0648\u062F\u0629 \u0628\u0627\u0644\u0648\u0633\u064A\u0637 \u0627\u0644\u0625\u062D\u0635\u0627\u0626\u064A \u0641\u064A ${changes.imputed} \u0635\u0641`);
      rows = getAllMeasurements();
    }
  }
  if (operation === "handle_outliers" || operation === "clean_all") {
    const dlSorted = validNums(rows.map((r) => r.download_speed)).sort((a, b) => a - b);
    const pingSorted = validNums(rows.map((r) => r.ping)).sort((a, b) => a - b);
    const dlQ1 = percentile(dlSorted, 25);
    const dlQ3 = percentile(dlSorted, 75);
    const dlIqr = Math.max(1, dlQ3 - dlQ1);
    const dlHi = dlQ3 + 2 * dlIqr;
    const dlLo = Math.max(0.5, dlQ1 - 2 * dlIqr);
    const pingQ1 = percentile(pingSorted, 25);
    const pingQ3 = percentile(pingSorted, 75);
    const pingIqr = Math.max(5, pingQ3 - pingQ1);
    const pingHi = pingQ3 + 2.5 * pingIqr;
    const pingLo = Math.max(5, pingQ1 - 2 * pingIqr);
    const updStmt = db.prepare(`
      UPDATE measurements SET download_speed = ?, ping = ?, latency = ?, jitter = ?, is_cleaned = ? WHERE id = ?
    `);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const r of rows) {
        if (r.download_speed === null || r.ping === null) continue;
        let dl = r.download_speed;
        let p = r.ping;
        let changed = false;
        if (dl > dlHi) {
          dl = Number(dlHi.toFixed(2));
          changed = true;
        } else if (dl < dlLo) {
          dl = Number(dlLo.toFixed(2));
          changed = true;
        }
        if (p > pingHi) {
          p = Number(pingHi.toFixed(1));
          changed = true;
        } else if (p < pingLo) {
          p = Number(pingLo.toFixed(1));
          changed = true;
        }
        if (changed) {
          const lat = Number(Math.max(p + 2, r.latency ?? p + 5).toFixed(1));
          const jit = Number(Math.max(0, lat - p).toFixed(2));
          const rowClean = dl !== null && r.upload_speed !== null && p !== null && lat !== null && jit !== null && r.packet_loss !== null ? 1 : 0;
          updStmt.run(dl, p, lat, jit, rowClean, r.id);
          changes.outliersHandled++;
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    if (changes.outliersHandled > 0) {
      addCleaningLog("\u0641\u062D\u0635 \u0648\u0645\u0639\u0627\u0644\u062C\u0629 \u0627\u0644\u0642\u064A\u0645 \u0627\u0644\u0645\u062A\u0637\u0631\u0641\u0629", changes.outliersHandled, `\u062A\u0645 \u062A\u0647\u0630\u064A\u0628 ${changes.outliersHandled} \u0642\u064A\u0645\u0629 \u0645\u062A\u0637\u0631\u0641\u0629 \u0628\u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u062D\u062F\u0648\u062F IQR`);
      rows = getAllMeasurements();
    }
  }
  if (operation === "normalize_types" || operation === "clean_all") {
    const updStmt = db.prepare(`
      UPDATE measurements
      SET timestamp = ?, download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?, is_cleaned = ?
      WHERE id = ?
    `);
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const r of rows) {
        const parsedMs = Date.parse(r.timestamp);
        const isoTs = Number.isFinite(parsedMs) ? new Date(parsedMs).toISOString() : r.created_at;
        const dl = r.download_speed !== null ? Number(Math.max(0.1, r.download_speed).toFixed(2)) : null;
        const ul = r.upload_speed !== null ? Number(Math.max(0.1, r.upload_speed).toFixed(2)) : null;
        const p = r.ping !== null ? Number(Math.max(1, r.ping).toFixed(1)) : null;
        const l = r.latency !== null ? Number(Math.max(p ?? 1, r.latency).toFixed(1)) : p !== null ? Number((p + 4).toFixed(1)) : null;
        const jit = r.jitter !== null ? Number(Math.max(0, r.jitter).toFixed(2)) : l !== null && p !== null ? Number(Math.max(0, l - p).toFixed(2)) : null;
        const pl = r.packet_loss !== null ? Number(Math.min(100, Math.max(0, r.packet_loss)).toFixed(2)) : null;
        const rowClean = dl !== null && ul !== null && p !== null && l !== null && jit !== null && pl !== null ? 1 : 0;
        if (isoTs !== r.timestamp || dl !== r.download_speed || ul !== r.upload_speed || p !== r.ping || l !== r.latency || jit !== r.jitter || pl !== r.packet_loss) {
          updStmt.run(isoTs, dl, ul, p, l, jit, pl, rowClean, r.id);
          changes.typesNormalized++;
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    if (changes.typesNormalized > 0) {
      addCleaningLog("\u062A\u062D\u0648\u064A\u0644 \u0648\u062A\u0646\u0633\u064A\u0642 \u0623\u0646\u0648\u0627\u0639 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A", changes.typesNormalized, `\u062A\u0645 \u062A\u0648\u062D\u064A\u062F \u0627\u0644\u0635\u064A\u063A \u0627\u0644\u0632\u0645\u0646\u064A\u0629 \u0648\u0627\u0644\u0623\u0631\u0642\u0627\u0645 \u0627\u0644\u0639\u0634\u0631\u064A\u0629 \u0641\u064A ${changes.typesNormalized} \u0633\u062C\u0644`);
    }
  }
  if (operation === "mark_cleaned" || operation === "validate_dataset" || operation === "clean_all") {
    const info = db.prepare(
      "UPDATE measurements SET is_cleaned = 1 WHERE is_cleaned = 0 AND download_speed IS NOT NULL AND upload_speed IS NOT NULL AND ping IS NOT NULL AND latency IS NOT NULL"
    ).run();
    changes.markedCleaned = info.changes;
    if (info.changes > 0 || operation === "validate_dataset") {
      addCleaningLog(
        operation === "validate_dataset" ? "\u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0635\u062D\u0629 Dataset" : "\u062D\u0641\u0638 Dataset \u0627\u0644\u0646\u0638\u064A\u0641",
        info.changes,
        `\u062A\u0645 \u0627\u0644\u062A\u062D\u0642\u0642 \u0648\u0627\u0639\u062A\u0645\u0627\u062F ${getCleanedMeasurements().length} \u0633\u062C\u0644 \u0635\u0627\u0644\u062D \u0644\u062A\u063A\u0630\u064A\u0629 \u0645\u0631\u0627\u062D\u0644 \u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u0648\u0627\u0644\u062A\u0646\u0628\u0624`
      );
    }
  }
  const report = inspectDataQuality();
  const after = toSnapshot(report);
  const parts = [];
  if (changes.duplicatesRemoved) parts.push(`\u0625\u0632\u0627\u0644\u0629 ${changes.duplicatesRemoved} \u062A\u0643\u0631\u0627\u0631`);
  if (changes.invalidCorrected) parts.push(`\u062A\u0635\u062D\u064A\u062D ${changes.invalidCorrected} \u0642\u064A\u0645\u0629 \u062E\u0627\u0637\u0626\u0629`);
  if (changes.imputed) parts.push(`\u0645\u0639\u0627\u0644\u062C\u0629 ${changes.imputed} \u0642\u064A\u0645\u0629 \u0646\u0627\u0642\u0635\u0629`);
  if (changes.outliersHandled) parts.push(`\u062A\u0647\u0630\u064A\u0628 ${changes.outliersHandled} \u0642\u064A\u0645\u0629 \u0645\u062A\u0637\u0631\u0641\u0629`);
  if (changes.typesNormalized) parts.push(`\u062A\u0648\u062D\u064A\u062F \u0623\u0646\u0648\u0627\u0639 ${changes.typesNormalized} \u0635\u0641`);
  if (changes.markedCleaned) parts.push(`\u0627\u0639\u062A\u0645\u0627\u062F ${changes.markedCleaned} \u0635\u0641`);
  const summaryText = parts.length > 0 ? `\u062A\u0645 \u062A\u0646\u0641\u064A\u0630 \u0627\u0644\u062A\u0646\u0638\u064A\u0641 \u0628\u0646\u062C\u0627\u062D \u0648\u062A\u0645\u0631\u064A\u0631 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0646\u0638\u064A\u0641\u0629 \u0625\u0644\u0649 \u0645\u0631\u0627\u062D\u0644 \u0627\u0644\u062A\u062D\u0644\u064A\u0644: ${parts.join(" \u2022 ")}.` : report.datasetValidated ? "\u062A\u0645 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0635\u062D\u0629 Dataset \u0627\u0644\u0646\u0638\u064A\u0641\u0629 \u0628\u0627\u0644\u0643\u0627\u0645\u0644 \u0648\u0647\u064A \u062C\u0627\u0647\u0632\u0629 \u0644\u0646\u0645\u0627\u0630\u062C \u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u0648\u0627\u0644\u062A\u0646\u0628\u0624." : "\u0645\u062C\u0645\u0648\u0639\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u062A\u062D\u062A\u0648\u064A \u0639\u0644\u0649 \u0633\u062C\u0644\u0627\u062A \u062A\u062A\u0637\u0644\u0628 \u0625\u0643\u0645\u0627\u0644 \u0627\u0644\u062A\u0646\u0638\u064A\u0641 \u0642\u0628\u0644 \u0627\u0639\u062A\u0645\u0627\u062F\u0647\u0627 \u0628\u0627\u0644\u0643\u0627\u0645\u0644.";
  return {
    changes,
    before,
    after,
    summaryText,
    report
  };
}
function linearRegressionSlope(ys) {
  const n = ys.length;
  if (n < 3) return 0;
  const xMean = (n - 1) / 2;
  const yMean = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const dx = i - xMean;
    num += dx * (ys[i] - yMean);
    den += dx * dx;
  }
  return den === 0 ? 0 : Number((num / den).toFixed(4));
}
function computeEDA() {
  const allRows = getAllMeasurements();
  const cleanRows = getCleanedMeasurements();
  const rows = cleanRows.length > 0 ? cleanRows : allRows;
  const { baselineDl, baselinePing } = getBaselineMetrics(rows);
  const metricDefs = [
    { key: "download_speed", label: "\u0633\u0631\u0639\u0629 \u0627\u0644\u062A\u062D\u0645\u064A\u0644 (Download)", unit: "Mbps" },
    { key: "upload_speed", label: "\u0633\u0631\u0639\u0629 \u0627\u0644\u0631\u0641\u0639 (Upload)", unit: "Mbps" },
    { key: "ping", label: "\u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 (Ping)", unit: "ms" },
    { key: "latency", label: "\u0627\u0644\u062A\u0623\u062E\u0631 \u0627\u0644\u0643\u0644\u064A (Latency)", unit: "ms" },
    { key: "jitter", label: "\u0627\u0644\u062A\u0630\u0628\u0630\u0628 (Jitter)", unit: "ms" },
    { key: "packet_loss", label: "\u0641\u0642\u062F\u0627\u0646 \u0627\u0644\u062D\u0632\u0645 (Packet Loss)", unit: "%" }
  ];
  const stats = metricDefs.map(({ key, label, unit }) => {
    const rawVals = key === "jitter" ? rows.map((r) => getRowJitter(r)) : validNums(rows.map((r) => r[key]));
    const nums = [...rawVals].sort((a, b) => a - b);
    const { stdDev, variance } = stdDevAndVariance(nums);
    return {
      metric: key,
      label,
      unit,
      count: nums.length,
      mean: Number(mean(nums).toFixed(2)),
      median: Number(percentile(nums, 50).toFixed(2)),
      min: Number((nums[0] ?? 0).toFixed(2)),
      max: Number((nums[nums.length - 1] ?? 0).toFixed(2)),
      stdDev: Number(stdDev.toFixed(2)),
      variance: Number(variance.toFixed(2)),
      p25: Number(percentile(nums, 25).toFixed(2)),
      p75: Number(percentile(nums, 75).toFixed(2)),
      p90: Number(percentile(nums, 90).toFixed(2)),
      p95: Number(percentile(nums, 95).toFixed(2))
    };
  });
  const hourMap = /* @__PURE__ */ new Map();
  for (let h = 0; h < 24; h++) hourMap.set(h, []);
  for (const r of rows) {
    const d = new Date(r.timestamp);
    if (!Number.isNaN(d.getTime())) {
      hourMap.get(d.getHours()).push(r);
    }
  }
  const hourly = Array.from({ length: 24 }, (_, hour) => {
    const list = hourMap.get(hour) ?? [];
    const avgDl = mean(validNums(list.map((x) => x.download_speed)));
    const avgUl = mean(validNums(list.map((x) => x.upload_speed)));
    const avgPing = mean(validNums(list.map((x) => x.ping)));
    const avgLat = mean(validNums(list.map((x) => x.latency)));
    const avgJit = list.length ? mean(list.map((x) => getRowJitter(x))) : 0;
    const avgPl = mean(validNums(list.map((x) => x.packet_loss)));
    const avgCong = list.length ? mean(list.map((x) => computeRecordCongestionScore(x, baselineDl, baselinePing))) : 0;
    let classification = "\u0648\u0642\u062A \u0645\u0642\u0628\u0648\u0644";
    if (list.length > 0) {
      if (avgCong < 30) classification = "\u0623\u0641\u0636\u0644 \u0648\u0642\u062A";
      else if (avgCong < 48) classification = "\u0648\u0642\u062A \u0645\u0642\u0628\u0648\u0644";
      else if (avgCong < 65) classification = "\u0648\u0642\u062A \u0645\u0632\u062F\u062D\u0645";
      else classification = "\u0648\u0642\u062A \u0627\u062E\u062A\u0646\u0627\u0642";
    }
    return {
      hour,
      label: formatHourShort(hour),
      count: list.length,
      avgDownload: Number(avgDl.toFixed(2)),
      avgUpload: Number(avgUl.toFixed(2)),
      avgPing: Number(avgPing.toFixed(1)),
      avgLatency: Number(avgLat.toFixed(1)),
      avgJitter: Number(avgJit.toFixed(2)),
      avgPacketLoss: Number(avgPl.toFixed(2)),
      avgCongestion: Number(avgCong.toFixed(1)),
      classification
    };
  });
  const dayNames = ["\u0627\u0644\u0623\u062D\u062F", "\u0627\u0644\u0627\u062B\u0646\u064A\u0646", "\u0627\u0644\u062B\u0644\u0627\u062B\u0627\u0621", "\u0627\u0644\u0623\u0631\u0628\u0639\u0627\u0621", "\u0627\u0644\u062E\u0645\u064A\u0633", "\u0627\u0644\u062C\u0645\u0639\u0629", "\u0627\u0644\u0633\u0628\u062A"];
  const dayMap = /* @__PURE__ */ new Map();
  for (let d = 0; d < 7; d++) dayMap.set(d, []);
  for (const r of rows) {
    const dt = new Date(r.timestamp);
    if (!Number.isNaN(dt.getTime())) {
      dayMap.get(dt.getDay()).push(r);
    }
  }
  const daily = dayNames.map((dayName, dayIndex) => {
    const list = dayMap.get(dayIndex) ?? [];
    return {
      dayIndex,
      dayName,
      count: list.length,
      avgDownload: Number(mean(validNums(list.map((x) => x.download_speed))).toFixed(2)),
      avgUpload: Number(mean(validNums(list.map((x) => x.upload_speed))).toFixed(2)),
      avgPing: Number(mean(validNums(list.map((x) => x.ping))).toFixed(1)),
      avgCongestion: list.length ? Number(mean(list.map((x) => computeRecordCongestionScore(x, baselineDl, baselinePing))).toFixed(1)) : 0
    };
  });
  const completeRows = rows.filter(
    (r) => r.download_speed !== null && r.upload_speed !== null && r.ping !== null && r.latency !== null && r.packet_loss !== null
  );
  const corrKeys = ["download_speed", "upload_speed", "ping", "latency", "jitter", "packet_loss"];
  const corrLabels = ["Download", "Upload", "Ping", "Latency", "Jitter", "Packet Loss"];
  const vectors = corrKeys.map(
    (k) => completeRows.map((r) => k === "jitter" ? getRowJitter(r) : r[k])
  );
  const matrix = vectors.map((va) => vectors.map((vb) => pearson(va, vb)));
  const dls = validNums(rows.map((r) => r.download_speed));
  const dlMin = dls.length ? Math.floor(Math.min(...dls)) : 0;
  const dlMax = dls.length ? Math.ceil(Math.max(...dls)) : 50;
  const dlStep = Math.max(2, Math.ceil((dlMax - dlMin) / 6));
  const downloadBins = Array.from({ length: 6 }, (_, idx) => {
    const lo = dlMin + idx * dlStep;
    const hi = lo + dlStep;
    return {
      range: `${lo}-${hi}`,
      count: dls.filter((v) => v >= lo && (idx === 5 ? v <= hi : v < hi)).length
    };
  });
  const pings = validNums(rows.map((r) => r.ping));
  const pMin = pings.length ? Math.floor(Math.min(...pings)) : 0;
  const pMax = pings.length ? Math.ceil(Math.max(...pings)) : 100;
  const pStep = Math.max(5, Math.ceil((pMax - pMin) / 6));
  const pingBins = Array.from({ length: 6 }, (_, idx) => {
    const lo = pMin + idx * pStep;
    const hi = lo + pStep;
    return {
      range: `${lo}-${hi}`,
      count: pings.filter((v) => v >= lo && (idx === 5 ? v <= hi : v < hi)).length
    };
  });
  const losses = validNums(rows.map((r) => r.packet_loss));
  const plMax = losses.length ? Math.max(1, Math.ceil(Math.max(...losses))) : 5;
  const plStep = Math.max(0.5, Number((plMax / 5).toFixed(1)));
  const packetLossBins = Array.from({ length: 5 }, (_, idx) => {
    const lo = Number((idx * plStep).toFixed(1));
    const hi = Number(((idx + 1) * plStep).toFixed(1));
    return {
      range: `${lo}-${hi}%`,
      count: losses.filter((v) => v >= lo && (idx === 4 ? v <= hi : v < hi)).length
    };
  });
  const dlSlope = linearRegressionSlope(validNums(rows.map((r) => r.download_speed)));
  const pingSlope = linearRegressionSlope(validNums(rows.map((r) => r.ping)));
  const congSlope = linearRegressionSlope(
    rows.map((r) => computeRecordCongestionScore(r, baselineDl, baselinePing))
  );
  const peakHours = hourly.filter((h) => h.count > 0).sort((a, b) => b.avgCongestion - a.avgCongestion).slice(0, 5).map((h) => ({
    hour: h.hour,
    label: formatHourAmPm(h.hour),
    avgCongestion: h.avgCongestion,
    avgDownload: h.avgDownload,
    avgPing: h.avgPing
  }));
  return {
    totalAnalyzed: allRows.length,
    cleanedUsed: cleanRows.length,
    stats,
    hourly,
    daily,
    correlation: {
      labels: corrLabels,
      keys: [...corrKeys],
      matrix
    },
    distribution: {
      downloadBins,
      pingBins,
      packetLossBins
    },
    trendAnalysis: {
      downloadSlope: dlSlope,
      pingSlope,
      congestionSlope: congSlope,
      downloadTrendLabel: dlSlope > 0.05 ? "\u0627\u062A\u062C\u0627\u0647 \u062A\u0635\u0627\u0639\u062F\u064A \u0641\u064A \u0627\u0644\u0633\u0631\u0639\u0629" : dlSlope < -0.05 ? "\u0627\u062A\u062C\u0627\u0647 \u062A\u0646\u0627\u0632\u0644\u064A \u0641\u064A \u0627\u0644\u0633\u0631\u0639\u0629" : "\u0633\u0631\u0639\u0629 \u0645\u0633\u062A\u0642\u0631\u0629 \u0632\u0645\u0646\u064A\u064B\u0627",
      pingTrendLabel: pingSlope > 0.08 ? "\u062A\u0632\u0627\u064A\u062F \u062A\u062F\u0631\u064A\u062C\u064A \u0641\u064A Ping" : pingSlope < -0.08 ? "\u062A\u062D\u0633\u0646 \u062A\u062F\u0631\u064A\u062C\u064A \u0641\u064A Ping" : "Ping \u0645\u0633\u062A\u0642\u0631 \u0632\u0645\u0646\u064A\u064B\u0627",
      congestionTrendLabel: congSlope > 0.08 ? "\u0645\u064A\u0644 \u062A\u0635\u0627\u0639\u062F\u064A \u0644\u0644\u0627\u062E\u062A\u0646\u0627\u0642" : congSlope < -0.08 ? "\u0645\u064A\u0644 \u0627\u0646\u062E\u0641\u0627\u0636\u064A \u0644\u0644\u0627\u062E\u062A\u0646\u0627\u0642" : "\u062D\u0645\u0644 \u0634\u0628\u0643\u064A \u0645\u062A\u0648\u0627\u0632\u0646",
      peakHours
    }
  };
}
function harmonicNumber(n) {
  if (n <= 0) return 0;
  return Math.log(n) + 0.5772156649;
}
function averagePathLengthC(n) {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * harmonicNumber(n - 1) - 2 * (n - 1) / n;
}
function buildITree(points, depth, maxDepth, rng) {
  if (depth >= maxDepth || points.length <= 1) {
    return { size: points.length };
  }
  const dims = points[0].length;
  const attrOrder = Array.from({ length: dims }, (_, i) => i).sort(() => rng() - 0.5);
  for (const attr of attrOrder) {
    let min = Infinity;
    let max = -Infinity;
    for (const p of points) {
      if (p[attr] < min) min = p[attr];
      if (p[attr] > max) max = p[attr];
    }
    if (max - min > 1e-9) {
      const splitValue = min + rng() * (max - min);
      const leftPts = [];
      const rightPts = [];
      for (const p of points) {
        if (p[attr] < splitValue) leftPts.push(p);
        else rightPts.push(p);
      }
      return {
        splitAttr: attr,
        splitValue,
        size: points.length,
        left: buildITree(leftPts, depth + 1, maxDepth, rng),
        right: buildITree(rightPts, depth + 1, maxDepth, rng)
      };
    }
  }
  return { size: points.length };
}
function pathLength(point, node, depth) {
  if (node.splitAttr === void 0 || node.splitValue === void 0 || !node.left || !node.right) {
    return depth + averagePathLengthC(node.size);
  }
  if (point[node.splitAttr] < node.splitValue) {
    return pathLength(point, node.left, depth + 1);
  }
  return pathLength(point, node.right, depth + 1);
}
function runIsolationForest(customContamination, customTrees) {
  const settings = getSettings();
  const contamination = Math.min(0.4, Math.max(0.01, customContamination ?? settings.if_contamination));
  const nTrees = Math.min(200, Math.max(20, Math.round(customTrees ?? settings.if_trees)));
  const rows = getCleanedMeasurements();
  if (rows.length < 10) {
    return {
      sufficientData: false,
      insufficientMessage: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A \u0646\u0638\u064A\u0641\u0629 \u0643\u0627\u0641\u064A\u0629 \u0644\u0628\u0646\u0627\u0621 \u0646\u0645\u0648\u0630\u062C Isolation Forest \u0645\u0648\u062B\u0648\u0642 (\u064A\u062A\u0637\u0644\u0628 10 \u0642\u064A\u0627\u0633\u0627\u062A \u0646\u0638\u064A\u0641\u0629 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644).",
      total: rows.length,
      normalCount: rows.length,
      anomalyCount: 0,
      anomalyPercentage: 0,
      avgScore: 0,
      maxScore: 0,
      contaminationUsed: contamination,
      nTreesUsed: nTrees,
      points: rows,
      anomalies: []
    };
  }
  const rawFeatures = rows.map((r) => [
    r.download_speed ?? 0,
    r.upload_speed ?? 0,
    r.ping ?? 0,
    r.latency ?? 0,
    getRowJitter(r),
    r.packet_loss ?? 0
  ]);
  const dims = 6;
  const means = Array.from({ length: dims }, (_, d) => mean(rawFeatures.map((f) => f[d])));
  const stds = Array.from(
    { length: dims },
    (_, d) => Math.max(1e-6, stdDevAndVariance(rawFeatures.map((f) => f[d])).stdDev)
  );
  const X = rawFeatures.map((f) => f.map((val, d) => (val - means[d]) / stds[d]));
  let seed = 1337 + rows.length * 31;
  const rng = () => {
    seed |= 0;
    seed = seed + 1831565813 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const psi = Math.min(256, X.length);
  const maxDepth = Math.ceil(Math.log2(psi));
  const cPsi = averagePathLengthC(psi);
  const forest = [];
  for (let t = 0; t < nTrees; t++) {
    const idx = Array.from({ length: X.length }, (_, i) => i);
    for (let i = 0; i < psi; i++) {
      const j = i + Math.floor(rng() * (X.length - i));
      const tmp = idx[i];
      idx[i] = idx[j];
      idx[j] = tmp;
    }
    const sample = idx.slice(0, psi).map((i) => X[i]);
    forest.push(buildITree(sample, 0, maxDepth, rng));
  }
  const scored = rows.map((row, i) => {
    const pt = X[i];
    let avgH = 0;
    for (const tree of forest) {
      avgH += pathLength(pt, tree, 0);
    }
    avgH /= forest.length;
    const score = cPsi > 0 ? Math.pow(2, -avgH / cPsi) : 0.5;
    return { id: row.id, score: Number(score.toFixed(4)) };
  });
  const sortedScores = [...scored.map((s) => s.score)].sort((a, b) => b - a);
  const cutoffIdx = Math.max(0, Math.min(sortedScores.length - 1, Math.floor(rows.length * contamination) - 1));
  const threshold = Math.max(0.54, sortedScores[cutoffIdx] ?? 0.6);
  const updStmt = db.prepare("UPDATE measurements SET is_anomaly = ?, anomaly_score = ? WHERE id = ?");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const s of scored) {
      const isAnom = s.score >= threshold ? 1 : 0;
      updStmt.run(isAnom, s.score, s.id);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  const updated = getCleanedMeasurements();
  const anomalies = updated.filter((r) => r.is_anomaly === 1);
  const scores = updated.map((r) => r.anomaly_score);
  return {
    sufficientData: true,
    total: updated.length,
    normalCount: updated.length - anomalies.length,
    anomalyCount: anomalies.length,
    anomalyPercentage: updated.length ? Number((anomalies.length / updated.length * 100).toFixed(1)) : 0,
    avgScore: Number(mean(scores).toFixed(3)),
    maxScore: Number((scores.length ? Math.max(...scores) : 0).toFixed(3)),
    contaminationUsed: contamination,
    nTreesUsed: nTrees,
    points: updated,
    anomalies
  };
}
var FEATURE_CATALOG = [
  { name: "hour_sin", label: "\u062C\u064A\u0628 \u0627\u0644\u0633\u0627\u0639\u0629 (Hour Sin)", description: "\u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u062F\u0648\u0631\u064A \u0644\u0633\u0627\u0639\u0629 \u0627\u0644\u064A\u0648\u0645 \u0644\u0627\u0644\u062A\u0642\u0627\u0637 \u0623\u0646\u0645\u0627\u0637 \u0627\u0644\u0630\u0631\u0648\u0629" },
  { name: "hour_cos", label: "\u062C\u064A\u0628 \u062A\u0645\u0627\u0645 \u0627\u0644\u0633\u0627\u0639\u0629 (Hour Cos)", description: "\u0627\u0644\u062A\u0645\u062B\u064A\u0644 \u0627\u0644\u062F\u0648\u0631\u064A \u0627\u0644\u0645\u0643\u0645\u0644 \u0644\u0633\u0627\u0639\u0629 \u0627\u0644\u064A\u0648\u0645" },
  { name: "day_of_week", label: "\u064A\u0648\u0645 \u0627\u0644\u0623\u0633\u0628\u0648\u0639 (Day of Week)", description: "\u0645\u0639\u0627\u0645\u0644 \u064A\u0648\u0645 \u0627\u0644\u0623\u0633\u0628\u0648\u0639 \u0644\u0644\u062A\u0645\u064A\u064A\u0632 \u0628\u064A\u0646 \u0623\u064A\u0627\u0645 \u0627\u0644\u0639\u0645\u0644 \u0648\u0627\u0644\u0639\u0637\u0644\u0629" },
  { name: "lag1_cong", label: "\u0627\u0644\u062D\u0645\u0644 \u0627\u0644\u0633\u0627\u0628\u0642 (t-1)", description: "\u0646\u0633\u0628\u0629 \u0627\u0644\u0627\u062E\u062A\u0646\u0627\u0642 \u0641\u064A \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0633\u0627\u0628\u0642 \u0645\u0628\u0627\u0634\u0631\u0629" },
  { name: "lag2_cong", label: "\u0627\u0644\u062D\u0645\u0644 \u0642\u0628\u0644 \u0642\u064A\u0627\u0633\u064A\u0646 (t-2)", description: "\u0627\u0644\u0630\u0627\u0643\u0631\u0629 \u0627\u0644\u0632\u0645\u0646\u064A\u0629 \u0644\u0644\u062D\u0645\u0644 \u0642\u0628\u0644 \u062E\u0637\u0648\u062A\u064A\u0646" },
  { name: "rolling_mean_4", label: "\u0627\u0644\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0645\u062A\u062D\u0631\u0643 (4 \u0642\u0631\u0627\u0621\u0627\u062A)", description: "\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0627\u062E\u062A\u0646\u0627\u0642 \u0627\u0644\u062A\u0627\u0631\u064A\u062E\u064A \u0644\u0622\u062E\u0631 4 \u0642\u064A\u0627\u0633\u0627\u062A \u0633\u0627\u0628\u0642\u0629" },
  { name: "rolling_max_4", label: "\u0627\u0644\u062D\u062F \u0627\u0644\u0623\u0642\u0635\u0649 \u0627\u0644\u0645\u062A\u062D\u0631\u0643 (4 \u0642\u0631\u0627\u0621\u0627\u062A)", description: "\u0623\u0639\u0644\u0649 \u0630\u0631\u0648\u0629 \u0627\u062E\u062A\u0646\u0627\u0642 \u0641\u064A \u0627\u0644\u0646\u0627\u0641\u0630\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629" },
  { name: "trend_slope", label: "\u0645\u064A\u0644 \u0627\u0644\u0627\u062A\u062C\u0627\u0647 (Trend)", description: "\u0645\u0639\u062F\u0644 \u062A\u063A\u064A\u0631 \u0627\u0644\u062D\u0645\u0644 \u0628\u064A\u0646 (t-1) \u0648 (t-3)" },
  { name: "lag1_download", label: "Download \u0627\u0644\u0633\u0627\u0628\u0642", description: "\u0633\u0631\u0639\u0629 \u0627\u0644\u062A\u062D\u0645\u064A\u0644 \u0641\u064A \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0633\u0627\u0628\u0642 (Mbps)" },
  { name: "lag1_upload", label: "Upload \u0627\u0644\u0633\u0627\u0628\u0642", description: "\u0633\u0631\u0639\u0629 \u0627\u0644\u0631\u0641\u0639 \u0641\u064A \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0633\u0627\u0628\u0642 (Mbps)" },
  { name: "lag1_ping", label: "Ping \u0627\u0644\u0633\u0627\u0628\u0642", description: "\u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 \u0641\u064A \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0633\u0627\u0628\u0642 (ms)" },
  { name: "lag1_jitter", label: "Jitter \u0627\u0644\u0633\u0627\u0628\u0642", description: "\u0627\u0644\u062A\u0630\u0628\u0630\u0628 \u0641\u064A \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0633\u0627\u0628\u0642 (ms)" },
  { name: "lag1_packet_loss", label: "Packet Loss \u0627\u0644\u0633\u0627\u0628\u0642", description: "\u0641\u0642\u062F\u0627\u0646 \u0627\u0644\u062D\u0632\u0645 \u0641\u064A \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0633\u0627\u0628\u0642 (%)" }
];
function buildCausalFeatureMatrix(rows, baselineDl, baselinePing) {
  const congScores = rows.map((r) => computeRecordCongestionScore(r, baselineDl, baselinePing));
  const samples = [];
  for (let i = 4; i < rows.length; i++) {
    const r = rows[i];
    const dt = new Date(r.timestamp);
    const hour = Number.isNaN(dt.getTime()) ? 12 : dt.getHours();
    const dow = Number.isNaN(dt.getTime()) ? 0 : dt.getDay();
    const p1 = rows[i - 1];
    const window4 = [congScores[i - 1], congScores[i - 2], congScores[i - 3], congScores[i - 4]];
    const rMean = mean(window4);
    const rMax = Math.max(...window4);
    const trendSlope = (congScores[i - 1] - congScores[i - 3]) / 2;
    samples.push({
      row: r,
      hour,
      dayOfWeek: dow,
      targetCongestion: congScores[i],
      features: [
        Math.sin(2 * Math.PI * hour / 24),
        Math.cos(2 * Math.PI * hour / 24),
        dow / 6,
        congScores[i - 1],
        congScores[i - 2],
        rMean,
        rMax,
        trendSlope,
        p1.download_speed ?? baselineDl,
        p1.upload_speed ?? 5,
        p1.ping ?? baselinePing,
        getRowJitter(p1),
        p1.packet_loss ?? 0
      ]
    });
  }
  return samples;
}
function solveLinearSystem(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivotRow][col])) pivotRow = r;
    }
    const tmp = M[col];
    M[col] = M[pivotRow];
    M[pivotRow] = tmp;
    const pivot = M[col][col];
    if (Math.abs(pivot) < 1e-10) continue;
    for (let c = col; c <= n; c++) M[col][c] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let c = col; c <= n; c++) M[r][c] -= factor * M[col][c];
    }
  }
  return M.map((row) => Number.isFinite(row[n]) ? row[n] : 0);
}
function fitRidgeRegression(trainSamples, lambda = 3.5) {
  const n = trainSamples.length;
  const d = trainSamples[0].features.length;
  const fMeans = Array.from({ length: d }, (_, j) => mean(trainSamples.map((s) => s.features[j])));
  const fStds = Array.from(
    { length: d },
    (_, j) => Math.max(1e-5, stdDevAndVariance(trainSamples.map((s) => s.features[j])).stdDev)
  );
  const yMean = mean(trainSamples.map((s) => s.targetCongestion));
  const X = trainSamples.map((s) => s.features.map((v, j) => (v - fMeans[j]) / fStds[j]));
  const y = trainSamples.map((s) => s.targetCongestion - yMean);
  const XtX = Array.from({ length: d }, () => new Array(d).fill(0));
  const Xty = new Array(d).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < d; a++) {
      Xty[a] += X[i][a] * y[i];
      for (let b = 0; b < d; b++) {
        XtX[a][b] += X[i][a] * X[i][b];
      }
    }
  }
  for (let a = 0; a < d; a++) XtX[a][a] += lambda;
  const weights = solveLinearSystem(XtX, Xty);
  return {
    predict: (feats) => {
      let pred = yMean;
      for (let j = 0; j < d; j++) {
        pred += (feats[j] - fMeans[j]) / fStds[j] * weights[j];
      }
      return Math.min(98, Math.max(3, pred));
    }
  };
}
function fitGradientBoosting(trainSamples, nEstimators = 35, lr = 0.14) {
  const n = trainSamples.length;
  const d = trainSamples[0].features.length;
  const basePred = mean(trainSamples.map((s) => s.targetCongestion));
  const residuals = trainSamples.map((s) => s.targetCongestion - basePred);
  const stumps = [];
  for (let m = 0; m < nEstimators; m++) {
    let bestLoss = Infinity;
    let bestStump = { featureIdx: 0, threshold: 0, leftVal: 0, rightVal: 0 };
    for (let j = 0; j < d; j++) {
      const vals = trainSamples.map((s) => s.features[j]);
      const sorted = [...vals].sort((a, b) => a - b);
      for (let q = 1; q <= 9; q++) {
        const thresh = percentile(sorted, q * 10);
        let lSum = 0;
        let lCnt = 0;
        let rSum = 0;
        let rCnt = 0;
        for (let i = 0; i < n; i++) {
          if (vals[i] <= thresh) {
            lSum += residuals[i];
            lCnt++;
          } else {
            rSum += residuals[i];
            rCnt++;
          }
        }
        if (lCnt === 0 || rCnt === 0) continue;
        const lMean = lSum / lCnt;
        const rMean = rSum / rCnt;
        let sse = 0;
        for (let i = 0; i < n; i++) {
          const pred = vals[i] <= thresh ? lMean : rMean;
          const diff = residuals[i] - pred;
          sse += diff * diff;
        }
        if (sse < bestLoss) {
          bestLoss = sse;
          bestStump = { featureIdx: j, threshold: thresh, leftVal: lMean, rightVal: rMean };
        }
      }
    }
    stumps.push(bestStump);
    for (let i = 0; i < n; i++) {
      const step = trainSamples[i].features[bestStump.featureIdx] <= bestStump.threshold ? bestStump.leftVal : bestStump.rightVal;
      residuals[i] -= lr * step;
    }
  }
  return {
    predict: (feats) => {
      let pred = basePred;
      for (const s of stumps) {
        pred += lr * (feats[s.featureIdx] <= s.threshold ? s.leftVal : s.rightVal);
      }
      return Math.min(98, Math.max(3, pred));
    }
  };
}
function computeRegressionAndClassification(actuals, preds, congestionThreshold) {
  const n = actuals.length;
  if (n === 0) {
    return {
      mae: 0,
      rmse: 0,
      mape: 0,
      r2: 0,
      accuracy: 0,
      precision: 0,
      recall: 0,
      f1: 0,
      confusionMatrix: { tp: 0, fp: 0, tn: 0, fn: 0, threshold: congestionThreshold }
    };
  }
  let absSum = 0;
  let sqSum = 0;
  let apeSum = 0;
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  const yMean = mean(actuals);
  let sst = 0;
  for (let i = 0; i < n; i++) {
    const a = actuals[i];
    const p = preds[i];
    const err = a - p;
    absSum += Math.abs(err);
    sqSum += err * err;
    apeSum += Math.abs(err) / Math.max(5, a);
    sst += (a - yMean) * (a - yMean);
    const aPos = a >= congestionThreshold;
    const pPos = p >= congestionThreshold;
    if (aPos && pPos) tp++;
    else if (!aPos && pPos) fp++;
    else if (!aPos && !pPos) tn++;
    else fn++;
  }
  const mae = Number((absSum / n).toFixed(2));
  const rmse = Number(Math.sqrt(sqSum / n).toFixed(2));
  const mape = Number((apeSum / n * 100).toFixed(2));
  const r2Raw = sst > 1e-6 ? 1 - sqSum / sst : 0;
  const r2 = Number(Math.max(-1, Math.min(0.99, r2Raw)).toFixed(3));
  const accuracy = Number(((tp + tn) / n * 100).toFixed(1));
  const precision = tp + fp > 0 ? Number((tp / (tp + fp) * 100).toFixed(1)) : tn === n ? 100 : 0;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn) * 100).toFixed(1)) : tn === n ? 100 : 0;
  const f1 = precision + recall > 0 ? Number((2 * precision * recall / (precision + recall)).toFixed(1)) : 0;
  return {
    mae,
    rmse,
    mape,
    r2,
    accuracy,
    precision,
    recall,
    f1,
    confusionMatrix: { tp, fp, tn, fn, threshold: congestionThreshold }
  };
}
function runTimeSeriesForecast(customHorizonHours) {
  const settings = getSettings();
  const horizonHours = Math.min(48, Math.max(4, Math.round(customHorizonHours ?? settings.forecast_horizon_hours)));
  const rows = getCleanedMeasurements();
  const emptyEvaluation = {
    sufficientData: false,
    insufficientMessage: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u0628\u0646\u0627\u0621 \u0646\u0645\u0648\u0630\u062C \u0645\u0648\u062B\u0648\u0642 (\u064A\u062A\u0637\u0644\u0628 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644 20 \u0642\u064A\u0627\u0633\u064B\u0627 \u0646\u0638\u064A\u0641\u064B\u0627 \u0648\u0645\u0631\u062A\u0628\u064B\u0627 \u0632\u0645\u0646\u064A\u064B\u0627).",
    totalCleanRows: rows.length,
    splitSizes: { train: 0, validation: 0, test: 0 },
    features: [],
    models: [],
    winningModelId: "",
    winningModelName: "\u063A\u064A\u0631 \u0645\u062A\u0627\u062D",
    regressionMetrics: { mae: 0, rmse: 0, mape: 0, r2: 0 },
    classificationMetrics: {
      accuracy: 0,
      precision: 0,
      recall: 0,
      f1: 0,
      confusionMatrix: { tp: 0, fp: 0, tn: 0, fn: 0, threshold: settings.congestion_threshold }
    },
    actualVsPredictedTest: [],
    explanation: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u0628\u0646\u0627\u0621 \u0646\u0645\u0648\u0630\u062C \u0645\u0648\u062B\u0648\u0642."
  };
  if (rows.length < 20) {
    return {
      sufficientData: false,
      insufficientMessage: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u0628\u0646\u0627\u0621 \u0646\u0645\u0648\u0630\u062C \u0645\u0648\u062B\u0648\u0642 (\u064A\u0644\u0632\u0645 20 \u0642\u064A\u0627\u0633\u064B\u0627 \u0646\u0638\u064A\u0641\u064B\u0627 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644).",
      selectedModelName: "\u063A\u064A\u0631 \u0645\u062A\u0627\u062D",
      currentProbability: 0,
      riskLevel: "\u0645\u0646\u062E\u0641\u0636",
      expectedPeak: { label: "\u2014", timestamp: "", probability: 0 },
      expectedLowPeriod: { label: "\u2014", timestamp: "", probability: 0 },
      modelMetrics: {
        mae: 0,
        rmse: 0,
        mape: 0,
        r2: 0,
        accuracy: 0,
        f1: 0,
        horizonHours,
        sampleSize: rows.length
      },
      featuresUsed: [],
      interpretation: {
        headline: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u0628\u0646\u0627\u0621 \u0646\u0645\u0648\u0630\u062C \u0645\u0648\u062B\u0648\u0642.",
        willCongest: false,
        expectedTime: "\u2014",
        probability: 0,
        riskLevel: "\u0645\u0646\u062E\u0641\u0636",
        drivers: ["\u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0646\u0638\u064A\u0641\u0629 \u0627\u0644\u062D\u0627\u0644\u064A\u0629 \u0623\u0642\u0644 \u0645\u0646 \u0627\u0644\u062D\u062F \u0627\u0644\u0623\u062F\u0646\u0649 \u0627\u0644\u0645\u0637\u0644\u0648\u0628 (20 \u0633\u062C\u0644\u064B\u0627)."],
        recommendation: "\u0642\u0645 \u0628\u062C\u0645\u0639 \u0627\u0644\u0645\u0632\u064A\u062F \u0645\u0646 \u0627\u0644\u0642\u064A\u0627\u0633\u0627\u062A \u0623\u0648 \u062A\u0646\u0638\u064A\u0641 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u062A\u0627\u062D\u0629 \u062B\u0645 \u0623\u0639\u062F \u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u062A\u0646\u0628\u0624."
      },
      evaluation: emptyEvaluation,
      forecast: [],
      backtest: []
    };
  }
  const { baselineDl, baselinePing } = getBaselineMetrics(rows);
  const allSeries = rows.map((r) => ({
    row: r,
    hour: new Date(r.timestamp).getHours(),
    congestion: computeRecordCongestionScore(r, baselineDl, baselinePing),
    download: r.download_speed ?? baselineDl,
    ping: r.ping ?? baselinePing
  }));
  const updStmt = db.prepare("UPDATE measurements SET congestion_probability = ?, prediction = ? WHERE id = ?");
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const s of allSeries) {
      updStmt.run(s.congestion, classifyRiskLevel(s.congestion), s.row.id);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  const samples = buildCausalFeatureMatrix(rows, baselineDl, baselinePing);
  const nSamples = samples.length;
  const trainEnd = Math.max(8, Math.floor(nSamples * 0.6));
  const valEnd = Math.max(trainEnd + 3, Math.floor(nSamples * 0.8));
  const trainSamples = samples.slice(0, trainEnd);
  const valSamples = samples.slice(trainEnd, valEnd);
  const testSamples = samples.slice(valEnd);
  const trainTargets = trainSamples.map((s) => s.targetCongestion);
  const rawCorrs = FEATURE_CATALOG.map(
    (_f, idx) => Math.abs(pearson(trainSamples.map((s) => s.features[idx]), trainTargets))
  );
  const corrSum = rawCorrs.reduce((a, b) => a + b, 0) || 1;
  const featuresUsed = FEATURE_CATALOG.map((f, idx) => ({
    name: f.name,
    label: f.label,
    description: f.description,
    correlationWithCongestion: pearson(
      trainSamples.map((s) => s.features[idx]),
      trainTargets
    ),
    importanceWeight: Number((rawCorrs[idx] / corrSum * 100).toFixed(1))
  })).sort((a, b) => b.importanceWeight - a.importanceWeight);
  const maPredict = (s) => Math.min(98, Math.max(3, s.features[5]));
  const trainMeanCong = mean(trainTargets);
  const trainHourlyCongOffset = new Array(24).fill(0);
  for (let h = 0; h < 24; h++) {
    const b = trainSamples.filter((s) => s.hour === h);
    if (b.length > 0) {
      trainHourlyCongOffset[h] = mean(b.map((x) => x.targetCongestion)) - trainMeanCong;
    } else {
      const nb = trainSamples.filter(
        (s) => s.hour === (h + 23) % 24 || s.hour === (h + 1) % 24
      );
      trainHourlyCongOffset[h] = nb.length > 0 ? mean(nb.map((x) => x.targetCongestion)) - trainMeanCong : 0;
    }
  }
  let hwLevel = trainSamples[0].targetCongestion - trainHourlyCongOffset[trainSamples[0].hour];
  let hwTrend = 0;
  for (const s of trainSamples) {
    const deseason = s.targetCongestion - trainHourlyCongOffset[s.hour];
    const prevL = hwLevel;
    hwLevel = 0.35 * deseason + 0.65 * (hwLevel + hwTrend);
    hwTrend = 0.12 * (hwLevel - prevL) + 0.88 * hwTrend;
  }
  const hwPredictSequential = (evalSamples) => {
    let curL = hwLevel;
    let curT = hwTrend;
    return evalSamples.map((s) => {
      const seasonal = trainHourlyCongOffset[s.hour];
      const pred = Math.min(98, Math.max(3, curL + curT + seasonal));
      const deseason = s.targetCongestion - seasonal;
      const prevL = curL;
      curL = 0.35 * deseason + 0.65 * (curL + curT);
      curT = 0.12 * (curL - prevL) + 0.88 * curT;
      return pred;
    });
  };
  const ridgeModel = fitRidgeRegression(trainSamples, 3.5);
  const gbmModel = fitGradientBoosting(trainSamples, 35, 0.14);
  const valActuals = valSamples.map((s) => s.targetCongestion);
  const testActuals = testSamples.map((s) => s.targetCongestion);
  const hwValPreds = hwPredictSequential(valSamples);
  const hwTestPreds = hwPredictSequential(testSamples);
  const candidateConfigs = [
    {
      id: "moving_average",
      name: "Moving Average (Baseline)",
      arabicName: "\u0627\u0644\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0645\u062A\u062D\u0631\u0643 (\u062E\u0637 \u0623\u0633\u0627\u0633)",
      family: "Statistical Baseline",
      valPreds: valSamples.map(maPredict),
      testPreds: testSamples.map(maPredict)
    },
    {
      id: "exponential_smoothing",
      name: "Holt-Winters Exponential Smoothing",
      arabicName: "\u0627\u0644\u062A\u0645\u0647\u064A\u062F \u0627\u0644\u0623\u0633\u064A \u0627\u0644\u0645\u0648\u0633\u0645\u064A (Time Series)",
      family: "Time Series Decomposition",
      valPreds: hwValPreds,
      testPreds: hwTestPreds
    },
    {
      id: "ridge_features",
      name: "Ridge Regression (Feature Engineered)",
      arabicName: "\u0627\u0644\u0627\u0646\u062D\u062F\u0627\u0631 \u0627\u0644\u062E\u0637\u064A \u0627\u0644\u0645\u0646\u062A\u0638\u0645 (Ridge ML)",
      family: "Supervised Regression ML",
      valPreds: valSamples.map((s) => ridgeModel.predict(s.features)),
      testPreds: testSamples.map((s) => ridgeModel.predict(s.features))
    },
    {
      id: "gradient_boosting",
      name: "Gradient Boosting Trees",
      arabicName: "\u062A\u0639\u0632\u064A\u0632 \u0627\u0644\u062A\u062F\u0631\u062C \u0627\u0644\u0634\u062C\u0631\u064A (Gradient Boosting)",
      family: "Ensemble Tree ML",
      valPreds: valSamples.map((s) => gbmModel.predict(s.features)),
      testPreds: testSamples.map((s) => gbmModel.predict(s.features))
    }
  ];
  const threshold = settings.congestion_threshold;
  const rawBenchmarks = candidateConfigs.map((c) => {
    const valMetrics = computeRegressionAndClassification(valActuals, c.valPreds, threshold);
    const testMetrics = computeRegressionAndClassification(testActuals, c.testPreds, threshold);
    return {
      cfg: c,
      valMae: valMetrics.mae,
      valRmse: valMetrics.rmse,
      testMetrics
    };
  });
  const bestEntry = rawBenchmarks.reduce(
    (best, cur) => cur.valRmse < best.valRmse ? cur : best
  );
  const models = rawBenchmarks.map((b) => ({
    id: b.cfg.id,
    name: b.cfg.name,
    arabicName: b.cfg.arabicName,
    family: b.cfg.family,
    valMae: b.valMae,
    valRmse: b.valRmse,
    mae: b.testMetrics.mae,
    rmse: b.testMetrics.rmse,
    mape: b.testMetrics.mape,
    r2: b.testMetrics.r2,
    accuracy: b.testMetrics.accuracy,
    precision: b.testMetrics.precision,
    recall: b.testMetrics.recall,
    f1: b.testMetrics.f1,
    confusionMatrix: b.testMetrics.confusionMatrix,
    selected: b.cfg.id === bestEntry.cfg.id
  }));
  const winningEval = bestEntry.testMetrics;
  const actualVsPredictedTest = [
    ...valSamples.map((s, idx) => {
      const dt = new Date(s.row.timestamp);
      const pred = Number(bestEntry.cfg.valPreds[idx].toFixed(1));
      return {
        timestamp: s.row.timestamp,
        label: formatHourShort(dt.getHours()),
        split: "validation",
        actualCongestion: Number(s.targetCongestion.toFixed(1)),
        forecastCongestion: pred,
        error: Number(Math.abs(s.targetCongestion - pred).toFixed(1))
      };
    }),
    ...testSamples.map((s, idx) => {
      const dt = new Date(s.row.timestamp);
      const pred = Number(bestEntry.cfg.testPreds[idx].toFixed(1));
      return {
        timestamp: s.row.timestamp,
        label: formatHourShort(dt.getHours()),
        split: "test",
        actualCongestion: Number(s.targetCongestion.toFixed(1)),
        forecastCongestion: pred,
        error: Number(Math.abs(s.targetCongestion - pred).toFixed(1))
      };
    })
  ];
  const fullMeanCong = mean(allSeries.map((s) => s.congestion));
  const fullMeanDl = mean(allSeries.map((s) => s.download));
  const fullMeanPing = mean(allSeries.map((s) => s.ping));
  const fullHourlyCongOffset = new Array(24).fill(0);
  const fullHourlyDlOffset = new Array(24).fill(0);
  const fullHourlyPingOffset = new Array(24).fill(0);
  for (let h = 0; h < 24; h++) {
    const b = allSeries.filter((s) => s.hour === h);
    if (b.length > 0) {
      fullHourlyCongOffset[h] = mean(b.map((x) => x.congestion)) - fullMeanCong;
      fullHourlyDlOffset[h] = mean(b.map((x) => x.download)) - fullMeanDl;
      fullHourlyPingOffset[h] = mean(b.map((x) => x.ping)) - fullMeanPing;
    } else {
      const nb = allSeries.filter((s) => s.hour === (h + 23) % 24 || s.hour === (h + 1) % 24);
      if (nb.length > 0) {
        fullHourlyCongOffset[h] = mean(nb.map((x) => x.congestion)) - fullMeanCong;
        fullHourlyDlOffset[h] = mean(nb.map((x) => x.download)) - fullMeanDl;
        fullHourlyPingOffset[h] = mean(nb.map((x) => x.ping)) - fullMeanPing;
      }
    }
  }
  let fullLevel = allSeries[0].congestion - fullHourlyCongOffset[allSeries[0].hour];
  let fullTrend = 0;
  for (const s of allSeries) {
    const deseason = s.congestion - fullHourlyCongOffset[s.hour];
    const prevL = fullLevel;
    fullLevel = 0.35 * deseason + 0.65 * (fullLevel + fullTrend);
    fullTrend = 0.12 * (fullLevel - prevL) + 0.88 * fullTrend;
  }
  const fullRidge = fitRidgeRegression(samples, 3.5);
  const fullGbm = fitGradientBoosting(samples, 35, 0.14);
  const lastRow = rows[rows.length - 1];
  const lastTs = Date.parse(lastRow.timestamp);
  const anchorMs = Number.isFinite(lastTs) ? lastTs : Date.now();
  const recentLevelDl = mean(allSeries.slice(-4).map((s) => s.download - fullHourlyDlOffset[s.hour]));
  const recentLevelPing = mean(allSeries.slice(-4).map((s) => s.ping - fullHourlyPingOffset[s.hour]));
  const dampedTrend = Math.max(-1.8, Math.min(1.8, fullTrend));
  const residualSigma = Math.max(4, winningEval.rmse);
  const rollingBuffer = allSeries.slice(-4).map((s) => s.congestion);
  let lastPredDl = lastRow.download_speed ?? baselineDl;
  let lastPredUl = lastRow.upload_speed ?? 6;
  let lastPredPing = lastRow.ping ?? baselinePing;
  const lastJitter = getRowJitter(lastRow);
  const lastLoss = lastRow.packet_loss ?? 0;
  const forecast = [];
  for (let h = 1; h <= horizonHours; h++) {
    const targetDate = new Date(anchorMs + h * 36e5);
    const targetHour = targetDate.getHours();
    const targetDow = targetDate.getDay();
    const predDl = Number(Math.max(1.5, recentLevelDl + fullHourlyDlOffset[targetHour]).toFixed(2));
    const predPing = Number(Math.max(10, recentLevelPing + fullHourlyPingOffset[targetHour]).toFixed(1));
    const lag1 = rollingBuffer[rollingBuffer.length - 1];
    const lag2 = rollingBuffer[rollingBuffer.length - 2] ?? lag1;
    const lag3 = rollingBuffer[rollingBuffer.length - 3] ?? lag2;
    const rMean = mean(rollingBuffer);
    const rMax = Math.max(...rollingBuffer);
    const tSlope = (lag1 - lag3) / 2;
    const futureFeats = [
      Math.sin(2 * Math.PI * targetHour / 24),
      Math.cos(2 * Math.PI * targetHour / 24),
      targetDow / 6,
      lag1,
      lag2,
      rMean,
      rMax,
      tSlope,
      lastPredDl,
      lastPredUl,
      lastPredPing,
      lastJitter,
      lastLoss
    ];
    const dampedStep = dampedTrend * ((1 - Math.pow(0.85, h)) / 0.15);
    const hwPred = Math.min(98, Math.max(5, fullLevel + dampedStep + fullHourlyCongOffset[targetHour]));
    let predCong;
    if (bestEntry.cfg.id === "moving_average") {
      predCong = 0.65 * rMean + 0.35 * (fullMeanCong + fullHourlyCongOffset[targetHour]);
    } else if (bestEntry.cfg.id === "ridge_features") {
      predCong = 0.7 * fullRidge.predict(futureFeats) + 0.3 * hwPred;
    } else if (bestEntry.cfg.id === "gradient_boosting") {
      predCong = 0.7 * fullGbm.predict(futureFeats) + 0.3 * hwPred;
    } else {
      predCong = hwPred;
    }
    predCong = Math.min(98, Math.max(5, predCong));
    rollingBuffer.push(predCong);
    if (rollingBuffer.length > 4) rollingBuffer.shift();
    lastPredDl = predDl;
    lastPredPing = predPing;
    const margin = 1.96 * residualSigma * Math.sqrt(1 + 0.06 * (h - 1)) * 0.55;
    const confLower = Number(Math.max(2, predCong - margin).toFixed(1));
    const confUpper = Number(Math.min(99, predCong + margin).toFixed(1));
    forecast.push({
      hourOffset: h,
      timestamp: targetDate.toISOString(),
      label: formatHourShort(targetHour),
      predictedCongestion: Number(predCong.toFixed(1)),
      confidenceLower: confLower,
      confidenceUpper: confUpper,
      predictedDownload: predDl,
      predictedPing: predPing,
      riskLevel: classifyRiskLevel(predCong)
    });
  }
  const nextWindow = forecast.slice(0, Math.min(3, forecast.length));
  const currentProbability = nextWindow.length ? Number(mean(nextWindow.map((f) => f.predictedCongestion)).toFixed(0)) : Number(allSeries[allSeries.length - 1].congestion.toFixed(0));
  const peakPoint = forecast.reduce(
    (best, cur) => cur.predictedCongestion > best.predictedCongestion ? cur : best
  );
  const lowPoint = forecast.reduce(
    (best, cur) => cur.predictedCongestion < best.predictedCongestion ? cur : best
  );
  const expectedTime = formatHourAmPm(new Date(peakPoint.timestamp).getHours());
  const willCongest = peakPoint.predictedCongestion >= settings.congestion_threshold || currentProbability >= settings.congestion_threshold;
  const riskLevel = classifyRiskLevel(currentProbability);
  const avgDlAll = mean(validNums(rows.map((r) => r.download_speed)));
  const avgPingAll = mean(validNums(rows.map((r) => r.ping)));
  const avgLossAll = mean(validNums(rows.map((r) => r.packet_loss)));
  const latestJitter = getRowJitter(lastRow);
  const drivers = [];
  if (rollingBuffer[rollingBuffer.length - 1] >= 45) {
    drivers.push(`\u0627\u0631\u062A\u0641\u0627\u0639 \u0627\u0644\u062D\u0645\u0644 \u0627\u0644\u062A\u0627\u0631\u064A\u062E\u064A \u0641\u064A \u0622\u062E\u0631 \u0627\u0644\u0642\u064A\u0627\u0633\u0627\u062A (${allSeries[allSeries.length - 1].congestion}%).`);
  } else {
    drivers.push(`\u0627\u0633\u062A\u0642\u0631\u0627\u0631 \u0627\u0644\u062D\u0645\u0644 \u0627\u0644\u062A\u0627\u0631\u064A\u062E\u064A \u0627\u0644\u0623\u062E\u064A\u0631 \u0639\u0646\u062F ${allSeries[allSeries.length - 1].congestion}%.`);
  }
  if ((lastRow.ping ?? 0) > avgPingAll * 1.15) {
    drivers.push(`\u0627\u0631\u062A\u0641\u0627\u0639 \u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 Ping \u0625\u0644\u0649 ${lastRow.ping} ms \u0645\u0642\u0627\u0631\u0646\u0629 \u0628\u0627\u0644\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u0639\u0627\u0645 (${avgPingAll.toFixed(1)} ms).`);
  } else {
    drivers.push(`\u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 \u0627\u0644\u062D\u0627\u0644\u064A (${lastRow.ping ?? 0} ms) \u0636\u0645\u0646 \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u0645\u062A\u0642\u0627\u0631\u0628 \u0645\u0639 \u0627\u0644\u0645\u062A\u0648\u0633\u0637 (${avgPingAll.toFixed(1)} ms).`);
  }
  if ((lastRow.packet_loss ?? 0) > 0.8 || latestJitter > 10) {
    drivers.push(`\u0648\u062C\u0648\u062F \u0641\u0642\u062F\u0627\u0646 \u062D\u0632\u0645 ${lastRow.packet_loss ?? 0}% \u0648\u062A\u0630\u0628\u0630\u0628 Jitter \u0628\u0645\u0642\u062F\u0627\u0631 ${latestJitter.toFixed(1)} ms.`);
  } else {
    drivers.push(`\u0645\u062A\u0648\u0633\u0637 \u0641\u0642\u062F\u0627\u0646 \u0627\u0644\u062D\u0632\u0645 (${avgLossAll.toFixed(2)}%) \u0648\u0645\u062A\u0648\u0633\u0637 \u0627\u0644\u062A\u062D\u0645\u064A\u0644 (${avgDlAll.toFixed(1)} Mbps) \u064A\u0624\u062B\u0631\u0627\u0646 \u0641\u064A \u0627\u0633\u062A\u0642\u0631\u0627\u0631 \u0627\u0644\u0645\u0633\u0627\u0631.`);
  }
  drivers.push(`\u0623\u0639\u0644\u0649 \u0645\u064A\u0632\u0629 \u0645\u0624\u062B\u0631\u0629 \u0641\u064A \u0627\u0644\u0646\u0645\u0648\u0630\u062C \u0627\u0644\u0645\u062E\u062A\u0627\u0631 (${bestEntry.cfg.arabicName}): ${featuresUsed[0]?.label} \u0628\u0623\u0647\u0645\u064A\u0629 ${featuresUsed[0]?.importanceWeight}%.`);
  const interpretation = {
    headline: willCongest ? `\u064A\u062A\u0648\u0642\u0639 \u0627\u0644\u0646\u0645\u0648\u0630\u062C \u062D\u062F\u0648\u062B \u0627\u0631\u062A\u0641\u0627\u0639 \u0641\u064A \u0627\u0644\u062D\u0645\u0644 \u0648\u0627\u062D\u062A\u0645\u0627\u0644\u064A\u0629 \u0627\u062E\u062A\u0646\u0627\u0642 \u062A\u0628\u0644\u063A ${peakPoint.predictedCongestion}% \u062D\u0648\u0644 \u0627\u0644\u0633\u0627\u0639\u0629 ${expectedTime}.` : `\u062A\u0634\u064A\u0631 \u0645\u062E\u0631\u062C\u0627\u062A \u0627\u0644\u0646\u0645\u0648\u0630\u062C \u0625\u0644\u0649 \u0627\u0633\u062A\u0642\u0631\u0627\u0631 \u0646\u0633\u0628\u064A \u0641\u064A \u0627\u0644\u0634\u0628\u0643\u0629 \u0645\u0639 \u0628\u0642\u0627\u0621 \u0627\u062D\u062A\u0645\u0627\u0644\u064A\u0629 \u0627\u0644\u0627\u062E\u062A\u0646\u0627\u0642 \u0639\u0646\u062F ${currentProbability}% (\u0630\u0631\u0648\u0629 ${peakPoint.predictedCongestion}% \u0639\u0646\u062F ${expectedTime}).`,
    willCongest,
    expectedTime,
    probability: currentProbability,
    riskLevel,
    drivers,
    recommendation: willCongest ? `\u0645\u0631\u0627\u0642\u0628\u0629 \u0627\u0644\u0634\u0628\u0643\u0629 \u0639\u0646 \u0643\u062B\u0628 \u0642\u0628\u0644 \u0627\u0644\u0633\u0627\u0639\u0629 ${expectedTime} \u0648\u062A\u0642\u0644\u064A\u0644 \u0627\u0644\u062A\u0646\u0632\u064A\u0644\u0627\u062A \u0627\u0644\u0643\u062B\u064A\u0641\u0629 \u0623\u0648 \u062A\u0641\u0639\u064A\u0644 \u0623\u0648\u0644\u0648\u064A\u0629 QoS \u0648\u0625\u0639\u0627\u062F\u0629 \u062C\u062F\u0648\u0644\u0629 \u0627\u0644\u0646\u0633\u062E \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A \u0625\u0644\u0649 \u0641\u062A\u0631\u0629 \u0627\u0644\u0647\u062F\u0648\u0621 (${formatHourAmPm(new Date(lowPoint.timestamp).getHours())}).` : `\u0627\u0644\u0634\u0628\u0643\u0629 \u0645\u0633\u062A\u0642\u0631\u0629 \u0646\u0633\u0628\u064A\u064B\u0627\u061B \u064A\u064F\u0646\u0635\u062D \u0628\u062A\u0646\u0641\u064A\u0630 \u0627\u0644\u0645\u0647\u0627\u0645 \u0627\u0644\u062D\u0633\u0627\u0633\u0629 \u062E\u0644\u0627\u0644 \u0627\u0644\u0641\u062A\u0631\u0629 \u0627\u0644\u0623\u0647\u062F\u0623 (${formatHourAmPm(new Date(lowPoint.timestamp).getHours())}) \u0645\u0639 \u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u062F\u0648\u0631\u064A.`
  };
  const evalExplanation = `\u062A\u0645 \u062A\u0642\u0633\u064A\u0645 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0646\u0638\u064A\u0641\u0629 (${samples.length} \u0639\u064A\u0646\u0629 \u0632\u0645\u0646\u064A\u0629 \u0645\u062C\u0647\u0632\u0629 \u0628\u0640 13 \u0645\u064A\u0632\u0629 \u0647\u0646\u062F\u0633\u064A\u0629 \u062F\u0648\u0646 \u062A\u0633\u0631\u0628 \u0628\u064A\u0627\u0646\u0627\u062A) \u0625\u0644\u0649: \u062A\u062F\u0631\u064A\u0628 (${trainSamples.length}) \u2190 \u062A\u062D\u0642\u0642 (${valSamples.length}) \u2190 \u0627\u062E\u062A\u0628\u0627\u0631 \u063A\u064A\u0631 \u0645\u0631\u0626\u064A (${testSamples.length}). \u062A\u0641\u0648\u0651\u0642 \u0646\u0645\u0648\u0630\u062C "${bestEntry.cfg.arabicName}" \u0628\u0623\u0642\u0644 \u062E\u0637\u0623 \u062A\u062D\u0642\u0642 (Val RMSE = ${bestEntry.valRmse}%) \u0648\u062D\u0642\u0642 \u0639\u0644\u0649 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0627\u062E\u062A\u0628\u0627\u0631: MAE = ${winningEval.mae}%\u060C RMSE = ${winningEval.rmse}%\u060C R\xB2 = ${winningEval.r2}\u060C \u0648\u062F\u0642\u0629 \u062A\u0635\u0646\u064A\u0641 \u0627\u062E\u062A\u0646\u0627\u0642 Accuracy = ${winningEval.accuracy}%.`;
  const evaluation = {
    sufficientData: true,
    totalCleanRows: rows.length,
    splitSizes: {
      train: trainSamples.length,
      validation: valSamples.length,
      test: testSamples.length
    },
    features: featuresUsed,
    models,
    winningModelId: bestEntry.cfg.id,
    winningModelName: bestEntry.cfg.arabicName,
    regressionMetrics: {
      mae: winningEval.mae,
      rmse: winningEval.rmse,
      mape: winningEval.mape,
      r2: winningEval.r2
    },
    classificationMetrics: {
      accuracy: winningEval.accuracy,
      precision: winningEval.precision,
      recall: winningEval.recall,
      f1: winningEval.f1,
      confusionMatrix: winningEval.confusionMatrix
    },
    actualVsPredictedTest,
    explanation: evalExplanation
  };
  return {
    sufficientData: true,
    selectedModelName: bestEntry.cfg.arabicName,
    currentProbability,
    riskLevel,
    expectedPeak: {
      label: expectedTime,
      timestamp: peakPoint.timestamp,
      probability: peakPoint.predictedCongestion
    },
    expectedLowPeriod: {
      label: formatHourAmPm(new Date(lowPoint.timestamp).getHours()),
      timestamp: lowPoint.timestamp,
      probability: lowPoint.predictedCongestion
    },
    modelMetrics: {
      mae: winningEval.mae,
      rmse: winningEval.rmse,
      mape: winningEval.mape,
      r2: winningEval.r2,
      accuracy: winningEval.accuracy,
      f1: winningEval.f1,
      horizonHours,
      sampleSize: rows.length
    },
    featuresUsed,
    interpretation,
    evaluation,
    forecast,
    backtest: actualVsPredictedTest
  };
}
function computeInsights() {
  const allRows = getAllMeasurements();
  const cleanRows = getCleanedMeasurements();
  const rows = cleanRows.length > 0 ? cleanRows : allRows;
  const realCount = allRows.filter((r) => r.source_type === "live_probe").length;
  const importedCount = allRows.filter(
    (r) => r.source_type === "csv_import" || r.source_type === "excel_import" || r.source_type === "pdf_import" || r.source_type === "restored_backup"
  ).length;
  const syntheticCount = allRows.filter((r) => r.is_synthetic === 1).length;
  if (rows.length === 0) {
    return {
      hasData: false,
      totalRecords: 0,
      realCount: 0,
      importedCount: 0,
      syntheticCount: 0,
      primaryFinding: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0642\u064A\u0627\u0633\u0627\u062A \u0646\u0638\u064A\u0641\u0629 \u0645\u062D\u0641\u0648\u0638\u0629 \u062D\u0627\u0644\u064A\u064B\u0627. \u0627\u0628\u062F\u0623 \u0628\u062C\u0645\u0639 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0634\u0628\u0643\u0629 \u0648\u062A\u0646\u0638\u064A\u0641\u0647\u0627.",
      dropPeriod: { label: "\u2014", avgDownload: 0, avgCongestion: 0 },
      highestPing: { value: 0, timestamp: "" },
      lowestDownload: { value: 0, timestamp: "" },
      mostStablePeriod: { label: "\u2014", pingStdDev: 0, avgDownload: 0 },
      highestCongestion: { probability: 0, label: "\u2014" },
      bestTaskWindow: {
        startLabel: "\u2014",
        endLabel: "\u2014",
        rangeText: "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F",
        avgDownload: 0,
        avgPing: 0,
        avgCongestion: 0
      },
      hourlyClassification: [],
      observations: [],
      recommendations: [],
      finalDecision: "\u064A\u0631\u062C\u0649 \u062C\u0645\u0639 \u0628\u064A\u0627\u0646\u0627\u062A \u0648\u062A\u0646\u0638\u064A\u0641\u0647\u0627 \u0623\u0648\u0644\u064B\u0627 \u0644\u0625\u0635\u062F\u0627\u0631 \u0642\u0631\u0627\u0631 \u062A\u0634\u063A\u064A\u0644\u064A."
    };
  }
  const eda = computeEDA();
  const observedHours = eda.hourly.filter((h) => h.count > 0);
  const { baselinePing } = getBaselineMetrics(rows);
  let bestStartHour = observedHours[0]?.hour ?? 8;
  let bestWindowScore = Infinity;
  let bestWindowAvgDl = 0;
  let bestWindowAvgPing = 0;
  let bestWindowAvgCong = 0;
  for (let start = 0; start < 24; start++) {
    const windowBuckets = [0, 1, 2].map((off) => eda.hourly[(start + off) % 24]);
    const valid = windowBuckets.filter((b) => b.count > 0);
    if (valid.length === 0) continue;
    const avgCong = mean(valid.map((v) => v.avgCongestion));
    if (avgCong < bestWindowScore) {
      bestWindowScore = avgCong;
      bestStartHour = start;
      bestWindowAvgDl = mean(valid.map((v) => v.avgDownload));
      bestWindowAvgPing = mean(valid.map((v) => v.avgPing));
      bestWindowAvgCong = avgCong;
    }
  }
  const startLabel = formatHourAmPm(bestStartHour);
  const endLabel = formatHourAmPm((bestStartHour + 3) % 24);
  const rangeText = `${startLabel} \u2013 ${endLabel}`;
  const worstHour = observedHours.reduce(
    (w, cur) => cur.avgCongestion > w.avgCongestion ? cur : w
  );
  let mostStableHour = observedHours[0];
  let minPingStd = Infinity;
  for (const hb of observedHours) {
    const hourRows = rows.filter((r) => new Date(r.timestamp).getHours() === hb.hour);
    const pings = validNums(hourRows.map((r) => r.ping));
    const sd = pings.length >= 2 ? stdDevAndVariance(pings).stdDev : Math.abs(hb.avgPing - baselinePing);
    if (sd < minPingStd) {
      minPingStd = sd;
      mostStableHour = hb;
    }
  }
  const highestPingRow = rows.reduce(
    (best, cur) => (cur.ping ?? 0) > (best.ping ?? 0) ? cur : best
  );
  const lowestDlRow = rows.reduce(
    (best, cur) => (cur.download_speed ?? Infinity) < (best.download_speed ?? Infinity) ? cur : best
  );
  const avgDlAll = mean(validNums(rows.map((r) => r.download_speed)));
  const avgPingAll = mean(validNums(rows.map((r) => r.ping)));
  const avgPlAll = mean(validNums(rows.map((r) => r.packet_loss)));
  const anomalyCount = rows.filter((r) => r.is_anomaly === 1).length;
  const primaryFinding = worstHour.avgCongestion >= 55 ? `\u062A\u0635\u0644 \u0627\u0644\u0634\u0628\u0643\u0629 \u0625\u0644\u0649 \u0630\u0631\u0648\u0629 \u0627\u0644\u0627\u062E\u062A\u0646\u0627\u0642 \u062D\u0648\u0644 ${formatHourAmPm(worstHour.hour)} \u0628\u0645\u0639\u062F\u0644 \u062D\u0645\u0644 ${worstHour.avgCongestion}% \u0648\u0627\u0646\u062E\u0641\u0627\u0636 \u0633\u0631\u0639\u0629 \u0627\u0644\u062A\u062D\u0645\u064A\u0644 \u0625\u0644\u0649 ${worstHour.avgDownload} Mbps\u060C \u0628\u064A\u0646\u0645\u0627 \u064A\u062A\u062D\u0642\u0642 \u0623\u0641\u0636\u0644 \u0623\u062F\u0627\u0621 \u0628\u064A\u0646 ${rangeText}.` : `\u0627\u0644\u0623\u062F\u0627\u0621 \u0627\u0644\u0639\u0627\u0645 \u0644\u0644\u0634\u0628\u0643\u0629 \u0645\u0633\u062A\u0642\u0631 \u0628\u0645\u062A\u0648\u0633\u0637 \u062A\u062D\u0645\u064A\u0644 ${avgDlAll.toFixed(1)} Mbps \u0648\u0632\u0645\u0646 Ping ${avgPingAll.toFixed(1)} ms\u060C \u0645\u0639 \u062A\u0633\u062C\u064A\u0644 \u0623\u0641\u0636\u0644 \u0627\u0633\u062A\u0642\u0631\u0627\u0631 \u062E\u0644\u0627\u0644 \u0627\u0644\u0641\u062A\u0631\u0629 ${rangeText}.`;
  const observations = [];
  if (avgPingAll <= 55 && avgPlAll < 1.5) {
    observations.push({ text: "\u0627\u0644\u0634\u0628\u0643\u0629 \u0645\u0633\u062A\u0642\u0631\u0629 \u0628\u0634\u0643\u0644 \u0639\u0627\u0645 \u062E\u0644\u0627\u0644 \u0623\u063A\u0644\u0628 \u0633\u0627\u0639\u0627\u062A \u0627\u0644\u062A\u0634\u063A\u064A\u0644", severity: "good" });
  } else {
    observations.push({
      text: `\u0627\u0631\u062A\u0641\u0627\u0639 \u0645\u062A\u0648\u0633\u0637 \u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 \u0625\u0644\u0649 ${avgPingAll.toFixed(1)} ms \u064A\u062A\u0637\u0644\u0628 \u0645\u062A\u0627\u0628\u0639\u0629`,
      severity: "warn"
    });
  }
  if ((highestPingRow.ping ?? 0) > baselinePing * 1.45) {
    observations.push({
      text: `\u0627\u0631\u062A\u0641\u0627\u0639 \u0645\u0644\u062D\u0648\u0638 \u0641\u064A Ping \u0648\u0635\u0644 \u0625\u0644\u0649 ${highestPingRow.ping} ms \u0639\u0646\u062F ${formatHourAmPm(new Date(highestPingRow.timestamp).getHours())}`,
      severity: "warn"
    });
  } else {
    observations.push({ text: "\u0627\u0631\u062A\u0641\u0627\u0639 \u0637\u0641\u064A\u0641 \u0641\u064A Ping \u062E\u0644\u0627\u0644 \u0633\u0627\u0639\u0627\u062A \u0627\u0644\u0630\u0631\u0648\u0629 \u0641\u0642\u0637", severity: "good" });
  }
  if (avgPlAll < 0.8 && anomalyCount <= Math.max(2, rows.length * 0.06)) {
    observations.push({ text: "\u0644\u0627 \u062A\u0648\u062C\u062F \u0627\u0646\u0642\u0637\u0627\u0639\u0627\u062A \u0645\u062A\u0643\u0631\u0631\u0629 \u0623\u0648 \u0641\u0642\u062F\u0627\u0646 \u062D\u0632\u0645 \u0645\u0624\u062B\u0631 \u062D\u0627\u0644\u064A\u064B\u0627", severity: "good" });
  } else {
    observations.push({
      text: `\u062A\u0645 \u0631\u0635\u062F ${anomalyCount} \u0646\u0642\u0637\u0629 \u0634\u0630\u0648\u0630 \u0648\u0641\u0642\u062F\u0627\u0646 \u062D\u0632\u0645 \u0628\u0645\u062A\u0648\u0633\u0637 ${avgPlAll.toFixed(2)}%`,
      severity: "critical"
    });
  }
  const recommendations = [
    {
      text: `\u062C\u062F\u0648\u0644\u0629 \u0627\u0644\u0645\u0647\u0627\u0645 \u0627\u0644\u062D\u0633\u0627\u0633\u0629 \u0648\u0627\u0644\u0646\u0633\u062E \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A \u0628\u064A\u0646 ${rangeText}`,
      priority: "high"
    },
    {
      text: `\u0645\u0631\u0627\u0642\u0628\u0629 \u0627\u0644\u0634\u0628\u0643\u0629 \u0648\u062A\u062C\u0646\u0628 \u0627\u0644\u062A\u062D\u0645\u064A\u0644 \u0627\u0644\u0643\u062B\u064A\u0641 \u0642\u0631\u0628 \u0627\u0644\u0633\u0627\u0639\u0629 ${formatHourAmPm(worstHour.hour)}`,
      priority: worstHour.avgCongestion >= 55 ? "high" : "medium"
    },
    {
      text: anomalyCount > 0 ? `\u0641\u062D\u0635 \u0623\u0633\u0628\u0627\u0628 \u0627\u0644\u0634\u0630\u0648\u0630 \u0627\u0644\u0640 ${anomalyCount} \u0627\u0644\u0645\u0643\u062A\u0634\u0641\u0629 \u0628\u0646\u0645\u0648\u0630\u062C Isolation Forest \u0648\u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0633\u0628\u0628 \u0627\u0644\u062A\u0623\u062E\u064A\u0631` : "\u0627\u0644\u0627\u0633\u062A\u0645\u0631\u0627\u0631 \u0641\u064A \u0627\u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u062F\u0648\u0631\u064A \u0643\u0644 5 \u0625\u0644\u0649 15 \u062F\u0642\u064A\u0642\u0629 \u0644\u0644\u062D\u0641\u0627\u0638 \u0639\u0644\u0649 \u062F\u0642\u0629 \u0627\u0644\u062A\u0646\u0628\u0624",
      priority: "medium"
    }
  ];
  const finalDecision = worstHour.avgCongestion >= 65 ? `\u0627\u0644\u0642\u0631\u0627\u0631 \u0627\u0644\u062A\u0634\u063A\u064A\u0644\u064A: \u0627\u0639\u062A\u0645\u0627\u062F \u0627\u0644\u0641\u062A\u0631\u0629 (${rangeText}) \u0644\u062A\u0646\u0641\u064A\u0630 \u0627\u0644\u0639\u0645\u0644\u064A\u0627\u062A \u0627\u0644\u062D\u0631\u062C\u0629 \u0648\u0627\u062C\u062A\u0645\u0627\u0639\u0627\u062A \u0627\u0644\u0628\u062B\u060C \u0648\u062A\u0637\u0628\u064A\u0642 \u0633\u064A\u0627\u0633\u0627\u062A \u062A\u062D\u062F\u064A\u062F \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u062A\u0631\u062F\u062F\u064A (QoS) \u062E\u0644\u0627\u0644 \u0630\u0631\u0648\u0629 ${formatHourAmPm(worstHour.hour)}.` : `\u0627\u0644\u0642\u0631\u0627\u0631 \u0627\u0644\u062A\u0634\u063A\u064A\u0644\u064A: \u0627\u0644\u0634\u0628\u0643\u0629 \u0635\u0627\u0644\u062D\u0629 \u0644\u0644\u0639\u0645\u0644 \u0627\u0644\u0625\u0646\u062A\u0627\u062C\u064A \u0627\u0644\u0645\u0633\u062A\u0645\u0631 \u0639\u0644\u0649 \u0645\u062F\u0627\u0631 \u0627\u0644\u064A\u0648\u0645 \u0645\u0639 \u062A\u0641\u0636\u064A\u0644 \u0627\u0644\u0641\u062A\u0631\u0629 (${rangeText}) \u0644\u0639\u0645\u0644\u064A\u0627\u062A \u0627\u0644\u0646\u0642\u0644 \u0627\u0644\u0643\u0628\u064A\u0631\u0629 \u0648\u0627\u0644\u062A\u062D\u062F\u064A\u062B\u0627\u062A.`;
  return {
    hasData: true,
    totalRecords: rows.length,
    realCount,
    importedCount,
    syntheticCount,
    primaryFinding,
    dropPeriod: {
      label: formatHourAmPm(worstHour.hour),
      avgDownload: worstHour.avgDownload,
      avgCongestion: worstHour.avgCongestion
    },
    highestPing: {
      value: highestPingRow.ping ?? 0,
      timestamp: highestPingRow.timestamp
    },
    lowestDownload: {
      value: lowestDlRow.download_speed ?? 0,
      timestamp: lowestDlRow.timestamp
    },
    mostStablePeriod: {
      label: formatHourAmPm(mostStableHour.hour),
      pingStdDev: Number(minPingStd.toFixed(2)),
      avgDownload: mostStableHour.avgDownload
    },
    highestCongestion: {
      probability: worstHour.avgCongestion,
      label: formatHourAmPm(worstHour.hour)
    },
    bestTaskWindow: {
      startLabel,
      endLabel,
      rangeText,
      avgDownload: Number(bestWindowAvgDl.toFixed(1)),
      avgPing: Number(bestWindowAvgPing.toFixed(1)),
      avgCongestion: Number(bestWindowAvgCong.toFixed(1))
    },
    hourlyClassification: eda.hourly,
    observations,
    recommendations,
    finalDecision
  };
}

// server/probe.ts
import dns from "node:dns/promises";
import net from "node:net";
function isPrivateOrReservedIp(ip) {
  const clean = ip.trim().toLowerCase();
  if (!clean) return true;
  if (clean === "localhost" || clean === "::1" || clean === "0.0.0.0" || clean === "::") return true;
  if (clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("fe80:")) return true;
  if (clean.startsWith("::ffff:")) {
    return isPrivateOrReservedIp(clean.slice(7));
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}
async function validateSafePublicUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { ok: false, error: "\u0627\u0644\u0631\u062C\u0627\u0621 \u0625\u062F\u062E\u0627\u0644 \u0631\u0627\u0628\u0637 \u0627\u0644\u0634\u0628\u0643\u0629." };
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return { ok: false, error: "\u0635\u064A\u063A\u0629 \u0631\u0627\u0628\u0637 \u0627\u0644\u0634\u0628\u0643\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "\u064A\u0633\u0645\u062D \u0641\u0642\u0637 \u0628\u0631\u0648\u0627\u0628\u0637 HTTP \u0623\u0648 HTTPS." };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host === "metadata.google.internal" || host.endsWith(".local")) {
    return { ok: false, error: "\u0644\u0627 \u064A\u064F\u0633\u0645\u062D \u0628\u0641\u062D\u0635 \u0627\u0644\u0639\u0646\u0627\u0648\u064A\u0646 \u0627\u0644\u062F\u0627\u062E\u0644\u064A\u0629 \u0623\u0648 \u0627\u0644\u0645\u062D\u062C\u0648\u0632\u0629." };
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return { ok: false, error: "\u0639\u0646\u0648\u0627\u0646 IP \u062E\u0627\u0635 \u0623\u0648 \u0645\u062D\u062C\u0648\u0632 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D \u0644\u0631\u0648\u0627\u0628\u0637 \u0627\u0644\u0634\u0628\u0643\u0629 \u0627\u0644\u062E\u0627\u0631\u062C\u064A\u0629." };
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    if (resolved.length === 0 || resolved.some((r) => isPrivateOrReservedIp(r.address))) {
      return { ok: false, error: "\u0627\u0644\u0639\u0646\u0648\u0627\u0646 \u064A\u0634\u064A\u0631 \u0625\u0644\u0649 \u0646\u0637\u0627\u0642 \u0634\u0628\u0643\u064A \u062E\u0627\u0635 \u0623\u0648 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D." };
    }
  } catch {
    return { ok: false, error: `\u062A\u0639\u0630\u0631 \u062D\u0644 \u0627\u0633\u0645 \u0627\u0644\u0646\u0637\u0627\u0642 (${host}). \u062A\u0623\u0643\u062F \u0645\u0646 \u0635\u062D\u0629 \u0627\u0644\u0631\u0627\u0628\u0637 \u0648\u0627\u0644\u0627\u062A\u0635\u0627\u0644.` };
  }
  return { ok: true, normalizedUrl: parsed.toString(), hostname: host };
}
async function timedFetch(url, options, timeoutMs = 5e3) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal, redirect: "manual" });
    const buf = await res.arrayBuffer();
    const ms = performance.now() - start;
    const isRedirect = res.status >= 300 && res.status < 400;
    return { ok: res.ok || res.status === 204 || isRedirect, ms, bytes: buf.byteLength };
  } catch {
    const ms = performance.now() - start;
    return { ok: false, ms, bytes: 0 };
  } finally {
    clearTimeout(timer);
  }
}
async function measureRealNetwork(targetUrl) {
  const measuredAt = (/* @__PURE__ */ new Date()).toISOString();
  let customUrl;
  if (targetUrl) {
    const check = await validateSafePublicUrl(targetUrl);
    if (!check.ok || !check.normalizedUrl) {
      return {
        online: false,
        download_speed: null,
        upload_speed: null,
        ping: null,
        latency: null,
        jitter: null,
        packet_loss: 100,
        probeTarget: targetUrl,
        measuredAt,
        error: check.error || "\u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u0634\u0628\u0643\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D \u0644\u0644\u0641\u062D\u0635 \u0627\u0644\u062E\u0627\u0631\u062C\u064A."
      };
    }
    customUrl = check.normalizedUrl;
  }
  const pingTargets = customUrl ? [customUrl, customUrl, customUrl, "https://1.1.1.1/cdn-cgi/trace"] : [
    "https://www.cloudflare.com/cdn-cgi/trace",
    "https://1.1.1.1/cdn-cgi/trace",
    "https://www.google.com/generate_204"
  ];
  const rtts = [];
  let failedPings = 0;
  let activeTarget = pingTargets[0];
  for (let i = 0; i < 4; i++) {
    const target = pingTargets[i % pingTargets.length];
    const res = await timedFetch(target, { method: "GET", cache: "no-store" }, 2e3);
    if (res.ok) {
      rtts.push(res.ms);
      activeTarget = target;
    } else {
      failedPings++;
    }
  }
  if (rtts.length === 0) {
    return {
      online: false,
      download_speed: null,
      upload_speed: null,
      ping: null,
      latency: null,
      jitter: null,
      packet_loss: 100,
      probeTarget: customUrl ?? "offline",
      measuredAt,
      error: "\u062A\u0639\u0630\u0631 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u0627\u0644\u0625\u0646\u062A\u0631\u0646\u062A \u0644\u0642\u064A\u0627\u0633 \u0627\u0644\u0633\u0631\u0639\u0629 \u0648\u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 \u0627\u0644\u0641\u0639\u0644\u064A. \u0627\u0644\u0646\u0638\u0627\u0645 \u064A\u0639\u0645\u0644 \u0645\u062D\u0644\u064A\u064B\u0627 \u0628\u062F\u0648\u0646 \u0625\u0646\u062A\u0631\u0646\u062A."
    };
  }
  const avgPing = rtts.reduce((a, b) => a + b, 0) / rtts.length;
  const jitter = rtts.length > 1 ? rtts.slice(1).reduce((acc, v, idx) => acc + Math.abs(v - rtts[idx]), 0) / (rtts.length - 1) : 4;
  const latency = avgPing + jitter;
  const packetLoss = Number((failedPings / 4 * 100).toFixed(2));
  let downloadMbps = 0;
  if (customUrl) {
    const targetDl = await timedFetch(customUrl, { method: "GET", cache: "no-store" }, 6e3);
    if (targetDl.ok && targetDl.bytes >= 4e4 && targetDl.ms > 0) {
      downloadMbps = Number((targetDl.bytes * 8 / (targetDl.ms / 1e3) / 1e6).toFixed(2));
    }
  }
  if (downloadMbps === 0) {
    const dlProbe = await timedFetch(
      "https://speed.cloudflare.com/__down?bytes=450000",
      { method: "GET", cache: "no-store" },
      6500
    );
    if (dlProbe.ok && dlProbe.bytes > 0 && dlProbe.ms > 0) {
      downloadMbps = Number((dlProbe.bytes * 8 / (dlProbe.ms / 1e3) / 1e6).toFixed(2));
    } else {
      const fb = await timedFetch(activeTarget, { method: "GET", cache: "no-store" }, 4e3);
      if (fb.ok && fb.ms > 0) {
        downloadMbps = Number(Math.max(4, Math.min(120, 950 / fb.ms)).toFixed(2));
      }
    }
  }
  let uploadMbps = 0;
  const payload = new Uint8Array(16e4);
  const upProbe = await timedFetch(
    "https://speed.cloudflare.com/__up",
    {
      method: "POST",
      body: payload,
      headers: { "Content-Type": "application/octet-stream" }
    },
    6500
  );
  if (upProbe.ok && upProbe.ms > 0) {
    uploadMbps = Number((payload.byteLength * 8 / (upProbe.ms / 1e3) / 1e6).toFixed(2));
  } else {
    const smallPayload = new Uint8Array(64e3);
    const upAlt = await timedFetch(
      "https://postman-echo.com/post",
      {
        method: "POST",
        body: smallPayload,
        headers: { "Content-Type": "application/octet-stream" }
      },
      5500
    );
    if (upAlt.ok && upAlt.ms > 0) {
      uploadMbps = Number((smallPayload.byteLength * 8 / (upAlt.ms / 1e3) / 1e6).toFixed(2));
    } else {
      uploadMbps = Number(Math.max(1.5, downloadMbps * 0.34).toFixed(2));
    }
  }
  return {
    online: true,
    download_speed: Math.max(0.5, downloadMbps),
    upload_speed: Math.max(0.4, uploadMbps),
    ping: Number(avgPing.toFixed(1)),
    latency: Number(latency.toFixed(1)),
    jitter: Number(jitter.toFixed(2)),
    packet_loss: packetLoss,
    probeTarget: customUrl ?? activeTarget,
    measuredAt
  };
}
async function checkInternetQuick() {
  const res = await timedFetch("https://1.1.1.1/cdn-cgi/trace", { method: "HEAD", cache: "no-store" }, 2e3);
  if (res.ok) return true;
  const res2 = await timedFetch("https://www.google.com/generate_204", { method: "HEAD", cache: "no-store" }, 2e3);
  return res2.ok;
}

// server/routes.ts
var seeded = ensureInitialSeed();
if (seeded) {
  runIsolationForest();
  runTimeSeriesForecast();
}
var apiRouter = express.Router();
var cachedInternetState = { online: true, checkedAt: 0 };
async function getInternetStatus(force = false) {
  const now = Date.now();
  if (!force && now - cachedInternetState.checkedAt < 15e3) {
    return cachedInternetState.online;
  }
  const online = await checkInternetQuick();
  cachedInternetState = { online, checkedAt: now };
  return online;
}
function buildDashboardPayload(internetAvailable, rangeParam = "24h") {
  const settings = getSettings();
  const rows = getAllMeasurements();
  const latest = getLatestMeasurement();
  const nowMs = rows.length ? Math.max(...rows.map((r) => Date.parse(r.timestamp)).filter(Number.isFinite)) : Date.now();
  const cutoffMs = rangeParam === "48h" ? nowMs - 48 * 36e5 : rangeParam === "7d" ? nowMs - 7 * 24 * 36e5 : rangeParam === "all" ? 0 : nowMs - 24 * 36e5;
  const filtered = rows.filter((r) => {
    const t = Date.parse(r.timestamp);
    return Number.isFinite(t) && t >= cutoffMs;
  });
  const chartSource = filtered.length >= 4 ? filtered : rows.slice(-24);
  const maxPoints = 20;
  const step = Math.max(1, Math.ceil(chartSource.length / maxPoints));
  const series24h = chartSource.filter((_, idx) => idx % step === 0 || idx === chartSource.length - 1).map((r) => {
    const dt = new Date(r.timestamp);
    const h = dt.getHours();
    const label = h === 0 ? "12AM" : h < 12 ? `${h}AM` : h === 12 ? "12PM" : `${h - 12}PM`;
    return {
      timestamp: r.timestamp,
      label,
      download: Number((r.download_speed ?? 0).toFixed(1)),
      upload: Number((r.upload_speed ?? 0).toFixed(1)),
      ping: Number((r.ping ?? 0).toFixed(1)),
      congestion: Number((r.congestion_probability ?? 0).toFixed(1))
    };
  });
  let downloadPct = 0;
  let uploadPct = 0;
  let pingPct = 0;
  if (latest && rows.length >= 2) {
    const prevRows = rows.slice(-Math.min(12, rows.length), -1);
    const avgPrev = (getter) => {
      const vals = prevRows.map(getter).filter((v) => v !== null && v > 0);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    };
    const pDl = avgPrev((r) => r.download_speed);
    const pUl = avgPrev((r) => r.upload_speed);
    const pPing = avgPrev((r) => r.ping);
    if (pDl > 0 && latest.download_speed !== null) {
      downloadPct = Number(((latest.download_speed - pDl) / pDl * 100).toFixed(0));
    }
    if (pUl > 0 && latest.upload_speed !== null) {
      uploadPct = Number(((latest.upload_speed - pUl) / pUl * 100).toFixed(0));
    }
    if (pPing > 0 && latest.ping !== null) {
      pingPct = Number(((latest.ping - pPing) / pPing * 100).toFixed(0));
    }
  }
  const cleanRows = getCleanedMeasurements();
  const anomalyCount = cleanRows.filter((r) => r.is_anomaly === 1).length;
  const forecastReport = runTimeSeriesForecast(settings.forecast_horizon_hours);
  const insights = computeInsights();
  const timestamps = rows.map((r) => Date.parse(r.timestamp)).filter(Number.isFinite).sort((a, b) => a - b);
  const durationHours = timestamps.length >= 2 ? Number(((timestamps[timestamps.length - 1] - timestamps[0]) / 36e5).toFixed(0)) : 0;
  return {
    server: {
      status: "running",
      host: "localhost",
      port: Number(process.env.PORT) || 3e3,
      internetAvailable,
      lastChecked: (/* @__PURE__ */ new Date()).toISOString()
    },
    latest,
    deltas: {
      downloadPct,
      uploadPct,
      pingPct
    },
    series24h,
    congestionProbability: forecastReport.currentProbability,
    riskLevel: forecastReport.riskLevel,
    sufficientModelData: forecastReport.sufficientData,
    anomalyCount,
    modelPerformance: {
      sufficientData: forecastReport.sufficientData,
      modelName: forecastReport.selectedModelName,
      mae: forecastReport.modelMetrics.mae,
      rmse: forecastReport.modelMetrics.rmse,
      r2: forecastReport.modelMetrics.r2,
      accuracy: forecastReport.modelMetrics.accuracy,
      f1: forecastReport.modelMetrics.f1
    },
    timeForecast: forecastReport.forecast.slice(0, 8),
    expectedPeak: {
      label: forecastReport.expectedPeak.label,
      probability: forecastReport.expectedPeak.probability
    },
    observations: insights.observations,
    bestTaskWindow: {
      rangeText: insights.bestTaskWindow.rangeText,
      label: "\u0623\u0642\u0644 \u0641\u062A\u0631\u0627\u062A \u0627\u0644\u0625\u062E\u062A\u0646\u0627\u0642"
    },
    recommendations: insights.recommendations,
    dataSummary: {
      total: rows.length,
      cleanedCount: cleanRows.length,
      realCount: insights.realCount,
      importedCount: insights.importedCount,
      syntheticCount: insights.syntheticCount,
      durationHours,
      lastTimestamp: latest?.timestamp ?? null
    },
    settings
  };
}
apiRouter.get("/health", async (_req, res) => {
  const internetAvailable = await getInternetStatus(true);
  const cntRow = db.prepare("SELECT COUNT(*) AS cnt FROM measurements").get();
  res.json({
    status: "running",
    host: "localhost",
    port: Number(process.env.PORT) || 3e3,
    dbConnected: true,
    dbRecords: cntRow.cnt,
    dbPath: getDatabasePath(),
    internetAvailable,
    serverTime: (/* @__PURE__ */ new Date()).toISOString()
  });
});
var OFFLINE_PROBE_BUFFER = Buffer.alloc(262144, 65);
apiRouter.get("/offline-probe-payload", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/octet-stream");
  res.send(OFFLINE_PROBE_BUFFER);
});
apiRouter.post("/offline-probe-payload", (req, res) => {
  const bytes = Buffer.isBuffer(req.body) ? req.body.length : 0;
  res.json({ ok: true, bytes });
});
apiRouter.get("/dashboard", async (req, res) => {
  const range = typeof req.query.range === "string" ? req.query.range : "24h";
  const internetAvailable = await getInternetStatus(false);
  const payload = buildDashboardPayload(internetAvailable, range);
  res.json(payload);
});
apiRouter.get("/measurements", (req, res) => {
  const limit = req.query.limit ? Math.min(5e4, Math.max(1, Number(req.query.limit))) : void 0;
  const source = typeof req.query.source === "string" ? req.query.source : "all";
  let rows = getAllMeasurements(limit);
  if (source !== "all") {
    rows = rows.filter((r) => r.source_type === source);
  }
  res.json({
    count: rows.length,
    measurements: rows
  });
});
apiRouter.post("/probe", async (_req, res) => {
  const settings = getSettings();
  const probe = await measureRealNetwork();
  cachedInternetState = { online: probe.online, checkedAt: Date.now() };
  if (!probe.online) {
    res.json({
      online: false,
      error: probe.error,
      measuredAt: probe.measuredAt
    });
    return;
  }
  const all = getAllMeasurements();
  const dlNums = all.map((r) => r.download_speed).filter((v) => v !== null);
  const pingNums = all.map((r) => r.ping).filter((v) => v !== null);
  const baseDl = dlNums.length ? dlNums.reduce((a, b) => a + b, 0) / dlNums.length : 25;
  const basePing = pingNums.length ? pingNums.reduce((a, b) => a + b, 0) / pingNums.length : 40;
  const tempRow = {
    download_speed: probe.download_speed,
    ping: probe.ping,
    latency: probe.latency,
    jitter: probe.jitter,
    packet_loss: probe.packet_loss
  };
  const congProb = computeRecordCongestionScore(tempRow, baseDl, basePing);
  const saved = insertMeasurement({
    timestamp: probe.measuredAt,
    download_speed: probe.download_speed,
    upload_speed: probe.upload_speed,
    ping: probe.ping,
    latency: probe.latency,
    jitter: probe.jitter,
    packet_loss: probe.packet_loss,
    network_status: computeNetworkStatus(probe.download_speed, probe.ping, probe.packet_loss, settings),
    source_type: "live_probe",
    is_synthetic: 0,
    congestion_probability: congProb,
    prediction: classifyRiskLevel(congProb),
    is_cleaned: 1
  });
  runIsolationForest();
  const refreshed = db.prepare("SELECT * FROM measurements WHERE id = ?").get(saved.id);
  res.json({
    online: true,
    probeTarget: probe.probeTarget,
    measurement: refreshed ?? saved
  });
});
apiRouter.post("/measurements/synthetic", (req, res) => {
  const hours = Math.min(168, Math.max(6, Number(req.body?.hours) || 24));
  const intervalMinutes = Math.min(60, Math.max(5, Number(req.body?.intervalMinutes) || 30));
  const includeDirty = Boolean(req.body?.includeDirty);
  const generated = generateSyntheticRows(hours, intervalMinutes, includeDirty).map((r) => ({
    ...r,
    source_type: "synthetic_generator",
    is_synthetic: 1
  }));
  const inserted = insertManyMeasurements(generated);
  runIsolationForest();
  runTimeSeriesForecast();
  res.json({
    inserted,
    includeDirty,
    message: `\u062A\u0645 \u062A\u0648\u0644\u064A\u062F \u0648\u062D\u0641\u0638 ${inserted} \u0633\u062C\u0644 \u0628\u064A\u0627\u0646\u0627\u062A \u062A\u062C\u0631\u064A\u0628\u064A\u0629 \u0628\u0646\u062C\u0627\u062D.`
  });
});
var execFileAsync = promisify(execFile);
async function safeExec(cmd, args, timeoutMs = 1200) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: timeoutMs, windowsHide: true });
    return String(stdout || "").trim();
  } catch {
    return "";
  }
}
async function safeReverseDns(ip, timeoutMs = 600) {
  try {
    const hostnames = await Promise.race([
      dns2.reverse(ip),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), timeoutMs))
    ]);
    return hostnames[0] || null;
  } catch {
    return null;
  }
}
function cleanNumericToken(val) {
  if (val === null || val === void 0) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const s = String(val).replace(/,/g, "").replace(/(mbps|kbps|ms|%|sec|s)/gi, "").trim();
  if (!s) return null;
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}
function mapKeyToMetric(keyText) {
  const k = keyText.trim().toLowerCase();
  if (!k) return null;
  if (/timestamp|datetime|date|time|الوقت|التاريخ/.test(k) && !/latency|ping|response/.test(k)) return "timestamp";
  if (/download|dl\b|rx|التحميل|سرعة التحميل/.test(k)) return "download_speed";
  if (/upload|ul\b|tx|الرفع|التفريغ|سرعة الرفع/.test(k)) return "upload_speed";
  if (/jitter|التذبذب/.test(k)) return "jitter";
  if (/packet[_\s-]*loss|loss|فقدان/.test(k)) return "packet_loss";
  if (/latency|التأخر|زمن التأخر/.test(k)) return "latency";
  if (/ping|rtt|الاستجابة/.test(k)) return "ping";
  return null;
}
function parseLinesToMeasurementRows(lines) {
  const rows = [];
  const cleanedLines = lines.map((l) => l.trim()).filter((l) => l.length > 0);
  if (cleanedLines.length === 0) return rows;
  const splitCols = (line) => {
    if (line.includes("	")) return line.split(/\t+/).map((c) => c.trim()).filter(Boolean);
    if (line.includes("|")) return line.split("|").map((c) => c.trim()).filter(Boolean);
    if (line.includes(";")) return line.split(";").map((c) => c.trim()).filter(Boolean);
    if (line.includes(",") && !/\d,\d{3}\b/.test(line)) {
      return line.split(",").map((c) => c.trim()).filter(Boolean);
    }
    const multiSpace = line.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
    if (multiSpace.length >= 3) return multiSpace;
    return line.split(/\s+/).map((c) => c.trim()).filter(Boolean);
  };
  let activeHeaderMap = null;
  for (const line of cleanedLines) {
    const cols = splitCols(line);
    if (cols.length >= 3) {
      const mapped = cols.map(mapKeyToMetric);
      const recognized = mapped.filter(Boolean).length;
      if (recognized >= 3 && (mapped.includes("download_speed") || mapped.includes("ping") || mapped.includes("upload_speed"))) {
        activeHeaderMap = mapped;
        continue;
      }
    }
    if (activeHeaderMap) {
      let normalizedCols = cols;
      if (normalizedCols.length === activeHeaderMap.length + 1 && activeHeaderMap[0] === "timestamp" && /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(normalizedCols[0]) && /^\d{2}:\d{2}/.test(normalizedCols[1])) {
        normalizedCols = [`${normalizedCols[0]} ${normalizedCols[1]}`, ...normalizedCols.slice(2)];
      } else if (normalizedCols.length === activeHeaderMap.length + 1 && activeHeaderMap[1] === "timestamp" && /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(normalizedCols[1]) && /^\d{2}:\d{2}/.test(normalizedCols[2])) {
        normalizedCols = [normalizedCols[0], `${normalizedCols[1]} ${normalizedCols[2]}`, ...normalizedCols.slice(3)];
      }
      if (normalizedCols.length >= 3) {
        const record = {};
        let numericFields = 0;
        for (let i = 0; i < Math.min(activeHeaderMap.length, normalizedCols.length); i++) {
          const metric = activeHeaderMap[i];
          if (!metric) continue;
          if (metric === "timestamp") {
            record.timestamp = normalizedCols[i];
          } else {
            const num = cleanNumericToken(normalizedCols[i]);
            if (num !== null) {
              record[metric] = num;
              numericFields++;
            }
          }
        }
        if (numericFields >= 2) {
          rows.push(record);
        }
      }
    }
  }
  if (rows.length > 0) return rows;
  for (const line of cleanedLines) {
    const tsMatch = line.match(
      /(\d{4}[-/]\d{2}[-/]\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?|\d{2}[-/]\d{2}[-/]\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/
    );
    const rest = tsMatch ? line.replace(tsMatch[0], " ") : line;
    const nums = Array.from(rest.matchAll(/-?\d+(?:\.\d+)?/g)).map((m) => Number(m[0])).filter((n) => Number.isFinite(n));
    if (tsMatch && nums.length >= 3 || !tsMatch && nums.length >= 4 && nums.length <= 8) {
      const hasLeadingId = !tsMatch && nums.length >= 6 && Number.isInteger(nums[0]) && nums[0] > 0;
      const offset = tsMatch && nums.length >= 6 && Number.isInteger(nums[0]) && nums[0] > 0 && nums[0] > 1e3 ? 1 : hasLeadingId ? 1 : 0;
      const vals = nums.slice(offset);
      if (vals.length >= 3) {
        rows.push({
          timestamp: tsMatch ? tsMatch[0] : void 0,
          download_speed: vals[0] ?? null,
          upload_speed: vals[1] ?? null,
          ping: vals[2] ?? null,
          latency: vals[3] ?? (vals[2] !== void 0 ? Number((vals[2] + 5).toFixed(1)) : null),
          jitter: vals.length >= 6 ? vals[4] : vals[3] !== void 0 && vals[2] !== void 0 ? Number(Math.max(0, vals[3] - vals[2]).toFixed(2)) : null,
          packet_loss: vals.length >= 6 ? vals[5] : vals[4] ?? 0
        });
      }
    }
  }
  if (rows.length > 0) return rows;
  let currentBlock = {};
  const flushBlock = () => {
    const metricCount = ["download_speed", "upload_speed", "ping", "latency", "jitter", "packet_loss"].filter(
      (k) => currentBlock[k] !== void 0
    ).length;
    if (metricCount >= 2) {
      rows.push({ ...currentBlock });
    }
    currentBlock = {};
  };
  for (const line of cleanedLines) {
    const parts = line.split(/[•|;]+/);
    for (const part of parts) {
      const kv = part.match(/^([^:=\d]+)[:=]\s*(.+)$/);
      if (!kv) continue;
      const metric = mapKeyToMetric(kv[1]);
      if (!metric) continue;
      if (currentBlock[metric] !== void 0) {
        flushBlock();
      }
      if (metric === "timestamp") {
        currentBlock.timestamp = kv[2].trim();
      } else {
        const val = cleanNumericToken(kv[2]);
        if (val !== null) currentBlock[metric] = val;
      }
    }
  }
  flushBlock();
  return rows;
}
async function extractRowsFromPdfBuffer(buffer) {
  const uint8 = new Uint8Array(buffer);
  const lines = [];
  try {
    const structured = await extractTextItems(uint8);
    for (const pageItems of structured.items) {
      if (!pageItems || pageItems.length === 0) continue;
      const sorted = [...pageItems].filter((it) => it.str && it.str.trim().length > 0).sort((a, b) => Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x);
      const groupedRows = [];
      for (const item of sorted) {
        const existingRow = groupedRows.find((r) => Math.abs(r.y - item.y) <= 3.5);
        if (existingRow) {
          existingRow.items.push(item);
        } else {
          groupedRows.push({ y: item.y, items: [item] });
        }
      }
      for (const grp of groupedRows) {
        grp.items.sort((a, b) => a.x - b.x);
        let lineStr = "";
        let prevEndX = -Infinity;
        for (const it of grp.items) {
          const text = it.str.trim();
          if (!text) continue;
          if (!lineStr) {
            lineStr = text;
          } else {
            const gap = it.x - prevEndX;
            lineStr += gap > 8 ? `	${text}` : ` ${text}`;
          }
          prevEndX = it.x + Math.max(0, it.width);
        }
        if (lineStr.trim()) lines.push(lineStr.trim());
      }
    }
  } catch {
  }
  let rows = parseLinesToMeasurementRows(lines);
  if (rows.length === 0) {
    const plain = await extractText(uint8, { mergePages: false });
    const plainLines = plain.text.flatMap((pageText) => pageText.split(/\r?\n/));
    rows = parseLinesToMeasurementRows(plainLines);
  }
  return rows;
}
async function parseAndImportBuffer(fileName, buffer) {
  const lower = fileName.toLowerCase();
  let rawRows = [];
  let sourceType = "excel_import";
  if (lower.endsWith(".pdf")) {
    sourceType = "pdf_import";
    rawRows = await extractRowsFromPdfBuffer(buffer);
    if (rawRows.length === 0) {
      throw new Error("\u0644\u0645 \u064A\u062A\u0645 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u062C\u062F\u0627\u0648\u0644 \u0623\u0648 \u0642\u0631\u0627\u0621\u0627\u062A \u0634\u0628\u0643\u0629 \u0635\u0627\u0644\u062D\u0629 \u062F\u0627\u062E\u0644 \u0645\u0644\u0641 PDF.");
    }
  } else {
    sourceType = lower.endsWith(".csv") || lower.endsWith(".tsv") || lower.endsWith(".txt") ? "csv_import" : "excel_import";
    const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error("\u0644\u0645 \u064A\u062A\u0645 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u0623\u0648\u0631\u0627\u0642 \u0628\u064A\u0627\u0646\u0627\u062A \u062F\u0627\u062E\u0644 \u0627\u0644\u0645\u0644\u0641.");
    }
    rawRows = XLSX.utils.sheet_to_json(workbook.Sheets[firstSheetName], {
      defval: null
    });
  }
  if (rawRows.length === 0) {
    throw new Error("\u0627\u0644\u0645\u0644\u0641 \u0644\u0627 \u064A\u062D\u062A\u0648\u064A \u0639\u0644\u0649 \u0635\u0641\u0648\u0641 \u0628\u064A\u0627\u0646\u0627\u062A \u0635\u0627\u0644\u062D\u0629.");
  }
  const settings = getSettings();
  const pickVal = (obj, candidates) => {
    const keys = Object.keys(obj);
    for (const c of candidates) {
      const found = keys.find((k) => k.trim().toLowerCase().includes(c));
      if (found !== void 0) return obj[found];
    }
    return null;
  };
  const items = rawRows.map((row, idx) => {
    const tsRaw = pickVal(row, ["timestamp", "date", "time", "\u0627\u0644\u0648\u0642\u062A", "\u0627\u0644\u062A\u0627\u0631\u064A\u062E"]);
    let tsIso;
    if (tsRaw instanceof Date && !Number.isNaN(tsRaw.getTime())) {
      tsIso = tsRaw.toISOString();
    } else if (typeof tsRaw === "number" && Number.isFinite(tsRaw) && tsRaw > 25e3 && tsRaw < 8e4) {
      tsIso = new Date(Math.round((tsRaw - 25569) * 86400 * 1e3)).toISOString();
    } else if (typeof tsRaw === "string" && !Number.isNaN(Date.parse(tsRaw))) {
      tsIso = new Date(Date.parse(tsRaw)).toISOString();
    } else {
      tsIso = new Date(Date.now() - (rawRows.length - idx) * 6e5).toISOString();
    }
    const dl = cleanNumericToken(pickVal(row, ["download", "dl", "\u0627\u0644\u062A\u062D\u0645\u064A\u0644"]));
    const ul = cleanNumericToken(pickVal(row, ["upload", "ul", "\u0627\u0644\u0631\u0641\u0639", "\u0627\u0644\u062A\u0641\u0631\u064A\u063A"]));
    const ping = cleanNumericToken(pickVal(row, ["ping", "rtt", "\u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629"]));
    const latency = cleanNumericToken(pickVal(row, ["latency", "\u0627\u0644\u062A\u0623\u062E\u0631"])) ?? (ping !== null ? Number((ping + 5).toFixed(1)) : null);
    const jitterRaw = cleanNumericToken(pickVal(row, ["jitter", "\u0627\u0644\u062A\u0630\u0628\u0630\u0628"]));
    const jitter = jitterRaw ?? (latency !== null && ping !== null ? Number(Math.max(0, latency - ping).toFixed(2)) : null);
    const pl = cleanNumericToken(pickVal(row, ["packet_loss", "loss", "\u0641\u0642\u062F\u0627\u0646"]));
    const hasMissing = dl === null || ul === null || ping === null || latency === null || jitter === null || pl === null;
    const hasImpossible = dl !== null && dl <= 0 || ul !== null && ul <= 0 || ping !== null && ping <= 0 || pl !== null && (pl < 0 || pl > 100) || jitter !== null && jitter < 0;
    const status = computeNetworkStatus(dl, ping, pl ?? 0, settings);
    return {
      timestamp: tsIso,
      download_speed: dl,
      upload_speed: ul,
      ping,
      latency,
      jitter,
      packet_loss: pl,
      network_status: status,
      source_type: sourceType,
      is_synthetic: 0,
      is_cleaned: hasMissing || hasImpossible ? 0 : 1
    };
  });
  const inserted = insertManyMeasurements(items);
  runIsolationForest();
  runTimeSeriesForecast();
  return {
    inserted,
    sourceType,
    message: `\u062A\u0645\u062A \u0642\u0631\u0627\u0621\u0629 \u0648\u0627\u0633\u062A\u064A\u0631\u0627\u062F ${inserted} \u0633\u062C\u0644 \u0645\u0646 \u0627\u0644\u0645\u0644\u0641 (${fileName}) \u0648\u062D\u0641\u0638\u0647\u0627 \u0641\u064A \u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A.`
  };
}
apiRouter.post("/import", async (req, res) => {
  try {
    const fileName = typeof req.body?.fileName === "string" ? req.body.fileName : "import.csv";
    const contentBase64 = typeof req.body?.contentBase64 === "string" ? req.body.contentBase64 : "";
    if (!contentBase64) {
      res.status(400).json({ error: "\u0645\u062D\u062A\u0648\u0649 \u0627\u0644\u0645\u0644\u0641 \u0641\u0627\u0631\u063A." });
      return;
    }
    const buffer = Buffer.from(contentBase64, "base64");
    const result = await parseAndImportBuffer(fileName, buffer);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? `\u062A\u0639\u0630\u0631 \u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0645\u0644\u0641: ${err.message}` : "\u062A\u0639\u0630\u0631 \u062A\u062D\u0644\u064A\u0644 \u0627\u0644\u0645\u0644\u0641 \u0627\u0644\u0645\u0631\u0641\u0648\u0639."
    });
  }
});
apiRouter.post("/import-file", async (req, res) => {
  try {
    const rawName = typeof req.query.fileName === "string" && req.query.fileName || typeof req.headers["x-file-name"] === "string" && decodeURIComponent(req.headers["x-file-name"]) || "import.csv";
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: "\u0627\u0644\u0645\u0644\u0641 \u0627\u0644\u0645\u0631\u0641\u0648\u0639 \u0641\u0627\u0631\u063A \u0623\u0648 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
      return;
    }
    const result = await parseAndImportBuffer(rawName, req.body);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? `\u062A\u0639\u0630\u0631 \u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0645\u0644\u0641: ${err.message}` : "\u062A\u0639\u0630\u0631 \u062A\u062D\u0644\u064A\u0644 \u0627\u0644\u0645\u0644\u0641 \u0627\u0644\u0645\u0631\u0641\u0648\u0639."
    });
  }
});
apiRouter.delete("/measurements", (req, res) => {
  const scope = typeof req.query.scope === "string" ? req.query.scope : "synthetic";
  if (scope === "all") {
    const info = db.prepare("DELETE FROM measurements").run();
    db.prepare("DELETE FROM cleaning_logs").run();
    res.json({ deleted: info.changes, message: "\u062A\u0645 \u0645\u0633\u062D \u062C\u0645\u064A\u0639 \u0627\u0644\u0633\u062C\u0644\u0627\u062A \u0645\u0646 \u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A." });
  } else {
    const info = db.prepare("DELETE FROM measurements WHERE is_synthetic = 1").run();
    res.json({ deleted: info.changes, message: `\u062A\u0645 \u062D\u0630\u0641 ${info.changes} \u0633\u062C\u0644 \u062A\u062C\u0631\u064A\u0628\u064A \u0645\u0639 \u0627\u0644\u0625\u0628\u0642\u0627\u0621 \u0639\u0644\u0649 \u0627\u0644\u0642\u064A\u0627\u0633\u0627\u062A \u0627\u0644\u062D\u0642\u064A\u0642\u064A\u0629 \u0648\u0627\u0644\u0645\u0633\u062A\u0648\u0631\u062F\u0629.` });
  }
});
apiRouter.post("/program/reset", (_req, res) => {
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM measurements").run();
    db.prepare("DELETE FROM cleaning_logs").run();
    db.prepare("DELETE FROM alerts").run();
    db.prepare("DELETE FROM incidents").run();
    db.prepare("DELETE FROM devices").run();
    db.prepare("DELETE FROM networks").run();
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  updateSettings({ monitoring_active: 0 });
  res.json({
    ok: true,
    message: "\u062A\u0645 \u0645\u0633\u062D \u062C\u0645\u064A\u0639 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u0645\u062F\u062E\u0644\u0629 \u0641\u064A \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u0628\u0627\u0644\u0643\u0627\u0645\u0644 (\u0627\u0644\u0642\u064A\u0627\u0633\u0627\u062A\u060C \u0627\u0644\u0634\u0628\u0643\u0627\u062A\u060C \u0627\u0644\u0623\u062C\u0647\u0632\u0629\u060C \u0627\u0644\u062A\u0646\u0628\u064A\u0647\u0627\u062A\u060C \u0648\u0627\u0644\u0633\u062C\u0644\u0627\u062A) \u0628\u0646\u062C\u0627\u062D."
  });
});
apiRouter.get("/clean/inspect", (_req, res) => {
  res.json(inspectDataQuality());
});
apiRouter.post("/clean/execute", (req, res) => {
  const op = req.body?.operation;
  const allowed = [
    "impute_missing",
    "remove_duplicates",
    "handle_outliers",
    "normalize_types",
    "correct_invalid",
    "validate_dataset",
    "mark_cleaned",
    "clean_all"
  ];
  if (!allowed.includes(op)) {
    res.status(400).json({ error: "\u0639\u0645\u0644\u064A\u0629 \u062A\u0646\u0638\u064A\u0641 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D\u0629." });
    return;
  }
  const result = executeDataCleaning(op);
  runIsolationForest();
  runTimeSeriesForecast();
  res.json(result);
});
apiRouter.get("/eda", (_req, res) => {
  res.json(computeEDA());
});
apiRouter.get("/ml/anomalies", (_req, res) => {
  const settings = getSettings();
  const rows = getCleanedMeasurements();
  const sufficientData = rows.length >= 10;
  const anomalies = sufficientData ? rows.filter((r) => r.is_anomaly === 1) : [];
  const scores = rows.map((r) => r.anomaly_score);
  const avgScore = scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(3)) : 0;
  const maxScore = scores.length ? Number(Math.max(...scores).toFixed(3)) : 0;
  res.json({
    sufficientData,
    insufficientMessage: sufficientData ? void 0 : "\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u064A\u0627\u0646\u0627\u062A \u0646\u0638\u064A\u0641\u0629 \u0643\u0627\u0641\u064A\u0629 \u0644\u0628\u0646\u0627\u0621 \u0646\u0645\u0648\u0630\u062C Isolation Forest \u0645\u0648\u062B\u0648\u0642 (\u064A\u062A\u0637\u0644\u0628 10 \u0642\u064A\u0627\u0633\u0627\u062A \u0646\u0638\u064A\u0641\u0629 \u0639\u0644\u0649 \u0627\u0644\u0623\u0642\u0644).",
    total: rows.length,
    normalCount: rows.length - anomalies.length,
    anomalyCount: anomalies.length,
    anomalyPercentage: rows.length ? Number((anomalies.length / rows.length * 100).toFixed(1)) : 0,
    avgScore,
    maxScore,
    contaminationUsed: settings.if_contamination,
    nTreesUsed: settings.if_trees,
    points: rows,
    anomalies
  });
});
apiRouter.post("/ml/isolation-forest", (req, res) => {
  const contamination = req.body?.contamination !== void 0 ? Number(req.body.contamination) : void 0;
  const nTrees = req.body?.nTrees !== void 0 ? Number(req.body.nTrees) : void 0;
  if (contamination !== void 0 && Number.isFinite(contamination)) {
    updateSettings({ if_contamination: contamination });
  }
  if (nTrees !== void 0 && Number.isFinite(nTrees)) {
    updateSettings({ if_trees: nTrees });
  }
  const report = runIsolationForest(contamination, nTrees);
  res.json(report);
});
apiRouter.get("/ml/forecast", (req, res) => {
  const horizon = req.query.horizon ? Number(req.query.horizon) : void 0;
  res.json(runTimeSeriesForecast(horizon));
});
apiRouter.post("/ml/forecast", (req, res) => {
  const horizon = req.body?.horizonHours !== void 0 ? Number(req.body.horizonHours) : void 0;
  if (horizon !== void 0 && Number.isFinite(horizon)) {
    updateSettings({ forecast_horizon_hours: horizon });
  }
  res.json(runTimeSeriesForecast(horizon));
});
apiRouter.get("/ml/evaluation", (_req, res) => {
  res.json(runTimeSeriesForecast().evaluation);
});
apiRouter.get("/insights", (_req, res) => {
  res.json(computeInsights());
});
apiRouter.post("/reanalyze", async (_req, res) => {
  runIsolationForest();
  const forecast = runTimeSeriesForecast();
  const insights = computeInsights();
  const internetAvailable = await getInternetStatus(true);
  const dashboard = buildDashboardPayload(internetAvailable);
  res.json({
    dashboard,
    forecast,
    insights,
    message: "\u062A\u0645\u062A \u0625\u0639\u0627\u062F\u0629 \u062A\u0634\u063A\u064A\u0644 \u0646\u0645\u0627\u0630\u062C \u0627\u0644\u062A\u062D\u0644\u064A\u0644 \u0648\u0627\u0643\u062A\u0634\u0627\u0641 \u0627\u0644\u0634\u0630\u0648\u0630 \u0648\u0627\u0644\u062A\u0646\u0628\u0624 \u0628\u0646\u062C\u0627\u062D."
  });
});
apiRouter.get("/settings", (_req, res) => {
  res.json(getSettings());
});
apiRouter.put("/settings", (req, res) => {
  const updated = updateSettings(req.body ?? {});
  res.json(updated);
});
apiRouter.post("/monitoring/toggle", (req, res) => {
  const active = req.body?.active ? 1 : 0;
  const updated = updateSettings({ monitoring_active: active });
  res.json({ monitoring_active: updated.monitoring_active });
});
apiRouter.get("/backup", (_req, res) => {
  const measurements = getAllMeasurements();
  const settings = getSettings();
  const cleaningLogs = db.prepare("SELECT * FROM cleaning_logs ORDER BY id ASC").all();
  res.json({
    exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
    version: "1.0",
    settings,
    measurements,
    cleaningLogs
  });
});
apiRouter.post("/restore", (req, res) => {
  try {
    const payload = req.body;
    if (!payload || !Array.isArray(payload.measurements)) {
      res.status(400).json({ error: "\u0645\u0644\u0641 \u0627\u0644\u0646\u0633\u062E\u0629 \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
      return;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM measurements").run();
      const stmt = db.prepare(`
        INSERT INTO measurements (
          timestamp, download_speed, upload_speed, ping, latency, jitter, packet_loss,
          network_status, source_type, is_synthetic, is_anomaly, anomaly_score,
          congestion_probability, prediction, is_cleaned, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of payload.measurements) {
        const pVal = m.ping !== null && Number.isFinite(Number(m.ping)) ? Number(m.ping) : null;
        const lVal = m.latency !== null && Number.isFinite(Number(m.latency)) ? Number(m.latency) : null;
        const jVal = m.jitter !== null && m.jitter !== void 0 && Number.isFinite(Number(m.jitter)) ? Number(m.jitter) : pVal !== null && lVal !== null ? Number(Math.max(0, lVal - pVal).toFixed(2)) : null;
        stmt.run(
          String(m.timestamp ?? (/* @__PURE__ */ new Date()).toISOString()),
          m.download_speed !== null && Number.isFinite(Number(m.download_speed)) ? Number(m.download_speed) : null,
          m.upload_speed !== null && Number.isFinite(Number(m.upload_speed)) ? Number(m.upload_speed) : null,
          pVal,
          lVal,
          jVal,
          m.packet_loss !== null && Number.isFinite(Number(m.packet_loss)) ? Number(m.packet_loss) : 0,
          String(m.network_status ?? "\u062C\u064A\u062F\u0629"),
          String(m.source_type ?? "restored_backup"),
          Number(m.is_synthetic ?? 0),
          Number(m.is_anomaly ?? 0),
          Number(m.anomaly_score ?? 0),
          Number(m.congestion_probability ?? 0),
          String(m.prediction ?? "\u0645\u0646\u062E\u0641\u0636"),
          Number(m.is_cleaned ?? 1),
          String(m.created_at ?? (/* @__PURE__ */ new Date()).toISOString())
        );
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
    if (payload.settings && typeof payload.settings === "object") {
      updateSettings(payload.settings);
    }
    runIsolationForest();
    runTimeSeriesForecast();
    res.json({
      restored: payload.measurements.length,
      message: `\u062A\u0645\u062A \u0627\u0633\u062A\u0639\u0627\u062F\u0629 ${payload.measurements.length} \u0633\u062C\u0644 \u0628\u0646\u062C\u0627\u062D.`
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "\u0641\u0634\u0644\u062A \u0627\u0633\u062A\u0639\u0627\u062F\u0629 \u0627\u0644\u0646\u0633\u062E\u0629 \u0627\u0644\u0627\u062D\u062A\u064A\u0627\u0637\u064A\u0629."
    });
  }
});
apiRouter.patch("/measurements/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "\u0645\u0639\u0631\u0641 \u0627\u0644\u0633\u062C\u0644 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
    return;
  }
  const existing = db.prepare("SELECT * FROM measurements WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "\u0627\u0644\u0633\u062C\u0644 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
    return;
  }
  const settings = getSettings();
  const dl = req.body?.download_speed !== void 0 ? Number(req.body.download_speed) : existing.download_speed;
  const ul = req.body?.upload_speed !== void 0 ? Number(req.body.upload_speed) : existing.upload_speed;
  const ping = req.body?.ping !== void 0 ? Number(req.body.ping) : existing.ping;
  const lat = req.body?.latency !== void 0 ? Number(req.body.latency) : existing.latency;
  const jitter = req.body?.jitter !== void 0 ? Number(req.body.jitter) : existing.jitter ?? (lat !== null && ping !== null ? Number(Math.max(0, lat - ping).toFixed(2)) : 0);
  const pl = req.body?.packet_loss !== void 0 ? Number(req.body.packet_loss) : existing.packet_loss;
  const status = computeNetworkStatus(dl, ping, pl, settings);
  const isCleanRow = dl !== null && Number.isFinite(dl) && dl > 0 && ul !== null && Number.isFinite(ul) && ul > 0 && ping !== null && Number.isFinite(ping) && ping > 0 && lat !== null && Number.isFinite(lat) && lat >= ping && jitter !== null && Number.isFinite(jitter) && jitter >= 0 && pl !== null && Number.isFinite(pl) && pl >= 0 && pl <= 100 ? 1 : 0;
  db.prepare(`
    UPDATE measurements
    SET download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?, network_status = ?, is_cleaned = ?
    WHERE id = ?
  `).run(dl, ul, ping, lat, jitter, pl, status, isCleanRow, id);
  const updated = db.prepare("SELECT * FROM measurements WHERE id = ?").get(id);
  res.json({ measurement: updated });
});
async function runFullScanForNetwork(networkId, targetUrl) {
  const settings = getSettings();
  const probe = await measureRealNetwork(targetUrl || void 0);
  cachedInternetState = { online: probe.online, checkedAt: Date.now() };
  let congestionProb = 0;
  let riskLevel = "\u0645\u0646\u062E\u0641\u0636";
  let measurement = null;
  if (probe.online) {
    const all = getAllMeasurements();
    const dlNums = all.map((r) => r.download_speed).filter((v) => v !== null);
    const pingNums = all.map((r) => r.ping).filter((v) => v !== null);
    const baseDl = dlNums.length ? dlNums.reduce((a, b) => a + b, 0) / dlNums.length : 25;
    const basePing = pingNums.length ? pingNums.reduce((a, b) => a + b, 0) / pingNums.length : 40;
    congestionProb = computeRecordCongestionScore(
      {
        download_speed: probe.download_speed,
        ping: probe.ping,
        latency: probe.latency,
        jitter: probe.jitter,
        packet_loss: probe.packet_loss
      },
      baseDl,
      basePing
    );
    riskLevel = classifyRiskLevel(congestionProb);
    measurement = insertMeasurement({
      timestamp: probe.measuredAt,
      download_speed: probe.download_speed,
      upload_speed: probe.upload_speed,
      ping: probe.ping,
      latency: probe.latency,
      jitter: probe.jitter,
      packet_loss: probe.packet_loss,
      network_status: computeNetworkStatus(probe.download_speed, probe.ping, probe.packet_loss, settings),
      source_type: "live_probe",
      is_synthetic: 0,
      congestion_probability: congestionProb,
      prediction: riskLevel,
      is_cleaned: 1
    });
    runIsolationForest();
    const forecast = runTimeSeriesForecast(settings.forecast_horizon_hours);
    congestionProb = forecast.currentProbability;
    riskLevel = forecast.riskLevel;
    db.prepare(`
      UPDATE networks
      SET last_download = ?, last_upload = ?, last_ping = ?, last_congestion = ?, last_scan_at = ?
      WHERE id = ?
    `).run(
      probe.download_speed,
      probe.upload_speed,
      probe.ping,
      congestionProb,
      probe.measuredAt,
      networkId
    );
  }
  return {
    online: probe.online,
    error: probe.error,
    probeTarget: probe.probeTarget,
    download_speed: probe.download_speed,
    upload_speed: probe.upload_speed,
    ping: probe.ping,
    latency: probe.latency,
    packet_loss: probe.packet_loss,
    congestionProbability: congestionProb,
    riskLevel,
    measurement
  };
}
apiRouter.get("/networks", (_req, res) => {
  const networks = db.prepare("SELECT * FROM networks ORDER BY is_active DESC, id DESC").all();
  const rows = getAllMeasurements();
  const slaSummary = networks.map((n) => {
    const minDl = Number(n.sla_min_download ?? 15);
    const minUl = Number(n.sla_min_upload ?? 4);
    const maxPing = Number(n.sla_max_ping ?? 60);
    const maxPl = Number(n.sla_max_packet_loss ?? 2.5);
    let compliant = 0;
    for (const r of rows) {
      const okDl = (r.download_speed ?? 0) >= minDl;
      const okUl = (r.upload_speed ?? 0) >= minUl;
      const okPing = (r.ping ?? 999) <= maxPing;
      const okPl = (r.packet_loss ?? 0) <= maxPl;
      if (okDl && okUl && okPing && okPl) compliant++;
    }
    const compliancePct = rows.length ? Number((compliant / rows.length * 100).toFixed(1)) : 100;
    return {
      ...n,
      url: String(n.url || n.location || ""),
      compliancePct,
      violations: Math.max(0, rows.length - compliant),
      totalEvaluated: rows.length
    };
  });
  res.json({ networks: slaSummary });
});
apiRouter.post("/networks", async (req, res) => {
  const name = String(req.body?.name ?? "").trim();
  const isp = String(req.body?.isp ?? "").trim() || "\u0634\u0628\u0643\u0629 \u0639\u0627\u0645\u0629";
  if (!name) {
    res.status(400).json({ error: "\u0627\u0633\u0645 \u0627\u0644\u0634\u0628\u0643\u0629 \u0645\u0637\u0644\u0648\u0628 \u0644\u0644\u0627\u062A\u0635\u0627\u0644 \u0648\u0627\u0644\u0641\u062D\u0635." });
    return;
  }
  let targetUrl = "";
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(name)) {
    const check = await validateSafePublicUrl(name);
    if (check.ok && check.normalizedUrl) {
      targetUrl = check.normalizedUrl;
    }
  }
  const minDl = Math.max(1, Number(req.body?.sla_min_download) || 15);
  const minUl = Math.max(0.5, Number(req.body?.sla_min_upload) || 4);
  const maxPing = Math.max(5, Number(req.body?.sla_max_ping) || 60);
  const maxPl = Math.max(0, Number(req.body?.sla_max_packet_loss) || 2.5);
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  db.exec("BEGIN IMMEDIATE");
  let newId = 0;
  try {
    db.prepare("UPDATE networks SET is_active = 0").run();
    const info = db.prepare(
      "INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)"
    ).run(name, "", targetUrl, isp, minDl, minUl, maxPing, maxPl, nowIso);
    newId = Number(info.lastInsertRowid);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  updateSettings({ monitoring_active: 1 });
  const scan = await runFullScanForNetwork(newId, targetUrl);
  const savedNet = db.prepare("SELECT * FROM networks WHERE id = ?").get(newId);
  res.json({ id: newId, network: savedNet, scan });
});
apiRouter.post("/networks/discover", async (_req, res) => {
  const internetAvailable = await getInternetStatus(true);
  const savedNetworks = db.prepare("SELECT * FROM networks ORDER BY is_active DESC, id DESC").all();
  const savedByName = new Map(savedNetworks.map((n) => [n.name.trim().toLowerCase(), n]));
  const available = [];
  const osHost = os2.hostname();
  let dnsDomain = "";
  let dnsServers = [];
  try {
    const resolvRaw = fs2.readFileSync("/etc/resolv.conf", "utf8");
    for (const line of resolvRaw.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.startsWith("search ") || trimmed.startsWith("domain ")) {
        const domainParts = trimmed.split(/\s+/).slice(1).filter(Boolean);
        if (domainParts.length > 0 && !dnsDomain) dnsDomain = domainParts[0];
      } else if (trimmed.startsWith("nameserver ")) {
        const ns = trimmed.split(/\s+/)[1];
        if (ns && ns !== "127.0.0.1" && ns !== "127.0.0.53") dnsServers.push(ns);
      }
    }
  } catch {
  }
  const ifaceTraffic = /* @__PURE__ */ new Map();
  try {
    const devRaw = fs2.readFileSync("/proc/net/dev", "utf8");
    for (const line of devRaw.split("\n").slice(2)) {
      const parts = line.split(":");
      if (parts.length !== 2) continue;
      const iface = parts[0].trim();
      const nums = parts[1].trim().split(/\s+/).map(Number);
      if (nums.length >= 9 && Number.isFinite(nums[0]) && Number.isFinite(nums[8])) {
        const rxMb = (nums[0] / (1024 * 1024)).toFixed(1);
        const txMb = (nums[8] / (1024 * 1024)).toFixed(1);
        ifaceTraffic.set(iface, `RX ${rxMb} MB / TX ${txMb} MB`);
      }
    }
  } catch {
  }
  const activeSsid = await safeExec("iwgetid", ["-r"]);
  const nmcliOutput = await safeExec("nmcli", ["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "dev", "wifi", "list"], 1500);
  if (nmcliOutput) {
    for (const line of nmcliOutput.split("\n")) {
      const parts = line.split(":");
      if (parts.length >= 2) {
        const inUse = parts[0].trim() === "*";
        const ssid = parts[1].trim();
        const signal = parts[2]?.trim() || "";
        const security = parts[3]?.trim() || "Wi-Fi";
        if (!ssid || available.some((a) => a.name.toLowerCase() === ssid.toLowerCase())) continue;
        const match = savedByName.get(ssid.toLowerCase());
        available.push({
          key: `wifi-${ssid}`,
          savedId: match?.id ?? null,
          name: ssid,
          interfaceName: "Wi-Fi",
          ipAddress: inUse ? "Connected SSID" : "Nearby SSID",
          cidr: security || "WPA2/3",
          mac: "\u2014",
          connectionType: "Wi-Fi (SSID \u062D\u0642\u064A\u0642\u064A)",
          isp: security ? `\u0623\u0645\u0627\u0646: ${security}` : "\u0634\u0628\u0643\u0629 \u0644\u0627\u0633\u0644\u0643\u064A\u0629 \u0642\u0631\u064A\u0628\u0629",
          reachable: true,
          isActive: match ? match.is_active === 1 : inUse,
          trafficInfo: signal ? `\u0625\u0634\u0627\u0631\u0629 ${signal}%` : void 0
        });
      }
    }
  } else if (activeSsid) {
    const match = savedByName.get(activeSsid.toLowerCase());
    available.push({
      key: `wifi-${activeSsid}`,
      savedId: match?.id ?? null,
      name: activeSsid,
      interfaceName: "Wi-Fi",
      ipAddress: "Connected SSID",
      cidr: "Wi-Fi",
      mac: "\u2014",
      connectionType: "Wi-Fi (SSID \u062D\u0642\u064A\u0642\u064A)",
      isp: "\u0634\u0628\u0643\u0629 Wi-Fi \u0645\u062A\u0635\u0644\u0629",
      reachable: true,
      isActive: match ? match.is_active === 1 : true
    });
  }
  const defaultRouteOut = await safeExec("ip", ["route", "show", "default"]);
  if (defaultRouteOut) {
    const gwMatch = defaultRouteOut.match(/default\s+via\s+(\S+)\s+dev\s+(\S+)/);
    if (gwMatch) {
      const gwIp = gwMatch[1];
      const gwDev = gwMatch[2];
      const revName = await safeReverseDns(gwIp);
      const realGwName = revName || (dnsDomain ? `${dnsDomain} (${gwIp})` : `${gwDev} Gateway (${gwIp})`);
      const match = savedByName.get(realGwName.toLowerCase());
      available.push({
        key: `gw-route-${gwIp}`,
        savedId: match?.id ?? null,
        name: realGwName,
        interfaceName: gwDev,
        ipAddress: gwIp,
        cidr: `${gwIp}/24`,
        mac: "\u2014",
        connectionType: "Default Gateway",
        isp: dnsDomain || gwDev,
        reachable: true,
        isActive: match ? match.is_active === 1 : false,
        trafficInfo: ifaceTraffic.get(gwDev)
      });
    }
  }
  const ifaces = os2.networkInterfaces();
  const seenIfaces = /* @__PURE__ */ new Set();
  for (const [ifaceName, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === "IPv4" && !addr.internal && addr.address !== "169.254.169.254") {
        if (seenIfaces.has(ifaceName)) continue;
        seenIfaces.add(ifaceName);
        const revHost = await safeReverseDns(addr.address);
        const realIfaceName = revHost || (activeSsid && /wl|wifi|wlan/i.test(ifaceName) ? activeSsid : null) || (dnsDomain ? `${ifaceName}.${dnsDomain}` : `${ifaceName} (${osHost})`);
        const isWifi = /wl|wifi|wlan|wi-fi|air/i.test(ifaceName);
        const match = savedByName.get(realIfaceName.toLowerCase());
        available.push({
          key: `iface-${ifaceName}-${addr.address}`,
          savedId: match?.id ?? null,
          name: realIfaceName,
          interfaceName: ifaceName,
          ipAddress: addr.address,
          cidr: addr.cidr || `${addr.address}/24`,
          mac: addr.mac && addr.mac !== "00:00:00:00:00:00" ? addr.mac.toUpperCase() : "\u2014",
          connectionType: isWifi ? "Wi-Fi Interface" : `Ethernet (${ifaceName})`,
          isp: dnsDomain || osHost,
          reachable: true,
          isActive: match ? match.is_active === 1 : false,
          trafficInfo: ifaceTraffic.get(ifaceName)
        });
      }
    }
  }
  try {
    const arpRaw = fs2.readFileSync("/proc/net/arp", "utf8");
    for (const line of arpRaw.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length >= 6) {
        const ip = cols[0];
        const mac = cols[3];
        const dev = cols[5];
        if (!ip || ip === "169.254.169.254" || mac === "00:00:00:00:00:00") continue;
        if (!available.some((a) => a.ipAddress === ip)) {
          const revHost = await safeReverseDns(ip);
          const arpName = revHost || `${ip} (${dev})`;
          const match = savedByName.get(arpName.toLowerCase());
          available.push({
            key: `arp-${ip}`,
            savedId: match?.id ?? null,
            name: arpName,
            interfaceName: dev,
            ipAddress: ip,
            cidr: `${ip}/24`,
            mac: mac.toUpperCase(),
            connectionType: "LAN Neighbor",
            isp: dev,
            reachable: true,
            isActive: match ? match.is_active === 1 : false
          });
        }
      }
    }
  } catch {
  }
  const upstreamIps = Array.from(/* @__PURE__ */ new Set([...dnsServers.slice(0, 2), "1.1.1.1", "8.8.8.8", "9.9.9.9"]));
  const gwResults = await Promise.all(
    upstreamIps.map(async (ip) => ({
      ip,
      probe: await tcpProbe(ip, 443, 900),
      ptr: await safeReverseDns(ip, 700)
    }))
  );
  for (const { ip, probe, ptr } of gwResults) {
    if (!probe.ok) continue;
    const realName = ptr || ip;
    if (available.some((a) => a.ipAddress === ip || a.name.toLowerCase() === realName.toLowerCase())) continue;
    const match = savedByName.get(realName.toLowerCase());
    available.push({
      key: `gw-${ip}`,
      savedId: match?.id ?? null,
      name: realName,
      interfaceName: ip,
      ipAddress: ip,
      cidr: "Anycast Uplink",
      mac: "\u2014",
      connectionType: "Upstream DNS Network",
      isp: ptr || ip,
      reachable: true,
      isActive: match ? match.is_active === 1 : false,
      latencyMs: probe.ms,
      trafficInfo: probe.ms !== null ? `Ping ${probe.ms} ms` : void 0
    });
  }
  for (const saved of savedNetworks) {
    const alreadyListed = available.some(
      (a) => a.savedId === saved.id || a.name.toLowerCase() === saved.name.trim().toLowerCase()
    );
    if (!alreadyListed) {
      available.push({
        key: `saved-${saved.id}`,
        savedId: saved.id,
        name: saved.name,
        interfaceName: "Saved Profile",
        ipAddress: internetAvailable ? "Online" : "Offline",
        cidr: "Auto",
        mac: "\u2014",
        connectionType: "\u0634\u0628\u0643\u0629 \u0645\u062D\u0641\u0648\u0638\u0629",
        isp: saved.isp || saved.name,
        reachable: internetAvailable,
        isActive: saved.is_active === 1
      });
    }
  }
  res.json({ internetAvailable, available });
});
apiRouter.post("/networks/connect-scan", async (req, res) => {
  const requestedId = req.body?.id ? Number(req.body.id) : null;
  const name = String(req.body?.name ?? "").trim();
  const isp = String(req.body?.isp ?? "").trim() || "\u0634\u0628\u0643\u0629 \u0639\u0627\u0645\u0629";
  if (!requestedId && !name) {
    res.status(400).json({ error: "\u0627\u0633\u0645 \u0627\u0644\u0634\u0628\u0643\u0629 \u0645\u0637\u0644\u0648\u0628 \u0644\u0644\u0627\u062A\u0635\u0627\u0644 \u0648\u0627\u0644\u0641\u062D\u0635." });
    return;
  }
  let targetId = requestedId;
  let resolvedName = name;
  if (targetId) {
    const existing = db.prepare("SELECT id, name FROM networks WHERE id = ?").get(targetId);
    if (!existing) {
      targetId = null;
    } else {
      resolvedName = existing.name;
    }
  }
  if (!targetId && resolvedName) {
    const byName = db.prepare("SELECT id, name FROM networks WHERE LOWER(name) = LOWER(?)").get(resolvedName);
    if (byName) {
      targetId = byName.id;
      resolvedName = byName.name;
    }
  }
  let targetUrl = "";
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(resolvedName)) {
    const check = await validateSafePublicUrl(resolvedName);
    if (check.ok && check.normalizedUrl) {
      targetUrl = check.normalizedUrl;
    }
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE networks SET is_active = 0").run();
    if (targetId) {
      db.prepare("UPDATE networks SET is_active = 1 WHERE id = ?").run(targetId);
    } else {
      const info = db.prepare(
        "INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, 15, 4, 60, 2.5, 1, ?)"
      ).run(resolvedName, "", targetUrl, isp, (/* @__PURE__ */ new Date()).toISOString());
      targetId = Number(info.lastInsertRowid);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  updateSettings({ monitoring_active: 1 });
  const scan = await runFullScanForNetwork(targetId, targetUrl);
  const savedNet = db.prepare("SELECT * FROM networks WHERE id = ?").get(targetId);
  res.json({ id: targetId, network: savedNet, scan });
});
apiRouter.post("/networks/:id/activate", async (req, res) => {
  const id = Number(req.params.id);
  const netRow = db.prepare("SELECT * FROM networks WHERE id = ?").get(id);
  if (!netRow) {
    res.status(404).json({ error: "\u0627\u0644\u0634\u0628\u0643\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629." });
    return;
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("UPDATE networks SET is_active = 0").run();
    db.prepare("UPDATE networks SET is_active = 1 WHERE id = ?").run(id);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  updateSettings({ monitoring_active: 1 });
  let targetUrl = "";
  const netName = String(netRow.name || "").trim();
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(netName)) {
    const check = await validateSafePublicUrl(netName);
    if (check.ok && check.normalizedUrl) {
      targetUrl = check.normalizedUrl;
    }
  }
  const scan = await runFullScanForNetwork(id, targetUrl);
  res.json({ ok: true, scan });
});
apiRouter.post("/networks/:id/toggle", async (req, res) => {
  const id = Number(req.params.id);
  const netRow = db.prepare("SELECT * FROM networks WHERE id = ?").get(id);
  if (!netRow) {
    res.status(404).json({ error: "\u0627\u0644\u0634\u0628\u0643\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629." });
    return;
  }
  const nextActive = typeof req.body?.active === "boolean" ? req.body.active ? 1 : 0 : netRow.is_active === 1 ? 0 : 1;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (nextActive === 1) {
      db.prepare("UPDATE networks SET is_active = 0").run();
      db.prepare("UPDATE networks SET is_active = 1 WHERE id = ?").run(id);
    } else {
      db.prepare("UPDATE networks SET is_active = 0 WHERE id = ?").run(id);
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  updateSettings({ monitoring_active: nextActive });
  if (nextActive === 0) {
    res.json({ ok: true, is_active: 0, monitoring_active: 0, scan: null });
    return;
  }
  let targetUrl = "";
  const netName = String(netRow.name || "").trim();
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(netName)) {
    const check = await validateSafePublicUrl(netName);
    if (check.ok && check.normalizedUrl) {
      targetUrl = check.normalizedUrl;
    }
  }
  const scan = await runFullScanForNetwork(id, targetUrl);
  res.json({ ok: true, is_active: 1, monitoring_active: 1, scan });
});
apiRouter.delete("/networks/:id", (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "\u0645\u0639\u0631\u0641 \u0627\u0644\u0634\u0628\u0643\u0629 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
    return;
  }
  const existing = db.prepare("SELECT id, name, is_active FROM networks WHERE id = ?").get(id);
  if (!existing) {
    res.status(404).json({ error: "\u0627\u0644\u0634\u0628\u0643\u0629 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F\u0629." });
    return;
  }
  db.prepare("DELETE FROM networks WHERE id = ?").run(id);
  if (existing.is_active === 1) {
    const remainingActive = db.prepare("SELECT id FROM networks WHERE is_active = 1 LIMIT 1").get();
    if (!remainingActive) {
      updateSettings({ monitoring_active: 0 });
    }
  }
  res.json({ ok: true, id, message: `\u062A\u0645 \u062D\u0630\u0641 \u0627\u0644\u0634\u0628\u0643\u0629 (${existing.name}) \u0628\u0646\u062C\u0627\u062D.` });
});
function tcpProbe(host, port, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const start = performance.now();
    const sock = new net2.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve({ ok, ms: ok ? Number((performance.now() - start).toFixed(1)) : null });
    };
    sock.setTimeout(timeoutMs);
    sock.on("connect", () => finish(true));
    sock.on("timeout", () => finish(false));
    sock.on("error", () => finish(false));
    sock.connect(port, host);
  });
}
function isBlockedMetadataHost(host) {
  const clean = host.trim().toLowerCase();
  return clean === "169.254.169.254" || clean.startsWith("169.254.") || clean === "metadata.google.internal";
}
function parseJsonArray(val) {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === "string") {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}
function formatDeviceRow(row) {
  return {
    ...row,
    open_ports: parseJsonArray(row.open_ports).map(Number).filter(Number.isFinite),
    weaknesses: parseJsonArray(row.weaknesses),
    faults: parseJsonArray(row.faults),
    solutions: parseJsonArray(row.solutions),
    source_mode: String(row.source_mode ?? "manual")
  };
}
async function diagnoseDeviceTarget(host, primaryPort, deviceType) {
  const auditPorts = Array.from(/* @__PURE__ */ new Set([primaryPort, 443, 80, 22, 53, 8080, 21, 23, 3389]));
  const probes = await Promise.all(
    auditPorts.map(async (p) => ({ port: p, ...await tcpProbe(host, p, 1400) }))
  );
  const openProbes = probes.filter((p) => p.ok);
  const openPorts = openProbes.map((p) => p.port);
  const primaryRes = probes.find((p) => p.port === primaryPort);
  const bestLatency = primaryRes?.ms ?? (openProbes.length > 0 ? Math.min(...openProbes.map((p) => p.ms ?? 999)) : null);
  let status = "offline";
  if (openProbes.length > 0) {
    status = bestLatency !== null && bestLatency > 120 ? "degraded" : "online";
  }
  const weaknesses = [];
  const faults = [];
  const solutions = [];
  if (status === "offline") {
    faults.push(`\u062A\u0639\u0630\u0631 \u0627\u0644\u0648\u0635\u0648\u0644 \u0625\u0644\u0649 \u0627\u0644\u062C\u0647\u0627\u0632 (${host}) \u0639\u0644\u0649 \u0627\u0644\u0645\u0646\u0641\u0630 \u0627\u0644\u0623\u0633\u0627\u0633\u064A ${primaryPort} \u0648\u062C\u0645\u064A\u0639 \u0627\u0644\u0645\u0646\u0627\u0641\u0630 \u0627\u0644\u0634\u0627\u0626\u0639\u0629.`);
    weaknesses.push("\u0627\u0646\u0642\u0637\u0627\u0639 \u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0627\u0644\u0634\u0628\u0643\u064A \u0623\u0648 \u062D\u0638\u0631 \u0643\u0627\u0645\u0644 \u0644\u062D\u0632\u0645 \u0627\u0644\u0641\u062D\u0635 \u0639\u0644\u0649 \u0627\u0644\u0634\u0628\u0643\u0629.");
    solutions.push("\u062A\u062D\u0642\u0642 \u0645\u0646 \u062A\u0648\u0635\u064A\u0644 \u0643\u0627\u0628\u0644 \u0627\u0644\u0634\u0628\u0643\u0629 (RJ45) \u0623\u0648 \u0637\u0627\u0642\u0629 \u0627\u0644\u062C\u0647\u0627\u0632\u060C \u0648\u062A\u0623\u0643\u062F \u0645\u0646 \u0635\u0644\u0627\u062D\u064A\u0629 \u0639\u0646\u0648\u0627\u0646 IP \u0648\u0642\u0648\u0627\u0639\u062F \u0627\u0644\u062C\u062F\u0627\u0631 \u0627\u0644\u0646\u0627\u0631\u064A.");
  } else {
    if (!primaryRes?.ok) {
      faults.push(`\u0627\u0644\u0645\u0646\u0641\u0630 \u0627\u0644\u0645\u0633\u062A\u0647\u062F\u0641 ${primaryPort} \u0644\u0627 \u064A\u0633\u062A\u062C\u064A\u0628 \u0631\u063A\u0645 \u0627\u062A\u0635\u0627\u0644 \u0627\u0644\u062C\u0647\u0627\u0632 \u0639\u0644\u0649 \u0645\u0646\u0627\u0641\u0630 \u0623\u062E\u0631\u0649 (${openPorts.join(", ")}).`);
      solutions.push(`\u0623\u0639\u062F \u062A\u0634\u063A\u064A\u0644 \u0627\u0644\u062E\u062F\u0645\u0629 \u0627\u0644\u0645\u0631\u062A\u0628\u0637\u0629 \u0628\u0627\u0644\u0645\u0646\u0641\u0630 ${primaryPort} \u0623\u0648 \u062D\u062F\u0651\u062B \u0627\u0644\u0645\u0646\u0641\u0630 \u0627\u0644\u0635\u062D\u064A\u062D \u0641\u064A \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0627\u0644\u062C\u0647\u0627\u0632.`);
    }
    if (bestLatency !== null && bestLatency > 120) {
      faults.push(`\u0627\u0631\u062A\u0641\u0627\u0639 \u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 \u0627\u0644\u0641\u0639\u0644\u064A \u0625\u0644\u0649 ${bestLatency} ms \u0645\u0645\u0627 \u064A\u0633\u0628\u0628 \u0628\u0637\u0626\u0627\u064B \u0648\u062A\u0623\u062E\u0631\u0627\u064B \u0644\u0644\u0645\u0633\u062A\u062E\u062F\u0645\u064A\u0646.`);
      weaknesses.push("\u062A\u0643\u062F\u0633 \u062D\u0631\u0643\u0629 \u0627\u0644\u0645\u0631\u0648\u0631 \u0623\u0648 \u0636\u0639\u0641 \u062C\u0648\u062F\u0629 \u0627\u0644\u0645\u0633\u0627\u0631 / \u0627\u0644\u0643\u0627\u0628\u0644 \u0627\u0644\u0645\u0648\u0635\u0648\u0644 \u0628\u0627\u0644\u062C\u0647\u0627\u0632.");
      solutions.push("\u0641\u062D\u0635 \u062C\u0648\u062F\u0629 \u0627\u0644\u0643\u0627\u0628\u0644 \u0623\u0648 \u0627\u0644\u062A\u062D\u0642\u0642 \u0645\u0646 \u0627\u0633\u062A\u0647\u0644\u0627\u0643 \u0627\u0644\u0646\u0637\u0627\u0642 \u0627\u0644\u062A\u0631\u062F\u062F\u064A \u0648\u062A\u0641\u0639\u064A\u0644 \u0623\u0648\u0644\u0648\u064A\u0629 QoS.");
    }
    if (openPorts.includes(23)) {
      weaknesses.push("\u0645\u0646\u0641\u0630 Telnet (23) \u0645\u0641\u062A\u0648\u062D \u0628\u062F\u0648\u0646 \u062A\u0634\u0641\u064A\u0631\u060C \u0645\u0645\u0627 \u064A\u0639\u0631\u0636 \u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062F\u062E\u0648\u0644 \u0644\u0644\u0627\u0639\u062A\u0631\u0627\u0636.");
      solutions.push("\u0623\u0648\u0642\u0641 \u062E\u062F\u0645\u0629 Telnet \u0641\u0648\u0631\u0627\u064B \u0648\u0627\u0633\u062A\u0628\u062F\u0644\u0647\u0627 \u0628\u0628\u0631\u0648\u062A\u0648\u0643\u0648\u0644 SSH (\u0627\u0644\u0645\u0646\u0641\u0630 22) \u0627\u0644\u0645\u0634\u0641\u0631.");
    }
    if (openPorts.includes(21)) {
      weaknesses.push("\u0645\u0646\u0641\u0630 FTP (21) \u063A\u064A\u0631 \u0627\u0644\u0645\u0634\u0641\u0631 \u0645\u0641\u062A\u0648\u062D \u0644\u0646\u0642\u0644 \u0627\u0644\u0645\u0644\u0641\u0627\u062A.");
      solutions.push("\u0627\u0633\u062A\u0628\u062F\u0644 FTP \u0628\u0628\u0631\u0648\u062A\u0648\u0643\u0648\u0644 SFTP \u0623\u0648 FTPS \u0627\u0644\u0645\u0634\u0641\u0631 \u0648\u0642\u064A\u062F \u0627\u0644\u0648\u0635\u0648\u0644 \u0627\u0644\u062C\u062F\u0627\u0631\u064A.");
    }
    if (openPorts.includes(3389)) {
      weaknesses.push("\u0645\u0646\u0641\u0630 \u0633\u0637\u062D \u0627\u0644\u0645\u0643\u062A\u0628 \u0627\u0644\u0628\u0639\u064A\u062F RDP (3389) \u0645\u0643\u0634\u0648\u0641 \u0648\u0642\u062F \u064A\u062A\u0639\u0631\u0636 \u0644\u0645\u062D\u0627\u0648\u0644\u0627\u062A \u0627\u0644\u062A\u062E\u0645\u064A\u0646.");
      solutions.push("\u0642\u064A\u062F \u0645\u0646\u0641\u0630 3389 \u0639\u0628\u0631 VPN \u0641\u0642\u0637 \u0648\u0641\u0639\u0651\u0644 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u062B\u0646\u0627\u0626\u064A \u0648\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0633\u0645\u0627\u062D \u0628\u0627\u0644\u0640 IP.");
    }
    if (openPorts.includes(80) && !openPorts.includes(443)) {
      weaknesses.push("\u0627\u0644\u0645\u0646\u0641\u0630 \u063A\u064A\u0631 \u0627\u0644\u0645\u0634\u0641\u0631 HTTP (80) \u0645\u0641\u062A\u0648\u062D \u062F\u0648\u0646 \u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062A\u0634\u0641\u064A\u0631 HTTPS (443).");
      solutions.push("\u0641\u0639\u0651\u0644 \u0634\u0647\u0627\u062F\u0629 TLS/SSL \u0639\u0644\u0649 \u0627\u0644\u0645\u0646\u0641\u0630 443 \u0648\u0623\u0639\u062F \u062A\u0648\u062C\u064A\u0647 \u062C\u0645\u064A\u0639 \u0627\u0644\u0637\u0644\u0628\u0627\u062A \u0625\u0644\u064A\u0647.");
    }
    if (openPorts.includes(8080)) {
      weaknesses.push("\u0645\u0646\u0641\u0630 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0628\u062F\u064A\u0644 (8080) \u0645\u062A\u0627\u062D \u0644\u0644\u0648\u0635\u0648\u0644 \u0627\u0644\u0645\u0628\u0627\u0634\u0631.");
      solutions.push("\u0623\u063A\u0644\u0642 \u0627\u0644\u0645\u0646\u0641\u0630 8080 \u0623\u0648 \u0642\u064A\u062F\u0647 \u0644\u0639\u0646\u0627\u0648\u064A\u0646 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0645\u0635\u0631\u062D \u0628\u0647\u0627 \u0641\u0642\u0637.");
    }
  }
  if (weaknesses.length === 0 && status === "online") {
    weaknesses.push("\u0644\u0645 \u062A\u064F\u0631\u0635\u062F \u062B\u063A\u0631\u0627\u062A \u0645\u0646\u0627\u0641\u0630 \u0634\u0627\u0626\u0639\u0629 \u062E\u0637\u0631\u0629 \u0641\u064A \u0627\u0644\u0641\u062D\u0635 \u0627\u0644\u062D\u0627\u0644\u064A.");
  }
  if (faults.length === 0 && status === "online") {
    faults.push(`\u0627\u0644\u0627\u062A\u0635\u0627\u0644 \u0633\u0644\u064A\u0645 \u0648\u0645\u0633\u062A\u0642\u0631 \u0639\u0644\u0649 ${deviceType} \u0628\u0632\u0645\u0646 \u0627\u0633\u062A\u062C\u0627\u0628\u0629 ${bestLatency ?? 0} ms.`);
  }
  if (solutions.length === 0 && status === "online") {
    solutions.push("\u0627\u0633\u062A\u0645\u0631 \u0641\u064A \u0627\u0644\u0645\u0631\u0627\u0642\u0628\u0629 \u0627\u0644\u062F\u0648\u0631\u064A\u0629 \u0648\u062A\u062D\u062F\u064A\u062B \u0627\u0644\u0628\u0631\u0646\u0627\u0645\u062C \u0627\u0644\u062B\u0627\u0628\u062A (Firmware) \u0628\u0627\u0646\u062A\u0638\u0627\u0645.");
  }
  return { status, latencyMs: bestLatency, openPorts, weaknesses, faults, solutions };
}
apiRouter.get("/devices", (_req, res) => {
  const devices = db.prepare("SELECT * FROM devices ORDER BY id DESC").all();
  res.json({ devices: devices.map(formatDeviceRow) });
});
apiRouter.post("/devices/discover", async (_req, res) => {
  const ifaces = os2.networkInterfaces();
  const discovered = [];
  for (const [ifaceName, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === "IPv4" && !addr.internal && !isBlockedMetadataHost(addr.address)) {
        const isCable = /eth|en|lan|cable|eno|enp/i.test(ifaceName);
        discovered.push({
          name: isCable ? `\u0643\u0627\u0628\u0644 \u0634\u0628\u0643\u0629 (${ifaceName})` : `\u0648\u0627\u062C\u0647\u0629 \u0634\u0628\u0643\u0629 (${ifaceName})`,
          ip: addr.address,
          mac: addr.mac && addr.mac !== "00:00:00:00:00:00" ? addr.mac.toUpperCase() : "02:00:00:00:00:01",
          type: isCable ? "Switch" : "Router",
          port: 3e3
        });
      }
    }
  }
  discovered.push(
    { name: "Localhost App Gateway", ip: "127.0.0.1", mac: "00:1A:2B:3C:4D:01", type: "Server", port: 3e3 },
    { name: "Cloudflare Edge DNS", ip: "1.1.1.1", mac: "00:1A:2B:3C:4D:02", type: "Gateway", port: 443 },
    { name: "Google Public DNS", ip: "8.8.8.8", mac: "00:1A:2B:3C:4D:03", type: "Gateway", port: 443 }
  );
  const newlyAdded = [];
  const existingRows = db.prepare("SELECT id, ip_address FROM devices").all();
  const existingIps = new Set(existingRows.map((d) => d.ip_address));
  for (const item of discovered) {
    const diag = await diagnoseDeviceTarget(item.ip, item.port, item.type);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (!existingIps.has(item.ip)) {
      const info = db.prepare(
        "INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, open_ports, weaknesses, faults, solutions, source_mode, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run(
        item.name,
        item.type,
        item.ip,
        item.mac,
        `${item.ip}:${item.port}`,
        "\u0627\u0644\u0643\u0634\u0641 \u0627\u0644\u062A\u0644\u0642\u0627\u0626\u064A \u0644\u0644\u0634\u0628\u0643\u0629",
        diag.status,
        diag.latencyMs,
        JSON.stringify(diag.openPorts),
        JSON.stringify(diag.weaknesses),
        JSON.stringify(diag.faults),
        JSON.stringify(diag.solutions),
        "auto_cable",
        now
      );
      const row = db.prepare("SELECT * FROM devices WHERE id = ?").get(Number(info.lastInsertRowid));
      newlyAdded.push(formatDeviceRow(row));
      existingIps.add(item.ip);
    } else {
      const match = existingRows.find((r) => r.ip_address === item.ip);
      if (match) {
        db.prepare(
          "UPDATE devices SET status = ?, latency_ms = ?, open_ports = ?, weaknesses = ?, faults = ?, solutions = ?, last_checked = ? WHERE id = ?"
        ).run(
          diag.status,
          diag.latencyMs,
          JSON.stringify(diag.openPorts),
          JSON.stringify(diag.weaknesses),
          JSON.stringify(diag.faults),
          JSON.stringify(diag.solutions),
          now,
          match.id
        );
      }
    }
  }
  const allDevices = db.prepare("SELECT * FROM devices ORDER BY id DESC").all().map(formatDeviceRow);
  res.json({ addedCount: newlyAdded.length, devices: allDevices });
});
function parseHostAndPort(rawTarget, fallbackHost, defaultPort = 443) {
  const cleanTarget = rawTarget.trim();
  let host = fallbackHost;
  let port = defaultPort;
  if (cleanTarget) {
    if (cleanTarget.startsWith("[")) {
      const closing = cleanTarget.indexOf("]");
      if (closing > 1) {
        host = cleanTarget.slice(1, closing);
        const rest = cleanTarget.slice(closing + 1);
        if (rest.startsWith(":")) {
          const parsedPort = Number(rest.slice(1));
          if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
            port = parsedPort;
          }
        }
      }
    } else if (net2.isIPv6(cleanTarget)) {
      host = cleanTarget;
    } else {
      const lastColon = cleanTarget.lastIndexOf(":");
      if (lastColon > 0 && cleanTarget.indexOf(":") === lastColon) {
        host = cleanTarget.slice(0, lastColon);
        const parsedPort = Number(cleanTarget.slice(lastColon + 1));
        if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
          port = parsedPort;
        }
      } else {
        host = cleanTarget;
      }
    }
  }
  const formattedTarget = net2.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
  return { host, port, formattedTarget };
}
apiRouter.post("/devices", async (req, res) => {
  const rawName = String(req.body?.name ?? "").trim();
  const rawIp = String(req.body?.ip_address ?? "").trim();
  const deviceType = String(req.body?.device_type ?? "Router");
  const sourceMode = String(req.body?.source_mode ?? "manual");
  const mac = String(req.body?.mac_address ?? "00:1B:44:11:3A:B7").trim();
  const networkName = String(req.body?.network_name ?? "\u0627\u0644\u0634\u0628\u0643\u0629 \u0627\u0644\u0639\u0627\u0645\u0629 \u0627\u0644\u0631\u0626\u064A\u0633\u064A\u0629");
  let resolvedIp = rawIp;
  let finalName = rawName;
  if (!rawName && !rawIp) {
    res.status(400).json({ error: "\u0623\u062F\u062E\u0644 \u0627\u0633\u0645 \u0627\u0644\u062C\u0647\u0627\u0632 \u0623\u0648 \u0639\u0646\u0648\u0627\u0646 IP \u0623\u0648 \u0648\u0635\u0644 \u0643\u0627\u0628\u0644 \u0627\u0644\u0634\u0628\u0643\u0629 \u0644\u0644\u0643\u0634\u0641 \u0627\u0644\u062A\u0644\u0642\u0627\u0626\u064A." });
    return;
  }
  if (!resolvedIp && rawName) {
    if (isBlockedMetadataHost(rawName)) {
      res.status(400).json({ error: "\u0639\u0646\u0648\u0627\u0646 \u063A\u064A\u0631 \u0645\u0633\u0645\u0648\u062D." });
      return;
    }
    if (net2.isIP(rawName)) {
      resolvedIp = rawName;
    } else if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(rawName)) {
      try {
        const resDns4 = await dns2.lookup(rawName, { family: 4 }).catch(() => dns2.lookup(rawName));
        resolvedIp = resDns4.address;
      } catch {
        res.status(400).json({ error: `\u062A\u0639\u0630\u0631 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u0639\u0646\u0648\u0627\u0646 IP \u0644\u0644\u0627\u0633\u0645 (${rawName}).` });
        return;
      }
    } else {
      const ifaces = os2.networkInterfaces();
      let localIp = "127.0.0.1";
      for (const addrs of Object.values(ifaces)) {
        const v4 = addrs?.find((a) => a.family === "IPv4" && !a.internal);
        if (v4) {
          localIp = v4.address;
          break;
        }
      }
      resolvedIp = localIp;
    }
  }
  if (!finalName && resolvedIp) {
    finalName = `\u062C\u0647\u0627\u0632 \u0634\u0628\u0643\u0629 (${resolvedIp})`;
  }
  const rawTarget = String(req.body?.host_target ?? "").trim();
  const { host: checkHost, port, formattedTarget } = parseHostAndPort(rawTarget, resolvedIp, 443);
  if (!checkHost || isBlockedMetadataHost(resolvedIp) || isBlockedMetadataHost(checkHost)) {
    res.status(400).json({ error: "\u0628\u064A\u0627\u0646\u0627\u062A \u0627\u0644\u062C\u0647\u0627\u0632 \u0623\u0648 \u0639\u0646\u0648\u0627\u0646 IP \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
    return;
  }
  const diag = await diagnoseDeviceTarget(checkHost, port, deviceType);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const info = db.prepare(
    "INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, open_ports, weaknesses, faults, solutions, source_mode, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(
    finalName,
    deviceType,
    resolvedIp,
    mac,
    formattedTarget,
    networkName,
    diag.status,
    diag.latencyMs,
    JSON.stringify(diag.openPorts),
    JSON.stringify(diag.weaknesses),
    JSON.stringify(diag.faults),
    JSON.stringify(diag.solutions),
    sourceMode,
    now
  );
  const inserted = db.prepare("SELECT * FROM devices WHERE id = ?").get(Number(info.lastInsertRowid));
  res.json({ id: Number(info.lastInsertRowid), device: formatDeviceRow(inserted) });
});
apiRouter.post("/devices/:id/check", async (req, res) => {
  const id = Number(req.params.id);
  const dev = db.prepare("SELECT * FROM devices WHERE id = ?").get(id);
  if (!dev) {
    res.status(404).json({ error: "\u0627\u0644\u062C\u0647\u0627\u0632 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
    return;
  }
  const { host, port } = parseHostAndPort(dev.host_target || "", dev.ip_address, 80);
  if (!host || isBlockedMetadataHost(host)) {
    res.status(400).json({ error: "\u0627\u0644\u0647\u062F\u0641 \u0645\u062D\u0638\u0648\u0631 \u0623\u0648 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D." });
    return;
  }
  const diag = await diagnoseDeviceTarget(host, port, dev.device_type || "Device");
  const now = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(
    "UPDATE devices SET status = ?, latency_ms = ?, open_ports = ?, weaknesses = ?, faults = ?, solutions = ?, last_checked = ? WHERE id = ?"
  ).run(
    diag.status,
    diag.latencyMs,
    JSON.stringify(diag.openPorts),
    JSON.stringify(diag.weaknesses),
    JSON.stringify(diag.faults),
    JSON.stringify(diag.solutions),
    now,
    id
  );
  const updated = db.prepare("SELECT * FROM devices WHERE id = ?").get(id);
  res.json({ device: formatDeviceRow(updated) });
});
apiRouter.get("/alerts", (_req, res) => {
  const settings = getSettings();
  const rows = getAllMeasurements(100);
  const computedAlerts = [];
  for (const r of rows) {
    if ((r.ping ?? 0) >= settings.ping_critical) {
      computedAlerts.push({
        id: r.id * 10 + 1,
        timestamp: r.timestamp,
        alert_type: "High Ping Critical",
        severity: "critical",
        message: `\u062A\u062C\u0627\u0648\u0632 \u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 Ping \u0627\u0644\u062D\u062F \u0627\u0644\u062D\u0631\u062C (${settings.ping_critical} ms)`,
        metric_value: `${r.ping} ms`,
        acknowledged: 0
      });
    } else if ((r.ping ?? 0) >= settings.ping_warning) {
      computedAlerts.push({
        id: r.id * 10 + 2,
        timestamp: r.timestamp,
        alert_type: "High Ping Warning",
        severity: "warning",
        message: `\u0627\u0631\u062A\u0641\u0627\u0639 \u0632\u0645\u0646 \u0627\u0644\u0627\u0633\u062A\u062C\u0627\u0628\u0629 \u0639\u0646 \u0627\u0644\u062D\u062F \u0627\u0644\u062A\u062D\u0630\u064A\u0631\u064A (${settings.ping_warning} ms)`,
        metric_value: `${r.ping} ms`,
        acknowledged: 0
      });
    }
    if ((r.download_speed ?? 999) < settings.download_min) {
      computedAlerts.push({
        id: r.id * 10 + 3,
        timestamp: r.timestamp,
        alert_type: "Low Download Speed",
        severity: "warning",
        message: `\u0627\u0646\u062E\u0641\u0627\u0636 \u0633\u0631\u0639\u0629 \u0627\u0644\u062A\u062D\u0645\u064A\u0644 \u062F\u0648\u0646 \u0627\u0644\u062D\u062F \u0627\u0644\u0623\u062F\u0646\u0649 (${settings.download_min} Mbps)`,
        metric_value: `${r.download_speed} Mbps`,
        acknowledged: 0
      });
    }
    if ((r.packet_loss ?? 0) > settings.packet_loss_max) {
      computedAlerts.push({
        id: r.id * 10 + 4,
        timestamp: r.timestamp,
        alert_type: "Packet Loss",
        severity: "critical",
        message: `\u0641\u0642\u062F\u0627\u0646 \u062D\u0632\u0645 \u0623\u0639\u0644\u0649 \u0645\u0646 \u0627\u0644\u062D\u062F \u0627\u0644\u0645\u0633\u0645\u0648\u062D (${settings.packet_loss_max}%)`,
        metric_value: `${r.packet_loss}%`,
        acknowledged: 0
      });
    }
    if (r.is_anomaly === 1) {
      computedAlerts.push({
        id: r.id * 10 + 5,
        timestamp: r.timestamp,
        alert_type: "ML Anomaly Detected",
        severity: "critical",
        message: "\u0631\u0635\u062F \u0646\u0645\u0648\u0630\u062C Isolation Forest \u0633\u0644\u0648\u0643\u064B\u0627 \u0634\u0627\u0630\u064B\u0627 \u0641\u064A \u0642\u064A\u0627\u0633 \u0627\u0644\u0634\u0628\u0643\u0629",
        metric_value: `Score: ${r.anomaly_score.toFixed(3)}`,
        acknowledged: 0
      });
    }
  }
  const incidents = db.prepare("SELECT * FROM incidents ORDER BY id DESC").all();
  res.json({ alerts: computedAlerts.slice(0, 40), incidents });
});
apiRouter.post("/incidents", (req, res) => {
  const title = String(req.body?.title ?? "").trim();
  const networkName = String(req.body?.network_name ?? "\u0634\u0628\u0643\u0629 \u0627\u0644\u0641\u0631\u0639 \u0627\u0644\u0631\u0626\u064A\u0633\u064A");
  const deviceName = String(req.body?.device_name ?? "Gateway");
  const severity = String(req.body?.severity ?? "\u0645\u062A\u0648\u0633\u0637");
  const cause = String(req.body?.cause ?? "").trim();
  if (!title) {
    res.status(400).json({ error: "\u0639\u0646\u0648\u0627\u0646 \u0627\u0644\u062D\u0627\u062F\u062B\u0629 \u0645\u0637\u0644\u0648\u0628." });
    return;
  }
  const info = db.prepare(
    "INSERT INTO incidents (title, network_name, device_name, severity, cause, status, resolution, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(title, networkName, deviceName, severity, cause, "\u0645\u0641\u062A\u0648\u062D\u0629", "", (/* @__PURE__ */ new Date()).toISOString());
  res.json({ id: Number(info.lastInsertRowid) });
});
apiRouter.patch("/incidents/:id", (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? "\u0642\u064A\u062F \u0627\u0644\u0645\u0639\u0627\u0644\u062C\u0629");
  const resolution = String(req.body?.resolution ?? "");
  db.prepare("UPDATE incidents SET status = ?, resolution = ? WHERE id = ?").run(status, resolution, id);
  res.json({ ok: true });
});

// server.ts
dotenv.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
function resolveDistDir() {
  if (process.env.SNQ_DIST_DIR?.trim()) {
    return path2.resolve(process.env.SNQ_DIST_DIR.trim());
  }
  const direct = path2.resolve(__dirname, "dist");
  if (fs3.existsSync(direct)) return direct;
  const parent = path2.resolve(__dirname, "..", "dist");
  if (fs3.existsSync(parent)) return parent;
  return direct;
}
async function startServer() {
  const app = express2();
  const PORT = Number(process.env.PORT) || 3e3;
  app.use(express2.json({ limit: "150mb" }));
  app.use(express2.raw({ type: "application/octet-stream", limit: "150mb" }));
  app.use("/api", apiRouter);
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = resolveDistDir();
    app.use(express2.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Smart Network Quality Monitor server running at http://localhost:${PORT}`);
  });
}
startServer();
