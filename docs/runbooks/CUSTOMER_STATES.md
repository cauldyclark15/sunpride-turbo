# Customer states (SP-0300)

Authority: Loren Claire's 8 December clarification recorded in SP-0300. This describes software behavior, not an assertion that it is published or accepted by the client.

## Lists

- Customers > Customer List: approved customers, with the existing Active/Inactive status. No new inactivity timer, purchase threshold or sales rule is introduced.
- Customers > Prospects: submitted records waiting for approval. The old `?tab=new` link still works. The secondary All/Prospect/Active/Inactive strip is removed. Gathered-store/change review remains a separate review workflow rather than part of the customer master.
- Customers > Drafts: saved phone forms and unsubmitted customer records. An unapproved record without a current pending or verified location is a draft even if an older app marked it submitted. Saved customer drafts can be opened from this list; phone-only forms are completed by their creator.
- Customers > Not Approved: rejected evaluations, separate from inactive approved customers.
- Customers > Locations: approved customers with a currently verified location only. Pending, expired, future, rejected and missing pins do not qualify. Current persisted ownership controls scope.

## Non-destructive reconciliation and compatibility

Migration `0857_customer_lifecycle.sql` adds a read projection. It does not delete, renumber or rewrite customers, orders, pins, decisions, original captures, queued work or activity history. Existing approved/inactive states remain authoritative; historical approval is not revoked because of an older incomplete profile. Such a record without a verified location is excluded from Locations and remains an office correction rather than silently gaining coordinates.

`customerState` is additive on customer details, lists and Field snapshots. Internal legacy `status=inactive, enrolment_status=rejected` remains readable by older clients, but the current website/Field surfaces present it as Not Approved and exclude it from approved lists and inactive counts. Default list contracts and old status parameters remain available. Display-only `customerState` is excluded from the editable-capture fingerprint, so adding it does not invalidate older revision hashes.

Approval checks full customer completeness, including location, through both the canonical customer decision and older enrollment decision. Office prospects can be rejected without being passed off as inactive customers. Unapproved customers cannot be deactivated instead of evaluated. Street 1, postal code and photo stay optional; supplied values still receive existing validation.

An old signed submission without GPS is acknowledged and retained as a draft, not permanently refused. Its immutable operation receipt still replays as a duplicate. The original submitted copy is preserved. A later location/completion uses the same customer identity.

## Field draft recovery

New captures without usable GPS stay in the encrypted editable draft book. Once an older queued submission is acknowledged as incomplete, the matching revision returns from awaiting confirmation to Drafts. Newer edits and open forms are retained.

The creator's existing paginated unfinished-customer reader can recover records whose old phone copy had already disappeared. Recovery is opt-in (`recoverTracked=true`), current-owner/scope checked, and identifies known local draft IDs so they are not imported twice. Recovered forms adopt the existing customer with its current version and a new draft identity; they never enroll another customer. A response arriving after the original form is reopened cannot replace it. The old reader behavior is unchanged for clients that omit recovery. Automatic recovery is bounded to at most 100 known local draft IDs per request; larger books retain normal draft reconciliation rather than risk duplicating unknown local work.

SP-0299's decision refresh and encrypted fallback remain in place. The mapping screen separates Not Approved from Prospects and keeps missing-location drafts out of the waiting list. The customer directory filters approved states for browsing without deleting retained visit/draft data or modifying queued operations.

## QA and publication

Automated evidence uses synthetic fixtures in the isolated SP-0300 databases and JVM/SSR test boundaries; it is not physical-phone or production proof.

After the authorized integration/publication process:

1. Check all five customer sections as office admin and a scoped user; compare source person and totals. Confirm Active and Inactive remain distinct from Not Approved.
2. As a creator on Field Android, save without GPS, sync/reopen, finish the retained draft with a usable location, submit, then approve from the office. Confirm one customer/number and no lost queued work.
3. Repeat a queued operation from an older Field build; confirm it is acknowledged once and remains recoverable rather than appearing approved or being discarded.
4. Verify the running web/API images, then the installed signed Field artifact. Check both Play internal testing and closed testing - Alpha separately, plus the shared Drive APK. Do not tell testers to update until the published artifact contains SP-0300.
5. No Viber completion reply before live workflow proof. iPhone/iPad remains on hold; no iOS target was changed, built or tested by this task.
