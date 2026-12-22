# SP-0406 — Customer enrollment discard check

Scope: Field Android only. No new customer requirements or approval rules.

What to try after the Field app includes this change:

1. Open Customers > Add customer and enter a name or open a saved draft.
2. Tap Discard and start again. The form must not clear yet.
3. Tap Keep editing, or press the phone's Back button. All entered details must remain.
4. Tap Discard and start again > Save as draft. The customer must appear in Drafts, without being submitted for approval. Open it again to continue.
5. With two saved drafts, open one and choose Discard and start again > Discard draft. Only the open draft must be removed. The other customer must remain after reopening the screen.

Verification in this change:

- CustomerDiscardScreenTest drives the real enrollment screen on an owned USB phone with sample customers and substituted storage/network/location boundaries. It checks cancel, Back, save-instead, clearing only the open draft, recreation from the saved phone copy, and a failed write followed by retry.
- Failed removal must say: "Draft not discarded. Your details are still here. Try again."
- CustomerDraftScreenTest covers the existing draft-save/reopen behavior and a draft restored after the screen's first composition. The screen must adopt that newer draft before saving its inputs, not replace it with an empty form. The check retains its exact form comparison and existing 10-second deadline.
- CustomerEnrollmentProgressTest retains the honest abandoned event after an actual saved-draft discard; this change does not relabel cancellation as completion or suppress intentional discards.
- Screenshot evidence and actual command results are listed in the lane report, not assumed here.

The six reported events show that discard occurred; they do not prove why either person chose it. The verified problem is that the previous button removed the form with one tap and no confirmation. Reduced real-user abandonment is not yet measured.

Client basis: Loren's 8 December draft instructions distinguish Save as draft from Submit for approval and show Discard and start again. The 18 December approach/flowcharts and 18/22 December meeting material do not prescribe a different discard action. The confirmation is a protective UI choice, not a new business rule.
