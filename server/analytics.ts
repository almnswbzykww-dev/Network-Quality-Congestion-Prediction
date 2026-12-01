import {
  addCleaningLog,
  classifyRiskLevel,
  computeNetworkStatus,
  db,
  getAllMeasurements,
  getCleanedMeasurements,
  getCleaningLogs,
  getSettings,
} from './db.js';
import type {
  AnomalyReport,
  BacktestPoint,
  ConfusionMatrixCounts,
  DailyBucket,
  DataQualityReport,
  EDAReport,
  FeatureInfo,
  ForecastInterpretation,
  ForecastPoint,
  ForecastReport,
  HourlyBucket,
  InsightsReport,
  MetricStats,
  ModelBenchmarkResult,
  ModelEvaluationReport,
  NetworkMeasurement,
  QualitySnapshot,
} from '../src/types/network.js';

function validNums(arr: (number | null | undefined)[]): number[] {
  return arr.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
}

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function stdDevAndVariance(arr: number[]): { stdDev: number; variance: number } {
  if (arr.length < 2) return { stdDev: 0, variance: 0 };
  const m = mean(arr);
  const variance = arr.reduce((acc, v) => acc + Math.pow(v - m, 2), 0) / arr.length;
  return { variance, stdDev: Math.sqrt(variance) };
}

function formatHourAmPm(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12:00 AM';
  if (h < 12) return `${h}:00 AM`;
  if (h === 12) return '12:00 PM';
  return `${h - 12}:00 PM`;
}

function formatHourShort(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return '12AM';
  if (h < 12) return `${h}AM`;
  if (h === 12) return '12PM';
  return `${h - 12}PM`;
}

function getRowJitter(r: NetworkMeasurement): number {
  if (typeof r.jitter === 'number' && Number.isFinite(r.jitter)) return Math.max(0, r.jitter);
  if (r.latency !== null && r.ping !== null) return Math.max(0, r.latency - r.ping);
  return 0;
}

export function computeRecordCongestionScore(
  m: NetworkMeasurement,
  baselineDl: number,
  baselinePing: number
): number {
  const dl = m.download_speed ?? baselineDl * 0.5;
  const ping = m.ping ?? baselinePing * 1.5;
  const jitter = getRowJitter(m);
  const pl = m.packet_loss ?? 0;

  const dlDeficit = Math.max(0, (baselineDl - dl) / Math.max(1, baselineDl));
  const pingElevation = Math.max(0, (ping - baselinePing * 0.75) / Math.max(10, baselinePing));

  const score =
    dlDeficit * 48 +
    pingElevation * 32 +
    Math.min(20, jitter * 0.6) +
    pl * 8.5;

  return Number(Math.min(99, Math.max(4, score)).toFixed(1));
}

function getBaselineMetrics(rows: NetworkMeasurement[]): { baselineDl: number; baselinePing: number } {
  const dls = validNums(rows.map((r) => r.download_speed)).sort((a, b) => a - b);
  const pings = validNums(rows.map((r) => r.ping)).sort((a, b) => a - b);
  return {
    baselineDl: dls.length ? percentile(dls, 75) : 30,
    baselinePing: pings.length ? percentile(pings, 35) : 35,
  };
}

function pearson(xs: number[], ys: number[]): number {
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

// ============================================================
// 1. Data Quality Inspection & Cleaning (With Before/After Snapshots)
// ============================================================
export function inspectDataQuality(): DataQualityReport {
  const rows = getAllMeasurements();
  const missing = {
    total: 0,
    download_speed: 0,
    upload_speed: 0,
    ping: 0,
    latency: 0,
    jitter: 0,
    packet_loss: 0,
  };

  let cleanedRows = 0;
  let uncleanedRows = 0;
  let invalidTypeCount = 0;
  let impossibleValueCount = 0;
  const seenTimestamps = new Set<string>();
  let duplicateCount = 0;
  const sourceBreakdown: Record<string, number> = {};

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

    if (
      (r.download_speed !== null && r.download_speed <= 0) ||
      (r.upload_speed !== null && r.upload_speed <= 0) ||
      (r.ping !== null && r.ping <= 0) ||
      (r.latency !== null && r.ping !== null && r.latency < r.ping) ||
      (r.jitter !== null && r.jitter < 0) ||
      (r.packet_loss !== null && (r.packet_loss < 0 || r.packet_loss > 100))
    ) {
      impossibleValueCount++;
    }

    const tsKey = `${r.timestamp.slice(0, 19)}|${r.download_speed ?? ''}|${r.upload_speed ?? ''}|${r.ping ?? ''}|${r.latency ?? ''}`;
    if (seenTimestamps.has(tsKey)) {
      duplicateCount++;
    } else {
      seenTimestamps.add(tsKey);
    }
  }

  missing.total =
    missing.download_speed +
    missing.upload_speed +
    missing.ping +
    missing.latency +
    missing.jitter +
    missing.packet_loss;

  // Detect IQR outliers on download_speed and ping
  const dlSorted = validNums(rows.map((r) => r.download_speed)).sort((a, b) => a - b);
  const pingSorted = validNums(rows.map((r) => r.ping)).sort((a, b) => a - b);
  const dlQ1 = percentile(dlSorted, 25);
  const dlQ3 = percentile(dlSorted, 75);
  const dlIqr = Math.max(1, dlQ3 - dlQ1);
  const pingQ1 = percentile(pingSorted, 25);
  const pingQ3 = percentile(pingSorted, 75);
  const pingIqr = Math.max(5, pingQ3 - pingQ1);

  const outlierIds: number[] = [];
  for (const r of rows) {
    const dlOut =
      r.download_speed !== null &&
      (r.download_speed < dlQ1 - 2.0 * dlIqr || r.download_speed > dlQ3 + 2.0 * dlIqr);
    const pingOut =
      r.ping !== null &&
      (r.ping < pingQ1 - 2.0 * pingIqr || r.ping > pingQ3 + 2.5 * pingIqr);
    if (dlOut || pingOut) {
      outlierIds.push(r.id);
    }
  }

  const timestamps = rows
    .map((r) => Date.parse(r.timestamp))
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => a - b);
  const start = timestamps.length ? new Date(timestamps[0]).toISOString() : null;
  const end = timestamps.length ? new Date(timestamps[timestamps.length - 1]).toISOString() : null;
  const durationHours =
    timestamps.length >= 2
      ? Number(((timestamps[timestamps.length - 1] - timestamps[0]) / 3_600_000).toFixed(1))
      : 0;

  const datasetValidated =
    rows.length > 0 &&
    missing.total === 0 &&
    duplicateCount === 0 &&
    invalidTypeCount === 0 &&
    impossibleValueCount === 0 &&
    uncleanedRows === 0;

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
    logs: getCleaningLogs(20),
  };
}

function toSnapshot(q: DataQualityReport): QualitySnapshot {
  return {
    totalRows: q.totalRows,
    cleanedRows: q.cleanedRows,
    missingTotal: q.missingValues.total,
    duplicateCount: q.duplicateCount,
    outlierCount: q.outlierCount,
    invalidCount: q.invalidTypeCount,
    impossibleCount: q.impossibleValueCount,
  };
}

export type CleaningOperation =
  | 'impute_missing'
  | 'remove_duplicates'
  | 'correct_invalid'
  | 'handle_outliers'
  | 'normalize_types'
  | 'mark_cleaned'
  | 'validate_dataset'
  | 'clean_all';

