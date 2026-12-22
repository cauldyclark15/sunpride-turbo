# Office-maintained selection lists (SP-0403)

## Office steps

Open Setup > Admin > Selection lists. Choose the list, then Add choice. Enter its name and save. Codes are optional: units, job titles and stock/cash reasons receive a code automatically when it is blank; other lists use the name. Customer choices that depend on a sales organization, channel or group keep those parent selections.

Use Edit to correct a name. Use Hide to stop offering the choice on new records; Show makes it available again. A hidden value already saved on a customer, product or employee remains readable. Editing another detail or approving that customer does not require replacing its hidden choice. An existing record cannot adopt a different hidden choice.

Units default to whole-item counts. Unit dimensions and decimal precision are chosen only when adding a unit, not reinterpreted by renaming or hiding it. Job titles do not change account permissions or remove an employee from planning.

For additional customer questions, open Setup > Admin > Enrollment form. Remove a line from the shown choices to hide it; saved answers remain. Remove every shown choice to hide all its options without discarding old answers. Hidden choices are listed with a Show button. Additional answers remain optional.

## Forms reviewed and treatment

| Form/list                                                                         | Maintenance and historical treatment                                                                                                                                                                                              |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product base/selling units                                                        | Selection lists > Units of measure; existing product units remain readable and resavable, including product uploads. Hidden units are excluded from new product choices.                                                          |
| Product category, previously free text                                            | Selection lists > Product categories; product editor now uses a ready-made choice. Existing category codes are registered without rewriting products; imports can still introduce categories, but never revive a hidden category. |
| Customer sales organizations, sales offices and distribution channels             | Selection lists; original codes and parent relationships remain stable. Codes such as 0007 retain leading zeroes.                                                                                                                 |
| Customer Grp 1, Customer Grp 2 and customer groups on customer forms              | Selection lists; dependent lists retain their organization/channel/group context. These are not the separate territory customer-group membership records.                                                                         |
| Types of business, payment terms and delivering plants                            | Selection lists; existing customer labels, edits, approval and uploads retain their own hidden choices, while new customers cannot adopt them.                                                                                    |
| People job titles                                                                 | Selection lists; existing People assignment/add screens are reused and only offer hidden titles to their currently assigned person. A hidden supervisory title does not remove that employee's planning requirement.              |
| Stock and cash reason wording                                                     | Selection lists; existing reason codes remain stable. New reasons select where they are used. Renaming/hiding does not alter quantity direction, evidence requirements, approval thresholds or money-operation types.             |
| Office receipt reprint suggestions, previously fixed text                         | Selection lists > Receipt reprint reasons; receipt screen reads shown suggestions. The Other/free-note route remains, and saved journal reasons are not rewritten.                                                                |
| Additional customer question choices                                              | Existing Enrollment form editor, with hidden-choice retention and Show controls. Renaming a string-valued choice archives the previous wording rather than changing saved answers.                                                |
| Visit activities, routines, non-productive reasons                                | Reuse Setup > Admin > Activities and routines; linked from Selection lists instead of creating parallel definitions.                                                                                                              |
| Non-visit activities and territory reasons                                        | Reuse their existing Admin screens; linked from Selection lists.                                                                                                                                                                  |
| Stock-request reason definitions, store classifications and Philippine place data | Reuse Field masters and its existing attributed change log. Distribution channel maintenance links to the same selection-list authority.                                                                                          |

Lists that determine program behavior remain fixed: issue/approval/sync statuses, access roles, operation kinds, unit dimensions, quantity tracking/allocation modes, stock disposition/direction categories, tax classifications and pricing procedures. Sales Partner remains automatically assigned to the person who saved the customer; it is not a manually maintained picker. Country/PSGC reference codes retain their governed geography process. Free-form names, contact details, addresses, notes and document references remain text rather than invented mandatory lists.

## Developer notes

- The customer-reference authority stays `customer_reference_values`. A hidden reference is admitted to an editor/validator only from that stored customer's exact code and parent path, after customer access is checked.
- Customer uploads resolve retained choices from authorized stored records, not from submitted values. Shared validation receives a per-record reference index; ordinary new-row validation is unchanged. Hidden additional answers are permitted only when already saved on that target customer.
- The two additive migrations register existing product category codes and add maintained reprint suggestions/stock-reason identities. Neither migration deletes or rekeys business records.
- Writes use the existing transaction, organization lock, persisted-person authorization and idempotency receipt. Changes appear in Field masters > Change log with person, before/after and time. No new required reason is added to ordinary selection-list edits.
- Web catalog and reference consumers are refreshed after saves. This change does not alter the native app wire enums or make an Android release claim.

## Client evidence and precedence

- `2026-12-22_meeting_Gemini-meeting-notes_spmeet-Notes-Sprint-Planning-Dec-22-2026.txt`: line 38 and the discussion at 00:39:06 (transcript lines 588–599) request office add/update/hide, not developer-owned literals; its `.review.md`, lines 14 and 52, confirms that interpretation.
- `2026-12-21_viber_Loren-Claire_SFA_-Checkpoint-Meeting-with-C-C-Transcript.txt`, 34:23, explains replacing free text with predefined options as an example of a software change, not a hosting-move requirement; the next day's meeting explicitly requests office maintenance.
- `2026-12-18_email_Loren_flowcharts.md`, the Phase 1 delivery-approach PDF and the 18 December meeting/review keep customer/master data and unplanned route sales in focus. This work does not add coverage-plan, SAP, fiscal or device gates.

The current document-memory answer and the local 22 December meeting file agree on office add/update/hide; the transcript and its review clarify that “hardcoded” means maintained predefined choices, not developer-owned literals. Earlier walkthrough wording about required additional answers does not override SP-0384/name-only enrollment or this issue's explicit no-new-required-fields requirement.
