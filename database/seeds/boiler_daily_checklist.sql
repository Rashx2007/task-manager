/* Initial data: daily boiler checklist template extracted from the paper daily service sheet.
   Run after 20261211_001_preventive_maintenance.sql in SSMS on WorkDB. Idempotent:
   if a template with this title already exists, nothing is inserted. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF NOT EXISTS (SELECT 1 FROM dbo.ChecklistTemplate_tbl WHERE Title = N'چک‌لیست روزانه دیگ بخار')
BEGIN
    INSERT INTO dbo.ChecklistTemplate_tbl (EquipmentType, Title, Description, IntervalValue, IntervalUnit, DurationMinutes, IsActive)
    VALUES (N'دیگ بخار', N'چک‌لیست روزانه دیگ بخار', N'برنامه روزانه سرویس دیگ‌های بخار؛ موارد ۱ تا ۷ و ثبت آمپر در هر سه نوبت ساعت ۷، ۱۵ و ۲۳ انجام می‌شوند.', 1, N'day', 15, 1);

    DECLARE @TemplateID INT = SCOPE_IDENTITY();

    INSERT INTO dbo.ChecklistItem_tbl (TemplateID, Ordinal, ItemText, HoursText, Note) VALUES
    (@TemplateID, 1, N'باز و بسته کردن و رسوب‌زدایی شیرهای آب‌نما و نظافت شیشه‌های آب‌نمای دیگ', N'7، 15، 23', N'شیشه آب‌نما: بسته به میزان فعال بودن دیگ، در حدود هر ۶ ساعت یک‌بار شیر ورودی آب به داخل شیشه‌های آب‌نما را ببندید و شیر تخلیه آن را باز نمایید؛ بخار باید به‌سرعت از شیشه‌ها عبور نماید. اجازه دهید برای مدت ۱۵ تا ۳۰ ثانیه بخار خارج شود. شیر تخلیه آب‌نما را ببندید و شیر ورودی آن را باز کنید؛ آب باید به‌سرعت داخل شیشه‌های آب‌نما شود و اگر این عمل به‌کندی انجام گرفت، یکی از مجراها گرفته شده است که باید در اولین فرصت رفع اشکال شود. لازم است در تمیزی شیشه‌های آب‌نما و لوله شیشه‌ای آن دقت شود.'),
    (@TemplateID, 2, N'بلودان دیگ', N'7، 15، 23', N'شیر تخلیه (Blow Down): نسبت به زمان فعال بودن دیگ، حداقل هر ۸ ساعت یک بار، در حالتی که دیگ تحت فشار است، باید به مدت ۳۰ ثانیه فعال شود تا رسوبات داخل دیگ تخلیه و از تجمع لجن در کف دیگ جلوگیری گردد.'),
    (@TemplateID, 3, N'سرویس شیر مرحله‌ای کنترلر سطح', N'7، 15، 23', N'نسبت به زمان فعال بودن دیگ برای سلامت شیر و کنترلر سطح آب دیگ، لازم است حداقل در هر ۸ ساعت یک‌بار شیر باز و بسته شود تا داخل محفظه شناور و مسیرهای ریز کنترلر سطح کاملاً از رسوبات تخلیه شود.'),
    (@TemplateID, 4, N'عملکرد مشعل را از نظر شعله کم و زیاد، دود و صدا و حالت روشن شدن بررسی کنید.', N'7، 15، 23', N'نظافت فنجانک مشعل به‌وسیله گازوئیل یا مواد شوینده نفتی و پارچه انجام شود؛ تمیز کردن فنجانک یا پودرکننده سوخت توسط ابزار نوک‌تیز اکیداً ممنوع است و باید از کاردک چوبی برای تمیز کردن استفاده کرد؛ در غیر این صورت فنجانک از بالانس خارج شده و باید آن را تعویض کرد.'),
    (@TemplateID, 5, N'سطح آب', N'7، 15، 23', NULL),
    (@TemplateID, 6, N'فشار', N'7، 15، 23', NULL),
    (@TemplateID, 7, N'دما', N'7، 15، 23', NULL),
    (@TemplateID, 8, N'ثبت میزان آمپر مصرفی (آمپر نامی: ...)', N'7، 15، 23', NULL),
    (@TemplateID, 9, N'دمای اگزاست', N'7', NULL),
    (@TemplateID, 10, N'عدم نشتی آب و بخار', NULL, NULL),
    (@TemplateID, 11, N'حرارت الکتروموتور فن', NULL, NULL),
    (@TemplateID, 12, N'اطمینان از صحت عملکرد شیر یک‌طرفه تغذیه آب', NULL, N'بلافاصله پس از خاموش شدن پمپ، لوله ارتباطی بین شیر یک‌طرفه و پمپ را از نظر حرارت کنترل کنید تا از عدم برگشت آب و بخار به پمپ اطمینان حاصل کنید.'),
    (@TemplateID, 13, N'فشار گاز قبل از رگلاتور', NULL, NULL),
    (@TemplateID, 14, N'فشار گاز بعد از رگلاتور', NULL, NULL),
    (@TemplateID, 15, N'شیشه‌ها و شیرهای آب‌نما', NULL, NULL),
    (@TemplateID, 16, N'کنترلرهای سطح', NULL, NULL),
    (@TemplateID, 17, N'نظافت شیشه بازدید شعله در عقب دیگ', NULL, NULL),
    (@TemplateID, 18, N'سطح گازوئیل مخزن روزانه', NULL, NULL),
    (@TemplateID, 19, N'عدم لرزش دیگ', NULL, NULL),
    (@TemplateID, 20, N'سایر اجزای دیگ', NULL, NULL),
    (@TemplateID, 21, N'نظافت دیگ و مشعل', NULL, NULL);
END;

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
