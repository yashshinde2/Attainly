# Attainly Sprint 2.1 · Implementation and verification

Local release candidate based on `attainly-sprint2-quality-source-review.zip`. No changes were made to the original ZIP or any live system. The archive contains 460 files including 23 new or changed paths and retains the existing Prisma schema and migration history.

**Source SHA-256** `0fd9d03346079e66bb50d358edac16ec48a8e51598b81bc60c8cf3761e5d8bba`

## What changed

|Area|Result|
|---|---|
|Snapshot Excel|The download sends only the snapshot ID. The server loads the stored table through the authorized snapshot reader. Live pagination, drill-down and re-snapshot actions are disabled for saved tables. After changing 80 titles in a disposable fixture, every Excel row matched the saved payload. No changed titles appeared.|
|Faculty totals|Scoped summaries include faculty certifications, legacy research and patents from matching profiles. Canonical publications match a contributor in scope and count once per query. Student batch filters exclude faculty. The verified certification counts matched CSE 2, DSE 1, ETC 1, EE 1 and GE 1.|
|Period filters|The combined summary uses the resolved academic window and the applicable activity date, falling back to creation date. The four-year faculty certification comparisons passed. Workload uses academic year labels. Graduate outcome filtering uses the recorded date in IST. This date can differ from the actual graduation date.|
|Package periods|The future-period test excluded the existing graduate outcome from the institution and placement reports. Undated profile sections are marked as all-time background. Faculty workload in a package counts academic years overlapping the requested period.|
|Completeness|The service rejects non-integers and values outside 1–100. Actual form submissions passed at 1, 50 and 100 and showed validation errors at −5, 0, 1.5 and 150.|
|Hackathons|An export limit of 10 wrote 10 ordered rows, reported 690 matches and marked truncation. Sorting still materializes the matching set before writing. This test does not establish bounded memory at very large volumes.|
|Filter controls|Course, category, level, result and event-type filters are available on relevant presets. Unsupported combinations now fail validation. Saving uses the registry of 20 presets. Existing saved definitions with obsolete filters may require clearing and saving again.|
|Browser checks|The browser script now verifies destination paths, submits thresholds, tests every listed route at five widths, and exits nonzero on failures. The stricter first run exposed 46 layout or labeling failures. Corrected minimum sizes, link layouts and field labels and repeated the sweep.|
 
## Acceptance evidence

- Production Next.js webpack build with TypeScript passed, including 73/73 static generation steps. Reused local dependencies and the existing generated client for the unchanged schema.
- 220 tests passed in a single fresh PostgreSQL 17.12 suite with 0 failures and 0 skips. The test server used a local schema built directly from migration SQL with a placeholder Prisma history table and the supplied CI bootstrap, separate runtime and maintenance roles and synthetic demo data.
- The earlier 218/219 run revealed a legacy test that sent unsupported flags to all presets. It now asserts rejection for incompatible flags and still checks tenant isolation on all 20 supported queries.
- Chromium passed all 299 checks including 41 role and route pairs, 205 width checks, seven threshold submissions, four search requests and health timing. Widths were 320, 375, 768, 1024 and 1440 CSS pixels. The target test measures visible links and buttons. Label detection is a heuristic. These checks do not cover every modal, keyboard interaction or physical device.
- 20 XLSX, 20 CSV and 20 PDF browser downloads were parsed. The independent export comparison below checks Excel headers, rows and ordering against the full service output. Matching outputs alone do not prove every business rule.
- 11 package workbooks and PDFs generated. All 11 package snapshots reopened with the expected section counts, displayed row counts and generation label. Nine ZIP containers passed integrity checks with no attached evidence files in the fixtures.
- Separate browser and reconciliation runs used disposable synthetic data and local database-owner access behind application role checks. Firefox, WebKit, live latency, fresh dependency audit and Prisma deployment execution remain unverified. Benchmark timings are local direct loads on a shared host.

## Export comparison

|Preset|Preview CSV rows|Full report rows|Workbook rows|Position differences|
|---|---:|---:|---:|---:|
|STUDENT_ACADEMICS|25|3600|3600|0|
|ACHIEVEMENTS|25|2159|2159|0|
|SPORTS_CULTURAL|25|216|216|0|
|HACKATHONS|25|690|690|0|
|CERTIFICATIONS|25|487|487|0|
|INTERNSHIPS|25|201|201|0|
|PLACEMENTS|25|76|76|0|
|HIGHER_EDUCATION|1|1|1|0|
|FACULTY_QUALIFICATIONS|25|90|90|0|
|FACULTY_EXPERIENCE|25|90|90|0|
|RESEARCH_PUBLICATIONS|25|45|45|0|
|FACULTY_FDPS|25|31|31|0|
|FACULTY_CONSULTANCY|5|5|5|0|
|FACULTY_WORKLOAD|25|90|90|0|
|EVENTS|25|80|80|0|
|CERT_RESEARCH_PATENT|21|21|21|0|
|VERIFICATION_AGING|13|13|13|0|
|COMPLETENESS_LAGGARDS|25|123|123|0|
|CRITERION_COVERAGE|6|6|6|0|
|DATA_QUALITY|7|7|7|0|

## Repeating the checks

Use a clean working directory, Node 24 and a disposable seeded local PostgreSQL 17 instance. Keep all database and authentication environment variables local. Use the existing CI bootstrap for the runtime role. Do not point verification scripts at a shared deployment.

1. Install the locked dependencies, generate Prisma and run `pnpm exec tsc --noEmit`, `pnpm test` and `pnpm build`.
2. Start the production build locally and set `ATTAINLY_VERIFY_BASE_URL` to its loopback origin. Use a local Chromium installation with Playwright. Set `LOCAL_DEMO_ADMIN_PW` to the local synthetic admin password.
3. Run `node tests/e2e/sprint2-quality.mjs` and `node tests/e2e/sprint21-snapshot.mjs`. The latter creates a synthetic snapshot. The browser matrix writes results.csv and sprint21-metrics.json under tests/e2e.
4. For an independent immutability check, save an Events snapshot, change only disposable event titles, reopen the saved table and compare its Excel rows to the original stored payload.

## Changed paths

- `app/admin/reports/page.tsx`
- `app/api/reports/export/route.ts`
- `app/globals.css`
- `components/admin-reports-workspace.tsx`
- `components/admin-workspace.tsx`
- `components/admin/document-vault.tsx`
- `components/admin/faculty-directory.tsx`
- `components/admin/student-directory.tsx`
- `components/courses-catalog.tsx`
- `components/events-catalog.tsx`
- `components/shared/portal-shell.tsx`
- `components/student/student-shell.tsx`
- `lib/reporting-registry.ts`
- `lib/server/services/report-packages.ts`
- `lib/server/services/report-studio.ts`
- `lib/server/services/reports.ts`
- `tests/e2e/results.csv`
- `tests/e2e/sprint2-quality.mjs`
- `tests/phase13a5-de-pg17.test.ts`
- `lib/server/validate-report-filters.ts`
- `tests/sprint21-reporting.test.ts`
- `tests/e2e/sprint21-snapshot.mjs`
- `tests/e2e/sprint21-metrics.json`
