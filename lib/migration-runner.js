import 'server-only';
import fs from 'node:fs/promises';
import path from 'node:path';
import { query, runOnConnection } from './db';
import { sha256Hex, splitSqlBatches, decideMigrationAction, baselineMarkerFor } from './migration-plan.mjs';

// Automatic schema migrations, run once at server startup (see instrumentation.js).
// Rules encoded here:
// - Files in database/migrations run in filename order; an applied file whose
//   content changed (hash mismatch) or a previously failed/running file stops the run.
// - A full database backup is taken before the first pending file of a run; if the
//   backup cannot be written, nothing is migrated (fail closed).
// - Each file runs as written, batch by batch on one connection, with its own
//   transaction statements; on error the open transaction is rolled back and the
//   failure is recorded. Restoring a whole-database backup is NEVER automatic.

const GLOBAL_KEY = '__taskManagerMigrationRunResult';
const pad = (n) => String(n).padStart(2, '0');

function migrationsDir() {
  return process.env.MIGRATIONS_DIR || path.join(process.cwd(), 'database', 'migrations');
}
function backupDir() {
  return process.env.MIGRATION_BACKUP_DIR || path.join(process.cwd(), 'database', 'backups');
}
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}
const escStr = (s) => String(s).replace(/'/g, "''");
const escIdent = (s) => String(s).replace(/]/g, ']]');

export function getLastMigrationRun() {
  return globalThis[GLOBAL_KEY] || { state: 'unknown', message: 'نتیجهٔ اجرای مهاجرت‌ها هنوز مشخص نیست.' };
}
function setResult(result) {
  const enriched = { projectRoot: process.cwd(), ...result };
  globalThis[GLOBAL_KEY] = enriched;
  return enriched;
}

async function ensureLedger() {
  await query(`IF OBJECT_ID(N'dbo.SchemaMigration_tbl', N'U') IS NULL
    CREATE TABLE dbo.SchemaMigration_tbl (
      MigrationKey nvarchar(200) NOT NULL CONSTRAINT PK_SchemaMigration_tbl PRIMARY KEY,
      FileName nvarchar(300) NOT NULL,
      Sha256 char(64) NOT NULL,
      Status nvarchar(20) NOT NULL,
      BackupPath nvarchar(1000) NULL,
      Message nvarchar(max) NULL,
      StartedAt datetime2(3) NULL,
      AppliedAt datetime2(3) NULL,
      CONSTRAINT UQ_SchemaMigration_FileName UNIQUE (FileName)
    )`, []);
}
async function ledgerRows() {
  const rows = await query(`SELECT FileName, Sha256, Status, BackupPath, Message FROM dbo.SchemaMigration_tbl`, []);
  return new Map((rows || []).map((r) => [String(r.FileName), r]));
}
async function markRunning(fileName, sha256, backupPath) {
  // T-SQL requires MERGE to be terminated by a semicolon.
  await query(`MERGE INTO dbo.SchemaMigration_tbl AS t
    USING (SELECT ? AS FileName) AS s ON t.FileName = s.FileName
    WHEN MATCHED THEN UPDATE SET Sha256 = ?, Status = N'running', BackupPath = ?, Message = NULL, StartedAt = SYSDATETIME(), AppliedAt = NULL
    WHEN NOT MATCHED THEN INSERT (MigrationKey, FileName, Sha256, Status, BackupPath, Message, StartedAt, AppliedAt)
      VALUES (?, ?, ?, N'running', ?, NULL, SYSDATETIME(), NULL);`,
    [fileName, sha256, backupPath, fileName, fileName, sha256, backupPath]);
}
async function seedBaseline(fileName, sha256) {
  await query(`INSERT INTO dbo.SchemaMigration_tbl (MigrationKey, FileName, Sha256, Status, BackupPath, Message, StartedAt, AppliedAt)
    VALUES (?, ?, ?, N'applied', NULL, N'خط مبنا: این مهاجرت پیش‌تر به‌صورت دستی روی پایگاه داده اعمال شده بود و فقط ثبت شد؛ دوباره اجرا نشد.', SYSDATETIME(), SYSDATETIME())`,
    [fileName, fileName, sha256]);
}
async function baselineMarkersPresent() {
  const rows = await query(`SELECT
    CASE WHEN OBJECT_ID(N'dbo.TaskGroupMigration', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.TaskGroup', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.TaskGroupMember', N'U') IS NOT NULL THEN 1 ELSE 0 END AS taskGroups,
    CASE WHEN OBJECT_ID(N'dbo.TaskStatusHistory', N'U') IS NOT NULL THEN 1 ELSE 0 END AS statusHistory,
    CASE WHEN OBJECT_ID(N'dbo.MaintenancePlan_tbl', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.ChecklistTemplate_tbl', N'U') IS NOT NULL AND OBJECT_ID(N'dbo.MaintenanceHoliday_tbl', N'U') IS NOT NULL
      AND COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'AssetID') IS NOT NULL AND COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'DurationMinutes') IS NOT NULL THEN 1 ELSE 0 END AS preventiveMaintenance`, []);
  const r = rows[0] || {};
  return { taskGroups: Number(r.taskGroups || 0) === 1, statusHistory: Number(r.statusHistory || 0) === 1, preventiveMaintenance: Number(r.preventiveMaintenance || 0) === 1 };
}
async function markResult(fileName, status, message) {
  await query(`UPDATE dbo.SchemaMigration_tbl SET Status = ?, Message = ?, AppliedAt = CASE WHEN ? = N'applied' THEN SYSDATETIME() ELSE AppliedAt END
    WHERE FileName = ?`, [status, message ? String(message).slice(0, 2000) : null, status, fileName]);
}

