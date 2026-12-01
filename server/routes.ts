import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';
import express from 'express';
import * as XLSX from 'xlsx';
import { extractText, extractTextItems } from 'unpdf';
import {
  classifyRiskLevel,
  computeNetworkStatus,
  db,
  ensureInitialSeed,
  generateSyntheticRows,
  getAllMeasurements,
  getCleanedMeasurements,
  getDatabasePath,
  getLatestMeasurement,
  getSettings,
  insertManyMeasurements,
  insertMeasurement,
  updateSettings,
  type InsertMeasurementInput,
} from './db.js';
import {
  computeEDA,
  computeInsights,
  computeRecordCongestionScore,
  executeDataCleaning,
  inspectDataQuality,
  runIsolationForest,
  runTimeSeriesForecast,
  type CleaningOperation,
} from './analytics.js';
import { checkInternetQuick, measureRealNetwork, validateSafePublicUrl } from './probe.js';
import type { DashboardPayload } from '../src/types/network.js';

// Run initial seed + ML scoring on first boot if database is empty
const seeded = ensureInitialSeed();
if (seeded) {
  runIsolationForest();
  runTimeSeriesForecast();
}

export const apiRouter = express.Router();

let cachedInternetState = { online: true, checkedAt: 0 };
async function getInternetStatus(force = false): Promise<boolean> {
  const now = Date.now();
  if (!force && now - cachedInternetState.checkedAt < 15_000) {
    return cachedInternetState.online;
  }
  const online = await checkInternetQuick();
  cachedInternetState = { online, checkedAt: now };
  return online;
}

function buildDashboardPayload(internetAvailable: boolean, rangeParam = '24h'): DashboardPayload {
  const settings = getSettings();
  const rows = getAllMeasurements();
  const latest = getLatestMeasurement();

  const nowMs = rows.length
    ? Math.max(...rows.map((r) => Date.parse(r.timestamp)).filter(Number.isFinite))
    : Date.now();
  const cutoffMs =
    rangeParam === '48h'
      ? nowMs - 48 * 3_600_000
      : rangeParam === '7d'
        ? nowMs - 7 * 24 * 3_600_000
        : rangeParam === 'all'
          ? 0
          : nowMs - 24 * 3_600_000;

  const filtered = rows.filter((r) => {
    const t = Date.parse(r.timestamp);
    return Number.isFinite(t) && t >= cutoffMs;
  });
  const chartSource = filtered.length >= 4 ? filtered : rows.slice(-24);

  // Downsample smoothly if too many points for dashboard 24h view
  const maxPoints = 20;
  const step = Math.max(1, Math.ceil(chartSource.length / maxPoints));
  const series24h = chartSource
    .filter((_, idx) => idx % step === 0 || idx === chartSource.length - 1)
    .map((r) => {
      const dt = new Date(r.timestamp);
      const h = dt.getHours();
      const label = h === 0 ? '12AM' : h < 12 ? `${h}AM` : h === 12 ? '12PM' : `${h - 12}PM`;
      return {
        timestamp: r.timestamp,
        label,
        download: Number((r.download_speed ?? 0).toFixed(1)),
        upload: Number((r.upload_speed ?? 0).toFixed(1)),
        ping: Number((r.ping ?? 0).toFixed(1)),
        congestion: Number((r.congestion_probability ?? 0).toFixed(1)),
      };
    });

  // Compute deltas comparing latest measurement vs previous window average
  let downloadPct = 0;
  let uploadPct = 0;
  let pingPct = 0;
  if (latest && rows.length >= 2) {
    const prevRows = rows.slice(-Math.min(12, rows.length), -1);
    const avgPrev = (getter: (r: NonNullable<typeof latest>) => number | null) => {
      const vals = prevRows.map(getter).filter((v): v is number => v !== null && v > 0);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    };
    const pDl = avgPrev((r) => r.download_speed);
    const pUl = avgPrev((r) => r.upload_speed);
    const pPing = avgPrev((r) => r.ping);

    if (pDl > 0 && latest.download_speed !== null) {
      downloadPct = Number((((latest.download_speed - pDl) / pDl) * 100).toFixed(0));
    }
    if (pUl > 0 && latest.upload_speed !== null) {
      uploadPct = Number((((latest.upload_speed - pUl) / pUl) * 100).toFixed(0));
    }
    if (pPing > 0 && latest.ping !== null) {
      pingPct = Number((((latest.ping - pPing) / pPing) * 100).toFixed(0));
    }
  }

  const cleanRows = getCleanedMeasurements();
  const anomalyCount = cleanRows.filter((r) => r.is_anomaly === 1).length;
  const forecastReport = runTimeSeriesForecast(settings.forecast_horizon_hours);
  const insights = computeInsights();

  const timestamps = rows
    .map((r) => Date.parse(r.timestamp))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const durationHours =
    timestamps.length >= 2
      ? Number(((timestamps[timestamps.length - 1] - timestamps[0]) / 3_600_000).toFixed(0))
      : 0;

  return {
    server: {
      status: 'running',
      host: 'localhost',
      port: Number(process.env.PORT) || 3000,
      internetAvailable,
      lastChecked: new Date().toISOString(),
    },
    latest,
    deltas: {
      downloadPct,
      uploadPct,
      pingPct,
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
      f1: forecastReport.modelMetrics.f1,
    },
    timeForecast: forecastReport.forecast.slice(0, 8),
    expectedPeak: {
      label: forecastReport.expectedPeak.label,
      probability: forecastReport.expectedPeak.probability,
    },
    observations: insights.observations,
    bestTaskWindow: {
      rangeText: insights.bestTaskWindow.rangeText,
      label: 'أقل فترات الإختناق',
    },
    recommendations: insights.recommendations,
    dataSummary: {
      total: rows.length,
      cleanedCount: cleanRows.length,
      realCount: insights.realCount,
      importedCount: insights.importedCount,
      syntheticCount: insights.syntheticCount,
      durationHours,
      lastTimestamp: latest?.timestamp ?? null,
    },
    settings,
  };
}

apiRouter.get('/health', async (_req, res) => {
  const internetAvailable = await getInternetStatus(true);
  const cntRow = db.prepare('SELECT COUNT(*) AS cnt FROM measurements').get() as { cnt: number };
  res.json({
    status: 'running',
    host: 'localhost',
    port: Number(process.env.PORT) || 3000,
    dbConnected: true,
    dbRecords: cntRow.cnt,
    dbPath: getDatabasePath(),
    internetAvailable,
    serverTime: new Date().toISOString(),
  });
});

const OFFLINE_PROBE_BUFFER = Buffer.alloc(262_144, 0x41);

apiRouter.get('/offline-probe-payload', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.send(OFFLINE_PROBE_BUFFER);
});

apiRouter.post('/offline-probe-payload', (req, res) => {
  const bytes = Buffer.isBuffer(req.body) ? req.body.length : 0;
  res.json({ ok: true, bytes });
});

apiRouter.get('/dashboard', async (req, res) => {
  const range = typeof req.query.range === 'string' ? req.query.range : '24h';
  const internetAvailable = await getInternetStatus(false);
  const payload = buildDashboardPayload(internetAvailable, range);
  res.json(payload);
});

apiRouter.get('/measurements', (req, res) => {
  const limit = req.query.limit ? Math.min(50000, Math.max(1, Number(req.query.limit))) : undefined;
  const source = typeof req.query.source === 'string' ? req.query.source : 'all';
  let rows = getAllMeasurements(limit);
  if (source !== 'all') {
    rows = rows.filter((r) => r.source_type === source);
  }
  res.json({
    count: rows.length,
    measurements: rows,
  });
});

apiRouter.post('/probe', async (_req, res) => {
  const settings = getSettings();
  const probe = await measureRealNetwork();
  cachedInternetState = { online: probe.online, checkedAt: Date.now() };

  if (!probe.online) {
    res.json({
      online: false,
      error: probe.error,
      measuredAt: probe.measuredAt,
    });
    return;
  }

  const all = getAllMeasurements();
  const dlNums = all.map((r) => r.download_speed).filter((v): v is number => v !== null);
  const pingNums = all.map((r) => r.ping).filter((v): v is number => v !== null);
  const baseDl = dlNums.length ? dlNums.reduce((a, b) => a + b, 0) / dlNums.length : 25;
  const basePing = pingNums.length ? pingNums.reduce((a, b) => a + b, 0) / pingNums.length : 40;

  const tempRow = {
    download_speed: probe.download_speed,
    ping: probe.ping,
    latency: probe.latency,
    jitter: probe.jitter,
    packet_loss: probe.packet_loss,
  } as Parameters<typeof computeRecordCongestionScore>[0];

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
    source_type: 'live_probe',
    is_synthetic: 0,
    congestion_probability: congProb,
    prediction: classifyRiskLevel(congProb),
    is_cleaned: 1,
  });

  // Refresh Isolation Forest scores incrementally
  runIsolationForest();
  const refreshed = db.prepare('SELECT * FROM measurements WHERE id = ?').get(saved.id);

  res.json({
    online: true,
    probeTarget: probe.probeTarget,
    measurement: refreshed ?? saved,
  });
});