export function executeDataCleaning(operation: CleaningOperation): {
  changes: {
    imputed: number;
    duplicatesRemoved: number;
    invalidCorrected: number;
    outliersHandled: number;
    typesNormalized: number;
    markedCleaned: number;
  };
  before: QualitySnapshot;
  after: QualitySnapshot;
  summaryText: string;
  report: DataQualityReport;
} {
  const settings = getSettings();
  const before = toSnapshot(inspectDataQuality());
  const changes = {
    imputed: 0,
    duplicatesRemoved: 0,
    invalidCorrected: 0,
    outliersHandled: 0,
    typesNormalized: 0,
    markedCleaned: 0,
  };

  let rows = getAllMeasurements();

  // 1. Remove duplicates (keep earliest identical timestamp+metrics record)
  if (operation === 'remove_duplicates' || operation === 'clean_all') {
    const seen = new Set<string>();
    const dupIds: number[] = [];
    for (const r of rows) {
      const key = `${r.timestamp.slice(0, 19)}|${r.download_speed ?? ''}|${r.upload_speed ?? ''}|${r.ping ?? ''}|${r.latency ?? ''}`;
      if (seen.has(key)) {
        dupIds.push(r.id);
      } else {
        seen.add(key);
      }
    }
    if (dupIds.length > 0) {
      const delStmt = db.prepare('DELETE FROM measurements WHERE id = ?');
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const id of dupIds) delStmt.run(id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      changes.duplicatesRemoved = dupIds.length;
      addCleaningLog('إزالة التكرار', dupIds.length, `تم حذف ${dupIds.length} سجل مكرر حسب الطابع الزمني`);
      rows = getAllMeasurements();
    }
  }

  // 2. Correct invalid & impossible values
  if (operation === 'correct_invalid' || operation === 'clean_all') {
    const updStmt = db.prepare(`
      UPDATE measurements
      SET download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?,
          network_status = ?, is_cleaned = ?
      WHERE id = ?
    `);
    db.exec('BEGIN IMMEDIATE');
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
          dl = 1.0;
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
          const rowClean =
            dl !== null && ul !== null && p !== null && lat !== null && jit !== null && pl !== null ? 1 : 0;
          updStmt.run(dl, ul, p, lat, jit, pl, status, rowClean, r.id);
          changes.invalidCorrected++;
        }
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    if (changes.invalidCorrected > 0) {
      addCleaningLog('تصحيح القيم المستحيلة والخطأ', changes.invalidCorrected, `تم تصحيح ${changes.invalidCorrected} سجل بقيم غير منطقية`);
      rows = getAllMeasurements();
    }
  }

  // 3. Impute missing values using median of valid series
  if (operation === 'impute_missing' || operation === 'clean_all') {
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

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const r of rows) {
        const hasMissing =
          r.download_speed === null ||
          r.upload_speed === null ||
          r.ping === null ||
          r.latency === null ||
          r.jitter === null ||
          r.packet_loss === null;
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
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    if (changes.imputed > 0) {
      addCleaningLog('معالجة القيم الناقصة', changes.imputed, `تم تعويض القيم المفقودة بالوسيط الإحصائي في ${changes.imputed} صف`);
      rows = getAllMeasurements();
    }
  }

  // 4. Handle extreme outliers (IQR Winsorization)
  if (operation === 'handle_outliers' || operation === 'clean_all') {
    const dlSorted = validNums(rows.map((r) => r.download_speed)).sort((a, b) => a - b);
    const pingSorted = validNums(rows.map((r) => r.ping)).sort((a, b) => a - b);
    const dlQ1 = percentile(dlSorted, 25);
    const dlQ3 = percentile(dlSorted, 75);
    const dlIqr = Math.max(1, dlQ3 - dlQ1);
    const dlHi = dlQ3 + 2.0 * dlIqr;
    const dlLo = Math.max(0.5, dlQ1 - 2.0 * dlIqr);

    const pingQ1 = percentile(pingSorted, 25);
    const pingQ3 = percentile(pingSorted, 75);
    const pingIqr = Math.max(5, pingQ3 - pingQ1);
    const pingHi = pingQ3 + 2.5 * pingIqr;
    const pingLo = Math.max(5, pingQ1 - 2.0 * pingIqr);

    const updStmt = db.prepare(`
      UPDATE measurements SET download_speed = ?, ping = ?, latency = ?, jitter = ?, is_cleaned = ? WHERE id = ?
    `);

    db.exec('BEGIN IMMEDIATE');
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
          const rowClean =
            dl !== null && r.upload_speed !== null && p !== null && lat !== null && jit !== null && r.packet_loss !== null ? 1 : 0;
          updStmt.run(dl, p, lat, jit, rowClean, r.id);
          changes.outliersHandled++;
        }
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    if (changes.outliersHandled > 0) {
      addCleaningLog('فحص ومعالجة القيم المتطرفة', changes.outliersHandled, `تم تهذيب ${changes.outliersHandled} قيمة متطرفة باستخدام حدود IQR`);
      rows = getAllMeasurements();
    }
  }

  // 5. Normalize types & format precision
  if (operation === 'normalize_types' || operation === 'clean_all') {
    const updStmt = db.prepare(`
      UPDATE measurements
      SET timestamp = ?, download_speed = ?, upload_speed = ?, ping = ?, latency = ?, jitter = ?, packet_loss = ?, is_cleaned = ?
      WHERE id = ?
    `);
    db.exec('BEGIN IMMEDIATE');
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
        const rowClean =
          dl !== null && ul !== null && p !== null && l !== null && jit !== null && pl !== null ? 1 : 0;

        if (
          isoTs !== r.timestamp ||
          dl !== r.download_speed ||
          ul !== r.upload_speed ||
          p !== r.ping ||
          l !== r.latency ||
          jit !== r.jitter ||
          pl !== r.packet_loss
        ) {
          updStmt.run(isoTs, dl, ul, p, l, jit, pl, rowClean, r.id);
          changes.typesNormalized++;
        }
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    if (changes.typesNormalized > 0) {
      addCleaningLog('تحويل وتنسيق أنواع البيانات', changes.typesNormalized, `تم توحيد الصيغ الزمنية والأرقام العشرية في ${changes.typesNormalized} سجل`);
    }
  }

  // 6. Validate & mark clean dataset
  if (operation === 'mark_cleaned' || operation === 'validate_dataset' || operation === 'clean_all') {
    const info = db
      .prepare(
        'UPDATE measurements SET is_cleaned = 1 WHERE is_cleaned = 0 AND download_speed IS NOT NULL AND upload_speed IS NOT NULL AND ping IS NOT NULL AND latency IS NOT NULL'
      )
      .run();
    changes.markedCleaned = info.changes;
    if (info.changes > 0 || operation === 'validate_dataset') {
      addCleaningLog(
        operation === 'validate_dataset' ? 'التحقق من صحة Dataset' : 'حفظ Dataset النظيف',
        info.changes,
        `تم التحقق واعتماد ${getCleanedMeasurements().length} سجل صالح لتغذية مراحل التحليل والتنبؤ`
      );
    }
  }

  const report = inspectDataQuality();
  const after = toSnapshot(report);

  const parts: string[] = [];
  if (changes.duplicatesRemoved) parts.push(`إزالة ${changes.duplicatesRemoved} تكرار`);
  if (changes.invalidCorrected) parts.push(`تصحيح ${changes.invalidCorrected} قيمة خاطئة`);
  if (changes.imputed) parts.push(`معالجة ${changes.imputed} قيمة ناقصة`);
  if (changes.outliersHandled) parts.push(`تهذيب ${changes.outliersHandled} قيمة متطرفة`);
  if (changes.typesNormalized) parts.push(`توحيد أنواع ${changes.typesNormalized} صف`);
  if (changes.markedCleaned) parts.push(`اعتماد ${changes.markedCleaned} صف`);

  const summaryText =
    parts.length > 0
      ? `تم تنفيذ التنظيف بنجاح وتمرير البيانات النظيفة إلى مراحل التحليل: ${parts.join(' • ')}.`
      : report.datasetValidated
        ? 'تم التحقق من صحة Dataset النظيفة بالكامل وهي جاهزة لنماذج التحليل والتنبؤ.'
        : 'مجموعة البيانات تحتوي على سجلات تتطلب إكمال التنظيف قبل اعتمادها بالكامل.';

  return {
    changes,
    before,
    after,
    summaryText,
    report,
  };
}

