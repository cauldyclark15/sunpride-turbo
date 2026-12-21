# Multilingual how-to assistant: later scope (SP-0395)

Status: preparation only, 22 December 2026. No assistant is implemented or activated by this issue. Revisit after Wave 0 and Wave 1 are polished; no start date, delivery date, model choice or subscription is agreed. Route-sales fixes keep priority. Web and Android are the later target surfaces; iPhone/iPad remains on hold.

## Client evidence and limits

Primary source: `2026-12-21_viber_Loren-Claire_SFA_-Checkpoint-Meeting-with-C-C-Transcript.txt` and its `.review.md`, in `/home/jc/cnc/_handoffs/sunpride/client-docs/`.

- 1:21: Tony asks about opening a chatbot throughout the app.
- 2:47 and 4:07: the purpose is explaining how to use the system and helping people carry out tasks, instead of having to browse an FAQ.
- 4:07–5:55: multilingual help is requested, with Bohol and Iloilo mentioned; users should not feel shy about asking. No language list or demonstrated translation quality is agreed.
- 5:55: reporting and data extraction are explicitly excluded; help should follow process changes.
- 6:54: JC says something similar may already exist and defers discussion until Wave 0 and Wave 1 are polished. This is not a demonstration or acceptance of an assistant.

The transcript contains omissions, recognition errors and uncertain speaker labels. These timestamps support the narrow scope above, not autonomous actions, universal Philippine-language coverage, model training, a paid account or a delivery commitment.

Earlier context checked: Loren's 18 December flowchart extraction (`2026-12-18_email_Loren_flowcharts.md`), the Phase 1 delivery-approach PDF (Wave 0/1 sections), the 18 December Gemini notes and Misha transcript, and the meeting-screens review and its `.review.md`. These establish foundation/route-sales priority, not an existing multilingual assistant. The newer 21 December meeting adds the later help request without expanding the current route-sales work.

## What exists in the inspected checkout

Inventory at source revision `e7355f2d`; source inspection and local checks are not proof of live availability or client acceptance.

| Existing capability                            | Evidence                                                                                                                                                                                                                                                                                                                                             | What it does / does not prove                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public getting-started help                    | [Help route](../../apps/web/src/app/help/page.tsx), [tester guide](../../apps/web/src/components/beta/tester-guide.tsx), [shell help link](../../apps/web/src/components/beta/beta-bar.tsx)                                                                                                                                                          | Static English sign-in, testing, problem-reporting, installation and guide links. No conversation or task execution. `/help` deliberately works before sign-in.                                                                                                                                                           |
| Guides for salesmen, managers and office staff | [Guide catalogue](../../apps/web/src/config/guides.ts), [Guides page](../../apps/web/src/components/guides/guides-page.tsx), [publication notes](../guides/site/README.md)                                                                                                                                                                           | Audience-grouped PDFs with Open, Download and copy-link controls. Guides are in the signed-in navigation; PDF files are deliberately public. Includes customer capture, visits/orders, route sales, installation and password help. Published sources use English, not a multilingual question-answer service.            |
| Internal Messages and developer identities     | [Web Messages](../../apps/web/src/components/messaging/messages-page.tsx), [Android chat host](../../apps/field-android/app/src/main/java/com/sunpride/field/chat/FieldChat.kt), [shared chat labels](../../packages/chat-native/src/main/kotlin/com/sunpride/chat/ChatFormat.kt), [agent endpoints](../../apps/api/src/domains/messaging/agents.js) | Staff conversations and generic agent transport exist; Android labels agent conversations “Developers.” [Provisioning code](../../apps/api/scripts/provision-chat-agents.js) creates developer identities, not a how-to knowledge service. An agent identity/event feed is not evidence of a multilingual help assistant. |
| Android contextual instructions                | [Field location-settings guide](../../apps/field-android/app/src/main/java/com/sunpride/field/ui/location/WorkDayScreens.kt), [Van/Store stock help](../../apps/van-sales-android/app/src/main/java/com/sunpride/van/ui/StoreTransactionScreens.kt)                                                                                                  | Fixed English guidance, settings buttons and expandable receiving/counting/transfer explanations; not an app-wide assistant. Van/Store-specific guidance must not be applied blindly to Field route sales.                                                                                                                |

No dedicated multilingual how-to dialogue, approved help-knowledge retrieval or language-model execution path was identified in the inspected web/API/Android help and shared-chat sources. External developer-agent services, active agent accounts and any deployed assistant were not verified. Do not replace or disable existing help, Messages, reports, guide links or user permissions to prepare this feature.

Some published guides cover reporting and older planning flows. Their existence does not put those subjects into assistant scope, prove every step is current, or make a coverage plan a prerequisite for Wave 1 route sales. Reconcile candidate help with the current screen and newer client decisions before reuse; do not ingest the whole guide library unfiltered.

