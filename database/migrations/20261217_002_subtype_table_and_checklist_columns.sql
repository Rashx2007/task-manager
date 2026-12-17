/* Equipment subtype master table and diverse checklist item columns.
   - dbo.EquipmentSubtype_tbl stores each subtype under its main equipment type
     (EquipmentType = Asset_2_tbl.AssetName value).
   - Existing asset/template subtypes are copied into the table.
   - ChecklistItem_tbl gets optional columns for different checklist kinds:
     Section, ParameterType, Unit, ExpectedValue, Method, Reference, DayOfWeek.
   Incremental and idempotent. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.EquipmentSubtype_tbl', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.EquipmentSubtype_tbl (
        SubtypeID INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_EquipmentSubtype_tbl PRIMARY KEY,
        EquipmentType NVARCHAR(200) NOT NULL,
        Title NVARCHAR(100) NOT NULL,
        IsActive BIT NOT NULL CONSTRAINT DF_EquipmentSubtype_IsActive DEFAULT (1),
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_EquipmentSubtype_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ModifiedAt DATETIME2(3) NOT NULL CONSTRAINT DF_EquipmentSubtype_ModifiedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT CK_EquipmentSubtype_NotBlank CHECK (LEN(LTRIM(RTRIM(EquipmentType))) > 0 AND LEN(LTRIM(RTRIM(Title))) > 0)
    );
END;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_EquipmentSubtype_TypeTitle' AND object_id = OBJECT_ID(N'dbo.EquipmentSubtype_tbl'))
    CREATE UNIQUE INDEX UX_EquipmentSubtype_TypeTitle ON dbo.EquipmentSubtype_tbl (EquipmentType, Title);
GO

-- Copy subtypes already entered on assets, checklists and plans into the master table.
INSERT INTO dbo.EquipmentSubtype_tbl (EquipmentType, Title)
SELECT DISTINCT src.EquipmentType, src.Title
FROM (
    SELECT LTRIM(RTRIM(AssetName)) AS EquipmentType, LTRIM(RTRIM(Subtype)) AS Title
    FROM dbo.Asset_2_tbl WHERE Subtype IS NOT NULL AND LTRIM(RTRIM(Subtype)) <> N''
    UNION
    SELECT LTRIM(RTRIM(EquipmentType)), LTRIM(RTRIM(EquipmentSubtype))
    FROM dbo.ChecklistTemplate_tbl WHERE EquipmentSubtype IS NOT NULL AND LTRIM(RTRIM(EquipmentSubtype)) <> N''
    UNION
    SELECT LTRIM(RTRIM(EquipmentName)), LTRIM(RTRIM(EquipmentSubtype))
    FROM dbo.MaintenancePlan_tbl WHERE EquipmentName IS NOT NULL AND EquipmentSubtype IS NOT NULL AND LTRIM(RTRIM(EquipmentSubtype)) <> N''
) AS src
WHERE src.EquipmentType <> N'' AND src.Title <> N''
  AND NOT EXISTS (
      SELECT 1 FROM dbo.EquipmentSubtype_tbl t
      WHERE t.EquipmentType = src.EquipmentType AND t.Title = src.Title
  );
GO

IF COL_LENGTH(N'dbo.ChecklistItem_tbl', N'Section') IS NULL
    ALTER TABLE dbo.ChecklistItem_tbl ADD Section NVARCHAR(200) NULL;
GO
IF COL_LENGTH(N'dbo.ChecklistItem_tbl', N'ParameterType') IS NULL
    ALTER TABLE dbo.ChecklistItem_tbl ADD ParameterType NVARCHAR(50) NULL;
GO
IF COL_LENGTH(N'dbo.ChecklistItem_tbl', N'Unit') IS NULL
    ALTER TABLE dbo.ChecklistItem_tbl ADD Unit NVARCHAR(50) NULL;
GO
IF COL_LENGTH(N'dbo.ChecklistItem_tbl', N'ExpectedValue') IS NULL
    ALTER TABLE dbo.ChecklistItem_tbl ADD ExpectedValue NVARCHAR(200) NULL;
GO
IF COL_LENGTH(N'dbo.ChecklistItem_tbl', N'Method') IS NULL
    ALTER TABLE dbo.ChecklistItem_tbl ADD Method NVARCHAR(500) NULL;
GO
IF COL_LENGTH(N'dbo.ChecklistItem_tbl', N'Reference') IS NULL
    ALTER TABLE dbo.ChecklistItem_tbl ADD Reference NVARCHAR(200) NULL;
GO
IF COL_LENGTH(N'dbo.ChecklistItem_tbl', N'DayOfWeek') IS NULL
    ALTER TABLE dbo.ChecklistItem_tbl ADD DayOfWeek NVARCHAR(100) NULL;
GO

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