apiRouter.post('/measurements/synthetic', (req, res) => {
  const hours = Math.min(168, Math.max(6, Number(req.body?.hours) || 24));
  const intervalMinutes = Math.min(60, Math.max(5, Number(req.body?.intervalMinutes) || 30));
  const includeDirty = Boolean(req.body?.includeDirty);

  const generated = generateSyntheticRows(hours, intervalMinutes, includeDirty).map((r) => ({
    ...r,
    source_type: 'synthetic_generator',
    is_synthetic: 1,
  }));
  const inserted = insertManyMeasurements(generated);
  runIsolationForest();
  runTimeSeriesForecast();

  res.json({
    inserted,
    includeDirty,
    message: `تم توليد وحفظ ${inserted} سجل بيانات تجريبية بنجاح.`,
  });
});

const execFileAsync = promisify(execFile);

async function safeExec(cmd: string, args: string[], timeoutMs = 1200): Promise<string> {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout: timeoutMs, windowsHide: true });
    return String(stdout || '').trim();
  } catch {
    return '';
  }
}

async function safeReverseDns(ip: string, timeoutMs = 600): Promise<string | null> {
  try {
    const hostnames = await Promise.race([
      dns.reverse(ip),
      new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs)),
    ]);
    return hostnames[0] || null;
  } catch {
    return null;
  }
}

function cleanNumericToken(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val)
    .replace(/,/g, '')
    .replace(/(mbps|kbps|ms|%|sec|s)/gi, '')
    .trim();
  if (!s) return null;
  const m = s.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

function mapKeyToMetric(
  keyText: string
): 'timestamp' | 'download_speed' | 'upload_speed' | 'ping' | 'latency' | 'jitter' | 'packet_loss' | null {
  const k = keyText.trim().toLowerCase();
  if (!k) return null;
  if (/timestamp|datetime|date|time|الوقت|التاريخ/.test(k) && !/latency|ping|response/.test(k)) return 'timestamp';
  if (/download|dl\b|rx|التحميل|سرعة التحميل/.test(k)) return 'download_speed';
  if (/upload|ul\b|tx|الرفع|التفريغ|سرعة الرفع/.test(k)) return 'upload_speed';
  if (/jitter|التذبذب/.test(k)) return 'jitter';
  if (/packet[_\s-]*loss|loss|فقدان/.test(k)) return 'packet_loss';
  if (/latency|التأخر|زمن التأخر/.test(k)) return 'latency';
  if (/ping|rtt|الاستجابة/.test(k)) return 'ping';
  return null;
}