// ============================================================
// 2. Exploratory Data Analysis (EDA) on Clean Dataset
// ============================================================
function linearRegressionSlope(ys: number[]): number {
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

export function computeEDA(): EDAReport {
  const allRows = getAllMeasurements();
  const cleanRows = getCleanedMeasurements();
  const rows = cleanRows.length > 0 ? cleanRows : allRows;
  const { baselineDl, baselinePing } = getBaselineMetrics(rows);

  const metricDefs: { key: keyof NetworkMeasurement | 'jitter'; label: string; unit: string }[] = [
    { key: 'download_speed', label: 'سرعة التحميل (Download)', unit: 'Mbps' },
    { key: 'upload_speed', label: 'سرعة الرفع (Upload)', unit: 'Mbps' },
    { key: 'ping', label: 'زمن الاستجابة (Ping)', unit: 'ms' },
    { key: 'latency', label: 'التأخر الكلي (Latency)', unit: 'ms' },
    { key: 'jitter', label: 'التذبذب (Jitter)', unit: 'ms' },
    { key: 'packet_loss', label: 'فقدان الحزم (Packet Loss)', unit: '%' },
  ];

  const stats: MetricStats[] = metricDefs.map(({ key, label, unit }) => {
    const rawVals =
      key === 'jitter'
        ? rows.map((r) => getRowJitter(r))
        : validNums(rows.map((r) => r[key] as number | null));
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
      p95: Number(percentile(nums, 95).toFixed(2)),
    };
  });

  // Hourly profile
  const hourMap = new Map<number, NetworkMeasurement[]>();
  for (let h = 0; h < 24; h++) hourMap.set(h, []);
  for (const r of rows) {
    const d = new Date(r.timestamp);
    if (!Number.isNaN(d.getTime())) {
      hourMap.get(d.getHours())!.push(r);
    }
  }

  const hourly: HourlyBucket[] = Array.from({ length: 24 }, (_, hour) => {
    const list = hourMap.get(hour) ?? [];
    const avgDl = mean(validNums(list.map((x) => x.download_speed)));
    const avgUl = mean(validNums(list.map((x) => x.upload_speed)));
    const avgPing = mean(validNums(list.map((x) => x.ping)));
    const avgLat = mean(validNums(list.map((x) => x.latency)));
    const avgJit = list.length ? mean(list.map((x) => getRowJitter(x))) : 0;
    const avgPl = mean(validNums(list.map((x) => x.packet_loss)));
    const avgCong = list.length
      ? mean(list.map((x) => computeRecordCongestionScore(x, baselineDl, baselinePing)))
      : 0;

    let classification: HourlyBucket['classification'] = 'وقت مقبول';
    if (list.length > 0) {
      if (avgCong < 30) classification = 'أفضل وقت';
      else if (avgCong < 48) classification = 'وقت مقبول';
      else if (avgCong < 65) classification = 'وقت مزدحم';
      else classification = 'وقت اختناق';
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
      classification,
    };
  });

  // Daily profile
  const dayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const dayMap = new Map<number, NetworkMeasurement[]>();
  for (let d = 0; d < 7; d++) dayMap.set(d, []);
  for (const r of rows) {
    const dt = new Date(r.timestamp);
    if (!Number.isNaN(dt.getTime())) {
      dayMap.get(dt.getDay())!.push(r);
    }
  }

  const daily: DailyBucket[] = dayNames.map((dayName, dayIndex) => {
    const list = dayMap.get(dayIndex) ?? [];
    return {
      dayIndex,
      dayName,
      count: list.length,
      avgDownload: Number(mean(validNums(list.map((x) => x.download_speed))).toFixed(2)),
      avgUpload: Number(mean(validNums(list.map((x) => x.upload_speed))).toFixed(2)),
      avgPing: Number(mean(validNums(list.map((x) => x.ping))).toFixed(1)),
      avgCongestion: list.length
        ? Number(mean(list.map((x) => computeRecordCongestionScore(x, baselineDl, baselinePing))).toFixed(1))
        : 0,
    };
  });

  // 6x6 Correlation Matrix across Download, Upload, Ping, Latency, Jitter, Packet Loss
  const completeRows = rows.filter(
    (r) =>
      r.download_speed !== null &&
      r.upload_speed !== null &&
      r.ping !== null &&
      r.latency !== null &&
      r.packet_loss !== null
  );
  const corrKeys = ['download_speed', 'upload_speed', 'ping', 'latency', 'jitter', 'packet_loss'] as const;
  const corrLabels = ['Download', 'Upload', 'Ping', 'Latency', 'Jitter', 'Packet Loss'];
  const vectors = corrKeys.map((k) =>
    completeRows.map((r) => (k === 'jitter' ? getRowJitter(r) : (r[k] as number)))
  );
  const matrix = vectors.map((va) => vectors.map((vb) => pearson(va, vb)));

  // Histogram bins
  const dls = validNums(rows.map((r) => r.download_speed));
  const dlMin = dls.length ? Math.floor(Math.min(...dls)) : 0;
  const dlMax = dls.length ? Math.ceil(Math.max(...dls)) : 50;
  const dlStep = Math.max(2, Math.ceil((dlMax - dlMin) / 6));
  const downloadBins = Array.from({ length: 6 }, (_, idx) => {
    const lo = dlMin + idx * dlStep;
    const hi = lo + dlStep;
    return {
      range: `${lo}-${hi}`,
      count: dls.filter((v) => v >= lo && (idx === 5 ? v <= hi : v < hi)).length,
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
      count: pings.filter((v) => v >= lo && (idx === 5 ? v <= hi : v < hi)).length,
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
      count: losses.filter((v) => v >= lo && (idx === 4 ? v <= hi : v < hi)).length,
    };
  });

  // Trend Analysis & Peak Hours
  const dlSlope = linearRegressionSlope(validNums(rows.map((r) => r.download_speed)));
  const pingSlope = linearRegressionSlope(validNums(rows.map((r) => r.ping)));
  const congSlope = linearRegressionSlope(
    rows.map((r) => computeRecordCongestionScore(r, baselineDl, baselinePing))
  );

  const peakHours = hourly
    .filter((h) => h.count > 0)
    .sort((a, b) => b.avgCongestion - a.avgCongestion)
    .slice(0, 5)
    .map((h) => ({
      hour: h.hour,
      label: formatHourAmPm(h.hour),
      avgCongestion: h.avgCongestion,
      avgDownload: h.avgDownload,
      avgPing: h.avgPing,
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
      matrix,
    },
    distribution: {
      downloadBins,
      pingBins,
      packetLossBins,
    },
    trendAnalysis: {
      downloadSlope: dlSlope,
      pingSlope,
      congestionSlope: congSlope,
      downloadTrendLabel: dlSlope > 0.05 ? 'اتجاه تصاعدي في السرعة' : dlSlope < -0.05 ? 'اتجاه تنازلي في السرعة' : 'سرعة مستقرة زمنيًا',
      pingTrendLabel: pingSlope > 0.08 ? 'تزايد تدريجي في Ping' : pingSlope < -0.08 ? 'تحسن تدريجي في Ping' : 'Ping مستقر زمنيًا',
      congestionTrendLabel: congSlope > 0.08 ? 'ميل تصاعدي للاختناق' : congSlope < -0.08 ? 'ميل انخفاضي للاختناق' : 'حمل شبكي متوازن',
      peakHours,
    },
  };
}

// ============================================================
// 3. Real Isolation Forest Anomaly Detection (6D Features on Clean Dataset)
// ============================================================
interface ITreeNode {
  splitAttr?: number;
  splitValue?: number;
  left?: ITreeNode;
  right?: ITreeNode;
  size: number;
}

function harmonicNumber(n: number): number {
  if (n <= 0) return 0;
  return Math.log(n) + 0.5772156649;
}

function averagePathLengthC(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * harmonicNumber(n - 1) - (2 * (n - 1)) / n;
}

function buildITree(points: number[][], depth: number, maxDepth: number, rng: () => number): ITreeNode {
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
      const leftPts: number[][] = [];
      const rightPts: number[][] = [];
      for (const p of points) {
        if (p[attr] < splitValue) leftPts.push(p);
        else rightPts.push(p);
      }
      return {
        splitAttr: attr,
        splitValue,
        size: points.length,
        left: buildITree(leftPts, depth + 1, maxDepth, rng),
        right: buildITree(rightPts, depth + 1, maxDepth, rng),
      };
    }
  }
  return { size: points.length };
}