async function takeBackup() {
  // Prefer the SQL Server instance's own default backup folder: the service
  // account can almost always write there, unlike the project folder.
  let dir = process.env.MIGRATION_BACKUP_DIR || '';
  if (!dir) {
    try {
      const rows = await query(`SELECT CAST(SERVERPROPERTY(N'InstanceDefaultBackupPath') AS nvarchar(4000)) AS p`, []);
      if (rows[0]?.p) dir = String(rows[0].p).trim();
    } catch {}
  }
  if (!dir) dir = backupDir();
  const backupPath = path.join(dir, `WorkDB_before_migrations_${stamp()}.bak`);
  try {
    await fs.mkdir(dir, { recursive: true }).catch(() => {});
    const dbName = process.env.DB_NAME || 'WorkDB';
    await query(`BACKUP DATABASE [${escIdent(dbName)}] TO DISK = N'${escStr(backupPath)}'
      WITH INIT, NAME = N'پشتیبان پیش از مهاجرت خودکار ${stamp()}', SKIP`, []);
  } catch (err) {
    err.backupPath = backupPath;
    err.backupDir = dir;
    throw err;
  }
  // خود SQL Server فایل را نوشته و همان حساب سرویس هم آن را می‌خواند؛
  // Node معمولاً به پوشهٔ پیش‌فرض Backup دسترسی ندارد، پس اعتبارسنجی از طریق SQL انجام می‌شود.
  let sqlVerified = false;
  try {
    const hdr = await query(`RESTORE HEADERONLY FROM DISK = N'${escStr(backupPath)}'`, []);
    const size = Number(hdr?.[0]?.BackupSize ?? 0);
    sqlVerified = Array.isArray(hdr) && hdr.length > 0 && !(hdr[0].BackupSize != null && size <= 0);
  } catch {}
  const st = await fs.stat(backupPath).catch(() => null);
  const localEmpty = st != null && st.size <= 0;
  if (localEmpty || (!sqlVerified && !(st && st.size > 0))) {
    const err = new Error('فایل پشتیبان ساخته شد ولی خالی است؛ مهاجرت به‌صورت ایمن ادامه پیدا نمی‌کند.');
    err.backupPath = backupPath;
    err.backupDir = dir;
    throw err;
  }
  return backupPath;
}

