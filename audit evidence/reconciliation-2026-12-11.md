# Attainly audit reconciliation, 11 December 2026

The historical finding register records the original observations. This companion records the current evidence and the boundary of each verification. The PostgreSQL tests ran under the restricted runtime role against an isolated seeded PG17 instance. Ownership below identifies the responsible subsystem.

| Finding | Owner | Current evidence and disposition |
|---|---|---|
| AUD-01 | Demo seed | Phase 13C counted five active allowlisted users. Phase 13B.5 checks live credential gates. Verified on fixture. |
| AUD-02 | Evidence exports | Phase 13B.5 checks CLEAN-only ZIP contents against real local files. Hosted storage still requires an approved fixture. |
| AUD-03 | Demo seed | Dataset validator checks dates against admissions and event boundaries. Fixture passed. |
| AUD-04 | Demo evidence | Phase 13C read 20 local PDFs, recomputed their hashes and scan results. Validator checked document targets. |
| AUD-05 | Reports | Phase 13C exported all 3,600 semester records. Phase 13B.2 verified 10,100 database rows. Phase 13B.4 covers the 100,000-row cap. |
| AUD-06 | Reports | Phase 13C asserts both category and department on each returned hackathon. Achievement query also intersects date predicates with both constraints. |
| AUD-07 | Reports | Phase 13C obtained all three verification states with ALL alone. |
| AUD-08 | Reporting authorization | Phase 13C compared scoped CSE and institution-wide data quality totals. |
| AUD-09 | Verification | Phase 13C rejects out-of-department and unprivileged assignees. Full historical ownership changes require additional evidence. |
| AUD-10 | Snapshots | Phase 13C rejected a forged client count by regenerating the snapshot. That check alone establishes neither worker archive selection nor historical read visibility. |
| AUD-11 | Demo operations | Phase 13B.2 and 13B.5 cover target identity, cleanup ownership, dry-run and preservation of unrelated data. |
| AUD-12 | Seed permissions | Phase 13C compared persisted grants against each canonical role. Historical actor attribution requires separate verification. |
| AUD-13 | Documents | Source checks the checksum before upload and persists replacement scan state. Concurrent version allocation and storage compensation after a failed database write remain open. |
| AUD-14 | Events | Phase 13B.1 exercises concurrent registrations, cancellation and idempotent sync. Phase 13B.5 checks absent/rejected participation. |
| AUD-15 | Error handling | Phase 13C verifies sanitization and Phase 13B.5 checks auth/event actions. Coverage applies to those entry points. |
| AUD-16 | Attendance | Validator checks for legacy ATTENDED values. Zero on the isolated seed. |
| AUD-17 | Shell search | App shell aborts old requests and checks sequence after JSON parsing. Mobile drawer keyboard interaction has browser coverage. Out-of-order responses have source evidence. |
| AUD-18 | Database TLS | CA ships in the repository. TLS tests passed. Hosted certificate negotiation requires a remote target. |
| AUD-19 | Resume and activity reports | Phase 13C checks source-event deduplication and rejected achievements. Phase 13B.5 covers absent attendance and portfolio sync. |
| AUD-20 | Directory and search | Phase 13C tests bounded URL parameters. Reviewed student directory and achievement pages use the shared parser. |
| AUD-21 | CI | Checked-in workflow provisions PG17, and the local equivalent passed 150 tests without skips. Remote CI run status was outside this checkout. |
| AUD-22 | PWA | Browser suite covers simulated Android prompts, standalone behavior and iOS guidance. Physical install, uninstall and upgrade remain unverified. |
| AUD-23 | Demo jobs | Generator marks seeded job summaries as syntheticFixtureOnly. Tests separately exercise real import and export lifecycles. Seeded completed rows are illustrative. |
| AUD-24 | Inspections | Phase 13C checks a two-department intersection. Phase 13B.5 checks noncontiguous academic years and inspection omissions. |
| AUD-25 | Achievement taxonomy | Student service validates supplied category codes and configured subcategories. Legacy inputs without categoryCode return early. Coverage of custom/import mappings remains partial. |

## Export measurements

Separate Node processes generated the same 25,000-row, 12-column synthetic workbook. Run `pnpm exec tsx --import ./tests/server-only-stub.mjs scripts/qa/bench-xlsx-memory.ts` to repeat. Process peak RSS includes the input rows and the runtime. It measures workbook generation independently of database queries and HTTP transfer.

| Writer | RSS before writing | Peak RSS | Elapsed | Output |
|---|---:|---:|---:|---:|
| In-memory ExcelJS workbook | 126 MiB | 767 MiB | 1,676 ms | 1,770,229 bytes |
| Row-committing ExcelJS writer | 126 MiB | 222 MiB | 802 ms | 1,706,528 bytes |

The buffered caller contract still retains normalized report rows and compressed output. The achievement cursor path now converts each database batch immediately. The full workbook cell tree, duplicate-ID set and full collection of nested achievement records have been removed from that path.

At 100,000 rows and 12 columns the updated writer produced 6,835,536 bytes in 3,382 ms, with 284 MiB RSS before writing and 499 MiB peak RSS. The input rows were already materialized at the baseline. These single-machine measurements establish neither a production concurrency budget nor a constant-memory guarantee.

## UI and release evidence

The production build and standalone TypeScript check passed. The role browser suite visited 47 routes across four emulated browser profiles. It downloaded a 1,080-row XLSX matching the two-department preview and opened it with ExcelJS. An injected temporary export failure produced an accessible retry message before the successful download.

