# Attainly independent pre-demo audit — uploaded source snapshot

## Verdict
**BLOCK live Phase 13B seed.** Local source review and selected tests found security, functional, data-quality and release-engineering defects. This is not a full penetration test or full browser audit.

## Execution evidence
- Exact input: Attainly - Copy(1).zip; extracted in a temporary sandbox. No source modifications or live calls.
- 47 pages, 33 route files / 41 HTTP method exports, 104 exported server action functions, 60 component TS/TSX files. Static inventory covers 1,407 JSX instances (361 buttons, 104 Links, 32 anchors, 160 selects, 597 inputs, 24 textareas, 129 forms); not unique runtime controls.
- Standard npm test failed to start: tsx absent. Build failed to start: prisma absent. Registry DNS EAI_AGAIN; no node_modules, no PG server, Node 22 vs required 24. No full app execution or full typecheck.
- Executed 41 existing selected tests via local TypeScript transpile hook; 40 pass, one fail (missing CA file). Includes pure helpers, ZIP stream and source assertions; not DB/browser proof.
- Executed actual generator with instrumented mock Prisma delegates and stubbed bcrypt hash; captured intended rows. Not a DB insertion or hash-strength test. No real password printed.
- Executed actual runStudioReport with mock Prisma and mocked scope/config dependencies; verified function outputs/query construction. Not a SQL integration test.
- PWA manifest and icons inspected (192,512,512 maskable,180 Apple); no native install test.

## Seed counts
| Model | Main institution intended rows |
|---|---:|
| institutionConfig | 1 |
| permission | 82 |
| role | 4 |
| rolePermission | 200 |
| achievementCategoryConfig | 9 |
| eventCategoryConfig | 9 |
| academicYear | 4 |
| department | 5 |
| course | 4 |
| batch | 4 |
| user | 1292 |
| facultyProfile | 90 |
| facultyEducation | 90 |
| facultyExperience | 90 |
| facultyTeachingLoad | 90 |
| facultyResearchPaper | 45 |
| facultyDevelopmentProgram | 31 |
| facultyCertification | 6 |
| facultyPatent | 5 |
| facultyResearchGrant | 6 |
| facultyConsultancy | 5 |
| facultyContribution | 6 |
| studentProfile | 1200 |
| studentEducation | 2398 |
| studentSemesterRecord | 3600 |
| studentSkill | 3600 |
| studentProject | 900 |
| studentCertification | 601 |
| studentInternship | 201 |
| studentPlacementOffer | 76 |
| studentResearchPaper | 1 |
| studentPatent | 1 |
| event | 80 |
| achievement | 2401 |
| eventParticipation | 2400 |
| verificationAuditLog | 40 |
| verificationAssignment | 30 |
| document | 20 |
| dataCollectionTemplate | 1 |
| dataCollectionRequest | 10 |
| inspectionCollection | 2 |
| exportJob | 1 |
| importJob | 1 |

## Findings

### AUD-01 — Critical
Confirmed generator output. `lib/demo-seed/config.ts; generator.ts:169-170, 325-352, 404-407, 664-668, 1190-1214`.

1294 accounts active with one shared hash derived from hardcoded password (1292 main + 2 control).

**Remediation and acceptance:** Disable all non-allowlisted accounts, generate unique external secrets, reconcile existing seed users; assert authentication denial.

### AUD-02 — Critical
Confirmed source. `lib/server/services/export-jobs.ts:49-72, 420-440, 522-575`.

Background evidence ZIP fetches documents without scan status checks; direct/sync routes do not protect this worker.

**Remediation and acceptance:** Centralize scan and ownership checks at preflight and before streaming; test quarantined, failed, unknown and unscanned in both modes.

### AUD-03 — High
Confirmed generator output. `lib/demo-seed/generator.ts:875-960; validator.ts`.

1235/2400 event participations and achievements predate student admission; 12/80 events precede first configured academic year.

**Remediation and acceptance:** Choose dates inside academic years and eligible cohorts, validate complete temporal relationships independently.

