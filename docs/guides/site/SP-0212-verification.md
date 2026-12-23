# Territories and routes retest — SP-0212

Checked 23 December 2026. Documentation-only correction from current `origin/main` (`aa2835285653b2fbc19e0ffb133b521adfcf37dd`), which includes the earlier guide and later setup changes. No setup behavior, permissions or business validation was changed.

## Corrected instructions

| Retest mismatch | Current screen and corrected guide |
| --- | --- |
| Reason described as universally optional | Every territory save uses the maintained **Reason (required)** list. Route forms still use **Reason (optional)**. |
| Generated reference promised in Territories list | Reference remains automatic. Find the territory by **name**; its row shows type and salesperson, not code. |
| Channel described as free wording | **Distribution Channel** is an optional selector using the customer's maintained distribution-channel choices. |
| Removal asks to select an Assignment | Click **Remove** beside the person, check **Remove salesperson:**, then choose date and reason. Territory removal may also choose **New salesperson (optional)**; route removal has no replacement selector. |
| Blanket approved-plan route lock | The blanket route/person freeze is gone. The separate protection against removing a store from its approved territory coverage still applies. |

The guide also includes the current optional **Assign Salesperson** field during territory creation, coverage by Location/Customer group, all seven weekdays, cycle days, date boundaries, main-person overlap, route moves, deactivation and common messages. Today is accepted by both current date helpers and the domain writer; another branch alone does not disqualify an active person within the administrator's access.

## Actual screen proof

- API 5050 and Next website 5051, this worktree and `sunpride_lane_sp212` only. This was an authenticated local website run, not the shared production-build retest copy and not production.
- The database began with zero users, people, territories and routes. Three SAMPLE people and a SAMPLE branch/company were prepared; two SAMPLE territories and one SAMPLE route were saved through the real browser forms. No response interception or mocked domain handler was used.
- Observed and read back: territory creation today with its optional salesperson and official Route Sales choice; blank required reason refuses submission; later territory salesperson addition; dated removal/replacement in one save; route creation today with weekdays 1/3/5 and cycle 7; route salesperson addition/removal; empty-route move; route and territory stop dates.
- The removal screens identify the person without an Assignment dropdown. Territory reason choices are required; route operations were saved with blank optional notes. Changes were checked through current readers and persisted assignment/history rows.
- Seven fresh pictures are embedded. Add territory is a direct lower-form viewport crop; its SAMPLE West form was not saved. The other pictures show separate real SAMPLE form states, not one customer business day. The additionally refreshed add-territory-salesperson picture remains available as a source asset.
- All six final PDF pages were rendered and visually inspected, including full-size page 1. No blank, isolated-picture or near-empty spillover page remains; screenshot controls and captions are complete.

## Other-guide drift check

All twenty published Markdown sources and PDFs were examined for these same retired territory/setup instructions. No other guide contains the optional-territory-reason claim, generated-reference-in-list instruction, free-wording territory channel instruction, removed Assignment selection, owner-hierarchy refusal or blanket route-plan lock. The other nineteen guides therefore remain unchanged.

The related wording was reconciled rather than replaced indiscriminately:

- **Activities & routines** has its own required **Reason for this change** and channel tick boxes; neither is the territory selector.
- **Monthly plans** already uses **Distribution Channel**. Its **Assignment period** is a valid coverage-plan control, not the removed salesperson Assignment dropdown.
- **Products & prices** describes a separate price-list Channel, explicitly distinct from customer Distribution Channel numbers; it is not the territory control.
- **Office guide** and **Phone modes** discuss People/phone access, not territory removal.
- Other route mentions describe field visits, selling, reports or planning; no territory-setup screenshot is shared into another guide.

Indexed all 72 distinct referenced images; OCR checked the seven territory pictures used by this guide. This is a focused same-drift check, not a claim that every unrelated guide workflow was rerun on a phone.

## Delivery and checks

- Existing stable PDF path retained: `/docs/sunpride-territories-and-routes.pdf`.
- Guides > For the office retains Open, Download and Copy link, with the updated description.
- Real browser: Open created the PDF tab; HTTP 200, PDF content type and no-cache; Download saved the exact inspected bytes; clipboard contained the matching current-origin PDF URL.
- All twenty PDFs returned HTTP 200 without authentication and matched their local published bytes. Every source heading and numbered instruction survived extraction.
- Web TypeScript and lint pass. Guides tests: 3 files, 52 passed, no failures/skips; seven new tests tie corrected instructions to their actual screen/writer sources. Existing guide tests are retained.
- `git diff --check` passes. No API, Android or iOS source was changed; no phone/emulator was accessed. This lane neither publishes nor merges.

Detailed drivers, raw results, source inventory, PDF renders and browser pictures are retained at `/home/jc/cnc/_plans/sunpride-lanes/sp-212-evidence/`. Client retest manifest: `/home/jc/cnc/_plans/sunpride-lanes/sp-212-proof.json`.

## Update after the SP-0205 branch filter

The sections above record the earlier run. Since then, territory salesperson lists (create, add, replace) show only active people in the owning branch and the units under it; route lists are unchanged. The guide now says so, and the earlier "any branch" wording is withdrawn. The PDF is still six pages. Rechecked on a local production web build (API 5010, web 5011, `sunpride_lane_sp212` sample seed): the Guides link, served and downloaded bytes, copy link, and the three territory lists against the owning branch. The embedded pictures are from the earlier run; the forms they show have the same fields.