function parseLinesToMeasurementRows(lines: string[]): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  const cleanedLines = lines.map((l) => l.trim()).filter((l) => l.length > 0);
  if (cleanedLines.length === 0) return rows;

  const splitCols = (line: string): string[] => {
    if (line.includes('\t')) return line.split(/\t+/).map((c) => c.trim()).filter(Boolean);
    if (line.includes('|')) return line.split('|').map((c) => c.trim()).filter(Boolean);
    if (line.includes(';')) return line.split(';').map((c) => c.trim()).filter(Boolean);
    if (line.includes(',') && !/\d,\d{3}\b/.test(line)) {
      return line.split(',').map((c) => c.trim()).filter(Boolean);
    }
    const multiSpace = line.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
    if (multiSpace.length >= 3) return multiSpace;
    return line.split(/\s+/).map((c) => c.trim()).filter(Boolean);
  };

  // Strategy 1: Header-aware table extraction across pages
  let activeHeaderMap: ('timestamp' | 'download_speed' | 'upload_speed' | 'ping' | 'latency' | 'jitter' | 'packet_loss' | null)[] | null = null;
  for (const line of cleanedLines) {
    const cols = splitCols(line);
    if (cols.length >= 3) {
      const mapped = cols.map(mapKeyToMetric);
      const recognized = mapped.filter(Boolean).length;
      if (recognized >= 3 && (mapped.includes('download_speed') || mapped.includes('ping') || mapped.includes('upload_speed'))) {
        activeHeaderMap = mapped;
        continue;
      }
    }

    if (activeHeaderMap) {
      // Handle cases where timestamp has a space and got split into date + time columns
      let normalizedCols = cols;
      if (
        normalizedCols.length === activeHeaderMap.length + 1 &&
        activeHeaderMap[0] === 'timestamp' &&
        /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(normalizedCols[0]) &&
        /^\d{2}:\d{2}/.test(normalizedCols[1])
      ) {
        normalizedCols = [`${normalizedCols[0]} ${normalizedCols[1]}`, ...normalizedCols.slice(2)];
      } else if (
        normalizedCols.length === activeHeaderMap.length + 1 &&
        activeHeaderMap[1] === 'timestamp' &&
        /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(normalizedCols[1]) &&
        /^\d{2}:\d{2}/.test(normalizedCols[2])
      ) {
        normalizedCols = [normalizedCols[0], `${normalizedCols[1]} ${normalizedCols[2]}`, ...normalizedCols.slice(3)];
      }

      if (normalizedCols.length >= 3) {
        const record: Record<string, unknown> = {};
        let numericFields = 0;
        for (let i = 0; i < Math.min(activeHeaderMap.length, normalizedCols.length); i++) {
          const metric = activeHeaderMap[i];
          if (!metric) continue;
          if (metric === 'timestamp') {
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

  // Strategy 2: Headerless timestamped / numeric rows
  for (const line of cleanedLines) {
    const tsMatch = line.match(
      /(\d{4}[-/]\d{2}[-/]\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?|\d{2}[-/]\d{2}[-/]\d{4}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/
    );
    const rest = tsMatch ? line.replace(tsMatch[0], ' ') : line;
    const nums = Array.from(rest.matchAll(/-?\d+(?:\.\d+)?/g))
      .map((m) => Number(m[0]))
      .filter((n) => Number.isFinite(n));

    if ((tsMatch && nums.length >= 3) || (!tsMatch && nums.length >= 4 && nums.length <= 8)) {
      const hasLeadingId = !tsMatch && nums.length >= 6 && Number.isInteger(nums[0]) && nums[0] > 0;
      const offset = tsMatch && nums.length >= 6 && Number.isInteger(nums[0]) && nums[0] > 0 && nums[0] > 1000 ? 1 : hasLeadingId ? 1 : 0;
      const vals = nums.slice(offset);
      if (vals.length >= 3) {
        rows.push({
          timestamp: tsMatch ? tsMatch[0] : undefined,
          download_speed: vals[0] ?? null,
          upload_speed: vals[1] ?? null,
          ping: vals[2] ?? null,
          latency: vals[3] ?? (vals[2] !== undefined ? Number((vals[2] + 5).toFixed(1)) : null),
          jitter: vals.length >= 6 ? vals[4] : vals[3] !== undefined && vals[2] !== undefined ? Number(Math.max(0, vals[3] - vals[2]).toFixed(2)) : null,
          packet_loss: vals.length >= 6 ? vals[5] : vals[4] ?? 0,
        });
      }
    }
  }
  if (rows.length > 0) return rows;

  // Strategy 3: Key-value report blocks (e.g. "Download: 45.2 Mbps", "Ping: 32 ms")
  let currentBlock: Record<string, unknown> = {};
  const flushBlock = () => {
    const metricCount = ['download_speed', 'upload_speed', 'ping', 'latency', 'jitter', 'packet_loss'].filter(
      (k) => currentBlock[k] !== undefined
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
      if (currentBlock[metric] !== undefined) {
        flushBlock();
      }
      if (metric === 'timestamp') {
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

async function extractRowsFromPdfBuffer(buffer: Buffer): Promise<Record<string, unknown>[]> {
  const uint8 = new Uint8Array(buffer);
  const lines: string[] = [];

  try {
    const structured = await extractTextItems(uint8);
    for (const pageItems of structured.items) {
      if (!pageItems || pageItems.length === 0) continue;
      const sorted = [...pageItems]
        .filter((it) => it.str && it.str.trim().length > 0)
        .sort((a, b) => (Math.abs(b.y - a.y) > 3.5 ? b.y - a.y : a.x - b.x));

      const groupedRows: { y: number; items: typeof sorted }[] = [];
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
        let lineStr = '';
        let prevEndX = -Infinity;
        for (const it of grp.items) {
          const text = it.str.trim();
          if (!text) continue;
          if (!lineStr) {
            lineStr = text;
          } else {
            const gap = it.x - prevEndX;
            lineStr += gap > 8 ? `\t${text}` : ` ${text}`;
          }
          prevEndX = it.x + Math.max(0, it.width);
        }
        if (lineStr.trim()) lines.push(lineStr.trim());
      }
    }
  } catch {
    // Fallback to plain page text extraction below
  }

  let rows = parseLinesToMeasurementRows(lines);
  if (rows.length === 0) {
    const plain = await extractText(uint8, { mergePages: false });
    const plainLines = plain.text.flatMap((pageText) => pageText.split(/\r?\n/));
    rows = parseLinesToMeasurementRows(plainLines);
  }
  return rows;
}

async function parseAndImportBuffer(fileName: string, buffer: Buffer): Promise<{
  inserted: number;
  sourceType: string;
  message: string;
}> {
  const lower = fileName.toLowerCase();
  let rawRows: Record<string, unknown>[] = [];
  let sourceType = 'excel_import';

  if (lower.endsWith('.pdf')) {
    sourceType = 'pdf_import';
    rawRows = await extractRowsFromPdfBuffer(buffer);
    if (rawRows.length === 0) {
      throw new Error('لم يتم العثور على جداول أو قراءات شبكة صالحة داخل ملف PDF.');
    }
  } else {
    sourceType = lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')
      ? 'csv_import'
      : 'excel_import';
    const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      throw new Error('لم يتم العثور على أوراق بيانات داخل الملف.');
    }
    rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[firstSheetName], {
      defval: null,
    });
  }

  if (rawRows.length === 0) {
    throw new Error('الملف لا يحتوي على صفوف بيانات صالحة.');
  }

  const settings = getSettings();

  const pickVal = (obj: Record<string, unknown>, candidates: string[]): unknown => {
    const keys = Object.keys(obj);
    for (const c of candidates) {
      const found = keys.find((k) => k.trim().toLowerCase().includes(c));
      if (found !== undefined) return obj[found];
    }
    return null;
  };

  const items: InsertMeasurementInput[] = rawRows.map((row, idx) => {
    const tsRaw = pickVal(row, ['timestamp', 'date', 'time', 'الوقت', 'التاريخ']);
    let tsIso: string;
    if (tsRaw instanceof Date && !Number.isNaN(tsRaw.getTime())) {
      tsIso = tsRaw.toISOString();
    } else if (typeof tsRaw === 'number' && Number.isFinite(tsRaw) && tsRaw > 25000 && tsRaw < 80000) {
      tsIso = new Date(Math.round((tsRaw - 25569) * 86400 * 1000)).toISOString();
    } else if (typeof tsRaw === 'string' && !Number.isNaN(Date.parse(tsRaw))) {
      tsIso = new Date(Date.parse(tsRaw)).toISOString();
    } else {
      tsIso = new Date(Date.now() - (rawRows.length - idx) * 600_000).toISOString();
    }

    const dl = cleanNumericToken(pickVal(row, ['download', 'dl', 'التحميل']));
    const ul = cleanNumericToken(pickVal(row, ['upload', 'ul', 'الرفع', 'التفريغ']));
    const ping = cleanNumericToken(pickVal(row, ['ping', 'rtt', 'الاستجابة']));
    const latency =
      cleanNumericToken(pickVal(row, ['latency', 'التأخر'])) ??
      (ping !== null ? Number((ping + 5).toFixed(1)) : null);
    const jitterRaw = cleanNumericToken(pickVal(row, ['jitter', 'التذبذب']));
    const jitter =
      jitterRaw ??
      (latency !== null && ping !== null ? Number(Math.max(0, latency - ping).toFixed(2)) : null);
    const pl = cleanNumericToken(pickVal(row, ['packet_loss', 'loss', 'فقدان']));

    const hasMissing =
      dl === null || ul === null || ping === null || latency === null || jitter === null || pl === null;
    const hasImpossible =
      (dl !== null && dl <= 0) ||
      (ul !== null && ul <= 0) ||
      (ping !== null && ping <= 0) ||
      (pl !== null && (pl < 0 || pl > 100)) ||
      (jitter !== null && jitter < 0);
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
      is_cleaned: hasMissing || hasImpossible ? 0 : 1,
    };
  });

  const inserted = insertManyMeasurements(items);
  runIsolationForest();
  runTimeSeriesForecast();

  return {
    inserted,
    sourceType,
    message: `تمت قراءة واستيراد ${inserted} سجل من الملف (${fileName}) وحفظها في قاعدة البيانات.`,
  };
}

apiRouter.post('/import', async (req, res) => {
  try {
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'import.csv';
    const contentBase64 = typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
    if (!contentBase64) {
      res.status(400).json({ error: 'محتوى الملف فارغ.' });
      return;
    }

    const buffer = Buffer.from(contentBase64, 'base64');
    const result = await parseAndImportBuffer(fileName, buffer);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? `تعذر قراءة الملف: ${err.message}` : 'تعذر تحليل الملف المرفوع.',
    });
  }
});

apiRouter.post('/import-file', async (req, res) => {
  try {
    const rawName =
      (typeof req.query.fileName === 'string' && req.query.fileName) ||
      (typeof req.headers['x-file-name'] === 'string' && decodeURIComponent(req.headers['x-file-name'])) ||
      'import.csv';
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      res.status(400).json({ error: 'الملف المرفوع فارغ أو غير صالح.' });
      return;
    }
    const result = await parseAndImportBuffer(rawName, req.body);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? `تعذر قراءة الملف: ${err.message}` : 'تعذر تحليل الملف المرفوع.',
    });
  }
});

apiRouter.delete('/measurements', (req, res) => {
  const scope = typeof req.query.scope === 'string' ? req.query.scope : 'synthetic';
  if (scope === 'all') {
    const info = db.prepare('DELETE FROM measurements').run();
    db.prepare('DELETE FROM cleaning_logs').run();
    res.json({ deleted: info.changes, message: 'تم مسح جميع السجلات من قاعدة البيانات.' });
  } else {
    const info = db.prepare('DELETE FROM measurements WHERE is_synthetic = 1').run();
    res.json({ deleted: info.changes, message: `تم حذف ${info.changes} سجل تجريبي مع الإبقاء على القياسات الحقيقية والمستوردة.` });
  }
});

apiRouter.post('/program/reset', (_req, res) => {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM measurements').run();
    db.prepare('DELETE FROM cleaning_logs').run();
    db.prepare('DELETE FROM alerts').run();
    db.prepare('DELETE FROM incidents').run();
    db.prepare('DELETE FROM devices').run();
    db.prepare('DELETE FROM networks').run();
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  updateSettings({ monitoring_active: 0 });
  res.json({
    ok: true,
    message: 'تم مسح جميع البيانات المدخلة في البرنامج بالكامل (القياسات، الشبكات، الأجهزة، التنبيهات، والسجلات) بنجاح.',
  });
});

apiRouter.get('/clean/inspect', (_req, res) => {
  res.json(inspectDataQuality());
});

apiRouter.post('/clean/execute', (req, res) => {
  const op = req.body?.operation as CleaningOperation;
  const allowed: CleaningOperation[] = [
    'impute_missing',
    'remove_duplicates',
    'handle_outliers',
    'normalize_types',
    'correct_invalid',
    'validate_dataset',
    'mark_cleaned',
    'clean_all',
  ];
  if (!allowed.includes(op)) {
    res.status(400).json({ error: 'عملية تنظيف غير صالحة.' });
    return;
  }
  const result = executeDataCleaning(op);
  runIsolationForest();
  runTimeSeriesForecast();
  res.json(result);
});

apiRouter.get('/eda', (_req, res) => {
  res.json(computeEDA());
});