### AUD-04 — High
Confirmed generator output. `lib/demo-seed/generator.ts:1009-1036, 1232-1246`.

21 CLEAN document metadata rows, no binary generation, no actual byte hash or scan; 20 main docs target profile ID, not certification ID.

**Remediation and acceptance:** Create actual safe watermarked bytes via supported storage, hash actual bytes, use valid entity references and legitimate scan state; no fake CLEAN.

### AUD-05 — High
Confirmed mocked service execution. `lib/server/services/report-studio.ts:71-95,164-201,1146-1157; app/api/reports/export/route.ts`.

STUDENT_ACADEMICS requested 5000, returned 500 of 3600 fixture rows. Other non-SQL report branches share cap.

**Remediation and acceptance:** Separate preview pagination from full bounded export iterator; assert exact row IDs/counts in all file formats; explicit warnings/async path.

### AUD-06 — High
Confirmed mocked service execution. `lib/server/services/report-studio.ts:203-225`.

Category OR overwritten by department OR; HACKATHON + CSE query contains no category predicate.

**Remediation and acceptance:** Compose using AND with separately nested OR clauses. Test canonical/legacy categories x department x status x date across roles.

### AUD-07 — High
Confirmed mocked service execution. `lib/server/services/report-studio.ts:63-69, 146-155`.

verificationStatus=ALL still filters VERIFIED unless includeUnverified is also true; labeling can disagree.

**Remediation and acceptance:** One canonical status policy and contract tests for all filter combinations.

### AUD-08 — High
Confirmed missing scope in captured predicates. `lib/server/services/report-studio.ts:1107-1127`.

DATA_QUALITY count queries use only institution ID, not coordinator department scope.

**Remediation and acceptance:** Apply department-aware predicates including defined handling of unassigned records; test counts and export with two departments.

### AUD-09 — High
Confirmed source. `lib/server/services/verification.ts:999-1082`.

Reviewer assignment checks only active same-tenant user; no target item department, item existence, reviewer permission or reviewer scope check. History queries entire institution.

**Remediation and acceptance:** Authorize item and assignee; transaction assignment+audit; scope history by historical ownership/department; test wrong department and unprivileged reviewer.

### AUD-10 — High
Confirmed source. `app/actions/reports.ts:58-69; lib/server/services/report-studio.ts:1189-1227; export-jobs.ts:478-493`.

Snapshot stores client-supplied result and rowCount; snapshot listing/worker selection institution-wide. Official report integrity and scoped archive risks.

**Remediation and acceptance:** Regenerate server-side with validated filters, record creator/scope, restrict read/export; verify immutable provenance and forged input rejection.

### AUD-11 — High
Confirmed source. `scripts/seed-dypsem-demo.ts; scripts/cleanup-dypsem-demo.ts; lib/demo-seed/cleanup.ts:12-26; generator.ts:160-165`.

Both CLIs fallback to DATABASE_URL; seed production guard depends on environment flags; cleanup deletes whole institution by ID, even without manifest. Cascades may remove newly added unrelated demo-tenant records.

**Remediation and acceptance:** Default local-only explicit URL; require approved target identity, dry run, backup, manifest ownership and confirmation; rollback only seed-owned records or explicitly approved disposable tenant; separate Blob cleanup.

### AUD-12 — High
Confirmed source/generator output. `lib/demo-seed/generator.ts:54-113, 781-784, 950-968; prisma/seed.ts:117-188`.

Seed role grants diverge from canonical role definitions. 1618 verified event achievements outside CSE attributed to CSE coordinator. 30 assignments need proper scope.

**Remediation and acceptance:** Reuse canonical role registry and verification service; seed approved historical actor/department relationships. Confirm coordinator permissions and verify/reject state.

### AUD-13 — High
Confirmed source. `lib/server/services/document-intelligence.ts:355-399; app/api/documents/route.ts:34-57`.

Replacement omits uploaded scanStatus; duplicate detection occurs after upload (orphan storage object on duplicate).

**Remediation and acceptance:** Persist scan state and timestamp, centralize binary lifecycle, dedup before upload or delete unused object; transactional compensation and version race tests.