export async function runPendingMigrations() {
  if (process.env.DATABASE_MIGRATIONS_DISABLED === '1') {
    return setResult({ state: 'disabled', message: 'اجرای خودکار مهاجرت‌ها با تنظیم DATABASE_MIGRATIONS_DISABLED غیرفعال است؛ مهاجرت‌ها باید دستی در SSMS اجرا شوند.' });
  }
  try {
    await ensureLedger();
    const dir = migrationsDir();
    const files = (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith('.sql')).sort();
    let ledger = await ledgerRows();
    // Migrations applied manually in SSMS have no ledger row yet. For every
    // file without a row, if its schema marker is already present, record it
    // as the applied baseline instead of re-running it (and instead of
    // demanding a backup for what would be a no-op re-run). This is checked
    // per file, so a migration applied manually after other rows exist is
    // still recognised on the next startup.
    {
      const missingBaseline = files.filter((f) => !ledger.has(f) && baselineMarkerFor(f));
      if (missingBaseline.length) {
        const markers = await baselineMarkersPresent().catch(() => ({}));
        for (const fileName of missingBaseline) {
          const marker = baselineMarkerFor(fileName);
          if (marker && markers[marker]) {
            const text = await fs.readFile(path.join(dir, fileName), 'utf8');
            await seedBaseline(fileName, sha256Hex(text)).catch(() => {});
          }
        }
        ledger = await ledgerRows();
      }
    }
    // A ledger row whose file no longer exists means the script was renamed or
    // deleted: stop instead of silently treating everything as applied.
    const present = new Set(files);
    for (const known of ledger.keys()) {
      if (!present.has(known)) {
        return setResult({ state: 'failed', reason: 'missing-file', fileName: known, files,
          message: `فایل مهاجرت «${known}» در دفتر مهاجرت ثبت شده ولی در پوشهٔ database\\migrations دیگر وجود ندارد؛ احتمالاً نامش عوض شده یا حذف شده است. مهاجرت‌های بعدی اجرا نشدند.` });
      }
    }
    const pending = [];
    for (const fileName of files) {
      const text = await fs.readFile(path.join(dir, fileName), 'utf8');
      const sha = sha256Hex(text);
      const row = ledger.get(fileName) || null;
      const action = decideMigrationAction(row, sha);
      if (action === 'skip') continue;
      if (action === 'hash-mismatch') {
        return setResult({ state: 'hash-mismatch', reason: 'hash-mismatch', fileName,
          message: `محتوای فایل مهاجرت «${fileName}» پس از اعمال‌شدن تغییر کرده است؛ مهاجرت‌های بعدی اجرا نشدند. این فایل را دست نزنید و برای اصلاح، مهاجرت تازه‌ای با نام جدید بسازید یا فایل را به حالت اجراشده برگردانید.` });
      }
      if (action === 'failed-stop') {
        return setResult({ state: 'failed', reason: 'failed-previous', fileName,
          message: `مهاجرت «${fileName}» در اجرای قبلی شکست خورده است و دوباره به‌صورت خودکار اجرا نمی‌شود. علت ثبت‌شده: ${row?.Message || 'ثبت نشده است'}` });
      }
      if (action === 'running-stop') {
        return setResult({ state: 'failed', reason: 'running-stale', fileName,
          message: `مهاجرت «${fileName}» در اجرای قبلی ناتمام مانده است (احتمال توقف سرور هنگام اجرا). پیش از ادامه، وضعیت پایگاه داده را بررسی کنید و اگر لازم است سطر این مهاجرت را در dbo.SchemaMigration_tbl به failed برگردانید یا آن را حذف کنید تا دوباره اجرا شود.` });
      }
      pending.push({ fileName, text, sha });
    }
    if (!pending.length) {
      return setResult({ state: 'ok', applied: [], message: 'همهٔ مهاجرت‌های پایگاه داده پیش‌تر اعمال شده بودند.' });
    }

    let backupPath;
    try {
      backupPath = await takeBackup();
    } catch (err) {
      console.error('[migrations] backup failed, migrations aborted:', err);
      return setResult({ state: 'backup-failed', reason: 'backup-failed', detail: err?.message || String(err), files: pending.map((p) => p.fileName), backupPath: err.backupPath || null, backupDir: err.backupDir || null,
        message: 'پشتیبان‌گیری پیش از اجرای مهاجرت‌ها ممکن نشد؛ بنابراین هیچ مهاجرتی اجرا نشد. پوشهٔ database/backups را برای حساب سرویس SQL Server قابل‌نوشتن کنید یا متغیر MIGRATION_BACKUP_DIR را به مسیر قابل‌نوشتن بدهید، سپس برنامه را دوباره روشن کنید. راه جایگزین: مهاجرت‌ها را دستی در SSMS اجرا کنید.' });
    }

    const applied = [];
    let failure = null;
    await runOnConnection(async (tx) => {
      const lockRows = await tx(`DECLARE @r int; EXEC @r = sys.sp_getapplock
        @Resource = N'task-manager:schema-migrations', @LockMode = N'Exclusive', @LockOwner = N'Session', @LockTimeout = 30000;
        SELECT @r AS LockResult`, []);
      if (Number(lockRows[0]?.LockResult ?? -1) < 0) throw new Error('قفل سراسری مهاجرت پایگاه داده به دست نیامد (نمونهٔ دیگری از برنامه در حال مهاجرت است؟).');
      try {
        for (const mig of pending) {
          await markRunning(mig.fileName, mig.sha, backupPath);
          const batches = splitSqlBatches(mig.text);
          for (const batch of batches) await tx(batch, []);
          await markResult(mig.fileName, 'applied', 'OK');
          applied.push(mig.fileName);
        }
      } catch (err) {
        try { await tx(`IF XACT_STATE() <> 0 ROLLBACK TRANSACTION`, []); } catch {}
        failure = err;
        const current = pending[applied.length];
        if (current) await markResult(current.fileName, 'failed', err?.message || String(err)).catch(() => {});
      } finally {
        await tx(`EXEC sys.sp_releaseapplock @Resource = N'task-manager:schema-migrations', @LockMode = N'Exclusive', @LockOwner = N'Session'`, []).catch(() => {});
      }
    });

    if (failure) {
      const failedFile = pending[applied.length]?.fileName || '(نامشخص)';
      return setResult({ state: 'failed', reason: 'execution-failed', fileName: failedFile, backupPath, applied,
        message: `مهاجرت «${failedFile}» شکست خورد و تراکنشِ باز آن برگردانده شد؛ مهاجرت‌های بعدی اجرا نشدند. علت: ${failure?.message || String(failure)} پشتیبان پیش از اجرا: ${backupPath}` });
    }
    return setResult({ state: 'applied', applied, backupPath,
      message: `مهاجرت‌های پایگاه داده اعمال شدند: ${applied.join('، ')}. پشتیبان پیش از اجرا: ${backupPath}` });
  } catch (err) {
    console.error('[migrations] runner failed:', err);
    return setResult({ state: 'failed', reason: 'runner-failed', message: `اجرای خودکار مهاجرت‌های پایگاه داده انجام نشد. علت: ${err?.message || String(err)}` });
  }
}