apiRouter.get('/ml/anomalies', (_req, res) => {
  const settings = getSettings();
  const rows = getCleanedMeasurements();
  const sufficientData = rows.length >= 10;
  const anomalies = sufficientData ? rows.filter((r) => r.is_anomaly === 1) : [];
  const scores = rows.map((r) => r.anomaly_score);
  const avgScore = scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(3)) : 0;
  const maxScore = scores.length ? Number(Math.max(...scores).toFixed(3)) : 0;

  res.json({
    sufficientData,
    insufficientMessage: sufficientData
      ? undefined
      : 'لا توجد بيانات نظيفة كافية لبناء نموذج Isolation Forest موثوق (يتطلب 10 قياسات نظيفة على الأقل).',
    total: rows.length,
    normalCount: rows.length - anomalies.length,
    anomalyCount: anomalies.length,
    anomalyPercentage: rows.length ? Number(((anomalies.length / rows.length) * 100).toFixed(1)) : 0,
    avgScore,
    maxScore,
    contaminationUsed: settings.if_contamination,
    nTreesUsed: settings.if_trees,
    points: rows,
    anomalies,
  });
});

apiRouter.post('/ml/isolation-forest', (req, res) => {
  const contamination = req.body?.contamination !== undefined ? Number(req.body.contamination) : undefined;
  const nTrees = req.body?.nTrees !== undefined ? Number(req.body.nTrees) : undefined;
  if (contamination !== undefined && Number.isFinite(contamination)) {
    updateSettings({ if_contamination: contamination });
  }
  if (nTrees !== undefined && Number.isFinite(nTrees)) {
    updateSettings({ if_trees: nTrees });
  }
  const report = runIsolationForest(contamination, nTrees);
  res.json(report);
});

apiRouter.get('/ml/forecast', (req, res) => {
  const horizon = req.query.horizon ? Number(req.query.horizon) : undefined;
  res.json(runTimeSeriesForecast(horizon));
});

apiRouter.post('/ml/forecast', (req, res) => {
  const horizon = req.body?.horizonHours !== undefined ? Number(req.body.horizonHours) : undefined;
  if (horizon !== undefined && Number.isFinite(horizon)) {
    updateSettings({ forecast_horizon_hours: horizon });
  }
  res.json(runTimeSeriesForecast(horizon));
});

apiRouter.get('/ml/evaluation', (_req, res) => {
  res.json(runTimeSeriesForecast().evaluation);
});

apiRouter.get('/insights', (_req, res) => {
  res.json(computeInsights());
});

apiRouter.post('/reanalyze', async (_req, res) => {
  runIsolationForest();
  const forecast = runTimeSeriesForecast();
  const insights = computeInsights();
  const internetAvailable = await getInternetStatus(true);
  const dashboard = buildDashboardPayload(internetAvailable);
  res.json({
    dashboard,
    forecast,
    insights,
    message: 'تمت إعادة تشغيل نماذج التحليل واكتشاف الشذوذ والتنبؤ بنجاح.',
  });
});

apiRouter.get('/settings', (_req, res) => {
  res.json(getSettings());
});

apiRouter.put('/settings', (req, res) => {
  const updated = updateSettings(req.body ?? {});
  res.json(updated);
});

apiRouter.post('/monitoring/toggle', (req, res) => {
  const active = req.body?.active ? 1 : 0;
  const updated = updateSettings({ monitoring_active: active });
  res.json({ monitoring_active: updated.monitoring_active });
});

apiRouter.get('/backup', (_req, res) => {
  const measurements = getAllMeasurements();
  const settings = getSettings();
  const cleaningLogs = db.prepare('SELECT * FROM cleaning_logs ORDER BY id ASC').all();
  res.json({
    exportedAt: new Date().toISOString(),
    version: '1.0',
    settings,
    measurements,
    cleaningLogs,
  });
});

apiRouter.post('/restore', (req, res) => {
  try {
    const payload = req.body;
    if (!payload || !Array.isArray(payload.measurements)) {
      res.status(400).json({ error: 'ملف النسخة الاحتياطية غير صالح.' });
      return;
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('DELETE FROM measurements').run();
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
        const jVal =
          m.jitter !== null && m.jitter !== undefined && Number.isFinite(Number(m.jitter))
            ? Number(m.jitter)
            : pVal !== null && lVal !== null
              ? Number(Math.max(0, lVal - pVal).toFixed(2))
              : null;
        stmt.run(
          String(m.timestamp ?? new Date().toISOString()),
          m.download_speed !== null && Number.isFinite(Number(m.download_speed)) ? Number(m.download_speed) : null,
          m.upload_speed !== null && Number.isFinite(Number(m.upload_speed)) ? Number(m.upload_speed) : null,
          pVal,
          lVal,
          jVal,
          m.packet_loss !== null && Number.isFinite(Number(m.packet_loss)) ? Number(m.packet_loss) : 0,
          String(m.network_status ?? 'جيدة'),
          String(m.source_type ?? 'restored_backup'),
          Number(m.is_synthetic ?? 0),
          Number(m.is_anomaly ?? 0),
          Number(m.anomaly_score ?? 0),
          Number(m.congestion_probability ?? 0),
          String(m.prediction ?? 'منخفض'),
          Number(m.is_cleaned ?? 1),
          String(m.created_at ?? new Date().toISOString())
        );
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    if (payload.settings && typeof payload.settings === 'object') {
      updateSettings(payload.settings);
    }

    runIsolationForest();
    runTimeSeriesForecast();

    res.json({
      restored: payload.measurements.length,
      message: `تمت استعادة ${payload.measurements.length} سجل بنجاح.`,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'فشلت استعادة النسخة الاحتياطية.',
    });
  }
});

// ============================================================
// Manual Single-Row Correction (Data Correction Child Window)
// ============================================================
apiRouter.patch('/measurements/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'معرف السجل غير صالح.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM measurements WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'السجل غير موجود.' });
    return;
  }
  const settings = getSettings();
  const dl = req.body?.download_speed !== undefined ? Number(req.body.download_speed) : (existing.download_speed as number | null);
  const ul = req.body?.upload_speed !== undefined ? Number(req.body.upload_speed) : (existing.upload_speed as number | null);
  const ping = req.body?.ping !== undefined ? Number(req.body.ping) : (existing.ping as number | null);
  const lat = req.body?.latency !== undefined ? Number(req.body.latency) : (existing.latency as number | null);
  const jitter =
    req.body?.jitter !== undefined
      ? Number(req.body.jitter)
      : (existing.jitter as number | null) ?? (lat !== null && ping !== null ? Number(Math.max(0, lat - ping).toFixed(2)) : 0);
  const pl = req.body?.packet_loss !== undefined ? Number(req.body.packet_loss) : (existing.packet_loss as number | null);

  const status = computeNetworkStatus(dl, ping, pl, settings);
  const isCleanRow =
    dl !== null &&
    Number.isFinite(dl) &&
    dl > 0 &&
    ul !== null &&
    Number.isFinite(ul) &&
    ul > 0 &&
    ping !== null &&
    Number.isFinite(ping) &&
    ping > 0 &&
    lat !== null &&
    Number.isFinite(lat) &&
    lat >= ping &&
    jitter !== null &&
    Number.isFinite(jitter) &&
    jitter >= 0 &&
    pl !== null &&
    Number.isFinite(pl) &&
    pl >= 0 &&
    pl <= 100
      ? 1
      : 0;

  db.prepare(`
    UPDATE measurements
    SET download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?, network_status = ?, is_cleaned = ?
    WHERE id = ?
  `).run(dl, ul, ping, lat, jitter, pl, status, isCleanRow, id);

  const updated = db.prepare('SELECT * FROM measurements WHERE id = ?').get(id);
  res.json({ measurement: updated });
});