function pathLength(point: number[], node: ITreeNode, depth: number): number {
  if (node.splitAttr === undefined || node.splitValue === undefined || !node.left || !node.right) {
    return depth + averagePathLengthC(node.size);
  }
  if (point[node.splitAttr] < node.splitValue) {
    return pathLength(point, node.left, depth + 1);
  }
  return pathLength(point, node.right, depth + 1);
}

export function runIsolationForest(customContamination?: number, customTrees?: number): AnomalyReport {
  const settings = getSettings();
  const contamination = Math.min(0.4, Math.max(0.01, customContamination ?? settings.if_contamination));
  const nTrees = Math.min(200, Math.max(20, Math.round(customTrees ?? settings.if_trees)));

  const rows = getCleanedMeasurements();
  if (rows.length < 10) {
    return {
      sufficientData: false,
      insufficientMessage: 'لا توجد بيانات نظيفة كافية لبناء نموذج Isolation Forest موثوق (يتطلب 10 قياسات نظيفة على الأقل).',
      total: rows.length,
      normalCount: rows.length,
      anomalyCount: 0,
      anomalyPercentage: 0,
      avgScore: 0,
      maxScore: 0,
      contaminationUsed: contamination,
      nTreesUsed: nTrees,
      points: rows,
      anomalies: [],
    };
  }

  // Standardized 6D feature matrix (Download, Upload, Ping, Latency, Jitter, Packet Loss)
  const rawFeatures = rows.map((r) => [
    r.download_speed ?? 0,
    r.upload_speed ?? 0,
    r.ping ?? 0,
    r.latency ?? 0,
    getRowJitter(r),
    r.packet_loss ?? 0,
  ]);

  const dims = 6;
  const means = Array.from({ length: dims }, (_, d) => mean(rawFeatures.map((f) => f[d])));
  const stds = Array.from({ length: dims }, (_, d) =>
    Math.max(1e-6, stdDevAndVariance(rawFeatures.map((f) => f[d])).stdDev)
  );
  const X = rawFeatures.map((f) => f.map((val, d) => (val - means[d]) / stds[d]));

  let seed = 1337 + rows.length * 31;
  const rng = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const psi = Math.min(256, X.length);
  const maxDepth = Math.ceil(Math.log2(psi));
  const cPsi = averagePathLengthC(psi);

  const forest: ITreeNode[] = [];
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

  const updStmt = db.prepare('UPDATE measurements SET is_anomaly = ?, anomaly_score = ? WHERE id = ?');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const s of scored) {
      const isAnom = s.score >= threshold ? 1 : 0;
      updStmt.run(isAnom, s.score, s.id);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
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
    anomalyPercentage: updated.length ? Number(((anomalies.length / updated.length) * 100).toFixed(1)) : 0,
    avgScore: Number(mean(scores).toFixed(3)),
    maxScore: Number((scores.length ? Math.max(...scores) : 0).toFixed(3)),
    contaminationUsed: contamination,
    nTreesUsed: nTrees,
    points: updated,
    anomalies,
  };
}

// ============================================================
// 4. Feature Engineering, Multi-Model Chronological Split, Evaluation & Forecasting
// ============================================================
interface EngineeredSample {
  row: NetworkMeasurement;
  hour: number;
  dayOfWeek: number;
  targetCongestion: number;
  features: number[]; // Strictly causal: uses only target time metadata & strictly past lags [t-1..t-4]
}

const FEATURE_CATALOG: { name: string; label: string; description: string }[] = [
  { name: 'hour_sin', label: 'جيب الساعة (Hour Sin)', description: 'التمثيل الدوري لساعة اليوم لالتقاط أنماط الذروة' },
  { name: 'hour_cos', label: 'جيب تمام الساعة (Hour Cos)', description: 'التمثيل الدوري المكمل لساعة اليوم' },
  { name: 'day_of_week', label: 'يوم الأسبوع (Day of Week)', description: 'معامل يوم الأسبوع للتمييز بين أيام العمل والعطلة' },
  { name: 'lag1_cong', label: 'الحمل السابق (t-1)', description: 'نسبة الاختناق في القياس السابق مباشرة' },
  { name: 'lag2_cong', label: 'الحمل قبل قياسين (t-2)', description: 'الذاكرة الزمنية للحمل قبل خطوتين' },
  { name: 'rolling_mean_4', label: 'المتوسط المتحرك (4 قراءات)', description: 'متوسط الاختناق التاريخي لآخر 4 قياسات سابقة' },
  { name: 'rolling_max_4', label: 'الحد الأقصى المتحرك (4 قراءات)', description: 'أعلى ذروة اختناق في النافذة السابقة' },
  { name: 'trend_slope', label: 'ميل الاتجاه (Trend)', description: 'معدل تغير الحمل بين (t-1) و (t-3)' },
  { name: 'lag1_download', label: 'Download السابق', description: 'سرعة التحميل في القياس السابق (Mbps)' },
  { name: 'lag1_upload', label: 'Upload السابق', description: 'سرعة الرفع في القياس السابق (Mbps)' },
  { name: 'lag1_ping', label: 'Ping السابق', description: 'زمن الاستجابة في القياس السابق (ms)' },
  { name: 'lag1_jitter', label: 'Jitter السابق', description: 'التذبذب في القياس السابق (ms)' },
  { name: 'lag1_packet_loss', label: 'Packet Loss السابق', description: 'فقدان الحزم في القياس السابق (%)' },
];