Chromium checked login and seven authenticated pages across the admin, faculty and student roles. All 22 samples had a main landmark, no horizontal document overflow and no visible unnamed buttons under the script's text/ARIA check. Mobile samples used a 360px viewport and dark system preference. Desktop zoom samples used the Chromium tabs API at 200%. Local screenshots are under docs/hardening/qa-screenshots-2026-12-11. These checks cover selected pages and criteria; they are not an accessibility certification.

## December 12 recheck

The 25,000-row workbook benchmark reproduced the 1,706,528-byte output. This run measured 118 MiB before writing and 205 MiB peak RSS in 1,951 ms. Hosted storage, TLS against a remote target, and physical-device installation still require the corresponding environments. The export API continues to build a complete report result before writing the file. End-to-end bounded memory would require passing a row iterator through the report and download contracts.

## Batched download benchmark

The synthetic 100,000-row, 12-column benchmark generated 6,835,500 bytes in 10.2 seconds with 87 MiB baseline RSS and 209 MiB peak RSS. The PostgreSQL acceptance fixture streamed 100,000 achievement rows through the worksheet writer in batches of at most 5,000. It generated 3,369,565 bytes in 24.4 seconds with 117 MiB baseline RSS and 381 MiB process peak RSS. The two datasets have different row shapes and the PostgreSQL process also provisions the fixture.

The interactive download stages the compressed file on disk before returning an HTTP attachment. Cursor batching applies to the existing SQL path for achievements and sports/cultural reports. Grouped, sorted and other preset reports, inspection bundles and the export worker still use materialized report results.

## Archive streaming recheck

Inspection and background archives now write report CSV and XLSX entries from temporary files. Inspection evidence binaries stream from storage into the ZIP. Student academic records use a semester-and-ID cursor for plain exports. Grouped, custom-sorted and other reports still build rows before passing them to the archive writer.

The synthetic 100,000-row rerun reached 205 MiB process peak RSS and generated 6,835,502 bytes. The full PostgreSQL run passed all 150 tests, including the 100,000-row export in 28.1 seconds with a 5,000-row maximum batch and 410 MiB process peak RSS.

## Grouped and sorted export recheck

The batched report paths now use temporary merge files for grouping and custom sorting. The merger uses the same numeric and locale-aware comparator as buffered report previews. Certifications, internships, placements, higher education, faculty qualifications, experience, publications, development programs, consultancy, workload and events now feed the download and archive writers in batches. The hackathon join and analytic presets that use aggregate helpers still use their original report builders.

The 100,000-row synthetic writer rerun peaked at 201 MiB RSS. With disk sorting enabled it peaked at 216 MiB RSS and produced a 6.92 MB workbook in 41.1 seconds. An isolated PostgreSQL run recorded a 5,000-row maximum batch and generated the 100,000-row XLSX in 31.9 seconds at 398 MiB process peak RSS.

The offline smoke assertion used a straight apostrophe while the served offline heading uses a curly apostrophe. The test now accepts both and still requires the offline heading on a protected-route navigation with Chromium offline.

## Remaining preset export recheck

Hackathon exports read participants and external achievements in bounded batches. External records linked to an in-scope internal event are omitted. Completeness exports scan profiles in 500-record pages and use the disk sorter for the default ascending completeness order. Verification aging uses database counts, criterion coverage reads 1,000 tags at a time, and the certification/research/patent summary aggregates 1,000 profiles at a time. Data quality reads counts and emits a fixed set of summary rows. Aggregate reports retain their summary keys in memory.

Achievement exports that include missing activity dates apply the same date bounds and academic-year intervals to the fallback creation timestamp. A PostgreSQL regression checks the labelled fallback row in a sorted export.

All 151 PostgreSQL tests passed. The 100,000-row PostgreSQL XLSX run produced 3,369,563 bytes in 30.1 seconds, with batches of at most 5,000 and a process peak RSS of 412 MiB. The synthetic disk-sorted run produced 6,921,221 bytes in 71.8 seconds at 213 MiB peak RSS while the build and PostgreSQL suite were running.

The final PostgreSQL rerun after the service-worker change again passed all 151 tests. The 100,000-row run in that suite took 38.3 seconds and peaked at 397 MiB process RSS with a 5,000-row maximum batch.

## Final acceptance

The production build and TypeScript check passed. The final isolated PostgreSQL 17 suite passed all 151 tests with zero failures and zero skips. It checked the 100,000-row export cap, explicit truncation at 100,001 rows, and output equivalence for grouped, sorted, drill-down and fallback-date reports.

Playwright visited 47 routes on Chromium desktop, Chromium mobile, Firefox tablet and WebKit mobile with zero page errors. The coordinator landed on the verification page in Firefox after service-worker registration was changed to handle an interrupted registration. Chromium displayed the offline page on a protected-route navigation. The run reopened the two-department XLSX and counted 1,080 rows, and it recovered from a simulated faculty upload failure. The separate accessibility and zoom suite passed all 22 samples with zero page errors.

| 100,000-row case | Maximum database batch | Output bytes | Time | Process peak RSS |
|---|---:|---:|---:|---:|
| PostgreSQL achievement export to XLSX | 5,000 | 3,369,566 | 38.3 s | 397 MiB |
| Synthetic 12-column export with disk sorting | Synthetic source | 6,921,221 | 71.8 s | 213 MiB |

The XLSX figures describe individual processes in the local fixture. Report and ZIP files use temporary disk space. Grouped analytic presets retain summary keys in memory. The browser evidence uses emulated devices and local storage fixtures. Hosted storage, remote TLS, and physical-device installation remain outside this verification.