// ============================================================
// Multi-Network & Auto-Connect Full Scan + SLA Management
// ============================================================
async function runFullScanForNetwork(networkId: number, targetUrl: string) {
  const settings = getSettings();
  const probe = await measureRealNetwork(targetUrl || undefined);
  cachedInternetState = { online: probe.online, checkedAt: Date.now() };

  let congestionProb = 0;
  let riskLevel: 'منخفض' | 'متوسط' | 'مرتفع' | 'حرج' = 'منخفض';
  let measurement = null;

  if (probe.online) {
    const all = getAllMeasurements();
    const dlNums = all.map((r) => r.download_speed).filter((v): v is number => v !== null);
    const pingNums = all.map((r) => r.ping).filter((v): v is number => v !== null);
    const baseDl = dlNums.length ? dlNums.reduce((a, b) => a + b, 0) / dlNums.length : 25;
    const basePing = pingNums.length ? pingNums.reduce((a, b) => a + b, 0) / pingNums.length : 40;

    congestionProb = computeRecordCongestionScore(
      {
        download_speed: probe.download_speed,
        ping: probe.ping,
        latency: probe.latency,
        jitter: probe.jitter,
        packet_loss: probe.packet_loss,
      } as Parameters<typeof computeRecordCongestionScore>[0],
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
      source_type: 'live_probe',
      is_synthetic: 0,
      congestion_probability: congestionProb,
      prediction: riskLevel,
      is_cleaned: 1,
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
    measurement,
  };
}

apiRouter.get('/networks', (_req, res) => {
  const networks = db.prepare('SELECT * FROM networks ORDER BY is_active DESC, id DESC').all();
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
    const compliancePct = rows.length ? Number(((compliant / rows.length) * 100).toFixed(1)) : 100;
    return {
      ...n,
      url: String(n.url || n.location || ''),
      compliancePct,
      violations: Math.max(0, rows.length - compliant),
      totalEvaluated: rows.length,
    };
  });
  res.json({ networks: slaSummary });
});

apiRouter.post('/networks', async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const isp = String(req.body?.isp ?? '').trim() || 'شبكة عامة';

  if (!name) {
    res.status(400).json({ error: 'اسم الشبكة مطلوب للاتصال والفحص.' });
    return;
  }

  // If the network name itself is a valid public hostname/domain, resolve safely; otherwise probe active internet connection directly
  let targetUrl = '';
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
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  let newId = 0;
  try {
    db.prepare('UPDATE networks SET is_active = 0').run();
    const info = db
      .prepare(
        'INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)'
      )
      .run(name, '', targetUrl, isp, minDl, minUl, maxPing, maxPl, nowIso);
    newId = Number(info.lastInsertRowid);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  // Auto-connect by name, activate monitoring, and run full speed + forecast scan immediately
  updateSettings({ monitoring_active: 1 });
  const scan = await runFullScanForNetwork(newId, targetUrl);
  const savedNet = db.prepare('SELECT * FROM networks WHERE id = ?').get(newId);

  res.json({ id: newId, network: savedNet, scan });
});

apiRouter.post('/networks/discover', async (_req, res) => {
  const internetAvailable = await getInternetStatus(true);
  const savedNetworks = db.prepare('SELECT * FROM networks ORDER BY is_active DESC, id DESC').all() as {
    id: number;
    name: string;
    isp: string;
    is_active: number;
  }[];
  const savedByName = new Map(savedNetworks.map((n) => [n.name.trim().toLowerCase(), n]));
  const available: {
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
  }[] = [];

  // Read OS hostname & DNS search/domain from /etc/resolv.conf
  const osHost = os.hostname();
  let dnsDomain = '';
  let dnsServers: string[] = [];
  try {
    const resolvRaw = fs.readFileSync('/etc/resolv.conf', 'utf8');
    for (const line of resolvRaw.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('search ') || trimmed.startsWith('domain ')) {
        const domainParts = trimmed.split(/\s+/).slice(1).filter(Boolean);
        if (domainParts.length > 0 && !dnsDomain) dnsDomain = domainParts[0];
      } else if (trimmed.startsWith('nameserver ')) {
        const ns = trimmed.split(/\s+/)[1];
        if (ns && ns !== '127.0.0.1' && ns !== '127.0.0.53') dnsServers.push(ns);
      }
    }
  } catch {
    // /etc/resolv.conf unavailable
  }

  // Read live interface RX/TX counters from /proc/net/dev when available
  const ifaceTraffic = new Map<string, string>();
  try {
    const devRaw = fs.readFileSync('/proc/net/dev', 'utf8');
    for (const line of devRaw.split('\n').slice(2)) {
      const parts = line.split(':');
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
    // /proc/net/dev unavailable
  }

  // 1) Real Wi-Fi SSIDs via OS wireless tools when running on Wi-Fi hardware
  const activeSsid = await safeExec('iwgetid', ['-r']);
  const nmcliOutput = await safeExec('nmcli', ['-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'dev', 'wifi', 'list'], 1500);
  if (nmcliOutput) {
    for (const line of nmcliOutput.split('\n')) {
      const parts = line.split(':');
      if (parts.length >= 2) {
        const inUse = parts[0].trim() === '*';
        const ssid = parts[1].trim();
        const signal = parts[2]?.trim() || '';
        const security = parts[3]?.trim() || 'Wi-Fi';
        if (!ssid || available.some((a) => a.name.toLowerCase() === ssid.toLowerCase())) continue;
        const match = savedByName.get(ssid.toLowerCase());
        available.push({
          key: `wifi-${ssid}`,
          savedId: match?.id ?? null,
          name: ssid,
          interfaceName: 'Wi-Fi',
          ipAddress: inUse ? 'Connected SSID' : 'Nearby SSID',
          cidr: security || 'WPA2/3',
          mac: '—',
          connectionType: 'Wi-Fi (SSID حقيقي)',
          isp: security ? `أمان: ${security}` : 'شبكة لاسلكية قريبة',
          reachable: true,
          isActive: match ? match.is_active === 1 : inUse,
          trafficInfo: signal ? `إشارة ${signal}%` : undefined,
        });
      }
    }
  } else if (activeSsid) {
    const match = savedByName.get(activeSsid.toLowerCase());
    available.push({
      key: `wifi-${activeSsid}`,
      savedId: match?.id ?? null,
      name: activeSsid,
      interfaceName: 'Wi-Fi',
      ipAddress: 'Connected SSID',
      cidr: 'Wi-Fi',
      mac: '—',
      connectionType: 'Wi-Fi (SSID حقيقي)',
      isp: 'شبكة Wi-Fi متصلة',
      reachable: true,
      isActive: match ? match.is_active === 1 : true,
    });
  }

  // 2) Default Gateway via `ip route show default` with real reverse DNS name
  const defaultRouteOut = await safeExec('ip', ['route', 'show', 'default']);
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
        mac: '—',
        connectionType: 'Default Gateway',
        isp: dnsDomain || gwDev,
        reachable: true,
        isActive: match ? match.is_active === 1 : false,
        trafficInfo: ifaceTraffic.get(gwDev),
      });
    }
  }

  // 3) Local OS active network interfaces using real interface / reverse DNS / domain name
  const ifaces = os.networkInterfaces();
  const seenIfaces = new Set<string>();
  for (const [ifaceName, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal && addr.address !== '169.254.169.254') {
        if (seenIfaces.has(ifaceName)) continue;
        seenIfaces.add(ifaceName);
        const revHost = await safeReverseDns(addr.address);
        const realIfaceName =
          revHost ||
          (activeSsid && /wl|wifi|wlan/i.test(ifaceName) ? activeSsid : null) ||
          (dnsDomain ? `${ifaceName}.${dnsDomain}` : `${ifaceName} (${osHost})`);
        const isWifi = /wl|wifi|wlan|wi-fi|air/i.test(ifaceName);
        const match = savedByName.get(realIfaceName.toLowerCase());
        available.push({
          key: `iface-${ifaceName}-${addr.address}`,
          savedId: match?.id ?? null,
          name: realIfaceName,
          interfaceName: ifaceName,
          ipAddress: addr.address,
          cidr: addr.cidr || `${addr.address}/24`,
          mac: addr.mac && addr.mac !== '00:00:00:00:00:00' ? addr.mac.toUpperCase() : '—',
          connectionType: isWifi ? 'Wi-Fi Interface' : `Ethernet (${ifaceName})`,
          isp: dnsDomain || osHost,
          reachable: true,
          isActive: match ? match.is_active === 1 : false,
          trafficInfo: ifaceTraffic.get(ifaceName),
        });
      }
    }
  }

  // 4) Nearby LAN / ARP neighbors with real reverse DNS hostnames
  try {
    const arpRaw = fs.readFileSync('/proc/net/arp', 'utf8');
    for (const line of arpRaw.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length >= 6) {
        const ip = cols[0];
        const mac = cols[3];
        const dev = cols[5];
        if (!ip || ip === '169.254.169.254' || mac === '00:00:00:00:00:00') continue;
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
            connectionType: 'LAN Neighbor',
            isp: dev,
            reachable: true,
            isActive: match ? match.is_active === 1 : false,
          });
        }
      }
    }
  } catch {
    // /proc/net/arp unavailable
  }

  // 5) Real upstream DNS / Anycast networks resolved via actual PTR hostname
  const upstreamIps = Array.from(new Set([...dnsServers.slice(0, 2), '1.1.1.1', '8.8.8.8', '9.9.9.9']));
  const gwResults = await Promise.all(
    upstreamIps.map(async (ip) => ({
      ip,
      probe: await tcpProbe(ip, 443, 900),
      ptr: await safeReverseDns(ip, 700),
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
      cidr: 'Anycast Uplink',
      mac: '—',
      connectionType: 'Upstream DNS Network',
      isp: ptr || ip,
      reachable: true,
      isActive: match ? match.is_active === 1 : false,
      latencyMs: probe.ms,
      trafficInfo: probe.ms !== null ? `Ping ${probe.ms} ms` : undefined,
    });
  }

  // 6) Saved network profiles from SQLite
  for (const saved of savedNetworks) {
    const alreadyListed = available.some(
      (a) => a.savedId === saved.id || a.name.toLowerCase() === saved.name.trim().toLowerCase()
    );
    if (!alreadyListed) {
      available.push({
        key: `saved-${saved.id}`,
        savedId: saved.id,
        name: saved.name,
        interfaceName: 'Saved Profile',
        ipAddress: internetAvailable ? 'Online' : 'Offline',
        cidr: 'Auto',
        mac: '—',
        connectionType: 'شبكة محفوظة',
        isp: saved.isp || saved.name,
        reachable: internetAvailable,
        isActive: saved.is_active === 1,
      });
    }
  }

  res.json({ internetAvailable, available });
});

