/* Preventive maintenance (PM) plans: recurring fixed-time inspection tasks.
   Run manually in the intended application database. Idempotent.
   Existing task/schedule/group data is not modified except for nullable additions.
   GO separators are required: objects created in one batch cannot be referenced
   later in the same batch (deferred name resolution). */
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
        IntervalValue INT NOT NULL,
        IntervalUnit NVARCHAR(10) NOT NULL,
        AnchorDueDateTime DATETIME NOT NULL,
        EndDueDateTime DATETIME NULL,
        DurationMinutes INT NOT NULL,
        IsActive BIT NOT NULL CONSTRAINT DF_MaintenancePlan_IsActive DEFAULT (1),
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_MaintenancePlan_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ModifiedAt DATETIME2(3) NOT NULL CONSTRAINT DF_MaintenancePlan_ModifiedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT CK_MaintenancePlan_Interval CHECK (IntervalValue >= 1 AND IntervalUnit IN (N'day', N'week', N'month', N'year')),
        CONSTRAINT CK_MaintenancePlan_Duration CHECK (DurationMinutes >= 1),
        CONSTRAINT CK_MaintenancePlan_Range CHECK (EndDueDateTime IS NULL OR EndDueDateTime >= AnchorDueDateTime)
    );
END;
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
        IsActive BIT NOT NULL CONSTRAINT DF_ChecklistTemplate_IsActive DEFAULT (1),
        CreatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_ChecklistTemplate_CreatedAt DEFAULT (SYSUTCDATETIME()),
        ModifiedAt DATETIME2(3) NOT NULL CONSTRAINT DF_ChecklistTemplate_ModifiedAt DEFAULT (SYSUTCDATETIME()),
        CONSTRAINT CK_ChecklistTemplate_Title CHECK (LEN(LTRIM(RTRIM(Title))) > 0 AND LEN(LTRIM(RTRIM(EquipmentType))) > 0)
    );
END;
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
