# Published how-to guides (SP-0201)

These are the sources of every guide on the website's **Guides** page (`/guides`). The built PDFs live in
`apps/web/public/docs/` and are public (no sign-in), so links shared over Viber and email keep working.
The list on the page is `apps/web/src/config/guides.ts`.

**Never rename a published PDF.** Refresh a guide by rebuilding the same file name.

## Layout

| Path | What |
|---|---|
| `md/<name>.md` | One guide in plain markdown. Builds `apps/web/public/docs/sunpride-<name>.pdf`. |
| `img/` | Screenshots used by the md guides (`w-*` website at 1440 wide, `p-*` phone, others kept from 13 Nov). |
| `make-pdf.py` | md -> HTML -> PDF (headless Chrome, A4). |
| `add-customers/build.py` | Compatibility entry point; delegates `md/add-customers.md` to the shared builder at the existing PDF path. |
| `add-customers/shots/CAPTURE-NOTES.md` | How and where the phone shots were taken. |

## Rebuild

```sh
cd docs/guides/site
python3 make-pdf.py                       # every md guide
python3 make-pdf.py md/office-guide.md    # one guide
python3 add-customers/build.py            # the add-customers guide
```

Needs Google Chrome (macOS or Linux), or set `CHROME_BIN` to its executable. `CHROME_ARGS` accepts optional flags (for an isolated Linux build, `--no-sandbox --user-data-dir=<scratch directory>`). Then run the web tests
(`cd apps/web && bunx vitest run src/components/guides`): they check every listed file exists and is a PDF.

## Markdown rules (make-pdf.py)

- `# Title`, `## Section`, numbered steps (`1. `), bullets indented with three spaces (`   - `).
- A line made only of images becomes a row of figures: `![caption](../img/x.png "phone")`.
- Kinds: `phone`, `web`, `wide` (150 mm), `full` (fills the figure row), `strip` (short), `right` (one phone shot floated beside the steps).
- Use `<!-- pagebreak -->` between self-contained pages; keep each screenshot and its caption together.
- Lines starting with `>` make the boxed "If something goes wrong" note.

## Adding a guide

1. Write `md/<name>.md` (plain short English, numbered steps, one action per step, exact on-screen labels).
2. `python3 make-pdf.py md/<name>.md` and check the pages (no near-empty page, readable screenshots).
3. Add it to `GUIDE_GROUPS` in `apps/web/src/config/guides.ts` under the right audience.

## SP-0351 products and prices guide

`md/products-and-prices.md` builds `sunpride-products-and-prices.pdf` (four A4 pages). The four `img/w-products-prices-*.png` panels were captured from the actual local web application, not mockups: API 5000, web 5001, Chrome 1440 × 1100, disposable `sunpride_lane_sp351_t…` data only. The fixture contains one clearly named SAMPLE material (PC), one SAMPLE price list, one SAMPLE customer (code 0000351), and eight sample-source conditions (four levels × two VAT bases). Existing approved references 1000 / 10 / 1000 supplied the sales organization / distribution channel / delivering plant.

The walkthrough downloaded the real product and price templates, previewed and loaded one material and list, assigned the list to the sample customer, refused both bad-price rows before saving, uploaded eight corrected conditions, read them back and used Check a price (15 December 2026, PC, inclusive customer price ₱12.50). It exposed and fixed an overlong request key in Imports > Prices; the screenshots show the working post-fix flow. These are SAMPLE-only proof and guide images, not a claim that client prices were loaded or that the live site changed.

## SP-0358 coverage planning guides

`md/monthly-coverage-plan.md` and `md/approve-coverage-plan.md` build the salesman and manager PDFs at their matching `sunpride-*.pdf` paths. They use the existing A4 builder and numbered-step style. The screenshots are reused from the Business Processes walkthrough (`_handoffs/sunpride-process-walkthrough/screenshots/`), not fresh phone or production evidence. Both guides disclose the SAMPLE data. The review warning is deliberately labelled as a plan needing correction, not a successful approval; older screenshot totals are not presented as the current partial-month rule.

The following crops use native pixels (left, top, right, bottom); no screenshot content was rewritten:

| Guide image | Walkthrough original | Crop |
| --- | --- | --- |
| `w-coverage-plan-add.png` | `28-coverage-plan-plan-add.png` | 290, 310, 1410, 446 |
| `w-coverage-plan-plotting.png` | `29-coverage-plan-plan-grid.png` | 302, 273, 1400, 861 |
| `w-coverage-plan-team.png` | `30-coverage-plan-plan-team-list.png` | 285, 270, 1414, 660 |
| `w-coverage-plan-frequency.png` | `31-coverage-plan-plan-review.png` | 300, 490, 1400, 825 |
| `w-coverage-plan-decision.png` | `32-coverage-plan-plan-approve-button.png` | 290, 688, 1408, 912 |
| `p-coverage-plan-route.png` | `42-salesman-day-route.png` | Unchanged |
| `p-coverage-plan-selling-route.png` | `62-route-sales-sell-customers.png` | Unchanged |