function buildCausalFeatureMatrix(
  rows: NetworkMeasurement[],
  baselineDl: number,
  baselinePing: number
): EngineeredSample[] {
  const congScores = rows.map((r) => computeRecordCongestionScore(r, baselineDl, baselinePing));
  const samples: EngineeredSample[] = [];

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
        Math.sin((2 * Math.PI * hour) / 24),
        Math.cos((2 * Math.PI * hour) / 24),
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
        p1.packet_loss ?? 0,
      ],
    });
  }
  return samples;
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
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
  return M.map((row) => (Number.isFinite(row[n]) ? row[n] : 0));
}

function fitRidgeRegression(trainSamples: EngineeredSample[], lambda = 3.5) {
  const n = trainSamples.length;
  const d = trainSamples[0].features.length;
  const fMeans = Array.from({ length: d }, (_, j) => mean(trainSamples.map((s) => s.features[j])));
  const fStds = Array.from({ length: d }, (_, j) =>
    Math.max(1e-5, stdDevAndVariance(trainSamples.map((s) => s.features[j])).stdDev)
  );
  const yMean = mean(trainSamples.map((s) => s.targetCongestion));

  const X = trainSamples.map((s) => s.features.map((v, j) => (v - fMeans[j]) / fStds[j]));
  const y = trainSamples.map((s) => s.targetCongestion - yMean);

  const XtX: number[][] = Array.from({ length: d }, () => new Array(d).fill(0));
  const Xty: number[] = new Array(d).fill(0);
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
    predict: (feats: number[]) => {
      let pred = yMean;
      for (let j = 0; j < d; j++) {
        pred += ((feats[j] - fMeans[j]) / fStds[j]) * weights[j];
      }
      return Math.min(98, Math.max(3, pred));
    },
  };
}

interface DecisionStump {
  featureIdx: number;
  threshold: number;
  leftVal: number;
  rightVal: number;
}

function fitGradientBoosting(trainSamples: EngineeredSample[], nEstimators = 35, lr = 0.14) {
  const n = trainSamples.length;
  const d = trainSamples[0].features.length;
  const basePred = mean(trainSamples.map((s) => s.targetCongestion));
  const residuals = trainSamples.map((s) => s.targetCongestion - basePred);
  const stumps: DecisionStump[] = [];

  for (let m = 0; m < nEstimators; m++) {
    let bestLoss = Infinity;
    let bestStump: DecisionStump = { featureIdx: 0, threshold: 0, leftVal: 0, rightVal: 0 };

    for (let j = 0; j < d; j++) {
      const vals = trainSamples.map((s) => s.features[j]);
      const sorted = [...vals].sort((a, b) => a - b);
      // Sample up to 10 candidate quantile split thresholds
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
      const step =
        trainSamples[i].features[bestStump.featureIdx] <= bestStump.threshold
          ? bestStump.leftVal
          : bestStump.rightVal;
      residuals[i] -= lr * step;
    }
  }

  return {
    predict: (feats: number[]) => {
      let pred = basePred;
      for (const s of stumps) {
        pred += lr * (feats[s.featureIdx] <= s.threshold ? s.leftVal : s.rightVal);
      }
      return Math.min(98, Math.max(3, pred));
    },
  };
}

function computeRegressionAndClassification(
  actuals: number[],
  preds: number[],
  congestionThreshold: number
): {
  mae: number;
  rmse: number;
  mape: number;
  r2: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  confusionMatrix: ConfusionMatrixCounts;
} {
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
      confusionMatrix: { tp: 0, fp: 0, tn: 0, fn: 0, threshold: congestionThreshold },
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
  const mape = Number(((apeSum / n) * 100).toFixed(2));
  const r2Raw = sst > 1e-6 ? 1 - sqSum / sst : 0;
  const r2 = Number(Math.max(-1, Math.min(0.99, r2Raw)).toFixed(3));

  const accuracy = Number((((tp + tn) / n) * 100).toFixed(1));
  const precision = tp + fp > 0 ? Number(((tp / (tp + fp)) * 100).toFixed(1)) : tn === n ? 100 : 0;
  const recall = tp + fn > 0 ? Number(((tp / (tp + fn)) * 100).toFixed(1)) : tn === n ? 100 : 0;
  const f1 =
    precision + recall > 0 ? Number(((2 * precision * recall) / (precision + recall)).toFixed(1)) : 0;

  return {
    mae,
    rmse,
    mape,
    r2,
    accuracy,
    precision,
    recall,
    f1,
    confusionMatrix: { tp, fp, tn, fn, threshold: congestionThreshold },
  };
}