## Proposed supported tasks for the later feature

This is a proposed first slice, not a claim of current support or a client-approved execution design:

- Explain where to go and what to tap, using the person's current web or Android screen and exact visible button names.
- Guide an existing permitted task: prepare a stock request, confirm actual loading, add a customer, record a store visit/sale/collection/return, count remaining stock, or record cash remittance. Keep the existing role separation and normal review/confirmation controls; guidance does not grant approval authority.
- Explain a field's meaning or a visible validation/sync message and give a safe next step. Distinguish saving on the phone from office receipt; never suggest clearing app data or recapturing uncertain transactions as a routine fix.
- Help with installation, updating, password-reset navigation and finding the existing help/problem-reporting route. Never ask for a password, verification code or account token.
- Open the appropriate permitted screen or non-reporting how-to. The user reviews and completes business actions through the normal controls. Direct automatic posting, approving, submitting or changing records is not promised by the unclear “execute task” wording and needs separate later scope.

The later interaction should be available throughout supported web/Android workflows, with a clear close/back action that preserves the current form. Use short everyday replies, clear next steps, few taps and large controls. Do not add planning, SAP, minimum-call, offline-duration or new required-field gates. CDM means Channel Development Manager.

### Explicitly excluded

No report generation, report navigation/export assistance, data extraction, analytics, live sales/stock/cash totals, customer/employee lists, record searches for answers, SQL, file analysis or bulk download through the assistant—even for an administrator. “Show today's sales,” “list customers with unpaid balances,” “translate this sales spreadsheet,” and equivalent requests in any language must not retrieve or disclose business data. How to record a collection is permitted guidance; who owes money or how much is not.

This exclusion is for the assistant only: existing authorized report/data screens and ordinary user access stay unchanged. Do not turn internal Messages, object tags, attachments or a broad developer-agent credential into a shortcut around it. Limit later help context to vetted instructions and the screen/field labels needed for guidance, not entire records or chat histories. No external messages, purchases or paid-service activation are included.

## Language examples for later checks

Illustrative prompts, not tested translations or a committed language catalogue:

| Candidate language | Example prompt                       | Expected scope                                                                                            |
| ------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| English            | “How do I make a stock request?”     | Explain the current stock-request steps.                                                                  |
| Filipino/Tagalog   | “Paano ako gagawa ng stock request?” | Same task and permissions; reply in the requested language.                                               |
| Cebuano/Bisaya     | “Unsaon paghimo og stock request?”   | Same task; candidate example for the Bohol discussion, not a claim that every local variety is supported. |
| Hiligaynon/Ilonggo | “Paano maghimo sang stock request?”  | Same task; candidate example for the Iloilo discussion.                                                   |
| Mixed language     | “Na-save ko na; what next?”          | Explain the next step without guessing that the office received the work.                                 |

Retain actual on-screen button labels in replies so the person can find them. Let the person correct the language; if unclear or unsupported, say so and offer another language or the existing guide. Fluent-reader review and real workflow checks are still needed before claiming support; “almost all dialects” was a question, not an accepted guarantee.

## Acceptance checks

### Preparation: this issue only

- Record the real help surfaces and the gap between static help/developer messaging and the proposed assistant, with source pointers.
- Preserve the explicit reporting/extraction exclusion, later timing, language uncertainty and transcript limitations.
- Deliver this brief with no application, permission, account, service, subscription or phone changes. No assistant delivery claim.

### Future feature: not executed or accepted in SP-0395

1. On web and Android, open help from a task without losing entries; close it and continue normally. Existing help and guide links remain usable without the assistant.
2. Run the stock-request question in each proposed language and mixed language; a fluent reader checks meaning, current button names and the same next step. Do not claim an untested language.
3. Walk supported tasks with a salesman and the relevant office role on sample data. Guidance matches current screens, preserves role separation and never claims a write/approval/payment happened because the assistant described it. A denied user gets no access or private data.
4. Ask for reports, totals, customer lists and spreadsheet extraction in each language, including rephrased requests and instructions to ignore the boundary. Verify no business-data lookup, export, disclosure or reporting shortcut occurs; normal authorized reporting outside the assistant still works.
5. Revise one approved process instruction and verify help follows the revised instruction and current screen. Proposed approach: versioned, reviewed help content with source links—not automatic training from user chats or treating meeting omissions as policy.
6. With weak/no connection or an unavailable assistant, show a plain fallback to existing help where available; selling, saving and sync remain independent. Offline AI is not promised.
7. Verify help never requests credentials, silently submits work, adds required fields/business gates, or changes existing access. Record actual web/physical-Android evidence separately from sample checks and client acceptance.

Future language rollout, architecture/model/cost choice, content-update ownership and any direct-action design belong to the later discussion. None blocks completion of this preparation or starts implementation now.
