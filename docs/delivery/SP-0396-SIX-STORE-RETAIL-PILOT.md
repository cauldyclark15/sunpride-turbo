# SP-0396 — Six-store retail checkout pilot: preparation brief

Prepared: 22 December 2026. Target discussed: January 2027, not a confirmed start date.

Status: **Sunpride-side plan prepared; pilot not operating.** This brief records the separate Itemcount pilot discussed on 21 December. It does not establish that devices, accounts, data, integration or store operations are ready. Wave 0/1 remain the delivery priority.

## Scope and boundaries

- Prepare for six retail checkout stations across the six-store scope discussed by Andrew and JC, using Itemcount separately from the current Sunpride work. Actual store names and the store-to-station allocation are not supplied. Do not infer a hardware model or a seventh station. [S1, 23:49–26:24]
- Keep the pilot's data isolated and preserve a mapping to future Sunpride checkout. Store data is expected from SAP; the method and delivery of that data are not confirmed. The discussion also seeks early learning about eventual POS-to-SAP integration, not proof that a live connection exists. [S1, 24:57–27:19]
- Retain the employee-account concern: the old POS is described as dating from 2016 and unable to handle even an employee account. The discussion does not define the account's behavior. [S1, 28:15–28:47]
- Keep pilot preparation and any later execution separate from Wave 0/1; do not divert its delivery effort or make route sales wait for this pilot, devices or SAP. JC mentions help from a team member, but no named assignment or capacity is confirmed. [S1, 24:57, 27:35; S2]

This issue delivers documentation only. It does not change Itemcount or another project, configure a pilot environment, create accounts, import real client data, order equipment, spend money, contact anyone or launch checkout in a store. It does not add a new Sunpride checkout app or claim delivery of all Track R features. No device or iOS work is part of this preparation.

## Evidence and interpretation

Use the later 21 December discussion for this specific pilot while retaining the earlier wider retail-track requirement. The transcript has omissions, unidentified speakers and recognition errors; labels identify passages, not independently verified speakers. Do not turn gaps, confidence about ease of integration or a suggestion to order devices into completed actions.

| Source passage                 | Supported reading                                                                                                                                                                 | Not established                                                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| S1, 23:49–24:57, lines 134–143 | Six POS; Itemcount suggested as a separate concurrent option; concern about splitting Wave 0/1 effort                                                                             | Named stores, station allocation, assigned delivery team or an operating pilot                            |
| S1, 26:10–27:19, lines 145–157 | Itemcount is described as tried and tested; isolate store data, populate from SAP data and keep its shape compatible with future Sunpride POS; carry relevant adjustments forward | Independently tested Itemcount capabilities, an agreed mapping or a working SAP interface                 |
| S1, 27:35–28:15, lines 159–163 | Device ordering/setup discussed; timing depends on delivery of six devices                                                                                                        | Purchase placed, device specification, dispatch, receipt or setup completed                               |
| S1, 28:15–28:47, lines 162–166 | Old POS dates from 2016; employee-account limitation raised; January start suggested                                                                                              | Exact account meaning, verified replacement capability or an exact launch day                             |
| S1, 29:06–29:44, lines 168–175 | Andrew says he will align with the office contact after her return; work described as independent                                                                                 | Contact identity verified beyond the transcript's “Ms. Joselie” label, return date or alignment completed |
| S3, pages 12 and 32            | Original retail track is unscheduled, separate from the wave plan and conditional on its own D-07 business case                                                                   | A completed business case, its approval or a waiver                                                       |

## Keep the original retail-track business case visible

The October 2026 Phase 1 delivery-approach deck, received from Loren on 18 December, describes Track R as outside the 12-month plan and not scheduled. Page 32 names the CFO as the go/no-go owner on D-07 and asks for a business case showing store count, store revenue and the cost of the current process. Its stated risk is building a POS for a handful of stores at manufacturer-programme cost. These are the client's original wider-track terms, not a new requirement invented for this brief. [S3]

The newer 21 December discussion adds a specific, separate Itemcount pilot for six stations with a January target. Follow that newer direction for pilot preparation rather than treating retail as wholly unscheduled. Retain D-07 for the wider retail-track record; do not claim it was approved or waived, and do not impose an extra D-07 approval step on this preparation or reinterpret it as a new gate for the specific pilot. The meeting does not commit the complete F-R01–F-R08 track to January. [S1; S2]

## Employee accounts: concern to preserve, not a policy to invent

Keep employee/operator identity distinct from a store, device, shared till or customer account in the future mapping. Record the intended account purpose, stable employee reference, store association and transaction attribution when those details are available. This is a proposed mapping need, not a new account setup performed here.

