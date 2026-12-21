-- Sprint 1 (SEC-11): Remove record:verify grant from base FACULTY role across all institutions.
DELETE FROM "RolePermission" rp
USING "Role" r, "Permission" p
WHERE rp."institution_id" = r."institution_id"
  AND rp."roleId" = r."id"
  AND rp."institution_id" = p."institution_id"
  AND rp."permissionId" = p."id"
  AND r."key" = 'FACULTY'
  AND p."key" = 'record:verify';
