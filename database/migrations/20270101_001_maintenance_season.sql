/* سازوکار فصلی برنامهٔ نگهداشت.
   یک برنامه می‌تواند فقط در بازه‌ای از سال شمسی فعال باشد؛ مثلاً چیلر و برج خنک‌کننده
   از اول اردیبهشت تا اول آبان ('02/01' .. '08/01') و مبدل‌های حرارتی از اواسط آبان تا
   پایان فروردین ('08/15' .. '01/31').
   - SeasonStartMonthDay / SeasonEndMonthDay: «MM/DD» شمسی؛ پایان، انحصاری است
     (روز پایان هنوز بیرون از فصل است).
   - SeasonLastWorkDate: «آخرین روز کار» فصل جاری که کاربر ثبت می‌کند؛ پایان فصل از پیش
     قطعی نیست و با همین تاریخ بسته می‌شود و رخداد بعدی به شروع فصل بعد می‌رود.
   افزایشی و بدون خطر برای داده‌های موجود؛ برنامه‌های فعلی بدون فصل می‌مانند. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonStartMonthDay') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD SeasonStartMonthDay CHAR(5) NULL;
GO

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonEndMonthDay') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD SeasonEndMonthDay CHAR(5) NULL;
GO

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonLastWorkDate') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD SeasonLastWorkDate DATE NULL;
GO

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'SeasonEnabled') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD SeasonEnabled BIT NOT NULL
        CONSTRAINT DF_MaintenancePlan_SeasonEnabled DEFAULT (0);
GO

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
