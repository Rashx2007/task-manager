/* چند چک‌لیست با یک نوع دستگاه، زیرنوع و تناوب ولی عنوان متفاوت.
   نمونه: «چک‌لیست سالانه چیلر» (راه‌اندازی) و «چک‌لیست سالانه خاموشی چیلر» هر دو سالانه‌اند.
   کلید یکتای قبلی فقط نوع/زیرنوع/تناوب بود و اجازهٔ چنین چک‌لیست‌هایی را نمی‌داد. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ChecklistTemplate_TypeSubtypeCadence' AND object_id = OBJECT_ID(N'dbo.ChecklistTemplate_tbl'))
    DROP INDEX UX_ChecklistTemplate_TypeSubtypeCadence ON dbo.ChecklistTemplate_tbl;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ChecklistTemplate_TypeSubtypeCadenceTitle' AND object_id = OBJECT_ID(N'dbo.ChecklistTemplate_tbl'))
    CREATE UNIQUE INDEX UX_ChecklistTemplate_TypeSubtypeCadenceTitle
        ON dbo.ChecklistTemplate_tbl (EquipmentType, EquipmentSubtype, IntervalValue, IntervalUnit, Title);
GO

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
