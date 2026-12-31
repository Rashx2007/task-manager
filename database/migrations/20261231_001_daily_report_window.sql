/* پنجرهٔ تهیهٔ گزارش روزانه پیش از پایان ساعت کاری.
   DailyReportMinutes = چند دقیقه پیش از پایان کار برای تهیه/ارسال گزارش روزانه رزرو شود.
   مقدار پیش‌فرض ۳۰ دقیقه؛ اگر ستون از قبل باشد، دست‌نخورده می‌ماند. Idempotent. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.Set_tbl', N'DailyReportMinutes') IS NULL
BEGIN
    ALTER TABLE dbo.Set_tbl ADD DailyReportMinutes INT NULL;
END;

UPDATE dbo.Set_tbl
SET DailyReportMinutes = 30
WHERE SetID = 1001 AND DailyReportMinutes IS NULL;

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
