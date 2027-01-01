/* گروه‌بندی کارهای رخداد نگهداشت و استقلال پیگیری.
   - GroupScope: مبنای گروه‌بندی کارهای یک رخداد؛ خالی/«subtype» = بر اساس زیرنوع دستگاه (رفتار قبلی)،
     «building» = یک گروه برای هر ساختمان، «none» = بدون گروه‌بندی.
   - IndependentFollowUp: وقتی ۱ باشد، اعضای گروه پیگیری مستقل دارند (SyncEnabled = 0)
     یعنی بستن یا جابه‌جایی یک کار، وضعیت بقیه را تغییر نمی‌دهد.
   افزایشی و بی‌خطر برای داده‌های موجود. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'GroupScope') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD GroupScope NVARCHAR(20) NOT NULL
        CONSTRAINT DF_MaintenancePlan_GroupScope DEFAULT (N'subtype');
GO

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'IndependentFollowUp') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD IndependentFollowUp BIT NOT NULL
        CONSTRAINT DF_MaintenancePlan_IndependentFollowUp DEFAULT (0);
GO

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