### AUD-14 — High
Confirmed source; concurrency reproduction pending. `lib/server/services/event.ts:356-435,582-755`.

Capacity check and upsert separated; counts include cancelled registrations. Sync excludes ABSENT registration status but not attendance ABSENT, allows noncancelled unconfirmed records and has no event completion guard.

**Remediation and acceptance:** Define eligibility and lifecycle, atomic capacity reservations, cancellation handling, restrict sync to approved attendance/results and preserve provenance; concurrency test.

### AUD-15 — High
Confirmed source. `app/api/reports/export/route.ts catch; app/actions/{student,faculty,admin,reports,verification,inspections}.ts catch blocks`.

Raw error.message still returned despite shared apiErrorResponse.

**Remediation and acceptance:** Safe domain errors for expected 4xx; sanitize internal errors across actions and APIs; inject failures and verify no leakage.

### AUD-16 — Medium
Confirmed source and generator output. `lib/demo-seed/generator.ts:925-935; components/admin-events-workspace.tsx:790-806; event.ts:520-580`.

All seeded attendance values ATTENDED, whereas attendance editor expects PENDING/PRESENT/ABSENT.

**Remediation and acceptance:** Use existing canonical states and test edit/save no-op and round-trip.

### AUD-17 — Medium
Confirmed source; reproduce in browser. `components/app-shell.tsx:166-185, 304-307`.

Search debounce does not abort in-flight requests or reject stale responses; hover/focus/touch prefetch may fan out despite heavy-route auto-prefetch disable.

**Remediation and acceptance:** Abort + request sequence, correct loading/error behavior, measure deduplicated intent prefetch; prevent redundant traffic.

### AUD-18 — Medium
Confirmed test failure. `certificates/prod-ca-2021.crt; lib/server/db-tls.ts; tests/phase13a5-p02-tls.test.ts`.

CA file missing in ZIP; test fails ENOENT. Embedded public CA fallback exists, so no proof TLS broken.

**Remediation and acceptance:** Restore public CA artifact or reconcile documented embedded-source strategy and CI tracing; verify actual remote TLS.

### AUD-19 — Medium
Confirmed source; runtime scenario pending. `lib/resume-builder.ts:295-325; report-studio.ts:366-520`.

Resume dedup uses title, not sourceEventId; participation fallback can re-add rejected/hidden synced achievement. Hackathon report labels internal participants VERIFIED and counts confirmed even if absent; does not filter to student-only.

**Remediation and acceptance:** Use canonical identity, authoritative verified source, attendance and role conditions; test one event + same-title distinct events, rejected and deselected records.

### AUD-20 — Medium
Confirmed source; browser reproduction pending. `app/student/achievements/page.tsx:14-21; app/admin/students/page.tsx:17-32; app/admin/faculty/page.tsx:17-30`.

Pagination accepts noninteger/Infinity and repeated URL params can break trim; raw enum/numeric filters not consistently validated.

**Remediation and acceptance:** Central bounded URL parser for all pages, stable pagination and expected 4xx/empty states.

### AUD-21 — Medium
Confirmed coverage gap. `tests/phase13b-dypsem-dataset.test.ts; .github/workflows/deploy-pipeline.yml`.

Acceptance checks mainly counts/direct Prisma queries; normal CI has no isolated PG service/ATTAINLY_PG17_TEST_URL; DB suite may skip.

**Remediation and acceptance:** Require real PG test job, isolated fixtures, no skipped mandatory tests, browser coverage gate; pin toolchain and store artifacts.

### AUD-22 — Medium
Confirmed source; physical device pending. `components/pwa-install-provider.tsx:55-112, 154-184; app/layout.tsx:60; app/manifest.ts`.

Early capture/native prompt code and icon sizes present; tests mostly text assertions. getInstalledRelatedApps any result hides control; no physical-device proof.

**Remediation and acceptance:** Verify actual native Android prompt on device, iOS guide, Mac Add to Dock, repeat install/uninstall, prompt concurrency and stale worker upgrades.

