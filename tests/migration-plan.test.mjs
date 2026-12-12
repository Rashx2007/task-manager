// Pure helpers of the schema-migration runner. No database calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex, splitSqlBatches, decideMigrationAction, buildMigrationNotice, buildMigrationNoticeMarkdown, migrationNoticeFileName, normalizeProjectRoot, baselineMarkerFor } from '../lib/migration-plan.mjs';

test('sha256Hex is stable and content-sensitive', () => {
  assert.equal(sha256Hex('abc'), sha256Hex('abc'));
  assert.notEqual(sha256Hex('abc'), sha256Hex('abd'));
  assert.equal(sha256Hex('abc').length, 64);
});
test('splitSqlBatches splits on whole-line GO separators only', () => {
  const script = 'SELECT 1;\nGO\nSELECT 2;\ngo\n-- GO in a comment line stays\nSELECT 3;';
  const batches = splitSqlBatches(script);
  assert.equal(batches.length, 3);
  assert.equal(batches[0], 'SELECT 1;');
  assert.equal(batches[1], 'SELECT 2;');
  assert.ok(batches[2].includes('SELECT 3;'));
});
test('splitSqlBatches keeps file-owned transaction statements intact', () => {
  const batches = splitSqlBatches('BEGIN TRANSACTION;\nCREATE TABLE t (id int);\nGO\nCOMMIT TRANSACTION;');
  assert.equal(batches.length, 2);
  assert.ok(batches[0].startsWith('BEGIN TRANSACTION;'));
  assert.equal(batches[1], 'COMMIT TRANSACTION;');
});
test('migration notices are actionable step-by-step instructions, not bare messages', () => {
  const applied = buildMigrationNotice({ state: 'applied', applied: ['20261211_001_preventive_maintenance.sql'], backupPath: 'D:\\backups\\WorkDB_before_migrations_20261212_010101.bak' });
  assert.match(applied.text, /اقدامی لازم نیست/);
  assert.match(applied.text, /بازگرداندن کامل پایگاه داده فقط اگر خرابی قطعی/);
  assert.match(applied.text, /docs\\migrations\.md/);

  const backupFailed = buildMigrationNotice({ state: 'backup-failed', reason: 'backup-failed', files: ['20270101_001_x.sql'] });
  assert.match(backupFailed.text, /Ctrl\+C/);
  assert.match(backupFailed.text, /database\\backups/);
  assert.match(backupFailed.text, /MIGRATION_BACKUP_DIR/);
  assert.match(backupFailed.text, /SSMS/);
  assert.match(backupFailed.text, /WorkDB/);
  assert.match(backupFailed.text, /F5/);

  const hashMismatch = buildMigrationNotice({ state: 'hash-mismatch', reason: 'hash-mismatch', fileName: '20261211_001_preventive_maintenance.sql' });
  assert.match(hashMismatch.text, /git checkout HEAD -- database\/migrations\/20261211_001_preventive_maintenance\.sql/);
  assert.match(hashMismatch.text, /npm run dev/);

  for (const reason of ['execution-failed', 'failed-previous', 'running-stale']) {
    const failed = buildMigrationNotice({ state: 'failed', reason, fileName: '20270101_001_x.sql', backupPath: 'D:\\b.bak', message: 'علت نمونه' });
    assert.match(failed.text, /SSMS/);
    assert.match(failed.text, /dbo\.SchemaMigration_tbl/);
    assert.match(failed.text, /DELETE FROM dbo\.SchemaMigration_tbl WHERE FileName = N'20270101_001_x\.sql';/);
    assert.match(failed.text, /npm run dev/);
    assert.match(failed.text, /docs\\migrations\.md/);
  }
  const stale = buildMigrationNotice({ state: 'failed', reason: 'running-stale', fileName: '20270101_001_x.sql' });
  assert.match(stale.text, /SELECT FileName, Status, BackupPath, Message, StartedAt FROM dbo\.SchemaMigration_tbl/);
});
test('notices carry absolute project paths and the Markdown export is complete', () => {
  assert.equal(normalizeProjectRoot('F:/\\(Task)\\/task-manager/'), 'F:\\(Task)\\task-manager');
  const result = { state: 'failed', reason: 'execution-failed', fileName: '20270101_001_x.sql', projectRoot: 'F:\\(Task)\\Projects\\task-manager', backupPath: 'F:\\(Task)\\Projects\\task-manager\\database\\backups\\WorkDB_before_migrations_20261212_010101.bak', message: 'علت نمونه' };
  const notice = buildMigrationNotice(result);
  assert.equal(notice.guidePath, 'F:\\(Task)\\Projects\\task-manager\\docs\\migrations.md');
  assert.match(notice.text, /F:\\\(Task\)\\Projects\\task-manager\\database\\migrations/);
  assert.match(notice.text, /F:\\\(Task\)\\Projects\\task-manager\\database\\backups/);
  assert.match(notice.text, /F:\\\(Task\)\\Projects\\task-manager\\docs\\migrations\.md/);
  const markdown = buildMigrationNoticeMarkdown(result);
  assert.ok(markdown.startsWith('# '));
  assert.match(markdown, /RESTORE DATABASE \[WorkDB\]/);
  assert.match(markdown, /WITH REPLACE, RECOVERY/);
  assert.match(markdown, /WorkDB_before_migrations_20261212_010101\.bak/);
  assert.match(migrationNoticeFileName(result, new Date(2026, 11, 12, 1, 2, 3)), /^migration-guide_failed_20261212_010203\.md$/);
});
test('baseline markers cover only the pre-ledger migrations', () => {
  assert.equal(baselineMarkerFor('20261025_001_task_groups.sql'), 'taskGroups');
  assert.equal(baselineMarkerFor('20261030_001_task_status_history.sql'), 'statusHistory');
  assert.equal(baselineMarkerFor('20261211_001_preventive_maintenance.sql'), 'preventiveMaintenance');
  assert.equal(baselineMarkerFor('20270101_001_future.sql'), null);
});
test('decideMigrationAction covers skip, run, hash mismatch and stop states', () => {
  const sha = sha256Hex('migration body');
  assert.equal(decideMigrationAction(null, sha), 'run');
  assert.equal(decideMigrationAction({ Status: 'applied', Sha256: sha }, sha), 'skip');
  assert.equal(decideMigrationAction({ Status: 'applied', Sha256: sha.toUpperCase() }, sha), 'skip');
  assert.equal(decideMigrationAction({ Status: 'applied', Sha256: sha256Hex('other') }, sha), 'hash-mismatch');
  assert.equal(decideMigrationAction({ Status: 'failed', Sha256: sha }, sha), 'failed-stop');
  assert.equal(decideMigrationAction({ Status: 'running', Sha256: sha }, sha), 'running-stop');
});
