# Guide wording refresh — SP-0415

Checked 23 December 2026 against the current Field Android and website sources. This is a documentation update, not a change to selling, permissions, approvals or data retention. The twenty published PDF filenames and Guides entries are unchanged.

## Evidence boundaries

- Website captures use the actual lane website on port 5021, Chrome, and explicitly SAMPLE response fixtures. They prove displayed controls and wording, not authenticated office transactions. Unrelated panels without fixtures were unavailable; published crops exclude them.
- Six additional checks rendered the actual settlement, correction, trip list, decision inbox, Sales and Van day card components. Their saved HTML was opened in Chrome. Hooks, permissions and data were substituted; this is component-rendering proof, not a live workflow or approval.
- Phone pictures are retained sample captures, not a new phone run by this lane. Three are from the 23 December pre-release check. Other selected pictures are from SP-0380, SP-0381 and SP-0385; their relevant labels were compared with current screen-specific source. They are separate examples, not one reconciled business day.
- A proposed new Android rendering suite remained queued behind the occupied phone. It was cancelled before entering its proof script, and its source was retained only with the evidence, not added to the app. No emulator was started and no beta installation was changed.
- No production sign-in, sale, remittance, physical cash receipt, paper printing or client acceptance is claimed.

## Wording reconciliation

The 23 December board correction confirmed that Add routine, Save routine, Target for selected period and Needed each selling day this month were not obsolete. Both activity and routine forms were opened; both sets of buttons remain documented.

| Earlier wording | Current instruction or retained label |
| --- | --- |
| More > Sync / Sync now | More > Send work > Send now; inner selling More also has Send now |
| More > Report an issue | Contact the office through Messages; the office follows the issue on the website |
| Work > DAR / ROAR | Work > Activity reports; My DAR and Team submissions remain the actual report tabs |
| Start sale | Start visit, then Sell; Continue sale is conditional on an existing cart |
| Before you close | Counts and Check |
| Closing odometer km | Odometer · km; the closing reading is optional |
| Batch / lot number | Batch (required) or Batch (optional), followed by Add to return |
| Sellable counted / Damaged counted | The Wave 1 count has Sellable and Damaged sections, each with Counted, and Confirm |
| Invoice preview | Show receipt opens Receipt; a preview is not paper printing |
| Customer rejected | Choose the applicable reason offered; do not prescribe a nonexistent universal return reason |
| Amount remitted | Amount (₱) |
| Date and time remitted | Read the date/time and use Change |
| Take receipt photo | Open camera, then Take photo; Retake photo appears after capture |
| Scan barcode or enter product code | Retained: exact shared availability-screen text |
| Must-stock availability | Retained: exact shared availability-screen text |
| Mark scanned product present | Retained: exact shared availability-screen text |
| Approved — SAP pending / Posted to SAP | Approved; no SAP posting step to wait for |
| Sign off this version | Sign off under Settlement · Copy |
| Prepare new settlement version | Prepare a correction |
| View trip | Retained; an action supplied by the Van day board |
| Cash review | Cash difference |
| Transfer difference | Retained |
| Target for selected period | Valid server-supplied label; the guide describes comparing the target for the selected period without inventing a replacement title |

`apps/web/src/components/guides/guide-labels.test.ts` ties these instructions to the relevant production screen or label writer, not a string found in the separate legacy Van app. It also checks dynamically composed activity/routine labels, all guide-to-guide menu titles, the twenty source/PDF pairs and PDF endings. All existing Guides test cases are retained.

## Image provenance

All `g415-*.png` files are pixel copies or crops, re-encoded without source metadata. No control wording was painted into a screenshot.

| Image | Original |
| --- | --- |
| g415-more.png | `sp-381-proof/after/meaning-retry/sp381-after/more-bottom.png` |
| g415-start-day.png | `precheck/2026-12-23-evidence/phone/156-started.png` |
| g415-store-sell.png | `precheck/2026-12-23-evidence/phone/161-visit.png` |
| g415-receipt.png | `precheck/2026-12-23-evidence/phone/171-receipt.png`; Show receipt is also visible in retained `167-receipts.png` |
| g415-return-batch.png | `sp380-evidence/redmi-accepted/screens/17-return-product.png` |
| g415-end-day.png | `sp-385-evidence/live-complete-fixture/screens/18-end-day.png`; the odometer is below this viewport, as captioned |
| g415-remit-top.png | `sp-385-evidence/final-controls/sp385-after/remit.png` |
| g415-remit-photo.png | `sp-385-evidence/completion/attempt3/salesman-screens/05-remittance-photo.png`; sample camera image, not a deposit receipt |
| g415-activity.png | Fresh website `activity.png`, crop `(516,393,1416,799)` |
| g415-routine.png | Fresh website `routine.png`, crop `(516,393,1416,696)` |
| g415-decide.png | Fresh website `decide.png`, crop `(285,204,1417,600)`; two SAMPLE items, one per difference type |
| g415-sales.png | Fresh website `sales.png`, crop `(285,204,1417,1000)` |

Retained phone paths above are relative to `/home/jc/cnc/_plans/sunpride-lanes/`. Fresh originals were captured in the lane's scratch evidence. Additional inspected SP-0380 images `41-cash-count.png` and `43-stock-count.png` confirm Confirm and the separate Sellable / Damaged / Counted labels; the older SP-0385 stock-count picture still has the old combined labels and was not reused.

OCR covered all 71 distinct images referenced by the twenty sources. Its only old-label hit was Sync now inside the quoted historical SAMPLE issue description in `i03-issue-detail-web.png`, not a button or an instruction. Misleading zero-total/review walkthrough examples 48, 49 and 76 remain excluded.

## Built-document checks

- Rebuilt all twenty PDFs with the shared Markdown/Chrome builder. The old add-customers entry point now delegates to that builder, so there is no second stale source.
- Downloaded every PDF from the actual lane website without authentication: twenty HTTP 200 responses with PDF content types, byte-identical to the files inspected.
- Opened and rendered all 58 A4 pages with PyMuPDF. Checked every Markdown heading and numbered step survives text extraction, allowing Markdown emphasis and normal PDF word wrapping.
- Checked text and image bounds, nonempty pages, absence of replacement glyphs, embedded pictures, stable filenames and PDF endings.
- Reviewed the two full-document contact sheets. Fixed the isolated add-customer and approval notes, the Sales screenshot spillover, the separate return screenshot spillover and the app-mode note-only page without shrinking the body font.

Final pages per PDF: activities-and-routines 3; add-customers 1; approve-coverage-plan 2; approve-orders 1; field-app-guide 3; forgot-password 1; install-field-app 1; issues-guide 2; manager-dashboards 5; manager-guide 4; messages-guide 2; monthly-coverage-plan 2; office-guide 2; products-and-prices 4; route-sales 5; set-app-mode 2; store-visits-and-orders 5; territories-and-routes 6; update-field-app 1; van-day-and-settlement 6.

## Checks and scope

Web TypeScript and lint pass. The two Guides files pass all 45 tests with no failures or skips. The repository credential audit and `git diff --check` pass. No production web component, API handler, Android source, iOS target or CLAUDE.md was changed.

Durable raw results, page renders, contact sheets and verification drivers are retained under `/home/jc/cnc/_plans/sunpride-lanes/sp-415-evidence/`. Nothing was pushed, merged into main or published by this lane.