apiRouter.post('/networks/connect-scan', async (req, res) => {
  const requestedId = req.body?.id ? Number(req.body.id) : null;
  const name = String(req.body?.name ?? '').trim();
  const isp = String(req.body?.isp ?? '').trim() || 'شبكة عامة';

  if (!requestedId && !name) {
    res.status(400).json({ error: 'اسم الشبكة مطلوب للاتصال والفحص.' });
    return;
  }

  let targetId = requestedId;
  let resolvedName = name;

  if (targetId) {
    const existing = db.prepare('SELECT id, name FROM networks WHERE id = ?').get(targetId) as
      | { id: number; name: string }
      | undefined;
    if (!existing) {
      targetId = null;
    } else {
      resolvedName = existing.name;
    }
  }

  if (!targetId && resolvedName) {
    const byName = db.prepare('SELECT id, name FROM networks WHERE LOWER(name) = LOWER(?)').get(resolvedName) as
      | { id: number; name: string }
      | undefined;
    if (byName) {
      targetId = byName.id;
      resolvedName = byName.name;
    }
  }

  let targetUrl = '';
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(resolvedName)) {
    const check = await validateSafePublicUrl(resolvedName);
    if (check.ok && check.normalizedUrl) {
      targetUrl = check.normalizedUrl;
    }
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE networks SET is_active = 0').run();
    if (targetId) {
      db.prepare('UPDATE networks SET is_active = 1 WHERE id = ?').run(targetId);
    } else {
      const info = db
        .prepare(
          'INSERT INTO networks (name, location, url, isp, sla_min_download, sla_min_upload, sla_max_ping, sla_max_packet_loss, is_active, created_at) VALUES (?, ?, ?, ?, 15, 4, 60, 2.5, 1, ?)'
        )
        .run(resolvedName, '', targetUrl, isp, new Date().toISOString());
      targetId = Number(info.lastInsertRowid);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  updateSettings({ monitoring_active: 1 });
  const scan = await runFullScanForNetwork(targetId, targetUrl);
  const savedNet = db.prepare('SELECT * FROM networks WHERE id = ?').get(targetId);
  res.json({ id: targetId, network: savedNet, scan });
});

apiRouter.post('/networks/:id/activate', async (req, res) => {
  const id = Number(req.params.id);
  const netRow = db.prepare('SELECT * FROM networks WHERE id = ?').get(id) as
    | { id: number; name?: string; url?: string }
    | undefined;
  if (!netRow) {
    res.status(404).json({ error: 'الشبكة غير موجودة.' });
    return;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE networks SET is_active = 0').run();
    db.prepare('UPDATE networks SET is_active = 1 WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  updateSettings({ monitoring_active: 1 });
  let targetUrl = '';
  const netName = String(netRow.name || '').trim();
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(netName)) {
    const check = await validateSafePublicUrl(netName);
    if (check.ok && check.normalizedUrl) {
      targetUrl = check.normalizedUrl;
    }
  }
  const scan = await runFullScanForNetwork(id, targetUrl);
  res.json({ ok: true, scan });
});

apiRouter.post('/networks/:id/toggle', async (req, res) => {
  const id = Number(req.params.id);
  const netRow = db.prepare('SELECT * FROM networks WHERE id = ?').get(id) as
    | { id: number; name?: string; is_active: number }
    | undefined;
  if (!netRow) {
    res.status(404).json({ error: 'الشبكة غير موجودة.' });
    return;
  }

  const nextActive =
    typeof req.body?.active === 'boolean' ? (req.body.active ? 1 : 0) : netRow.is_active === 1 ? 0 : 1;

  db.exec('BEGIN IMMEDIATE');
  try {
    if (nextActive === 1) {
      db.prepare('UPDATE networks SET is_active = 0').run();
      db.prepare('UPDATE networks SET is_active = 1 WHERE id = ?').run(id);
    } else {
      db.prepare('UPDATE networks SET is_active = 0 WHERE id = ?').run(id);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  updateSettings({ monitoring_active: nextActive });
  if (nextActive === 0) {
    res.json({ ok: true, is_active: 0, monitoring_active: 0, scan: null });
    return;
  }

  let targetUrl = '';
  const netName = String(netRow.name || '').trim();
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(netName)) {
    const check = await validateSafePublicUrl(netName);
    if (check.ok && check.normalizedUrl) {
      targetUrl = check.normalizedUrl;
    }
  }
  const scan = await runFullScanForNetwork(id, targetUrl);
  res.json({ ok: true, is_active: 1, monitoring_active: 1, scan });
});

apiRouter.delete('/networks/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'معرف الشبكة غير صالح.' });
    return;
  }
  const existing = db.prepare('SELECT id, name, is_active FROM networks WHERE id = ?').get(id) as
    | { id: number; name: string; is_active: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'الشبكة غير موجودة.' });
    return;
  }
  db.prepare('DELETE FROM networks WHERE id = ?').run(id);
  if (existing.is_active === 1) {
    const remainingActive = db.prepare('SELECT id FROM networks WHERE is_active = 1 LIMIT 1').get();
    if (!remainingActive) {
      updateSettings({ monitoring_active: 0 });
    }
  }
  res.json({ ok: true, id, message: `تم حذف الشبكة (${existing.name}) بنجاح.` });
});

// ============================================================
// Devices, Auto-Discovery & Deep Diagnostics (Weaknesses, Faults, Solutions)
// ============================================================
function tcpProbe(host: string, port: number, timeoutMs = 1500): Promise<{ ok: boolean; ms: number | null }> {
  return new Promise((resolve) => {
    const start = performance.now();
    const sock = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve({ ok, ms: ok ? Number((performance.now() - start).toFixed(1)) : null });
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => finish(true));
    sock.on('timeout', () => finish(false));
    sock.on('error', () => finish(false));
    sock.connect(port, host);
  });
}

function isBlockedMetadataHost(host: string): boolean {
  const clean = host.trim().toLowerCase();
  return clean === '169.254.169.254' || clean.startsWith('169.254.') || clean === 'metadata.google.internal';
}

function parseJsonArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map(String);
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function formatDeviceRow(row: Record<string, unknown>) {
  return {
    ...row,
    open_ports: parseJsonArray(row.open_ports).map(Number).filter(Number.isFinite),
    weaknesses: parseJsonArray(row.weaknesses),
    faults: parseJsonArray(row.faults),
    solutions: parseJsonArray(row.solutions),
    source_mode: String(row.source_mode ?? 'manual'),
  };
}

