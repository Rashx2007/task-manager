// Pure helpers for the schema-migration runner. No DB, no fs.
import { createHash } from 'node:crypto';

export function sha256Hex(text) {
  // Line endings do not change a migration's content: Windows (CRLF) and LF
  // checkouts of the same file must produce the same hash as the ledger row.
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  return createHash('sha256').update(normalized, 'utf8').digest('hex');
}

// Splits a SQL script into batches on whole-line GO separators (SSMS style).
// Each batch keeps its own BEGIN/COMMIT TRANSACTION statements: migration files
// manage their own transactions and must run as written, batch by batch, on one connection.
export function splitSqlBatches(text) {
  const batches = [];
  let current = [];
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\s*GO\s*;?\s*$/i.test(line)) {
      const batch = current.join('\n').trim();
      if (batch) batches.push(batch);
      current = [];
    } else {
      current.push(line);
    }
  }
  const tail = current.join('\n').trim();
  if (tail) batches.push(tail);
  return batches;
}

// Decides what the runner must do with one file, given its ledger row (or null).
// row: { Status, Sha256 } | null
// Baseline markers for migrations that existed before the ledger did. When the
// ledger is completely empty and these schema objects are already present, the
// migration was applied manually in SSMS and is recorded as the baseline instead
// of being re-run (and instead of demanding a backup for a no-op re-run).
export const BASELINE_MARKERS = {
  '20261025_001_task_groups.sql': 'taskGroups',
  '20261030_001_task_status_history.sql': 'statusHistory',
  '20261211_001_preventive_maintenance.sql': 'preventiveMaintenance',
};
export function baselineMarkerFor(fileName) {
  return BASELINE_MARKERS[String(fileName || '')] || null;
}

export function decideMigrationAction(row, sha256) {
  if (!row) return 'run';
  const status = String(row.Status || '').toLowerCase();
  if (status === 'applied') return String(row.Sha256 || '').toLowerCase() === String(sha256 || '').toLowerCase() ? 'skip' : 'hash-mismatch';
  if (status === 'failed') return 'failed-stop';
  if (status === 'running') return 'running-stop';
  return 'run';
}

// ریشهٔ پروژه با جداکنندهٔ بک‌اسلش؛ اگر از سمت سرور نیامده باشد، همان آدرس نسبی داخل پروژه گفته می‌شود.
export function normalizeProjectRoot(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const unified = raw.replace(/[\\/]+/g, '\\');
  return unified.length > 1 ? unified.replace(/\\+$/, '') : unified;
}

