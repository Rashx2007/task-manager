/* Initial data: monthly boiler checklist converted from «برنامه ماهیانه دیگ ها.xlsx».
   Run after 20261211_001_preventive_maintenance.sql in SSMS on WorkDB. Idempotent:
   if a template with this title already exists, nothing is inserted.
   The source sheet states «زمان مورد نیاز برای هر دستگاه: 20 دقیقه»; that value is
   stored as the checklist's own estimate (DurationMinutes). The occurrence task
   duration is still entered separately when the plan is registered in the app. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.ChecklistTemplate_tbl WHERE Title = N'چک‌لیست ماهانه دیگ بخار')
BEGIN
    INSERT INTO dbo.ChecklistTemplate_tbl (EquipmentType, Title, Description, IntervalValue, IntervalUnit, DurationMinutes, IsActive)
    VALUES (N'دیگ بخار', N'چک‌لیست ماهانه دیگ بخار', N'برنامه ماهانه سرویس دیگ‌های بخار؛ تبدیل‌شده از فایل اکسل برنامه ماهیانه دیگ‌ها.', 1, N'month', 20, 1);

    DECLARE @TemplateID INT = SCOPE_IDENTITY();

    INSERT INTO dbo.ChecklistItem_tbl (TemplateID, Ordinal, ItemText, HoursText, ParameterName, ParameterValue, Note) VALUES
    (@TemplateID, 1, N'دریچه ورود هوا به فن', NULL, NULL, NULL, NULL),
    (@TemplateID, 2, N'فن', NULL, NULL, NULL, NULL),
    (@TemplateID, 3, N'سیم‌کشی فن', NULL, NULL, NULL, NULL),
    (@TemplateID, 4, N'کانال هوا', NULL, NULL, NULL, NULL),
    (@TemplateID, 5, N'پیچ‌های کانال هوا', NULL, NULL, NULL, NULL),
    (@TemplateID, 6, N'دمپر هوا', NULL, NULL, NULL, NULL),
    (@TemplateID, 7, N'موتور دمپر', NULL, NULL, NULL, NULL),
    (@TemplateID, 8, N'گریسکاری یاتاقان‌های فن هوا', NULL, NULL, NULL, NULL),
    (@TemplateID, 9, N'گریسکاری موتورهای الکتریکی', NULL, NULL, NULL, NULL),
    (@TemplateID, 10, N'شیر هواگیری', NULL, NULL, NULL, NULL),
    (@TemplateID, 11, N'شیر بلودان و لوله‌کشی آن', NULL, NULL, NULL, NULL),
    (@TemplateID, 12, N'شیر نمونه‌گیری', NULL, NULL, NULL, NULL),
    (@TemplateID, 13, N'پمپ تغذیه (از نظر نشتی و ایجاد سروصدا)', NULL, NULL, NULL, NULL),
    (@TemplateID, 14, N'نظافت صافی پمپ آب', NULL, NULL, NULL, NULL),
    (@TemplateID, 15, N'بازدید و شستشوی فیلتر سوخت', NULL, NULL, NULL, NULL),
    (@TemplateID, 16, N'شیرهای مرتبط پمپ تغذیه و لوله‌های مرتبط', NULL, NULL, NULL, NULL),
    (@TemplateID, 17, N'سطح گازوئیل مخزن اصلی', NULL, 'سطح', NULL, NULL),
    (@TemplateID, 18, N'اطمینان از صحت عملکرد کنترلر سطح آب دیگ', NULL, NULL, NULL, NULL),
    (@TemplateID, 19, N'ترموستات دودکش (اگزوز)', NULL, NULL, NULL, NULL),
    (@TemplateID, 20, N'ترموستات دیگ', NULL, NULL, NULL, NULL),
    (@TemplateID, 21, N'کنترلرهای فشار', NULL, NULL, NULL, NULL),
    (@TemplateID, 22, N'سیستم رؤیت یا تأیید شعله', NULL, NULL, NULL, NULL),
    (@TemplateID, 23, N'نشانگرهای فشار گاز', NULL, NULL, NULL, NULL),
    (@TemplateID, 24, N'اتصالات مسی در اجزای خط گاز', NULL, NULL, NULL, NULL),
    (@TemplateID, 25, N'شعله‌پخش‌کن', NULL, NULL, NULL, NULL),
    (@TemplateID, 26, N'سیستم پیلوت و ترانس جرقه', NULL, NULL, NULL, NULL),
    (@TemplateID, 27, N'وضعیت واشر درها', NULL, NULL, NULL, NULL),
    (@TemplateID, 28, N'پایه‌های دیگ', NULL, NULL, NULL, NULL),
    (@TemplateID, 29, N'عدم زنگ‌زدگی و پوسیدگی در کلیه اجزای بدنه دیگ', NULL, NULL, NULL, NULL),
    (@TemplateID, 30, N'دریچه‌های منهول، هندهول و..', NULL, NULL, NULL, NULL),
    (@TemplateID, 31, N'پلکان آدم‌رو و نرده‌های مربوطه', NULL, NULL, NULL, NULL),
    (@TemplateID, 32, N'دریچه پشت دیگ (آتشخوار)', NULL, NULL, NULL, NULL),
    (@TemplateID, 33, N'خطوط لوله تخلیه شیر اطمینان', NULL, NULL, NULL, NULL),
    (@TemplateID, 34, N'خط تخلیه گاز', NULL, NULL, NULL, NULL);
END;

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