async function diagnoseDeviceTarget(
  host: string,
  primaryPort: number,
  deviceType: string
): Promise<{
  status: 'online' | 'degraded' | 'offline';
  latencyMs: number | null;
  openPorts: number[];
  weaknesses: string[];
  faults: string[];
  solutions: string[];
}> {
  const auditPorts = Array.from(new Set([primaryPort, 443, 80, 22, 53, 8080, 21, 23, 3389]));
  const probes = await Promise.all(
    auditPorts.map(async (p) => ({ port: p, ...(await tcpProbe(host, p, 1400)) }))
  );

  const openProbes = probes.filter((p) => p.ok);
  const openPorts = openProbes.map((p) => p.port);
  const primaryRes = probes.find((p) => p.port === primaryPort);
  const bestLatency =
    primaryRes?.ms ??
    (openProbes.length > 0 ? Math.min(...openProbes.map((p) => p.ms ?? 999)) : null);

  let status: 'online' | 'degraded' | 'offline' = 'offline';
  if (openProbes.length > 0) {
    status = bestLatency !== null && bestLatency > 120 ? 'degraded' : 'online';
  }

  const weaknesses: string[] = [];
  const faults: string[] = [];
  const solutions: string[] = [];

  if (status === 'offline') {
    faults.push(`تعذر الوصول إلى الجهاز (${host}) على المنفذ الأساسي ${primaryPort} وجميع المنافذ الشائعة.`);
    weaknesses.push('انقطاع الاتصال الشبكي أو حظر كامل لحزم الفحص على الشبكة.');
    solutions.push('تحقق من توصيل كابل الشبكة (RJ45) أو طاقة الجهاز، وتأكد من صلاحية عنوان IP وقواعد الجدار الناري.');
  } else {
    if (!primaryRes?.ok) {
      faults.push(`المنفذ المستهدف ${primaryPort} لا يستجيب رغم اتصال الجهاز على منافذ أخرى (${openPorts.join(', ')}).`);
      solutions.push(`أعد تشغيل الخدمة المرتبطة بالمنفذ ${primaryPort} أو حدّث المنفذ الصحيح في إعدادات الجهاز.`);
    }
    if (bestLatency !== null && bestLatency > 120) {
      faults.push(`ارتفاع زمن الاستجابة الفعلي إلى ${bestLatency} ms مما يسبب بطئاً وتأخراً للمستخدمين.`);
      weaknesses.push('تكدس حركة المرور أو ضعف جودة المسار / الكابل الموصول بالجهاز.');
      solutions.push('فحص جودة الكابل أو التحقق من استهلاك النطاق الترددي وتفعيل أولوية QoS.');
    }
    if (openPorts.includes(23)) {
      weaknesses.push('منفذ Telnet (23) مفتوح بدون تشفير، مما يعرض بيانات الدخول للاعتراض.');
      solutions.push('أوقف خدمة Telnet فوراً واستبدلها ببروتوكول SSH (المنفذ 22) المشفر.');
    }
    if (openPorts.includes(21)) {
      weaknesses.push('منفذ FTP (21) غير المشفر مفتوح لنقل الملفات.');
      solutions.push('استبدل FTP ببروتوكول SFTP أو FTPS المشفر وقيد الوصول الجداري.');
    }
    if (openPorts.includes(3389)) {
      weaknesses.push('منفذ سطح المكتب البعيد RDP (3389) مكشوف وقد يتعرض لمحاولات التخمين.');
      solutions.push('قيد منفذ 3389 عبر VPN فقط وفعّل التحقق الثنائي وقائمة السماح بالـ IP.');
    }
    if (openPorts.includes(80) && !openPorts.includes(443)) {
      weaknesses.push('المنفذ غير المشفر HTTP (80) مفتوح دون تفعيل التشفير HTTPS (443).');
      solutions.push('فعّل شهادة TLS/SSL على المنفذ 443 وأعد توجيه جميع الطلبات إليه.');
    }
    if (openPorts.includes(8080)) {
      weaknesses.push('منفذ الإدارة البديل (8080) متاح للوصول المباشر.');
      solutions.push('أغلق المنفذ 8080 أو قيده لعناوين الإدارة المصرح بها فقط.');
    }
  }

  if (weaknesses.length === 0 && status === 'online') {
    weaknesses.push('لم تُرصد ثغرات منافذ شائعة خطرة في الفحص الحالي.');
  }
  if (faults.length === 0 && status === 'online') {
    faults.push(`الاتصال سليم ومستقر على ${deviceType} بزمن استجابة ${bestLatency ?? 0} ms.`);
  }
  if (solutions.length === 0 && status === 'online') {
    solutions.push('استمر في المراقبة الدورية وتحديث البرنامج الثابت (Firmware) بانتظام.');
  }

  return { status, latencyMs: bestLatency, openPorts, weaknesses, faults, solutions };
}

apiRouter.get('/devices', (_req, res) => {
  const devices = db.prepare('SELECT * FROM devices ORDER BY id DESC').all() as Record<string, unknown>[];
  res.json({ devices: devices.map(formatDeviceRow) });
});