// Builds the exact user-facing notice for one migration-run result.
// The notice always states what happened, what (if anything) the user must do,
// the exact SSMS/database/file locations, and the safe way back. Nothing here
// is advisory-only: every failure state ends in concrete numbered steps.
export function buildMigrationNotice(result = {}) {
  const state = result.state || 'unknown';
  const reason = result.reason || '';
  const fileName = result.fileName || '';
  const backupPath = result.backupPath || '';
  const projectRoot = normalizeProjectRoot(result.projectRoot);
  const projectPath = (relative) => (projectRoot ? `${projectRoot}\\${relative}` : relative);
  const guidePath = projectPath('docs\\migrations.md');
  const migrationsDirPath = projectPath('database\\migrations');
  const backupsDirPath = projectPath('database\\backups');
  const header = [
    'این متن دقیقاً همان راهنمای همین وضعیت است؛ برای نگه‌داشتن آن، دکمهٔ «ذخیرهٔ راهنما به‌صورت فایل Markdown» پایین پنجره را بزنید یا از مسیر کامل زیر بازش کنید:',
    `فایل راهنمای ثابت پروژه: ${guidePath}`,
    `پوشهٔ مهاجرت‌ها: ${migrationsDirPath}`,
    `پوشهٔ پشتیبان‌ها: ${backupsDirPath}`,
    `پایگاه داده: WorkDB روی سرور پیش‌فرض برنامه (.)`,
    '',
  ];
  const finish = (title, tone, body) => ({
    title,
    tone,
    text: [...header, ...body].join('\n'),
    guidePath,
  });
  const applied = Array.isArray(result.applied) ? result.applied : [];
  const files = Array.isArray(result.files) && result.files.length ? result.files : (fileName ? [fileName] : []);
  const joinedFiles = files.join('، ');
  const ledgerDelete = fileName
    ? `DELETE FROM dbo.SchemaMigration_tbl WHERE FileName = N'${String(fileName).replace(/'/g, "''")}';`
    : '';
  const ledgerCheck = fileName
    ? `SELECT FileName, Status, BackupPath, Message, StartedAt FROM dbo.SchemaMigration_tbl WHERE FileName = N'${String(fileName).replace(/'/g, "''")}';`
    : '';
  const restoreNote = [
    'بازگرداندن کامل پایگاه داده فقط اگر خرابی قطعی است و با تأیید صریح شما انجام می‌شود، چون داده‌های پس از زمان پشتیبان حذف می‌شوند:',
    '۱) برنامه را کامل متوقف کنید (Ctrl+C در پنجرهٔ PowerShell اجرای برنامه).',
    `۲) در SSMS مراحل بخش «بازیابی کامل از پشتیبان» در فایل راهنمای ثابت پروژه را دقیقاً اجرا کنید: ${guidePath}`,
  ];

  if (state === 'applied') {
    return finish('مهاجرت پایگاه داده انجام شد؛ اقدامی لازم نیست', 'success', [
        'چه شد؟',
        `مهاجرت‌های زیر روی پایگاه دادهٔ WorkDB اعمال شدند: ${joinedFiles || applied.join('، ')}`,
        backupPath ? `پشتیبان پیش از اجرا: ${backupPath}` : '',
        '',
        'اقدام لازم: هیچ اقدامی لازم نیست. برنامه را مانند همیشه استفاده کنید.',
        '',
        'اگر بعداً خرابی قطعی رخ داد، بازگرداندن از پشتیبان هرگز خودکار انجام نمی‌شود و فقط با تأیید صریح شما ممکن است:',
        ...restoreNote,
      ]);
  }

  if (state === 'backup-failed') {
    return finish('پشتیبان‌گیری ممکن نشد؛ هیچ مهاجرتی اجرا نشده است', 'warn', [
        'چه شد؟',
        `پیش از اجرای این مهاجرت‌ها پشتیبان کامل گرفته نشد، پس برای امنیت داده هیچ تغییری در WorkDB انجام نشده است: ${joinedFiles}`,
        result.backupPath ? `مسیر تلاش‌شده برای پشتیبان: ${result.backupPath}` : '',
        result.detail ? `علت فنی ثبت‌شده: ${result.detail}` : '',
        '',
        'برای رفع مشکل، دقیقاً این گام‌ها را انجام دهید:',
        '۱) در پنجرهٔ PowerShell که برنامه در آن اجرا می‌شود، Ctrl+C را بزنید تا سرور متوقف شود.',
        '۲) برنامه به‌صورت پیش‌فرض پشتیبان را در پوشهٔ پیش‌فرض خود SQL Server می‌گیرد. اگر باز هم نشد، در File Explorer دقیقاً به این مسیر بروید و آن را برای حساب سرویس SQL Server قابل‌نوشتن کنید:',
        backupsDirPath,
        '۳) روی پوشه راست‌کلیک کنید، Properties و سپس تب Security را باز کنید و به حساب سرویس SQL Server (معمولاً SYSTEM یا حساب سرویس SQL Server) اجازهٔ Modify و Full control بدهید.',
        '۴) راه ساده‌تر: در همان PowerShell، پیش از روشن‌کردن دوبارهٔ برنامه، این دو دستور را اجرا کنید:',
        '$env:MIGRATION_BACKUP_DIR="D:\\Temp\\task-manager-backups"',
        'npm run dev',
        'توجه: مسیر پشتیبان باید روی همان رایانه‌ای باشد که SQL Server روی آن اجرا می‌شود و حساب سرویس SQL Server به آن مسیر دسترسی نوشتن داشته باشد.',
        `۵) اگر نمی‌خواهید مجوزها را تغییر بدهید، جایگزین دستی: SSMS را باز کنید، به همان سروری که برنامه به آن وصل است (پیش‌فرض: .) و پایگاه WorkDB وصل شوید، هر فایل را دقیقاً از مسیر ${migrationsDirPath} باز کنید و F5 بزنید؛ سپس برنامه را با npm run dev روشن کنید.`,
        '',
        'پس از رفع مشکل، برنامه را دوباره روشن کنید؛ پشتیبان تازه گرفته می‌شود و مهاجرت‌ها خودکار اجرا می‌شوند.',
      ]);
  }

  if (state === 'hash-mismatch') {
    return finish('محتوای یک مهاجرت اجراشده تغییر کرده است؛ اجرا متوقف شد', 'error', [
        'چه شد؟',
        `فایل «${fileName}» قبلاً روی WorkDB اعمال شده، ولی محتوای فعلی آن با نسخهٔ اجراشده فرق دارد؛ به همین دلیل اجرای خودکار متوقف شد و پیامدهای بعدی اجرا نشدند. داده‌های پایگاه داده تغییر نکرده‌اند.`,
        '',
        'برای رفع مشکل، دقیقاً این گام‌ها را انجام دهید:',
        `۱) در PowerShell دقیقاً این دو دستور را اجرا کنید تا نسخهٔ ثبت‌شدهٔ گیت از فایل برگردد و همان نسخهٔ اجراشده شود:`,
        projectRoot ? `cd "${projectRoot}"` : 'cd "<پوشهٔ پروژه>"',
        `git checkout HEAD -- database/migrations/${fileName}`,
        `۲) اگر تغییر جدید لازم است، آن را اصلاح نکنید؛ همان تغییر را در یک فایل تازه با نام تاریخ‌دار جدید در مسیر ${migrationsDirPath} بنویسید.`,
        '۳) برنامه را یک‌بار با Ctrl+C متوقف کنید و دوباره با npm run dev روشن کنید.',
        '',
        'اگر نمی‌دانید نسخهٔ اجراشده چه بوده است، فایل را دست نزنید و از توسعه‌دهنده بخواهید مهاجرت تازه را بسازد؛ ویرایش فایل اجراشده می‌تواند پایگاه داده را با برنامه ناسازگار کند.',
      ]);
  }

  if (state === 'failed') {
    const isStaleRunning = reason === 'running-stale';
    const isPrevious = reason === 'failed-previous';
    const isMissingFile = reason === 'missing-file';
    const title = isMissingFile
      ? 'فایل یک مهاجرت اجراشده پیدا نمی‌شود؛ اجرا متوقف شد'
      : isStaleRunning
        ? 'یک مهاجرت قبلی ناتمام مانده است؛ پیش از ادامه این گام‌ها را انجام دهید'
        : isPrevious
          ? 'یک مهاجرت قبلاً شکست خورده است و دوباره خودکار اجرا نمی‌شود'
          : 'یک مهاجرت شکست خورد؛ مهاجرت‌های بعدی اجرا نشدند';
    const lines = [
      'چه شد؟',
      isMissingFile
        ? `فایل «${fileName}» در دفتر مهاجرت روی WorkDB ثبت شده، ولی در پوشهٔ ${migrationsDirPath} دیگر وجود ندارد؛ احتمالاً نامش عوض شده یا حذف شده است. برنامه هیچ مهاجرتی را دوباره اجرا نکرده و داده‌ای تغییر نکرده است.`
        : isStaleRunning
        ? `مهاجرت «${fileName}» در اجرای قبلی در وضعیت running مانده است؛ یعنی احتمالاً سرور وسط اجرا متوقف شده است. وضعیت واقعی WorkDB ممکن است کامل یا ناقص باشد و برنامه عمداً دوباره اجرایش نکرده است.`
        : isPrevious
          ? `مهاجرت «${fileName}» در اجرای قبلی شکست خورده و در دفتر مهاجرت failed ثبت شده است؛ برنامه عمداً دوباره اجرایش نکرده تا مشکل تکرار نشود.`
          : `مهاجرت «${fileName}» هنگام اجرا خطا داد؛ تراکنش بازِ همان دسته برگردانده شد و مهاجرت‌های بعدی اجرا نشدند.${applied.length ? ` مهاجرت‌های پیش از آن با موفقیت اعمال شده‌اند: ${applied.join('، ')}` : ''}`,
      result.message ? `علت ثبت‌شده: ${result.message}` : '',
      backupPath ? `پشتیبان پیش از اجرا: ${backupPath}` : '',
      '',
      'برای رفع مشکل، دقیقاً این گام‌ها را انجام دهید:',
      '۱) SSMS را باز کنید، به همان سروری که برنامه به آن وصل است (پیش‌فرض: .) و پایگاه WorkDB وصل شوید.',
      isStaleRunning
        ? '۲) این پرس‌وجو را اجرا کنید تا وضعیت ثبت‌شده دیده شود:'
        : '۲) این پرس‌وجو را اجرا کنید تا وضعیت و علت ثبت‌شده دیده شود:',
      ledgerCheck,
      isMissingFile
        ? `۳) در File Explorer دقیقاً همین فایل را از مسیر ثبت‌شده در گیت برگردانید و بعد برنامه را دوباره روشن کنید: در PowerShell این دستورها را اجرا کنید:`
        : isStaleRunning
        ? `۳) ساختارهایی را که فایل ${migrationsDirPath}\\${fileName} باید بسازد در پایگاه داده بررسی کنید. اگر کامل ساخته شده‌اند، فقط همان سطر دفتر را حذف کنید. اگر ناقص‌اند، باز هم همان سطر را حذف کنید تا برنامه با پشتیبان تازه و تراکنش، اجرا را از نو و کامل انجام دهد:`
        : '۳) پس از رفع علت خطا (مثل مجوز، مسیر پشتیبان یا تناقض ساختاری)، فقط سطر همین مهاجرت را در دفتر حذف کنید:',
      ...(isMissingFile
        ? [
            projectRoot ? `cd "${projectRoot}"` : 'cd "<پوشهٔ پروژه>"',
            `git checkout HEAD -- database/migrations/${fileName}`,
            'اگر فایل عمداً حذف یا جابه‌جا شده است، پیش از هر کاری با توسعه‌دهنده هماهنگ کنید؛ دفتر مهاجرت هنوز آن را اجراشده می‌داند.',
          ]
        : [ledgerDelete]),
      '۴) برنامه را یک‌بار با Ctrl+C متوقف کنید و دوباره با npm run dev روشن کنید؛ پشتیبان تازه گرفته می‌شود و مهاجرت دوباره اجرا می‌شود.',
      '۵) جایگزین دستی: می‌توانید فایل مهاجرت را در SSMS و روی WorkDB باز و با F5 اجرا کنید. اگر سطرش در دفتر وجود ندارد، کافی است برنامه را دوباره روشن کنید تا خودش به‌عنوان خط مبنای اجراشده ثبت شود؛ اگر سطرش با وضعیت failed هست، همان سطر را با دستور بالا حذف کنید و برنامه را روشن کنید.',
      '',
      ...restoreNote,
    ];
    return finish(title, 'error', lines.filter((l) => l !== ''));
  }

  return finish('نتیجهٔ مهاجرت‌های پایگاه داده مشخص نیست', 'warn', [
      'برنامه نتوانست نتیجهٔ اجرای خودکار مهاجرت‌ها را بخواند.',
      '',
      'برای اطمینان، دقیقاً این کارها را انجام دهید:',
      '۱) برنامه را یک‌بار کامل با Ctrl+C متوقف کنید.',
      '۲) SSMS را باز کنید، به سرور برنامه (پیش‌فرض: .) و پایگاه WorkDB وصل شوید و مطمئن شوید جدول‌های لازم برنامه، ازجمله dbo.SchemaMigration_tbl، وجود دارند.',
      '۳) برنامه را دوباره با npm run dev روشن کنید. اگر باز هم این پیام آمد، متن خطای پنجرهٔ PowerShell اجرای برنامه را نگه دارید و به توسعه‌دهنده بدهید.',
      `۴) راهنمای کامل همهٔ حالت‌ها در فایل راهنمای ثابت پروژه است: ${guidePath}`,
    ]);
}

