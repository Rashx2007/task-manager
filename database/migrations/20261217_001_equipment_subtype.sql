/* Equipment subtype for preventive-maintenance checklists, plans and assets.
   A checklist can target one subtype of an equipment type (or all subtypes when
   EquipmentSubtype is empty). Maintenance occurrences are grouped per subtype.
   Incremental and idempotent; existing rows keep an empty subtype. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.Asset_2_tbl', N'Subtype') IS NULL
    ALTER TABLE dbo.Asset_2_tbl ADD Subtype NVARCHAR(100) NULL;
GO

IF COL_LENGTH(N'dbo.ChecklistTemplate_tbl', N'EquipmentSubtype') IS NULL
    ALTER TABLE dbo.ChecklistTemplate_tbl ADD EquipmentSubtype NVARCHAR(100) NOT NULL
        CONSTRAINT DF_ChecklistTemplate_EquipmentSubtype DEFAULT (N'');
GO

IF COL_LENGTH(N'dbo.MaintenancePlan_tbl', N'EquipmentSubtype') IS NULL
    ALTER TABLE dbo.MaintenancePlan_tbl ADD EquipmentSubtype NVARCHAR(100) NULL;
GO

-- One checklist per equipment type + subtype + cadence. The old index blocked a
-- second subtype for the same type and cadence, so it is replaced.
IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ChecklistTemplate_TypeCadence' AND object_id = OBJECT_ID(N'dbo.ChecklistTemplate_tbl'))
    DROP INDEX UX_ChecklistTemplate_TypeCadence ON dbo.ChecklistTemplate_tbl;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_ChecklistTemplate_TypeSubtypeCadence' AND object_id = OBJECT_ID(N'dbo.ChecklistTemplate_tbl'))
    CREATE UNIQUE INDEX UX_ChecklistTemplate_TypeSubtypeCadence
        ON dbo.ChecklistTemplate_tbl (EquipmentType, EquipmentSubtype, IntervalValue, IntervalUnit);
GO

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
