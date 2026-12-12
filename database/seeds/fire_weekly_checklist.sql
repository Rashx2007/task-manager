/* Initial data: weekly fire-systems inspection checklist, transcribed from the printed
   PDF forms «برنامه هفتگی بازدید و سرویس رایزر و فایرباکس و کپسول آتش‌نشانی» and
   «... و کولرهای گازی». The four items are identical in both PDFs.
   Run after 20261211_001_preventive_maintenance.sql in SSMS on WorkDB. Idempotent:
   if a template with this title already exists, nothing is inserted.
   The source sheets contain no stated duration, so the checklist estimate is
   stored as 30 minutes; each occurrence task's duration is entered separately
   when its plan is registered in the app. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.ChecklistTemplate_tbl WHERE Title = N'چک‌لیست هفتگی رایزر و فایرباکس و کپسول آتش‌نشانی')
BEGIN
    INSERT INTO dbo.ChecklistTemplate_tbl (EquipmentType, Title, Description, IntervalValue, IntervalUnit, DurationMinutes, IsActive)
    VALUES (N'رایزر و فایرباکس و کپسول آتش‌نشانی', N'چک‌لیست هفتگی رایزر و فایرباکس و کپسول آتش‌نشانی', N'بازدید و سرویس هفتگی رایزرها، فایرباکس‌ها و کپسول‌های آتش‌نشانی؛ متن موارد عین فرم چاپی پیوست است.', 1, N'week', 30, 1);

    DECLARE @TemplateID INT = SCOPE_IDENTITY();

    INSERT INTO dbo.ChecklistItem_tbl (TemplateID, Ordinal, ItemText, HoursText, ParameterName, ParameterValue, Note) VALUES
    (@TemplateID, 1, N'رایزرهای فن کوئل و برج‌ها', NULL, NULL, NULL, NULL),
    (@TemplateID, 2, N'کانال‌کشی هواسازها', NULL, NULL, NULL, NULL),
    (@TemplateID, 3, N'مسیرهای لوله‌کشی آبرسانی و فاضلاب و آب باران و آتش‌نشانی', NULL, NULL, NULL, NULL),
    (@TemplateID, 4, N'فایرباکس‌ها و کپسول‌ها', NULL, NULL, NULL, NULL);
END;

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
