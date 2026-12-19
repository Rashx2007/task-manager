/* Backfill maintenance-task fields and the default applicant's role.
   - Requester of every maintenance task = «شرقی».
   - Functor = the plan's Responsible person, when a plan has one and the task has no functor yet.
   - Task type of every maintenance task = «PM نگهداری پیشگیرانه».
   - Role (OfficeName) of «شرقی» = «کارشناس نگهداشت تأسیسات مکانیکی».
   Existing values on other fields are not changed. Idempotent. */
SET XACT_ABORT ON;
BEGIN TRANSACTION;

DECLARE @ApplicantName NVARCHAR(60) = N'شرقی';
DECLARE @ApplicantRole NVARCHAR(40) = N'کارشناس نگهداشت تأسیسات مکانیکی';
DECLARE @PmType NVARCHAR(20) = N'PM نگهداری پیشگیرانه';
DECLARE @ApplicantID INT;

SELECT TOP (1) @ApplicantID = PersonID
FROM dbo.Persons_tbl
WHERE LTRIM(RTRIM(PersonName)) = @ApplicantName
ORDER BY PersonID DESC;

IF @ApplicantID IS NULL
BEGIN
    INSERT INTO dbo.Persons_tbl (PersonName, OfficeName) VALUES (@ApplicantName, @ApplicantRole);
    SET @ApplicantID = CONVERT(INT, SCOPE_IDENTITY());
END
ELSE
BEGIN
    UPDATE dbo.Persons_tbl SET OfficeName = @ApplicantRole WHERE PersonID = @ApplicantID;
END;

-- Make sure every plan responsible name exists as a person.
INSERT INTO dbo.Persons_tbl (PersonName)
SELECT DISTINCT LTRIM(RTRIM(p.Responsible))
FROM dbo.MaintenancePlan_tbl p
WHERE p.Responsible IS NOT NULL AND LTRIM(RTRIM(p.Responsible)) <> N''
  AND NOT EXISTS (
    SELECT 1 FROM dbo.Persons_tbl x
    WHERE LTRIM(RTRIM(x.PersonName)) = LTRIM(RTRIM(p.Responsible))
  );

-- Fix the maintenance tasks themselves.
UPDATE t
SET t.tskType = @PmType,
    t.ApplicantID = CASE WHEN t.ApplicantID IS NULL THEN @ApplicantID ELSE t.ApplicantID END,
    t.FunctorID = CASE WHEN t.FunctorID IS NULL AND fp.PersonID IS NOT NULL THEN fp.PersonID ELSE t.FunctorID END
FROM dbo.Tsk_tbl t
INNER JOIN dbo.MaintenancePlan_tbl p ON p.PlanID = t.MaintenancePlanID
OUTER APPLY (
    SELECT TOP (1) x.PersonID
    FROM dbo.Persons_tbl x
    WHERE p.Responsible IS NOT NULL AND LTRIM(RTRIM(p.Responsible)) <> N''
      AND LTRIM(RTRIM(x.PersonName)) = LTRIM(RTRIM(p.Responsible))
    ORDER BY x.PersonID
) fp
WHERE t.MaintenancePlanID IS NOT NULL;

-- Bring the applicant/functor link rows in line with the task rows.
UPDATE af
SET af.ApplicantID = CASE WHEN af.ApplicantID IS NULL OR LTRIM(RTRIM(af.ApplicantID)) = N'' THEN CAST(@ApplicantID AS NVARCHAR(20)) ELSE af.ApplicantID END,
    af.FunctorID = CASE WHEN (af.FunctorID IS NULL OR LTRIM(RTRIM(af.FunctorID)) = N'') AND t.FunctorID IS NOT NULL THEN CAST(t.FunctorID AS NVARCHAR(20)) ELSE af.FunctorID END
FROM dbo.ApplicantFunctor_tbl af
INNER JOIN dbo.Tsk_tbl t ON t.TaskID = af.TaskID
WHERE t.MaintenancePlanID IS NOT NULL;

INSERT INTO dbo.ApplicantFunctor_tbl (TaskID, ApplicantID, FunctorID)
SELECT t.TaskID,
       CAST(COALESCE(t.ApplicantID, @ApplicantID) AS NVARCHAR(20)),
       CASE WHEN t.FunctorID IS NULL THEN NULL ELSE CAST(t.FunctorID AS NVARCHAR(20)) END
FROM dbo.Tsk_tbl t
WHERE t.MaintenancePlanID IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM dbo.ApplicantFunctor_tbl af WHERE af.TaskID = t.TaskID);

COMMIT TRANSACTION;
SELECT N'Applied successfully' AS Result;