“Employee account” could mean a staff login or an employee purchase/charge account; the transcript does not settle it. Do not silently replace the concern with employee discounts, credit limits, payroll deduction, loyalty, compulsory email or new permission rules. No roster, account count, eligibility policy or existing Itemcount support has been verified. Future comparison should demonstrate the intended account use and preserve the employee reference without copying passwords or granting unrelated Sunpride access. No question needs to be sent to finish this brief.

## Isolation and SAP mapping preparation

The isolation goal is source-backed; the following is our proposed preparation checklist, not a verified Itemcount configuration, final import template or added client policy.

- Identify a dedicated pilot data boundary that separates these stores from other Itemcount businesses and from Sunpride Wave 0/1 data. The isolation mechanism still needs verification in later authorized work; no workspace or storage boundary is created here.
- Preserve original SAP codes as text, including leading zeroes, exact client field labels and source context. Keep source codes and future target identifiers side by side; do not match records solely by a similar name or redesign the client's lists.
- Separate master-data snapshots, opening balances and checkout transactions. Record source/export reference, extraction date, mapping version and unresolved values so a later import or transition can be reconciled without double-counting stock or sales.
- Keep pilot transactions distinguishable from Sunpride transactions. A later transition needs an explicit last-pilot/first-Sunpride boundary and traceable handling of retained receipts, returns and balances; this brief performs no transfer, deletion or posting.

| Mapping area                      | Information to preserve or compare later                                                                                                           | Present status                                                                       |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Store, station and stock location | SAP store/customer/location references as supplied; pilot store and register reference; future Sunpride customer/store and inventory-location link | Six-station scope only; actual codes and allocation not supplied                     |
| Products and packs                | Source product code, description, barcode, selling/base UOM and pack conversion; batch/expiry fields where the supplied data uses them             | SAP expected as source; export and actual field mapping unverified                   |
| Prices and tax representation     | Source price/condition reference, currency, amount scale, UOM, effective dates and inclusive/exclusive tax meaning                                 | No real price data, tax treatment or discount rules inferred                         |
| People and employee accounts      | Stable employee code, intended account purpose and store/transaction association; operator login kept separate from purchase-account identity      | Concern recorded; meaning, roster and capability unverified                          |
| Opening stock                     | Location/product/UOM, quantity, snapshot time, source reference and applicable batch facts                                                         | No opening balance received, imported or certified                                   |
| Checkout history                  | Original receipt/transaction reference, station, operator/account references, sale-time lines and totals, tenders and linked reversals             | No pilot transactions or export contract created                                     |
| SAP return path                   | Intended document mapping, source transaction identity, acknowledgement/rejection meaning and replay handling for eventual posting                 | Future integration learning only; no access, endpoint, schedule or posting confirmed |

SAP-sourced data is an expectation for the separate retail pilot, not authorization to connect to SAP now. It does not reverse the current route-sales decision that there is no SAP connection and no SAP wait. [S1, 24:57–26:24; S2, differences; S4, Stock Requisition]

## Future compatibility checks — planned, not executed

The existing [Track R implementation note](../spec/retail.md) is a Sunpride-side comparison reference, not proof of Itemcount readiness, live deployment or client acceptance. It describes the shared Van/Store checkout model; the pilot does not require building another Sunpride app. These proposed checks identify mapping work to carry forward, not a promise to implement the whole retail track now.

1. Trace each of the six stations to its actual store, stock location and eventual Sunpride identity without mixing another store's data. Separately check the proposed isolation boundary; a name prefix alone is not isolation evidence.
2. Compare one representative product/pack and a priced basket through the intended Itemcount export and Sunpride checkout representation. Preserve original codes, UOM quantities, amount scales and sale-time tax/price meaning rather than guessing conversions.
3. Demonstrate the intended employee-account use separately from cashier sign-in. Preserve transaction attribution and store association without inventing discounts or credit terms.
4. Compare a sale, tender and linked reversal/return so the original receipt facts and totals survive a future transition. Check that a repeated export/import cannot post the same transaction twice and that opening stock is not loaded again as a movement.
5. Record any necessary pilot adjustment with its corresponding Sunpride data-shape or behavior impact, as discussed at 27:19. Keep differences visible rather than assuming two systems are compatible because both are owned by the same team.
6. Reconcile retained stock, sales and tender totals at an eventual transition and distinguish pending from accepted SAP postings if a later integration is implemented. Do not invent an acknowledgement or claim round-trip SAP proof from a sample export.

None of these checks has run under SP-0396. No Itemcount code, environment or live client data was inspected or changed for capability proof. A later sample exercise, if authorized, must be labelled sample proof; it cannot establish live store or SAP readiness.

## Device and delivery dependencies