Rebuild only these guides with `python3 make-pdf.py md/monthly-coverage-plan.md md/approve-coverage-plan.md`. The web Guides test checks audience placement, shared Open/Download/copy links, requested subjects, PNG assets and PDF headers. PDF page/text/image inspection is a separate document check, not a live planning or phone workflow proof.

## SP-0359 salesman process guides

`md/store-visits-and-orders.md` and `md/route-sales.md` build the two process PDFs listed under **For salesmen**. Both use the existing A4 converter and unchanged PNGs from `/home/jc/cnc/_handoffs/sunpride-process-walkthrough/screenshots/`: 35, 37–44, 46–47 for store visits/orders; 54–57, 59, 61, 63, 65–66, 68–69, 71–72, 74, 77–81 for Route Sales. Their originals are from the Business Processes walkthrough's private sample copy, not new phone captures or live client proof.

The guides identify the pictures as separate sample states, not one reconciled trip/day. Screens 48–49 (zero-total order examples) and 76 (sale left out) are deliberately excluded. Review/send-order, reload-receipt and other steps not fully visible in those images are explained in text using current Android labels. Saving an order, remittance, receipt preview or local trip close is explicitly distinguished from sending, printing, Finance confirmation and office settlement. No phone, app, business-policy or production-data changes are part of this guide update.

Rebuild only these files with `python3 make-pdf.py md/store-visits-and-orders.md md/route-sales.md`. Check the PDF pages and run `bunx vitest run src/components/guides` in `apps/web`.

## Screenshots

SP-0217 refresh: `img/w-people-selected.png` and `img/w-set-app-mode.png` were recaptured from the actual local web application using only explicitly named example people in `sunpride_lane_sp217` (API 5000, web 5001, Chrome 1440 × 1000). The People list now says **Branch** and **No branch**. No app mode was saved. The office, app-mode, and territories-and-routes PDFs were rebuilt at their existing published paths. These are sample screenshots, not live customer or production proof.

Take website shots from a lane or sample database, never live customer data. Phone shots come from the
Xiaomi test phone with the DEV app on a lane server (see `add-customers/shots/CAPTURE-NOTES.md`).

## SP-0415 wording refresh

All twenty PDFs were rebuilt at their existing filenames after checking current Field and website labels. See [SP-0415-verification.md](SP-0415-verification.md) for the wording reconciliation, current versus retained SAMPLE image provenance, rendering boundaries and complete PDF-page checks. The `g415-` prefix identifies this refresh, not a claim that every picture was freshly captured.

## SP-0360 office / manager walkthrough guides and refresh

New published guides: `activities-and-routines`, `approve-orders`, `van-day-and-settlement` (office), and
`manager-dashboards` (managers). Existing `install-field-app`, `field-app-guide`, `manager-guide` and
`update-field-app` PDFs keep their stable URLs and are refreshed together. The installation instructions
now use the public Google Play listing; no tester invitation is required. Play installs stay on Play.

The unchanged `img/process-NN-*.png` illustrations are copied from
`/home/jc/cnc/_handoffs/sunpride-process-walkthrough/screenshots/`, whose companion `process-map.md`
is the Business Processes and App Walkthrough (updated 16 December 2026). All are sample-copy images;
no phone was accessed for this work. Do not reuse screenshots 48, 49 or 76. Captions distinguish
list/form/empty states from completed actions: screenshot 75 has no reload recorded, 84 has cash still
uncounted, 86 awaits Saturday stock count, and 93 shows an empty personal DAR. None proves a live
approval, reload, settlement or report submission. The Account identity is described from current
Android source; screenshot 45 pictures the entry in More, not the Account details screen.

Use the existing `make-pdf.py` and its style. The guide-page tests cover audience placement, all requested
topics, PNG references, public Play instructions and stable PDF files. Check the rendered PDF pages and
extracted text too: a PDF header alone cannot detect missing content or poor page breaks.

## SP-0212 current-screen retest

The 23 December correction rebuilds `territories-and-routes` at its existing PDF URL and updates its Guides description. Territory reasons are required choices, route notes remain optional, Distribution Channel is selected from the maintained list, territories are found by name rather than a code in the list, and removal already names the selected person. Territory replacement and optional assignment during creation are documented too.

The `w-territories-*.png` captures were refreshed from the actual authenticated lane website (API 5050, web 5051, `sunpride_lane_sp212`), with only SAMPLE people, two territories and one route. Seven pictures are used in the six-page PDF; the Add territory picture shows its lower fields. All are actual screen captures or direct viewport crops, not substituted responses. No phone or production record was used. See [SP-0212-verification.md](SP-0212-verification.md) for the same-drift check across all twenty guides and the exact proof boundaries.