### AUD-23 — Medium
Confirmed source. `lib/demo-seed/generator.ts:1114-1154; lib/demo-seed/validator.ts`.

Seeds completed job rows without executing workflows; validate actual binary/download and row state rather than fabricated completion.

**Remediation and acceptance:** Use real job service to generate fixture outputs or label as explicit test-only; validate manifests and missing files.

### AUD-24 — Medium
Confirmed source; runtime testing pending. `lib/server/services/inspection.ts:97-119; export-jobs.ts:450-465`.

Multi-department and multi-year selections become undefined unless exactly one selected, widening report selection.

**Remediation and acceptance:** Preserve selected set intersections and historical dates; never widen silently; test two of three departments/years.

### AUD-25 — Medium
Confirmed source; runtime testing pending. `lib/server/services/student-achievements.ts:10-27, 127-158; lib/classification.ts`.

Create/update accepts arbitrary categoryCode/subcategory and inconsistent legacy category; hardcoded technical hierarchy and substring hackathon inference.

**Remediation and acceptance:** Validate against configured taxonomy, central mapping, authoritative source event metadata, explicit custom category parent rules and canonical imports.

## Consolidated test plan
1. Fix critical/high issues in this register before any live seed. Use existing local PG17 as attainly_runtime; preserve all 112 reported tests. Separate test-only fixtures from demo dataset; test a second tenant.
2. Use inventories as coverage map: for each of 47 routes and 104 actions, all authorized/denied roles, valid/invalid inputs, empty/error/loading states, persistence, refresh, stale session, double submit; all 41 methods with expected status/body and no unauthorized side effect. Every interactive element needs intended outcome assertions; repeated controls tested by parametrized component patterns and representative records.
3. Independent expected row IDs, date ranges, metrics and content for 20 presets and 11 packages; actual parse CSV/XLSX/PDF/ZIP. All 15 imports (every applicable conflict mode, validation, confirm, retry, rollback and failure recovery). Event concurrency, verification, lifecycle, data requests, jobs.
4. Browser production build: Chromium/Firefox/WebKit, 320/390/768/1280/1440 px, light/dark; keyboard focus, screen reader names, dialogs, error recovery, no overflow, no console/hydration errors. Test actual downloaded files. Android physical native install, iOS/iPad/macOS install guidance.
5. Security: method/action authorization matrix; forged input, cross-tenant/dept/owner, session/password/revocation, CSRF/XSS/SQLi/SSRF as applicable, safe error responses, archive/resource limits, upload scan policy in every delivery path, dependency audit build/runtime, DB TLS/RLS, disabled Data API, secret hygiene. No adversarial tests on live.
6. Performance baseline before/after: 1200 students/90 faculty then larger local synthetic dataset; cold/warm browser timings, p50/p95, query counts, concurrent 1/5/10/25, connection usage, memory, export worker; suggested LCP <=2.5s, INP <=200ms, CLS <=0.1, warm ordinary navigation <=1s and standard filters <=300ms where practical, document actual environment and misses. No claim that local query timings equal Vercel response.
7. Gate: zero unresolved critical/high defects for demo scope; no mandatory test skipped; independent expected outputs; verified seed cleanup and idempotency; full tests/typecheck/build; physical-device confirmation; separate real institutional production blockers.

## Reproduce evidence
From extracted repo root, after installing pinned dependencies on Node 24, copy evidence scripts into a separate directory. Run `node /path/to/audit/seed-probe.cjs` and `node /path/to/audit/report-probe.cjs`. These use mocks only and do not connect to DB. `typescript` is resolved from the repository. `node /path/to/audit/inventory.cjs` rebuilds source inventory. Test subset command: `node --require /path/to/audit/ts-hook.cjs --test tests/{auth-redirect,phase10a-shell,phase10d-admin,phase13a3-regressions,phase13a5-p01-migration,phase13a5-p02-tls,phase13a5-p03-runtime-role,phase5-events,phase9-1b,phase9-1d-exports,pwa-install}.test.ts` (bash; on PowerShell expand paths explicitly). Probe outputs are not production data; generated mock manifest has no password. No live seed or deployment authorized.
