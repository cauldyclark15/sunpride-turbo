# SP-0335: customer GPS capture without mobile signal

## What was found

The recurrence signature comes from `CensusScreen`'s initial **Use my location** attempt. It previously used the 15-second visit deadline, restarted that attempt on repeated taps, and labelled every missing reading as a failed process. Editing a customer also disabled saving while that attempt ran. A non-null reading was counted as success even if the customer GPS checks discarded it.

This is not evidence that the SP-0251 receipt-lookup correction failed. That correction handles a later `store.location` upload for an already-saved capture; see `SP-0251-location-recovery.md`. The recurrence summary alone does not establish why any particular handset could not obtain a satellite fix.

## Corrected Android behavior

- Customer acquisition listens to direct GPS for up to one minute, ending early on a fresh reading under 50 m. It retains the best valid reading up to the existing 500 m / 30-minute customer limits. Visit Start/End still use their unchanged 15-second deadline.
- While searching, **Looking for GPS…** replaces the location button. A second tap cannot restart the attempt. The form and saving remain available, including Edit customer.
- Saving, changing drafts, resetting the form or choosing address search cancels the old attempt. A cancelled or outdated request cannot attach a delayed reading to another customer or change already-queued bytes.
- If no reading is available, the app explains that details can be saved and the location added later while physically at the store. **Save as draft** preserves an unfinished new customer. Under SP-0384, names alone allow **Submit for approval**, and missing GPS never blocks saving, sending or office approval. It cannot invent a location or guarantee indoor GPS reception.
- The initial attempt reports `abandoned / no_fix` when tagging remains unfinished, not `failed` and never a false completion. Permission, Location-off, invalid evidence and unexpected provider failures remain separately visible as failures with specific guidance. An earlier still-usable reading is retained when a retry has no reading.
- The existing saved-capture background window, encrypted storage, separate immutable location operation, original-capture dependency, movement guards and upload validation are unchanged. This does not recover or rewrite historical refused operations.

## Small retest

1. In Field, open **Add customer** and enter clearly marked sample details. While at that sample store, tap **Use my location**. Confirm the button shows **Looking for GPS…** and does not restart on another tap.
2. With no satellite fix yet, continue typing and tap **Save as draft**. Open **Add customer > Drafts** and confirm the details remain. Do not uninstall the app or clear its data.
3. Still at that store, step outside or near the door, reopen the draft and tap **Use my location**. Mobile data is not needed for satellite GPS. Check that coordinates and accuracy appear; then finish the required details and submit normally. Sync when connected.
4. Open an existing customer for editing, change its name and start **Use my location**. Save while **Looking for GPS…** is still shown. Confirm the change is kept without waiting for GPS and no later reading modifies that saved request.
5. With precise location denied or phone Location off, check that the specific instruction is shown rather than a generic satellite-signal failure.

## Evidence boundaries

`CustomerLocationCaptureTest` exercises the production stream consumer and result classification using simulated readings, including a reading arriving after the old 15-second deadline, bounded no-fix/weak-fix capture, invalid evidence, cancellation and immutable later tagging. `AddStoreScreenTest.editCustomerCanSaveWhileGpsIsStillSearching` covers the Compose save/cancellation path when device testing is authorized. Neither simulated readings nor test-source compilation proves real handset GPS reception. Physical devices and iOS are outside this lane's authorization; publication and device retest belong to the release owner.
