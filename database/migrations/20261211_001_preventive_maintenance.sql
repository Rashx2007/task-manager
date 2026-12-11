/* Preventive maintenance (PM) plans: recurring fixed-time inspection tasks.
   Run manually in the intended application database. Idempotent.
   Existing task/schedule/group data is not modified except for nullable additions.
   GO separators are required: objects created in one batch cannot be referenced
   later in the same batch (deferred name resolution).
   Re-run this file after updates: new columns/constraints are added when missing. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF OBJECT_ID(N'dbo.MaintenancePlan_tbl', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.MaintenancePlan_tbl (
        PlanID INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_MaintenancePlan_tbl PRIMARY KEY,
        Title NVARCHAR(200) NOT NULL,
        EquipmentName NVARCHAR(200) NULL,
        Description NVARCHAR(MAX) NULL,
        Responsible NVARCHAR(100) NULL,
        IntervalValue DECIMAL(5,1) NOT NULL,
        IntervalUnit NVARCHAR(10) NOT NULL,
        AnchorDueDateTime DATETIME NOT NULL,
        EndDueDateTime DATETIME NULL,
        DurationMinutes INT NOT NULL,
        IsActive BIT NOT NULL CONSTRAINT DF_MaintenancePlan_IsActive DEFAULT (1),
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_MaintenancePlan_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ModifiedAt DATETIME2(3) NOT NULL CONSTRAINT DF_MaintenancePlan_ModifiedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT CK_MaintenancePlan_Interval CHECK (
            (IntervalUnit = N'hour'  AND IntervalValue >= 0.5 AND IntervalValue <= 24 AND IntervalValue * 2 = CAST(IntervalValue * 2 AS INT))
            OR (IntervalUnit = N'day'   AND IntervalValue >= 1 AND IntervalValue <= 31 AND IntervalValue = CAST(IntervalValue AS INT))
            OR (IntervalUnit = N'week'  AND IntervalValue >= 1 AND IntervalValue <= 4  AND IntervalValue = CAST(IntervalValue AS INT))
            OR (IntervalUnit = N'month' AND IntervalValue >= 1 AND IntervalValue <= 12 AND IntervalValue = CAST(IntervalValue AS INT))
            OR (IntervalUnit = N'year'  AND IntervalValue >= 1 AND IntervalValue <= 5  AND IntervalValue = CAST(IntervalValue AS INT))),
        CONSTRAINT CK_MaintenancePlan_Duration CHECK (DurationMinutes >= 1),
        CONSTRAINT CK_MaintenancePlan_Range CHECK (EndDueDateTime IS NULL OR EndDueDateTime >= AnchorDueDateTime)
    );
END;
GO

-- Existing installations: allow fractional hourly intervals (0.5 steps).
-- The old CHECK depends on IntervalValue, so it must be dropped BEFORE altering the column.
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_MaintenancePlan_Interval')
    ALTER TABLE dbo.MaintenancePlan_tbl DROP CONSTRAINT CK_MaintenancePlan_Interval;
GO
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID(N'dbo.MaintenancePlan_tbl') AND name = N'IntervalValue' AND (precision <> 5 OR scale <> 1))
    ALTER TABLE dbo.MaintenancePlan_tbl ALTER COLUMN IntervalValue DECIMAL(5,1) NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_MaintenancePlan_Interval')
    ALTER TABLE dbo.MaintenancePlan_tbl ADD CONSTRAINT CK_MaintenancePlan_Interval CHECK (
        (IntervalUnit = N'hour'  AND IntervalValue >= 0.5 AND IntervalValue <= 24 AND IntervalValue * 2 = CAST(IntervalValue * 2 AS INT))
        OR (IntervalUnit = N'day'   AND IntervalValue >= 1 AND IntervalValue <= 31 AND IntervalValue = CAST(IntervalValue AS INT))
        OR (IntervalUnit = N'week'  AND IntervalValue >= 1 AND IntervalValue <= 4  AND IntervalValue = CAST(IntervalValue AS INT))
        OR (IntervalUnit = N'month' AND IntervalValue >= 1 AND IntervalValue <= 12 AND IntervalValue = CAST(IntervalValue AS INT))
        OR (IntervalUnit = N'year'  AND IntervalValue >= 1 AND IntervalValue <= 5  AND IntervalValue = CAST(IntervalValue AS INT)));
GO

-- Optional single-asset scope for a plan (NULL = every asset of the checklist type).
IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'AssetID') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD AssetID INT NULL;
GO
-- Asset_2_tbl has no primary key on AssetID in this database; a FK needs a unique
-- index on the referenced column first (AssetID is an identity, so values are unique).
IF OBJECT_ID(N'dbo.Asset_2_tbl', N'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Asset_2_AssetID' AND object_id = OBJECT_ID(N'dbo.Asset_2_tbl'))
    CREATE UNIQUE INDEX UX_Asset_2_AssetID ON dbo.Asset_2_tbl (AssetID);
GO
IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_MaintenancePlan_Asset')
    ALTER TABLE dbo.MaintenancePlan_tbl ADD CONSTRAINT FK_MaintenancePlan_Asset
        FOREIGN KEY (AssetID) REFERENCES dbo.Asset_2_tbl (AssetID);
GO

IF COL_LENGTH(N'dbo.Tsk_tbl', N'MaintenancePlanID') IS NULL
    ALTER TABLE dbo.Tsk_tbl ADD MaintenancePlanID INT NULL;
GO

IF COL_LENGTH(N'dbo.Tsk_tbl', N'MaintenanceOccurrenceKey') IS NULL
    ALTER TABLE dbo.Tsk_tbl ADD MaintenanceOccurrenceKey NVARCHAR(100) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Tsk_MaintenanceOccurrence' AND object_id = OBJECT_ID(N'dbo.Tsk_tbl'))
    CREATE UNIQUE INDEX UX_Tsk_MaintenanceOccurrence
        ON dbo.Tsk_tbl (MaintenancePlanID, MaintenanceOccurrenceKey)
        WHERE MaintenancePlanID IS NOT NULL;
GO

IF OBJECT_ID(N'dbo.ChecklistTemplate_tbl', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChecklistTemplate_tbl (
        TemplateID INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ChecklistTemplate_tbl PRIMARY KEY,
        EquipmentType NVARCHAR(200) NOT NULL,
        Title NVARCHAR(200) NOT NULL,
        Description NVARCHAR(MAX) NULL,
        IntervalValue DECIMAL(5,1) NOT NULL,
        IntervalUnit NVARCHAR(10) NOT NULL,
        DurationMinutes INT NOT NULL,
        IsActive BIT NOT NULL CONSTRAINT DF_ChecklistTemplate_IsActive DEFAULT (1),
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_ChecklistTemplate_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ModifiedAt DATETIME2(3) NOT NULL CONSTRAINT DF_ChecklistTemplate_ModifiedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT CK_ChecklistTemplate_Title CHECK (LEN(LTRIM(RTRIM(Title))) > 0 AND LEN(LTRIM(RTRIM(EquipmentType))) > 0),
        CONSTRAINT CK_ChecklistTemplate_Interval CHECK (
            (IntervalUnit = N'hour'  AND IntervalValue >= 0.5 AND IntervalValue <= 24 AND IntervalValue * 2 = CAST(IntervalValue * 2 AS INT))
            OR (IntervalUnit = N'day'   AND IntervalValue >= 1 AND IntervalValue <= 31 AND IntervalValue = CAST(IntervalValue AS INT))
            OR (IntervalUnit = N'week'  AND IntervalValue >= 1 AND IntervalValue <= 4  AND IntervalValue = CAST(IntervalValue AS INT))
            OR (IntervalUnit = N'month' AND IntervalValue >= 1 AND IntervalValue <= 12 AND IntervalValue = CAST(IntervalValue AS INT))
            OR (IntervalUnit = N'year'  AND IntervalValue >= 1 AND IntervalValue <= 5  AND IntervalValue = CAST(IntervalValue AS INT))),
        CONSTRAINT CK_ChecklistTemplate_Duration CHECK (DurationMinutes >= 1)
    );
END;
GO

-- Existing installations: template cadence + mandatory duration (defaults backfill old rows).
IF COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'IntervalValue') IS NULL
    ALTER TABLE dbo.ChecklistTemplate_tbl ADD IntervalValue DECIMAL(5,1) NOT NULL
        CONSTRAINT DF_ChecklistTemplate_IntervalValue DEFAULT (1);
GO
IF COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'IntervalUnit') IS NULL
    ALTER TABLE dbo.ChecklistTemplate_tbl ADD IntervalUnit NVARCHAR(10) NOT NULL
        CONSTRAINT DF_ChecklistTemplate_IntervalUnit DEFAULT (N'day');
GO
IF COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'DurationMinutes') IS NULL
    ALTER TABLE dbo.ChecklistTemplate_tbl ADD DurationMinutes INT NOT NULL
        CONSTRAINT DF_ChecklistTemplate_DurationMinutes DEFAULT (15);
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_ChecklistTemplate_Interval')
    ALTER TABLE dbo.ChecklistTemplate_tbl ADD CONSTRAINT CK_ChecklistTemplate_Interval CHECK (
        (IntervalUnit = N'hour'  AND IntervalValue >= 0.5 AND IntervalValue <= 24 AND IntervalValue * 2 = CAST(IntervalValue * 2 AS INT))
        OR (IntervalUnit = N'day'   AND IntervalValue >= 1 AND IntervalValue <= 31 AND IntervalValue = CAST(IntervalValue AS INT))
        OR (IntervalUnit = N'week'  AND IntervalValue >= 1 AND IntervalValue <= 4  AND IntervalValue = CAST(IntervalValue AS INT))
        OR (IntervalUnit = N'month' AND IntervalValue >= 1 AND IntervalValue <= 12 AND IntervalValue = CAST(IntervalValue AS INT))
        OR (IntervalUnit = N'year'  AND IntervalValue >= 1 AND IntervalValue <= 5  AND IntervalValue = CAST(IntervalValue AS INT)));
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = N'CK_ChecklistTemplate_Duration')
    ALTER TABLE dbo.ChecklistTemplate_tbl ADD CONSTRAINT CK_ChecklistTemplate_Duration CHECK (DurationMinutes >= 1);
GO

-- One checklist per equipment type and cadence.
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ChecklistTemplate_TypeCadence' AND object_id = OBJECT_ID(N'dbo.ChecklistTemplate_tbl'))
    CREATE UNIQUE INDEX UX_ChecklistTemplate_TypeCadence
        ON dbo.ChecklistTemplate_tbl (EquipmentType, IntervalValue, IntervalUnit);
GO

IF OBJECT_ID(N'dbo.ChecklistItem_tbl', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ChecklistItem_tbl (
        ItemID INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_ChecklistItem_tbl PRIMARY KEY,
        TemplateID INT NOT NULL CONSTRAINT FK_ChecklistItem_Template FOREIGN KEY (TemplateID) REFERENCES dbo.ChecklistTemplate_tbl (TemplateID),
        Ordinal INT NOT NULL,
        ItemText NVARCHAR(MAX) NOT NULL,
        HoursText NVARCHAR(100) NULL,
        Note NVARCHAR(MAX) NULL,
        CONSTRAINT UQ_ChecklistItem_Ordinal UNIQUE (TemplateID, Ordinal)
    );
END;
GO

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'TemplateID') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD TemplateID INT NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = N'FK_MaintenancePlan_Template')
    ALTER TABLE dbo.MaintenancePlan_tbl ADD CONSTRAINT FK_MaintenancePlan_Template
        FOREIGN KEY (TemplateID) REFERENCES dbo.ChecklistTemplate_tbl (TemplateID);
GO

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