| Dependency               | What the meeting says                                                   | Preparation record / next information, not an action taken                                                                     |
| ------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Six checkout devices     | Delivery governs timing; ordering and setup are discussed               | Model, OS, supplier, order status, arrival date and working setup all unconfirmed; no order placed here                        |
| Device suitability       | Tablet/device options are discussed with unclear wording at 24:50–24:57 | Record actual model and checkout/peripheral needs later; no tablet, printer, scanner or payment-terminal specification assumed |
| Store allocation         | Six POS and six stores are mentioned                                    | Fill the station-to-store mapping from the actual allocation, not invented store names                                         |
| Office coordination      | Andrew will align with the office contact after her return              | Alignment and return date not confirmed; no message or meeting arranged here                                                   |
| SAP data delivery        | Store contents expected from SAP                                        | Export format, availability and responsible provider not confirmed; no real-data import or SAP connection made                 |
| People and setup support | Employee-account limitation and possible team help are raised           | Account meaning, roster and named setup/support responsibility remain unconfirmed; no accounts provisioned                     |
| January timing           | “We can start this by January” at 28:47                                 | January 2027 is the target month following the December meeting, not a guaranteed start or completion date                     |

Planning placeholders only — these are not real store/device records and do not imply one device has already been assigned to each store:

| Planning slot | Actual store / SAP reference | Device / delivery | Employee-account assignment |
| ------------- | ---------------------------- | ----------------- | --------------------------- |
| Station 1     | Not supplied                 | Not confirmed     | Not confirmed               |
| Station 2     | Not supplied                 | Not confirmed     | Not confirmed               |
| Station 3     | Not supplied                 | Not confirmed     | Not confirmed               |
| Station 4     | Not supplied                 | Not confirmed     | Not confirmed               |
| Station 5     | Not supplied                 | Not confirmed     | Not confirmed               |
| Station 6     | Not supplied                 | Not confirmed     | Not confirmed               |

The brief is complete without these future operational facts. They remain dependencies of an eventual operating pilot, not reasons to mark the preparation unfinished or to ask Sunpride/jc for a new approval. No exact January day, duration, rollout order or procurement commitment is added.

## Handoff and completion boundary

Delivered here: evidence-backed scope, employee-account concern, isolation/mapping checklist, planned compatibility checks, device/office/data dependencies and the January target, with original D-07 context retained.

Later execution is outside SP-0396: verify actual devices and assignments, settle the account use, obtain and map supplied SAP data, demonstrate the separate checkout and compatibility behavior, and record actual operating readiness. Those statements describe unfinished future work, not permission to perform it now. No operating pilot, client acceptance, live SAP integration or device readiness is claimed. Wave 0/1 delivery remains independent and unchanged.

## Sources

External source root: `/home/jc/cnc/_handoffs/sunpride/client-docs/`. Local filenames below identify the retained evidence; they are not new attachments or client messages.

- **S1 — Primary newer decision:** `2026-12-21_viber_Loren-Claire_SFA_-Checkpoint-Meeting-with-C-C-Transcript.txt`, header 21 December 2026; retail discussion 23:49–29:44, lines 134–175. Read in full; treat omissions and uncertain speaker labels as limitations.
- **S2 — Interpretation/limits, not a substitute for S1:** `2026-12-21_viber_Loren-Claire_SFA_-Checkpoint-Meeting-with-C-C-Transcript.txt.review.md`, “What it says,” “Newly covered work” and “Differences from older sources”; reviewed 22 December 2026. It explicitly identifies SP-0396 as preparation only and preserves Wave 0/1 priority.
- **S3 — Original wider track:** `2026-12-18_email_Loren_e9c2_P1_Front-End-Commercial-Solution-Delivery-Approach.pdf`, October 2026 deck received 18 December; page 12 “Twelve Months, Six Waves” and page 32 “Track R: Retail Store POS Stays Outside the 12-Month Plan.” D-07 business case, CFO and cost/revenue/store-count requirement retained above.
- **S4 — Earlier flow and meeting context:** `2026-12-18_email_Loren_e9c2_SFA_Process-Flow.xlsx` and `2026-12-18_email_Loren_flowcharts.md`; `2026-12-18_meeting_Gemini-meeting-notes_spmeet-Notes-Sunpride-Business-Processes-Alignment-Meeting-D.txt`, particularly 00:09:26–00:19:13; corresponding Misha transcript at 16:11:28–16:18:56; `2026-12-18_meeting_Meeting-with-Loren-and-Ms-Suez_2026-12-18-meeting-screens-review.md` and its `.review.md`. These retain route-sales focus and the earlier unresolved RDS POS discussion; they do not establish this six-station pilot's readiness.
- **Internal comparison only:** [Track R retail POS — current implementation](../spec/retail.md), especially F-R01, F-R03, F-R04 and F-R07. Its sample setup and described behavior are not evidence that the January Itemcount pilot has started.