export function runTimeSeriesForecast(customHorizonHours?: number): ForecastReport {
  const settings = getSettings();
  const horizonHours = Math.min(48, Math.max(4, Math.round(customHorizonHours ?? settings.forecast_horizon_hours)));
  const rows = getCleanedMeasurements();

  const emptyEvaluation: ModelEvaluationReport = {
    sufficientData: false,
    insufficientMessage: 'لا توجد بيانات كافية لبناء نموذج موثوق (يتطلب على الأقل 20 قياسًا نظيفًا ومرتبًا زمنيًا).',
    totalCleanRows: rows.length,
    splitSizes: { train: 0, validation: 0, test: 0 },
    features: [],
    models: [],
    winningModelId: '',
    winningModelName: 'غير متاح',
    regressionMetrics: { mae: 0, rmse: 0, mape: 0, r2: 0 },
    classificationMetrics: {
      accuracy: 0,
      precision: 0,
      recall: 0,
      f1: 0,
      confusionMatrix: { tp: 0, fp: 0, tn: 0, fn: 0, threshold: settings.congestion_threshold },
    },
    actualVsPredictedTest: [],
    explanation: 'لا توجد بيانات كافية لبناء نموذج موثوق.',
  };

  if (rows.length < 20) {
    return {
      sufficientData: false,
      insufficientMessage: 'لا توجد بيانات كافية لبناء نموذج موثوق (يلزم 20 قياسًا نظيفًا على الأقل).',
      selectedModelName: 'غير متاح',
      currentProbability: 0,
      riskLevel: 'منخفض',
      expectedPeak: { label: '—', timestamp: '', probability: 0 },
      expectedLowPeriod: { label: '—', timestamp: '', probability: 0 },
      modelMetrics: {
        mae: 0,
        rmse: 0,
        mape: 0,
        r2: 0,
        accuracy: 0,
        f1: 0,
        horizonHours,
        sampleSize: rows.length,
      },
      featuresUsed: [],
      interpretation: {
        headline: 'لا توجد بيانات كافية لبناء نموذج موثوق.',
        willCongest: false,
        expectedTime: '—',
        probability: 0,
        riskLevel: 'منخفض',
        drivers: ['البيانات النظيفة الحالية أقل من الحد الأدنى المطلوب (20 سجلًا).'],
        recommendation: 'قم بجمع المزيد من القياسات أو تنظيف البيانات المتاحة ثم أعد تشغيل التنبؤ.',
      },
      evaluation: emptyEvaluation,
      forecast: [],
      backtest: [],
    };
  }

  const { baselineDl, baselinePing } = getBaselineMetrics(rows);

  // Persist up-to-date record congestion scores on clean dataset
  const allSeries = rows.map((r) => ({
    row: r,
    hour: new Date(r.timestamp).getHours(),
    congestion: computeRecordCongestionScore(r, baselineDl, baselinePing),
    download: r.download_speed ?? baselineDl,
    ping: r.ping ?? baselinePing,
  }));

  const updStmt = db.prepare('UPDATE measurements SET congestion_probability = ?, prediction = ? WHERE id = ?');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const s of allSeries) {
      updStmt.run(s.congestion, classifyRiskLevel(s.congestion), s.row.id);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }

  // Feature Engineering (strictly causal) + Chronological 60% / 20% / 20% Split
  const samples = buildCausalFeatureMatrix(rows, baselineDl, baselinePing);
  const nSamples = samples.length;
  const trainEnd = Math.max(8, Math.floor(nSamples * 0.6));
  const valEnd = Math.max(trainEnd + 3, Math.floor(nSamples * 0.8));

  const trainSamples = samples.slice(0, trainEnd);
  const valSamples = samples.slice(trainEnd, valEnd);
  const testSamples = samples.slice(valEnd);

  // Feature importance via absolute correlation on Train data only (no leakage!)
  const trainTargets = trainSamples.map((s) => s.targetCongestion);
  const rawCorrs = FEATURE_CATALOG.map((_f, idx) =>
    Math.abs(pearson(trainSamples.map((s) => s.features[idx]), trainTargets))
  );
  const corrSum = rawCorrs.reduce((a, b) => a + b, 0) || 1;
  const featuresUsed: FeatureInfo[] = FEATURE_CATALOG.map((f, idx) => ({
    name: f.name,
    label: f.label,
    description: f.description,
    correlationWithCongestion: pearson(
      trainSamples.map((s) => s.features[idx]),
      trainTargets
    ),
    importanceWeight: Number(((rawCorrs[idx] / corrSum) * 100).toFixed(1)),
  })).sort((a, b) => b.importanceWeight - a.importanceWeight);

  // Fit 4 Candidate Models strictly on Train
  // Model 1: Moving Average Baseline (rolling_mean_4 = feature[5])
  const maPredict = (s: EngineeredSample) => Math.min(98, Math.max(3, s.features[5]));

  // Model 2: Holt-Winters Seasonal Exponential Smoothing (learned strictly on Train)
  const trainMeanCong = mean(trainTargets);
  const trainHourlyCongOffset = new Array<number>(24).fill(0);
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
  const hwPredictSequential = (evalSamples: EngineeredSample[]) => {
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

  // Model 3: Ridge Regression on 13 Engineered Features
  const ridgeModel = fitRidgeRegression(trainSamples, 3.5);

  // Model 4: Gradient Boosting Regressor on 13 Engineered Features
  const gbmModel = fitGradientBoosting(trainSamples, 35, 0.14);

  // Evaluate all 4 models on Validation (for model selection) AND unseen Holdout Test
  const valActuals = valSamples.map((s) => s.targetCongestion);
  const testActuals = testSamples.map((s) => s.targetCongestion);

  const hwValPreds = hwPredictSequential(valSamples);
  const hwTestPreds = hwPredictSequential(testSamples);

  const candidateConfigs: {
    id: ModelBenchmarkResult['id'];
    name: string;
    arabicName: string;
    family: string;
    valPreds: number[];
    testPreds: number[];
  }[] = [
    {
      id: 'moving_average',
      name: 'Moving Average (Baseline)',
      arabicName: 'المتوسط المتحرك (خط أساس)',
      family: 'Statistical Baseline',
      valPreds: valSamples.map(maPredict),
      testPreds: testSamples.map(maPredict),
    },
    {
      id: 'exponential_smoothing',
      name: 'Holt-Winters Exponential Smoothing',
      arabicName: 'التمهيد الأسي الموسمي (Time Series)',
      family: 'Time Series Decomposition',
      valPreds: hwValPreds,
      testPreds: hwTestPreds,
    },
    {
      id: 'ridge_features',
      name: 'Ridge Regression (Feature Engineered)',
      arabicName: 'الانحدار الخطي المنتظم (Ridge ML)',
      family: 'Supervised Regression ML',
      valPreds: valSamples.map((s) => ridgeModel.predict(s.features)),
      testPreds: testSamples.map((s) => ridgeModel.predict(s.features)),
    },
    {
      id: 'gradient_boosting',
      name: 'Gradient Boosting Trees',
      arabicName: 'تعزيز التدرج الشجري (Gradient Boosting)',
      family: 'Ensemble Tree ML',
      valPreds: valSamples.map((s) => gbmModel.predict(s.features)),
      testPreds: testSamples.map((s) => gbmModel.predict(s.features)),
    },
  ];

  const threshold = settings.congestion_threshold;
  const rawBenchmarks = candidateConfigs.map((c) => {
    const valMetrics = computeRegressionAndClassification(valActuals, c.valPreds, threshold);
    const testMetrics = computeRegressionAndClassification(testActuals, c.testPreds, threshold);
    return {
      cfg: c,
      valMae: valMetrics.mae,
      valRmse: valMetrics.rmse,
      testMetrics,
    };
  });

  // Select best model strictly by Validation RMSE (preventing Test set leakage!)
  const bestEntry = rawBenchmarks.reduce((best, cur) =>
    cur.valRmse < best.valRmse ? cur : best
  );

  const models: ModelBenchmarkResult[] = rawBenchmarks.map((b) => ({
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
    selected: b.cfg.id === bestEntry.cfg.id,
  }));

  const winningEval = bestEntry.testMetrics;
  const actualVsPredictedTest: BacktestPoint[] = [
    ...valSamples.map((s, idx) => {
      const dt = new Date(s.row.timestamp);
      const pred = Number(bestEntry.cfg.valPreds[idx].toFixed(1));
      return {
        timestamp: s.row.timestamp,
        label: formatHourShort(dt.getHours()),
        split: 'validation' as const,
        actualCongestion: Number(s.targetCongestion.toFixed(1)),
        forecastCongestion: pred,
        error: Number(Math.abs(s.targetCongestion - pred).toFixed(1)),
      };
    }),
    ...testSamples.map((s, idx) => {
      const dt = new Date(s.row.timestamp);
      const pred = Number(bestEntry.cfg.testPreds[idx].toFixed(1));
      return {
        timestamp: s.row.timestamp,
        label: formatHourShort(dt.getHours()),
        split: 'test' as const,
        actualCongestion: Number(s.targetCongestion.toFixed(1)),
        forecastCongestion: pred,
        error: Number(Math.abs(s.targetCongestion - pred).toFixed(1)),
      };
    }),
  ];

  // Refit full seasonal + ML context up to latest point for future multi-step forecasting
  const fullMeanCong = mean(allSeries.map((s) => s.congestion));
  const fullMeanDl = mean(allSeries.map((s) => s.download));
  const fullMeanPing = mean(allSeries.map((s) => s.ping));
  const fullHourlyCongOffset = new Array<number>(24).fill(0);
  const fullHourlyDlOffset = new Array<number>(24).fill(0);
  const fullHourlyPingOffset = new Array<number>(24).fill(0);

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
  const residualSigma = Math.max(4.0, winningEval.rmse);

  // Rolling buffer of recent congestion scores for iterative recursive ML forecasting
  const rollingBuffer = allSeries.slice(-4).map((s) => s.congestion);
  let lastPredDl = lastRow.download_speed ?? baselineDl;
  let lastPredUl = lastRow.upload_speed ?? 6;
  let lastPredPing = lastRow.ping ?? baselinePing;
  const lastJitter = getRowJitter(lastRow);
  const lastLoss = lastRow.packet_loss ?? 0;

  const forecast: ForecastPoint[] = [];
  for (let h = 1; h <= horizonHours; h++) {
    const targetDate = new Date(anchorMs + h * 3_600_000);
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
      Math.sin((2 * Math.PI * targetHour) / 24),
      Math.cos((2 * Math.PI * targetHour) / 24),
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
      lastLoss,
    ];

    const dampedStep = dampedTrend * ((1 - Math.pow(0.85, h)) / 0.15);
    const hwPred = Math.min(98, Math.max(5, fullLevel + dampedStep + fullHourlyCongOffset[targetHour]));

    let predCong: number;
    if (bestEntry.cfg.id === 'moving_average') {
      predCong = 0.65 * rMean + 0.35 * (fullMeanCong + fullHourlyCongOffset[targetHour]);
    } else if (bestEntry.cfg.id === 'ridge_features') {
      predCong = 0.7 * fullRidge.predict(futureFeats) + 0.3 * hwPred;
    } else if (bestEntry.cfg.id === 'gradient_boosting') {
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
      riskLevel: classifyRiskLevel(predCong),
    });
  }

  const nextWindow = forecast.slice(0, Math.min(3, forecast.length));
  const currentProbability = nextWindow.length
    ? Number(mean(nextWindow.map((f) => f.predictedCongestion)).toFixed(0))
    : Number(allSeries[allSeries.length - 1].congestion.toFixed(0));

  const peakPoint = forecast.reduce((best, cur) =>
    cur.predictedCongestion > best.predictedCongestion ? cur : best
  );
  const lowPoint = forecast.reduce((best, cur) =>
    cur.predictedCongestion < best.predictedCongestion ? cur : best
  );

  // Explainable Model Result & Real Data Drivers
  const expectedTime = formatHourAmPm(new Date(peakPoint.timestamp).getHours());
  const willCongest = peakPoint.predictedCongestion >= settings.congestion_threshold || currentProbability >= settings.congestion_threshold;
  const riskLevel = classifyRiskLevel(currentProbability);

  const avgDlAll = mean(validNums(rows.map((r) => r.download_speed)));
  const avgPingAll = mean(validNums(rows.map((r) => r.ping)));
  const avgLossAll = mean(validNums(rows.map((r) => r.packet_loss)));
  const latestJitter = getRowJitter(lastRow);

  const drivers: string[] = [];
  if (rollingBuffer[rollingBuffer.length - 1] >= 45) {
    drivers.push(`ارتفاع الحمل التاريخي في آخر القياسات (${allSeries[allSeries.length - 1].congestion}%).`);
  } else {
    drivers.push(`استقرار الحمل التاريخي الأخير عند ${allSeries[allSeries.length - 1].congestion}%.`);
  }
  if ((lastRow.ping ?? 0) > avgPingAll * 1.15) {
    drivers.push(`ارتفاع زمن الاستجابة Ping إلى ${lastRow.ping} ms مقارنة بالمتوسط العام (${avgPingAll.toFixed(1)} ms).`);
  } else {
    drivers.push(`زمن الاستجابة الحالي (${lastRow.ping ?? 0} ms) ضمن النطاق المتقارب مع المتوسط (${avgPingAll.toFixed(1)} ms).`);
  }
  if ((lastRow.packet_loss ?? 0) > 0.8 || latestJitter > 10) {
    drivers.push(`وجود فقدان حزم ${lastRow.packet_loss ?? 0}% وتذبذب Jitter بمقدار ${latestJitter.toFixed(1)} ms.`);
  } else {
    drivers.push(`متوسط فقدان الحزم (${avgLossAll.toFixed(2)}%) ومتوسط التحميل (${avgDlAll.toFixed(1)} Mbps) يؤثران في استقرار المسار.`);
  }
  drivers.push(`أعلى ميزة مؤثرة في النموذج المختار (${bestEntry.cfg.arabicName}): ${featuresUsed[0]?.label} بأهمية ${featuresUsed[0]?.importanceWeight}%.`);

  const interpretation: ForecastInterpretation = {
    headline: willCongest
      ? `يتوقع النموذج حدوث ارتفاع في الحمل واحتمالية اختناق تبلغ ${peakPoint.predictedCongestion}% حول الساعة ${expectedTime}.`
      : `تشير مخرجات النموذج إلى استقرار نسبي في الشبكة مع بقاء احتمالية الاختناق عند ${currentProbability}% (ذروة ${peakPoint.predictedCongestion}% عند ${expectedTime}).`,
    willCongest,
    expectedTime,
    probability: currentProbability,
    riskLevel,
    drivers,
    recommendation: willCongest
      ? `مراقبة الشبكة عن كثب قبل الساعة ${expectedTime} وتقليل التنزيلات الكثيفة أو تفعيل أولوية QoS وإعادة جدولة النسخ الاحتياطي إلى فترة الهدوء (${formatHourAmPm(new Date(lowPoint.timestamp).getHours())}).`
      : `الشبكة مستقرة نسبيًا؛ يُنصح بتنفيذ المهام الحساسة خلال الفترة الأهدأ (${formatHourAmPm(new Date(lowPoint.timestamp).getHours())}) مع استمرار القياس الدوري.`,
  };

  const evalExplanation = `تم تقسيم البيانات النظيفة (${samples.length} عينة زمنية مجهزة بـ 13 ميزة هندسية دون تسرب بيانات) إلى: تدريب (${trainSamples.length}) ← تحقق (${valSamples.length}) ← اختبار غير مرئي (${testSamples.length}). تفوّق نموذج "${bestEntry.cfg.arabicName}" بأقل خطأ تحقق (Val RMSE = ${bestEntry.valRmse}%) وحقق على بيانات الاختبار: MAE = ${winningEval.mae}%، RMSE = ${winningEval.rmse}%، R² = ${winningEval.r2}، ودقة تصنيف اختناق Accuracy = ${winningEval.accuracy}%.`;

  const evaluation: ModelEvaluationReport = {
    sufficientData: true,
    totalCleanRows: rows.length,
    splitSizes: {
      train: trainSamples.length,
      validation: valSamples.length,
      test: testSamples.length,
    },
    features: featuresUsed,
    models,
    winningModelId: bestEntry.cfg.id,
    winningModelName: bestEntry.cfg.arabicName,
    regressionMetrics: {
      mae: winningEval.mae,
      rmse: winningEval.rmse,
      mape: winningEval.mape,
      r2: winningEval.r2,
    },
    classificationMetrics: {
      accuracy: winningEval.accuracy,
      precision: winningEval.precision,
      recall: winningEval.recall,
      f1: winningEval.f1,
      confusionMatrix: winningEval.confusionMatrix,
    },
    actualVsPredictedTest,
    explanation: evalExplanation,
  };

  return {
    sufficientData: true,
    selectedModelName: bestEntry.cfg.arabicName,
    currentProbability,
    riskLevel,
    expectedPeak: {
      label: expectedTime,
      timestamp: peakPoint.timestamp,
      probability: peakPoint.predictedCongestion,
    },
    expectedLowPeriod: {
      label: formatHourAmPm(new Date(lowPoint.timestamp).getHours()),
      timestamp: lowPoint.timestamp,
      probability: lowPoint.predictedCongestion,
    },
    modelMetrics: {
      mae: winningEval.mae,
      rmse: winningEval.rmse,
      mape: winningEval.mape,
      r2: winningEval.r2,
      accuracy: winningEval.accuracy,
      f1: winningEval.f1,
      horizonHours,
      sampleSize: rows.length,
    },
    featuresUsed,
    interpretation,
    evaluation,
    forecast,
    backtest: actualVsPredictedTest,
  };
}