apiRouter.post('/devices/discover', async (_req, res) => {
  const ifaces = os.networkInterfaces();
  const discovered: { name: string; ip: string; mac: string; type: string; port: number }[] = [];

  for (const [ifaceName, addrs] of Object.entries(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal && !isBlockedMetadataHost(addr.address)) {
        const isCable = /eth|en|lan|cable|eno|enp/i.test(ifaceName);
        discovered.push({
          name: isCable ? `كابل شبكة (${ifaceName})` : `واجهة شبكة (${ifaceName})`,
          ip: addr.address,
          mac: addr.mac && addr.mac !== '00:00:00:00:00:00' ? addr.mac.toUpperCase() : '02:00:00:00:00:01',
          type: isCable ? 'Switch' : 'Router',
          port: 3000,
        });
      }
    }
  }

  // Always include local loopback server & public gateway probes if missing
  discovered.push(
    { name: 'Localhost App Gateway', ip: '127.0.0.1', mac: '00:1A:2B:3C:4D:01', type: 'Server', port: 3000 },
    { name: 'Cloudflare Edge DNS', ip: '1.1.1.1', mac: '00:1A:2B:3C:4D:02', type: 'Gateway', port: 443 },
    { name: 'Google Public DNS', ip: '8.8.8.8', mac: '00:1A:2B:3C:4D:03', type: 'Gateway', port: 443 }
  );

  const newlyAdded: Record<string, unknown>[] = [];
  const existingRows = db.prepare('SELECT id, ip_address FROM devices').all() as { id: number; ip_address: string }[];
  const existingIps = new Set(existingRows.map((d) => d.ip_address));

  for (const item of discovered) {
    const diag = await diagnoseDeviceTarget(item.ip, item.port, item.type);
    const now = new Date().toISOString();
    if (!existingIps.has(item.ip)) {
      const info = db
        .prepare(
          'INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, open_ports, weaknesses, faults, solutions, source_mode, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          item.name,
          item.type,
          item.ip,
          item.mac,
          `${item.ip}:${item.port}`,
          'الكشف التلقائي للشبكة',
          diag.status,
          diag.latencyMs,
          JSON.stringify(diag.openPorts),
          JSON.stringify(diag.weaknesses),
          JSON.stringify(diag.faults),
          JSON.stringify(diag.solutions),
          'auto_cable',
          now
        );
      const row = db.prepare('SELECT * FROM devices WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<string, unknown>;
      newlyAdded.push(formatDeviceRow(row));
      existingIps.add(item.ip);
    } else {
      const match = existingRows.find((r) => r.ip_address === item.ip);
      if (match) {
        db.prepare(
          'UPDATE devices SET status = ?, latency_ms = ?, open_ports = ?, weaknesses = ?, faults = ?, solutions = ?, last_checked = ? WHERE id = ?'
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

  const allDevices = (db.prepare('SELECT * FROM devices ORDER BY id DESC').all() as Record<string, unknown>[]).map(formatDeviceRow);
  res.json({ addedCount: newlyAdded.length, devices: allDevices });
});

function parseHostAndPort(rawTarget: string, fallbackHost: string, defaultPort = 443): { host: string; port: number; formattedTarget: string } {
  const cleanTarget = rawTarget.trim();
  let host = fallbackHost;
  let port = defaultPort;

  if (cleanTarget) {
    if (cleanTarget.startsWith('[')) {
      const closing = cleanTarget.indexOf(']');
      if (closing > 1) {
        host = cleanTarget.slice(1, closing);
        const rest = cleanTarget.slice(closing + 1);
        if (rest.startsWith(':')) {
          const parsedPort = Number(rest.slice(1));
          if (Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535) {
            port = parsedPort;
          }
        }
      }
    } else if (net.isIPv6(cleanTarget)) {
      host = cleanTarget;
    } else {
      const lastColon = cleanTarget.lastIndexOf(':');
      if (lastColon > 0 && cleanTarget.indexOf(':') === lastColon) {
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

  const formattedTarget = net.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
  return { host, port, formattedTarget };
}

apiRouter.post('/devices', async (req, res) => {
  const rawName = String(req.body?.name ?? '').trim();
  const rawIp = String(req.body?.ip_address ?? '').trim();
  const deviceType = String(req.body?.device_type ?? 'Router');
  const sourceMode = String(req.body?.source_mode ?? 'manual');
  const mac = String(req.body?.mac_address ?? '00:1B:44:11:3A:B7').trim();
  const networkName = String(req.body?.network_name ?? 'الشبكة العامة الرئيسية');

  let resolvedIp = rawIp;
  let finalName = rawName;

  if (!rawName && !rawIp) {
    res.status(400).json({ error: 'أدخل اسم الجهاز أو عنوان IP أو وصل كابل الشبكة للكشف التلقائي.' });
    return;
  }

  // If user entered only Device Name / Hostname, try resolving it via DNS (IPv4 preferred)
  if (!resolvedIp && rawName) {
    if (isBlockedMetadataHost(rawName)) {
      res.status(400).json({ error: 'عنوان غير مسموح.' });
      return;
    }
    if (net.isIP(rawName)) {
      resolvedIp = rawName;
    } else if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(rawName)) {
      try {
        const resDns4 = await dns.lookup(rawName, { family: 4 }).catch(() => dns.lookup(rawName));
        resolvedIp = resDns4.address;
      } catch {
        res.status(400).json({ error: `تعذر العثور على عنوان IP للاسم (${rawName}).` });
        return;
      }
    } else {
      // Local friendly device name -> resolve localhost or local active interface IP
      const ifaces = os.networkInterfaces();
      let localIp = '127.0.0.1';
      for (const addrs of Object.values(ifaces)) {
        const v4 = addrs?.find((a) => a.family === 'IPv4' && !a.internal);
        if (v4) {
          localIp = v4.address;
          break;
        }
      }
      resolvedIp = localIp;
    }
  }

  if (!finalName && resolvedIp) {
    finalName = `جهاز شبكة (${resolvedIp})`;
  }

  const rawTarget = String(req.body?.host_target ?? '').trim();
  const { host: checkHost, port, formattedTarget } = parseHostAndPort(rawTarget, resolvedIp, 443);

  if (!checkHost || isBlockedMetadataHost(resolvedIp) || isBlockedMetadataHost(checkHost)) {
    res.status(400).json({ error: 'بيانات الجهاز أو عنوان IP غير صالح.' });
    return;
  }

  // Immediately run deep TCP + vulnerability/fault/solution diagnostic scan
  const diag = await diagnoseDeviceTarget(checkHost, port, deviceType);
  const now = new Date().toISOString();

  const info = db
    .prepare(
      'INSERT INTO devices (name, device_type, ip_address, mac_address, host_target, network_name, status, latency_ms, open_ports, weaknesses, faults, solutions, source_mode, last_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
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

  const inserted = db.prepare('SELECT * FROM devices WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<string, unknown>;
  res.json({ id: Number(info.lastInsertRowid), device: formatDeviceRow(inserted) });
});

apiRouter.post('/devices/:id/check', async (req, res) => {
  const id = Number(req.params.id);
  const dev = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as
    | { id: number; host_target: string; ip_address: string; device_type: string }
    | undefined;
  if (!dev) {
    res.status(404).json({ error: 'الجهاز غير موجود.' });
    return;
  }

  const { host, port } = parseHostAndPort(dev.host_target || '', dev.ip_address, 80);

  if (!host || isBlockedMetadataHost(host)) {
    res.status(400).json({ error: 'الهدف محظور أو غير صالح.' });
    return;
  }

  const diag = await diagnoseDeviceTarget(host, port, dev.device_type || 'Device');
  const now = new Date().toISOString();

  db.prepare(
    'UPDATE devices SET status = ?, latency_ms = ?, open_ports = ?, weaknesses = ?, faults = ?, solutions = ?, last_checked = ? WHERE id = ?'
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

  const updated = db.prepare('SELECT * FROM devices WHERE id = ?').get(id) as Record<string, unknown>;
  res.json({ device: formatDeviceRow(updated) });
});

// ============================================================
// Smart Alerts & Incident Management (Computed from SQLite)
// ============================================================
apiRouter.get('/alerts', (_req, res) => {
  const settings = getSettings();
  const rows = getAllMeasurements(100);
  const computedAlerts: {
    id: number;
    timestamp: string;
    alert_type: string;
    severity: 'info' | 'warning' | 'critical';
    message: string;
    metric_value: string;
    acknowledged: number;
  }[] = [];

  for (const r of rows) {
    if ((r.ping ?? 0) >= settings.ping_critical) {
      computedAlerts.push({
        id: r.id * 10 + 1,
        timestamp: r.timestamp,
        alert_type: 'High Ping Critical',
        severity: 'critical',
        message: `تجاوز زمن الاستجابة Ping الحد الحرج (${settings.ping_critical} ms)`,
        metric_value: `${r.ping} ms`,
        acknowledged: 0,
      });
    } else if ((r.ping ?? 0) >= settings.ping_warning) {
      computedAlerts.push({
        id: r.id * 10 + 2,
        timestamp: r.timestamp,
        alert_type: 'High Ping Warning',
        severity: 'warning',
        message: `ارتفاع زمن الاستجابة عن الحد التحذيري (${settings.ping_warning} ms)`,
        metric_value: `${r.ping} ms`,
        acknowledged: 0,
      });
    }
    if ((r.download_speed ?? 999) < settings.download_min) {
      computedAlerts.push({
        id: r.id * 10 + 3,
        timestamp: r.timestamp,
        alert_type: 'Low Download Speed',
        severity: 'warning',
        message: `انخفاض سرعة التحميل دون الحد الأدنى (${settings.download_min} Mbps)`,
        metric_value: `${r.download_speed} Mbps`,
        acknowledged: 0,
      });
    }
    if ((r.packet_loss ?? 0) > settings.packet_loss_max) {
      computedAlerts.push({
        id: r.id * 10 + 4,
        timestamp: r.timestamp,
        alert_type: 'Packet Loss',
        severity: 'critical',
        message: `فقدان حزم أعلى من الحد المسموح (${settings.packet_loss_max}%)`,
        metric_value: `${r.packet_loss}%`,
        acknowledged: 0,
      });
    }
    if (r.is_anomaly === 1) {
      computedAlerts.push({
        id: r.id * 10 + 5,
        timestamp: r.timestamp,
        alert_type: 'ML Anomaly Detected',
        severity: 'critical',
        message: 'رصد نموذج Isolation Forest سلوكًا شاذًا في قياس الشبكة',
        metric_value: `Score: ${r.anomaly_score.toFixed(3)}`,
        acknowledged: 0,
      });
    }
  }

  const incidents = db.prepare('SELECT * FROM incidents ORDER BY id DESC').all();
  res.json({ alerts: computedAlerts.slice(0, 40), incidents });
});

apiRouter.post('/incidents', (req, res) => {
  const title = String(req.body?.title ?? '').trim();
  const networkName = String(req.body?.network_name ?? 'شبكة الفرع الرئيسي');
  const deviceName = String(req.body?.device_name ?? 'Gateway');
  const severity = String(req.body?.severity ?? 'متوسط');
  const cause = String(req.body?.cause ?? '').trim();
  if (!title) {
    res.status(400).json({ error: 'عنوان الحادثة مطلوب.' });
    return;
  }
  const info = db
    .prepare(
      'INSERT INTO incidents (title, network_name, device_name, severity, cause, status, resolution, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(title, networkName, deviceName, severity, cause, 'مفتوحة', '', new Date().toISOString());
  res.json({ id: Number(info.lastInsertRowid) });
});

apiRouter.patch('/incidents/:id', (req, res) => {
  const id = Number(req.params.id);
  const status = String(req.body?.status ?? 'قيد المعالجة');
  const resolution = String(req.body?.resolution ?? '');
  db.prepare('UPDATE incidents SET status = ?, resolution = ? WHERE id = ?').run(status, resolution, id);
  res.json({ ok: true });
});