// The downloadable Markdown version of a notice: same exact text, plus the
// full manual-restore SQL so the file alone is enough to recover safely.
export function buildMigrationNoticeMarkdown(result = {}) {
  const notice = buildMigrationNotice(result);
  const projectRoot = normalizeProjectRoot(result.projectRoot);
  const rootLine = projectRoot || '(ریشهٔ پروژهٔ جاری)';
  const backupPath = result.backupPath || `${rootLine}\\database\\backups\\WorkDB_before_migrations_YYYYMMDD_HHmmss.bak`;
  return [
    `# ${notice.title}`,
    '',
    ...String(notice.text).split('\n'),
    '',
    '## بازیابی کامل از پشتیبان (فقط دستی و با تأیید صریح؛ هرگز خودکار)',
    '',
    '> هشدار: بازگرداندن پشتیبان، داده‌های ثبت‌شده پس از زمان پشتیبان را حذف می‌کند. فقط در خرابی قطعی و پس از توقف کامل برنامه انجام شود.',
    '',
    '```sql',
    'USE [master];',
    'ALTER DATABASE [WorkDB] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;',
    `RESTORE DATABASE [WorkDB] FROM DISK = N'${String(backupPath).replace(/'/g, "''")}' WITH REPLACE, RECOVERY;`,
    'ALTER DATABASE [WorkDB] SET MULTI_USER;',
    '```',
    '',
    `مرجع کامل همهٔ حالت‌ها: ${notice.guidePath}`,
  ].join('\n');
}

export function migrationNoticeFileName(result = {}, date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
  const state = String(result.state || 'unknown').replace(/[^a-z0-9-]/gi, '-');
  return `migration-guide_${state}_${stamp}.md`;
}