// ============================================================
// 5. Insights, Best Task Window & Recommendations (From Clean Dataset)
// ============================================================
export function computeInsights(): InsightsReport {
  const allRows = getAllMeasurements();
  const cleanRows = getCleanedMeasurements();
  const rows = cleanRows.length > 0 ? cleanRows : allRows;

  const realCount = allRows.filter((r) => r.source_type === 'live_probe').length;
  const importedCount = allRows.filter(
    (r) =>
      r.source_type === 'csv_import' ||
      r.source_type === 'excel_import' ||
      r.source_type === 'pdf_import' ||
      r.source_type === 'restored_backup'
  ).length;
  const syntheticCount = allRows.filter((r) => r.is_synthetic === 1).length;

  if (rows.length === 0) {
    return {
      hasData: false,
      totalRecords: 0,
      realCount: 0,
      importedCount: 0,
      syntheticCount: 0,
      primaryFinding: 'لا توجد قياسات نظيفة محفوظة حاليًا. ابدأ بجمع بيانات الشبكة وتنظيفها.',
      dropPeriod: { label: '—', avgDownload: 0, avgCongestion: 0 },
      highestPing: { value: 0, timestamp: '' },
      lowestDownload: { value: 0, timestamp: '' },
      mostStablePeriod: { label: '—', pingStdDev: 0, avgDownload: 0 },
      highestCongestion: { probability: 0, label: '—' },
      bestTaskWindow: {
        startLabel: '—',
        endLabel: '—',
        rangeText: 'غير محدد',
        avgDownload: 0,
        avgPing: 0,
        avgCongestion: 0,
      },
      hourlyClassification: [],
      observations: [],
      recommendations: [],
      finalDecision: 'يرجى جمع بيانات وتنظيفها أولًا لإصدار قرار تشغيلي.',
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
  const rangeText = `${startLabel} – ${endLabel}`;

  const worstHour = observedHours.reduce((w, cur) =>
    cur.avgCongestion > w.avgCongestion ? cur : w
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

  const highestPingRow = rows.reduce((best, cur) =>
    (cur.ping ?? 0) > (best.ping ?? 0) ? cur : best
  );
  const lowestDlRow = rows.reduce((best, cur) =>
    (cur.download_speed ?? Infinity) < (best.download_speed ?? Infinity) ? cur : best
  );

  const avgDlAll = mean(validNums(rows.map((r) => r.download_speed)));
  const avgPingAll = mean(validNums(rows.map((r) => r.ping)));
  const avgPlAll = mean(validNums(rows.map((r) => r.packet_loss)));
  const anomalyCount = rows.filter((r) => r.is_anomaly === 1).length;

  const primaryFinding =
    worstHour.avgCongestion >= 55
      ? `تصل الشبكة إلى ذروة الاختناق حول ${formatHourAmPm(worstHour.hour)} بمعدل حمل ${worstHour.avgCongestion}% وانخفاض سرعة التحميل إلى ${worstHour.avgDownload} Mbps، بينما يتحقق أفضل أداء بين ${rangeText}.`
      : `الأداء العام للشبكة مستقر بمتوسط تحميل ${avgDlAll.toFixed(1)} Mbps وزمن Ping ${avgPingAll.toFixed(1)} ms، مع تسجيل أفضل استقرار خلال الفترة ${rangeText}.`;

  const observations: InsightsReport['observations'] = [];
  if (avgPingAll <= 55 && avgPlAll < 1.5) {
    observations.push({ text: 'الشبكة مستقرة بشكل عام خلال أغلب ساعات التشغيل', severity: 'good' });
  } else {
    observations.push({
      text: `ارتفاع متوسط زمن الاستجابة إلى ${avgPingAll.toFixed(1)} ms يتطلب متابعة`,
      severity: 'warn',
    });
  }

  if ((highestPingRow.ping ?? 0) > baselinePing * 1.45) {
    observations.push({
      text: `ارتفاع ملحوظ في Ping وصل إلى ${highestPingRow.ping} ms عند ${formatHourAmPm(new Date(highestPingRow.timestamp).getHours())}`,
      severity: 'warn',
    });
  } else {
    observations.push({ text: 'ارتفاع طفيف في Ping خلال ساعات الذروة فقط', severity: 'good' });
  }

  if (avgPlAll < 0.8 && anomalyCount <= Math.max(2, rows.length * 0.06)) {
    observations.push({ text: 'لا توجد انقطاعات متكررة أو فقدان حزم مؤثر حاليًا', severity: 'good' });
  } else {
    observations.push({
      text: `تم رصد ${anomalyCount} نقطة شذوذ وفقدان حزم بمتوسط ${avgPlAll.toFixed(2)}%`,
      severity: 'critical',
    });
  }

  const recommendations: InsightsReport['recommendations'] = [
    {
      text: `جدولة المهام الحساسة والنسخ الاحتياطي بين ${rangeText}`,
      priority: 'high',
    },
    {
      text: `مراقبة الشبكة وتجنب التحميل الكثيف قرب الساعة ${formatHourAmPm(worstHour.hour)}`,
      priority: worstHour.avgCongestion >= 55 ? 'high' : 'medium',
    },
    {
      text:
        anomalyCount > 0
          ? `فحص أسباب الشذوذ الـ ${anomalyCount} المكتشفة بنموذج Isolation Forest والتحقق من سبب التأخير`
          : 'الاستمرار في القياس الدوري كل 5 إلى 15 دقيقة للحفاظ على دقة التنبؤ',
      priority: 'medium',
    },
  ];

  const finalDecision =
    worstHour.avgCongestion >= 65
      ? `القرار التشغيلي: اعتماد الفترة (${rangeText}) لتنفيذ العمليات الحرجة واجتماعات البث، وتطبيق سياسات تحديد النطاق الترددي (QoS) خلال ذروة ${formatHourAmPm(worstHour.hour)}.`
      : `القرار التشغيلي: الشبكة صالحة للعمل الإنتاجي المستمر على مدار اليوم مع تفضيل الفترة (${rangeText}) لعمليات النقل الكبيرة والتحديثات.`;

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
      avgCongestion: worstHour.avgCongestion,
    },
    highestPing: {
      value: highestPingRow.ping ?? 0,
      timestamp: highestPingRow.timestamp,
    },
    lowestDownload: {
      value: lowestDlRow.download_speed ?? 0,
      timestamp: lowestDlRow.timestamp,
    },
    mostStablePeriod: {
      label: formatHourAmPm(mostStableHour.hour),
      pingStdDev: Number(minPingStd.toFixed(2)),
      avgDownload: mostStableHour.avgDownload,
    },
    highestCongestion: {
      probability: worstHour.avgCongestion,
      label: formatHourAmPm(worstHour.hour),
    },
    bestTaskWindow: {
      startLabel,
      endLabel,
      rangeText,
      avgDownload: Number(bestWindowAvgDl.toFixed(1)),
      avgPing: Number(bestWindowAvgPing.toFixed(1)),
      avgCongestion: Number(bestWindowAvgCong.toFixed(1)),
    },
    hourlyClassification: eda.hourly,
    observations,
    recommendations,
    finalDecision,
  };
}
