# Supervisor and administrator guide — Sunpride sales system (web)

Tracker: SP-0015 (QSR-017), milestone `12 · Field sales pilot (Cebu)`.

This guide is for the people who run the field team from the web app: supervisors and
sales managers, sales admins (operations) and administrators. It covers the Master
Coverage Plan (MCP), approvals, territories and routes, stores (outlets), phones, watching
the field day, and handling exceptions.

Salespeople use the field app on their own phones; that app has its own guide.

## How to read this guide

- Words in **bold** are exactly what you see on the screen (tab names, buttons, card
  titles, statuses). `apps/web/src/lib/user-guide.test.ts` checks every bold label against
  the app, so the build fails if a screen label in this guide stops existing.
- `Field › Coverage` means: click **Field** in the left menu, then the **Coverage** tab.
  The web address is shown in brackets, e.g. (`/sales-force`).
- Dates and times are Manila time. The selling day closes at 10:00 PM. Monday to Saturday
  are selling days (Saturday is a collection day for key accounts and still counts).
- Rules marked "Client rule" come from Sir Francis's memo of 20 January 2026 and the
  2 October 2026 call. Where they differ, the call answers win.

## Contents

1. Roles: who can do what
2. Your month, week and day at a glance
3. Master Coverage Plan (MCP): writing a plan
4. Reviewing, returning and approving a plan
5. Backup approver when the supervisor is away
6. Activating a plan and changing an approved plan
7. Coverage views: calendar, map, route, workload, deadlines, export
8. Plan exceptions (before approval)
9. New-store approvals
10. Organization, people and teams
11. Territories and routes
12. Outlets, GPS pins and route order
13. Phones: suspend, reinstate, revoke, lost phone
14. Watching the field day (Supervision)
15. Field exceptions: deciding location evidence
16. Coaching: Work-With, Talk Sheet, trainer forms
17. Reports a supervisor reads
18. Order approvals
19. Troubleshooting
20. Not in the system yet / open client questions

## 1. Roles: who can do what

Every person has one app role. The role decides what they can do. Their position (job
title, e.g. KAS, RDS, DS) is separate and decides their call targets and routine. Their
branch decides whose data they see: a person only sees their own branch and the
branches under it.

| Role on screen    | Who it is for           | Main things they can do                                                              |
| ----------------- | ----------------------- | ------------------------------------------------------------------------------------ |
| **Super admin**   | System owner            | Everything, across all branches. Cannot approve their own work.                      |
| **Administrator** | National / regional IT  | Users, branches, teams, territories, routes, outlets, phones. Cannot approve MCPs.   |
| **Operations**    | Sales admin             | Routes, outlets, outlet assignments, imports, outside-call POs.                      |
| **Sales manager** | Supervisor or manager   | Approves MCPs, new stores and field exceptions; verifies pins; coaches; Supervision. |
| **Approver**      | Order approver          | Approves sales orders.                                                               |
| **Sales**         | Salesperson (KAS, RDS…) | Writes their own MCP; runs the day on the phone; reads set-up data only.             |
| **Analyst**       | Head office reporting   | Reads everything, changes nothing.                                                   |
| **Viewer**        | Read-only user          | Reads their own branch, changes nothing.                                             |

Who may approve or decide:

| Decision                               | Allowed roles                             | Where                            |
| -------------------------------------- | ----------------------------------------- | -------------------------------- |
| Approve or return an MCP               | Super admin, Sales manager                | Field › Coverage › Review        |
| Approve or reject a new store          | Super admin, Sales manager                | Field › Coverage › Setup         |
| Verify or reject a GPS pin             | Super admin, Administrator, Sales manager | Outlets › Verification           |
| Approve or reject a location exception | Super admin, Sales manager                | Field › Supervision › Exceptions |
| Approve or reject a sales order        | Super admin, Sales manager, Approver      | Approvals (`/workflows`)         |
| Suspend, reinstate or revoke a phone   | Super admin, Administrator                | Admin › Phones                   |

Nobody can approve their own new store, their own pin or their own visit.
For MCPs, a Channel Development Manager may prepare, submit and approve a subordinate's plan, but cannot
approve their own plan or plans outside their reporting line.

## 2. Your month, week and day at a glance

Supervisor's month (Client rule):

1. Last week of the month: each salesperson submits next month's MCP.
2. Check **MCP deadlines** for people with **No submitted MCP**.
3. Review and approve each plan before the new month begins.
4. If you will be away, record an away period so your manager can approve for you.

Supervisor's day:

1. Open Field › Supervision › **Team** to see who has started, who is in a call and who
   is behind.
2. Open **Exceptions** and decide the items under **Needs decision**.
3. After 10:00 PM, check **Not visited** rows and DAR / ROAR submissions.

Supervisor's week:

1. Record your Work-With sessions and check **Behind** in **Work-With**.
2. Follow up open Talk Sheet items.

Administrator's routine:

1. Invite new people, then assign their branch, role, position and supervisor.
2. Keep territories, routes and outlet assignments current, with future effective dates.
3. Suspend or revoke phones when they are lost, replaced or the person leaves.

## 3. Master Coverage Plan (MCP): writing a plan

The MCP is a salesperson's plan for the month: which stores they visit, on which days,
in which order, plus non-visit activities such as Work-With. Money follows the approved
plan: per diem is checked against it (Client rule).

Who can write a plan: the salesperson for themselves, a Channel Development Manager (Sales manager) for their
reporting-line subordinates, or an authorized Administrator or Super admin.

Full-month MCPs must be submitted and approved before the covered month begins in Manila
time. The last seven days of the preceding month are the usual submission window;
earlier submissions are accepted. A plan starting partway through the month can be
submitted and approved during that month, before its covered period ends. Its required
visits count only the covered days, while keeping the customer's visit spacing.
For example, a weekly store needs three visits from December 14 to 31, not six.
A signed approved MCP is required for stock requests and sales in that month.

### 3.1 Start a plan

1. Open Sales Force > Coverage plans (`/sales-force`).
2. Click the **Plan** tab.
3. Check **Assignee**. A salesperson is filled in automatically and cannot change it;
   Channel Development Managers choose only from their subordinates.
4. Choose the **Covered month**, which defaults to next month. **Distribution Channel**,
   **Territory**, **Date From** and **Date To** come from the selected salesperson and month.
5. Click **Add plan**. The new version starts as **draft** with the assigned stores.

To continue an existing plan, click its version button (v1, v2, …) instead. Its status is
shown next to it. You cannot create a plan for a past month. A new draft for the current
month starts today, with the required visits adjusted to its covered days.

Only change **Assignment period** if the person starts or stops mid-month:

1. Set **From**.
2. Set **To**. This is the first day after the assignment ends.
3. Enter a **Reason**.
4. Click **Save assignment**. A backdated assignment is refused.

### 3.2 Check the assigned stores

**Plot assigned stores** lists all active stores in the salesperson's assigned territories
or routes. The store code comes first, followed by the name, required visits, scheduled
visits and remaining visits. These counts update as you plot or remove visits.

Required visit counts and minimum spacing come from the separately maintained customer
frequency settings; the planner cannot lower them. If a requirement is missing, have the
office complete the customer setup before completing the MCP.

### 3.3 Fill in the visit days

1. Select a store card, then click **Add selected store** on the intended day, or drag
   the store card onto that day. Selected dates and store cards have a highlighted border.
   Date boards grow to show every plotted store without overlapping other cards.
2. Alternatively, click the **+** on a day. In the window that opens, use **Search stores**
   to find a store by name or code and click its card to add it. Keep choosing stores to
   add more stops to that day, then click **Done** (or press Escape).
3. Click **Collapse store panel** to give the calendar more room; each day's **+** still
   works. Click **Expand store panel** to bring the store list back without losing visits.
4. Use the up and down arrows beside each plotted store to set the daily visit order.
5. Use **Remove** on a plotted visit to take it off that day.
6. Plot every store's required visits. Extra visits, duplicate store/day entries and
   visits closer together than the configured interval are refused.
7. Click **Save dated slots** when the plotting is complete. Saving and submitting both
   require all assigned stores to meet their visit counts and spacing.

To reuse last month, choose **Adopt previous month**, choose its version and click
**Use this plotting**. Dates keep the same day of the month and visit order. A day missing
from a shorter month, a removed store or invalid spacing must be corrected; it is not
silently skipped. Review and adjust the adopted schedule before saving.

Past dates and dates outside the plan cannot get a new visit.

Plan the stop order carefully: the plotted order is retained as the approved daily
sequence, with a unique route identifier per day. Blocking sales transactions for skipped
stops is a separate development item; SP-0321 establishes the sequence for that integration.

### 3.4 Add non-visit activities (Work-With, meetings)

1. Optionally click **Apply weekly routine** first to copy the position's weekly routine.
   It adds activities, not store visits.
2. Under **Non-visit activities (including DS Work-With)** set the **Date**.
3. Enter the **Activity name**.
4. For a Work-With, enter the **Named truck (DS Work-With)**. A Work-With without a truck is
   refused.
5. Click **Add activity**.
6. Click **Save dated slots**.

Save any assignment-period changes and apply routines before editing the plotting:
those actions reload the editor, and unsaved plotting changes can be lost.

### 3.5 Import the plan from Excel or CSV instead

In the plan, click **Download plotting template**, fill in Store Code, Visit Date and
Sequence without changing the headings, then use **Import plotting CSV**. Keep codes as
text and dates as YYYY-MM-DD within the covered month. Invalid or incomplete files show
what to correct; accepted rows are staged for review and the same completed save and
submission checks apply.

The separate Imports workspace also supports Excel and CSV route sheets for sales admins
and supervisors. The plan must already exist as a draft:

1. Open Commercial › Imports (`/imports`).
2. Click **Route sheets**.
3. Choose the **Month**.
4. Choose the **Draft plan**. Click **More plans** if it is not listed.
5. Choose the **Sheet type**: **Dated visits** (with service dates) or **Route defaults**
   (store defaults only).
6. Click **Template** and fill it in. Do not change the column names or order.
7. Save as .csv or .xlsx (only the first worksheet is read).
8. Click **Upload file**, then **Preview file**.
9. Check **Rejected rows**. In that list, click **Download**, then **Excel** or **CSV** for a list to fix.
10. Click **Merge rows** to add the accepted rows to the draft. This does not submit it.
11. Check the result under **History**.
12. Go back to Field › Coverage and check the visits in **Calendar** before you submit.

Sheet rules: keep all codes as text in Excel (so leading zeros stay); dates as YYYY-MM-DD;
at most 500 rows; the employee code must match the plan's person; objectives are separated
by semicolons; Route defaults cannot use the custom frequency.

### 3.6 Submit

1. Open Field › Coverage › **Plan** and select the version.
2. Read **Advisory warnings**, if any.
3. Complete every assigned store's required visits and click **Save dated slots**.
4. Click **Submit for approval**. You see **Submitted for Channel Development Manager approval.**
5. The version now shows **submitted** and cannot be edited until it is returned.

Submit saves the current plotting and sends it for review together. Incomplete,
over-frequency, invalidly spaced or unordered plotting is refused. Full-month plans need
approval before the covered month begins. Plans starting partway through the month can
be submitted and approved during their covered period.

## 4. Reviewing, returning and approving a plan

For Sales managers and Super admins.

### 4.1 Review

1. Open Field › Coverage › **Review**.
2. Choose the **Month** and the **Plan** (person, version and status).
3. Read the **Exceptions** card above the review. Anything **blocking** must be fixed
   before you can approve (see section 8).
4. Check **Prepared by** and who submitted it.
5. Read **MCP approval**: the **Approve by** date, the direct supervisor and whether you
   may approve (and why not, if you may not).
6. Check **Dated slots**: date, store, route, stop number, objectives and Work-With truck.

Channel Development Managers can review, return and approve only their effective reporting-line subordinates'
plans. A Channel Development Manager may approve a subordinate plan they prepared or submitted. A Channel Development Manager's own plan
or another Channel Development Manager's unrelated salesperson is not eligible.

### 4.2 Return for changes

1. Type the **Return reason**. It cannot be blank.
2. Click **Return plan**. You see **Returned to draft with reason.**
3. The planner sees the version back in **draft**, marked **Returned for changes** with your
   reason. They fix it and click **Submit for approval** again.

### 4.3 Approve

1. Click **Approve**.
2. You see **Plan approved and signed.**
3. The status becomes **Approved · future** (month not started) or
   **Approved · awaiting activation**.

Approval freezes ("signs") the exact plan: stores, codes and names, routes, stop numbers and
dates as they were at approval, with the approver and time. Later changes to store or route
data do not change a signed plan. An approved plan cannot be edited; it can only be revised
(section 6).

Approval can still be refused for a visit date already past, two stores with the same stop
number on a day, or a store no longer assigned to the route.

## 5. Backup approver when the supervisor is away

Client rule: the supervisor approves; if the supervisor is away, their manager approves.

The system names the direct supervisor in **MCP approval**. Their manager is also in
the salesperson's reporting line and may approve as backup; an away record is not
required for that access. An unrelated manager cannot approve just because they share
a branch.

To record an away period:

1. Open Field › Coverage › **MCP deadlines**.
2. Under **My away periods** set **Away from** and **Away until** (the last day away is
   included).
3. Enter a **Reason**.
4. Click **Add away period**. Backdated or overlapping periods are refused.
5. To come back early, click **End** on the period.

The supervisor, their manager or a people administrator of their branch can record it. If no
supervisor is recorded for the salesperson, the screen says
**No direct supervisor recorded; ask an administrator to set the reporting relationship.**

## 6. Activating a plan and changing an approved plan

### 6.1 Activation

Each approved plan turns into the salesperson's planned visits automatically on its start
date. If needed you can do it by hand:

1. Open Field › Coverage › **Review** and select the approved plan.
2. Click **Generate visits** (available from the start date; before that it says
   **Starts on the start date.**).
3. You see **Planned visits updated.** and the plan becomes **Active**. Clicking again
   never creates duplicates.
4. Check the **Visits** tab for the planned visits.

### 6.2 Revising an approved plan mid-month

1. Open Field › Coverage › **Plan** and select the approved or active version.
2. Set the **Revision date** (today or later).
3. Enter the **Revision reason**.
4. Click **Revise**. A new draft version is made with the remaining visits.
5. Change it, then **Submit for approval**. It needs a new approval from the authorized Channel Development Manager.
6. Check **History** (**Plan history**) for who changed what and when.

When the revision becomes active, the old plan's future visits that were not started are
marked **replaced** or **cancelled**. Visits already worked are kept.

## 7. Coverage views

Open Field › Coverage, choose the **Month** and, where asked, the **Plan**. Most views can
be narrowed by **Territory** and **Route**; **All** removes a filter. Use **Next page** and
**First page** to move through long lists.

| Tab               | What it shows                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------- |
| **Calendar**      | The plan by **Day**, **Week** or **Month**, with stop number, store, route and status.       |
| **Map**           | Store pins of the plan. Only **Verified** pins are drawn. Not live tracking of people.       |
| **Route**         | Per territory and route: which stores are **Covered** (in the plan) or **Uncovered**.        |
| **Workload**      | Per person: planned calls and minutes against the call target (**Over**, **Under**, **On**). |
| **Standards**     | The confirmed **Call standards** per position and the **Productive call** rule.              |
| **MCP deadlines** | Who has not submitted, who awaits approval and who is approved, with late flags.             |
| **Exceptions**    | Problems in the selected plan (section 8).                                                   |
| **Visits**        | The planned visits generated for the person and month.                                       |
| **History**       | Every change to the plan.                                                                    |
| **Export**        | CSV download and a printable plan.                                                           |

Notes:

- **Map** table badges: **Planned** or **Uncovered**, **Assigned** or **Unassigned**,
  **Verified** or **Unmapped**. An unmapped store still can be visited: there is no fixed
  check-in distance (Client rule); the phone records the location for review.
- **Workload** counts planned calls, not completed or productive calls. People with no plan
  for the month are not listed; check **MCP deadlines** for them.
- **MCP deadlines** statuses: **Not yet due**, **Due**, **Overdue** (no plan submitted);
  **Awaiting approval**, **Approval late**; **Approved**, **Approved late**.

### 7.1 Export and print

1. Open **Export** and select the plan.
2. Optionally click **Filters** and choose **Territory**, **Route** and **Visit status**.
3. Click **Download**, choose **All records** or **Only filtered**, then **Excel** or **CSV**.
4. Or click **Prepare print**, check the header (approver and **Signed:** code, or
   **Not approved**), then click **Print / Save PDF**.

After changing a filter, click **Prepare print** again.

## 8. Plan exceptions (before approval)

The **Exceptions** tab (also shown above **Review**) checks a draft or submitted plan.

- **blocking** items stop approval. Fix them first.
- **advisory** items are warnings. You may still approve.

Each row shows the problem, the date and a suggested fix. To fix:

1. If the plan is submitted, **Return plan** first (submitted plans cannot be edited).
2. Fix the plan, or the store/route data, as the suggested fix says.
3. Click **Recheck**.
4. Submit again.

Common suggested fixes:

The fixes below are suggested actions, not literal button labels. The current review message is **Review the outlet setup before approval** or **Revise this dated slot before approval**.

| Suggested fix shown                                   | What to do                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------- |
| Reactivate or remove the draft visit                  | Store is inactive or missing: reactivate it or remove it from plan. |
| Repair the local customer link or reactivate customer | Fix the store's customer link (section 12).                         |
| Correct overlapping or missing territory assignment   | Assign the store to exactly one territory for that date.            |
| Align draft route and outlet assignment               | The store is on a different route than planned.                     |
| Move slot into plan period                            | A visit date is outside the plan month.                             |
| Edit draft cadence dates                              | A custom frequency has no valid dates.                              |
| Request and verify an outlet pin                      | Advisory: the store has no verified GPS pin.                        |
| Review both verified pins                             | Advisory: two stores share the same pin.                            |
| Optionally assign an ordered route                    | Advisory: the store is in a territory but on no route.              |

An approved or active plan is not re-checked against today's data; it stays as signed.

## 9. New-customer approvals

A customer is one store. Only the name fields are required. Location, Street 1, mobile
number, tax classification, country, assignment, payment and delivery details are optional.
Missing location never stops saving, sending or approval; add a pin later when available.
A submitted customer stays a **Prospect** until approved. Existing customers keep their codes.

1. Open **Customers**, then **Prospects**. **Prospects to complete and approve** lists
   customers waiting for approval. Search by Customer Code, Customer Name or Registered Name.
2. Click **Review** on a row and review the names. Open the optional sections for location,
   assignment, payment or delivery details when needed.
3. If you change anything, click **Save**. Missing names are highlighted; fill them in.
4. Click **Approve**, then **Yes, approve**. Approval sets the customer **Active**, even without a location.

A Channel Development Manager can review and approve submitted customers.
To stop serving a customer, open it and click **Deactivate**, give a reason and click
**Confirm deactivate**.

## 10. Organization, people and teams

For Administrators and Super admins: open **Admin** (`/admin`).

Changes to the organization, teams, territories, routes and assignments are effective-dated: you pick
a future **Effective date**, and the change starts at midnight (Manila) that day. History is
kept. Name edits apply at once.

### 10.1 Add a person

1. Open Admin › **People** and click **Add person** (top right).
2. Enter **Full name** and **Email**.
3. Choose the **Role** and, if known, the **Position** (or **No position**) and **Branch**.
4. Click **Save**.

Only a Super admin can add an **Administrator**. Adding and removing people need a national
administrator or the Super admin.

A new person with no branch cannot use branch screens until one is set (next step).
Use **No branch** to find people who still need an assignment.

To stop someone's access: pick the **Invited** filter, find the person and click **Remove**.
This also disables their login. To stop only one phone, use section 13 instead.

### 10.2 Edit a person's branch, role, position and supervisor

1. Open Admin › **People** and search by name, email or code.
2. Click **Edit** on the person's row.
3. Choose the **Branch**, **Role** and **Position**.
4. Find their **Supervisor** (use **Search supervisors** if needed).
5. Enter the **Employee code** if it is empty. It cannot be changed once set.
6. Enter a **Reason** and click **Save**. Past changes are listed under the form.

The supervisor must be above the person in the hierarchy. The supervisor you choose here is
the one who approves the person's MCP.

### 10.3 Organization

1. Open Admin › **Organization**. Rows show their type: **Company**, **Region** or **Branch**.
2. To add an entry: click **Add below** on the parent, enter **Code** and **Name**, choose
   the **Type**, set the **Effective date**, enter a **Reason**, click **Save**.
3. To move an entry: click **Move**, choose where to **Move under**, set the date and reason,
   click **Save**.
4. To rename or close: click **Edit** or **Remove**, then **Save**.
5. Use **As of** to see the tree on another date. Clear it before editing.

An organization entry with active children cannot be removed.

### 10.4 Teams

1. Open Admin › **Teams** and click **Add team**.
2. Enter **Code**, **Name**, choose the **Branch**, set the **Effective date** and **Reason**,
   click **Save**.
3. Click **Edit** on the team, then **Add member**, choose the **Person**, set the date and
   reason, click **Save**.
4. Use **Remove member** or **Remove team** the same way. **Membership history** shows
   past members.

## 11. Territories and routes

Territories are managed by Administrators. Routes, outlets and outlet assignments can also
be managed by Operations (sales admin). The same screens are under Admin and under
Field › Coverage › **Setup**.

### 11.1 Territories

1. Open Setup › **Territories** and click **Add territory**.
2. Enter **Name**, optionally **Channel**. The territory reference is generated automatically on save; it cannot be typed or changed. Existing references remain unchanged.
3. Choose the **Owning branch**.
4. Set the **Effective date** (and an **End date** only if it has a planned end).
5. Enter the **Reason (required)** and click **Save**.

Click **Edit** on a territory to see it, then:

- **Move to another branch** changes the owning branch from a date. See **Ownership history**.
- **Add salesperson** gives it a primary **Salesperson** from a date. **Remove** ends one.
- **Edit territory** changes the name, channel or boundary at once; **Remove territory**
  closes it from a date.

The **No salesperson assigned** filter finds uncovered territories. The optional boundary
is advisory only; it does not block check-in.

### 11.2 Routes

1. Open Admin › **Routes** and click **Add route**.
2. Pick the **Territory** in the form, then enter **Code** and **Name**.
3. Optionally tick the days in **Weekday template (Monday=1)** and the cycle length.
4. Set the **Effective date** and **Reason (required)**, click **Save**.

The list shows **All territories**; pick one to narrow it. Click **Edit** on a route, then:

- **Move to another territory** puts it in a **Destination territory** from a date. If you
  see Move requires outlet reassignment first, reassign its stores first (section 12.3).
- **Add salesperson** gives it a **Salesperson** (tick **Primary owner** for the main one).
- **Edit route**, **Copy route** and **Remove route** are also available.

If you see Revise the approved coverage plan first, an approved MCP uses this route or
store. Revise that plan (section 6.2) before the change.

## 12. Outlets, GPS pins and route order

### 12.1 Add or edit a customer

A customer is one store. Customers live in one list: **Customers**. Admin › **Outlets** only
links there.

1. Open **Customers** and click **Add customer** (top right; on a phone, the button above
   the tab bar).
2. Fill in the name fields marked with a red asterisk. Location and every other detail
   can be left blank and added later. Optional dropdowns show "Description (Code)" and depend on the field above
   them: Sales Organization narrows Sales Office, Distribution Channel and Delivering Plant;
   Distribution Channel narrows Customer Grp 1, which narrows Customer Grp 2 (greyed out when
   the chain has none); Region → Province → Municipality → Barangay → Postal Code.
3. Open the optional sections to add more information. The address is built from Street 1
   and the selected places; no separate address field is needed.
4. Click **Save**. A new customer starts as a **Prospect** (section 9).

To edit: click **Edit** at the end of the customer's row (or open it), change and **Save**.
People without the right to edit see the same form read only.

### 12.2 GPS pins

Location is optional when adding or approving a customer. To add a pin later,
one person proposes it and another verifies it.

1. In the customer form, under **Geographical Coordinates**, click **Suggest from address**
   (when address search is on) or **Place a pin to drag**, then drag the pin onto the store.
   You can also type the latitude and longitude.
2. **Save**. A new or moved pin waits for a second person.
3. To verify (not the proposer): open **Customers**, then **New customers**, and confirm the
   pin under the pins to confirm.

A phone with **no location** (Location off, permission off, no signal) never blocks a
check-in: the call starts, the seller sees **Location unavailable · supervisor will review**,
and you get a **No location** item in section 15 (van calls: **No location at start** or **No location at end** in
Call exceptions). On stores without a configured call flow, a check-in outside the radius is
only flagged for the supervisor (section 15), and a weak or old fix that the phone sent is
also saved: the seller sees "Location recorded · ±N m · supervisor will review", and you get the
item in section 15. These stores have no visit evidence requirement and rural fixes are often
weak, so the call is kept and you review it. On call-flow stores a weak or old fix is refused
("Location is old or not accurate enough. Get a fresh fix outside."); the seller must get a fresh fix. On call-flow stores, a fix outside the radius
needs your approval before Start (the seller taps Request supervisor approval on the phone), and a
mock (fake) location is always refused. Only verified pins show on the coverage map.

### 12.3 Assign outlets to a territory and route, and set stop order

1. Open Admin › **Assignments**.
2. Choose the **Territory** and the **Route** (or **No route (territory only)**).
3. Select the stores: tick them, or click **History** next to one.
4. Enter the **Starting sequence** (stop numbers count up from it in the order you
   selected).
5. Set the **Effective date** and **Reason**.
6. Click **Assign selected** (unassigned stores) or **Reassign selected** (moving stores).
7. To change stop order, use **Up** and **Down** under **Route stops**, set the date and
   reason, click **Save stop order**.

**Preview date** only changes the date you are looking at; it does not set when a change
starts. Future assignments appear from their start date.

## 13. Phones: suspend, reinstate, revoke, lost phone

For Administrators, Super admins and Operations staff. The ordinary limit is one active phone per person for each app; the system owner may keep several phones active. This is the software's setup, not a claim about the client's phone policy.

To register a first or replacement Field or Van phone:

1. Ask the person to sign in on the new phone with their usual account.
2. Open Setup › **Phones**. Under **Phones waiting to be registered**, find the person. A replacement says Replaces followed by the older phone's label.
3. Click **Register**. The new phone opens within a minute. Older phones for that app are revoked automatically with the reason **Replaced by a new phone**, recorded in **History**.

No asset tag, replacement code or old-phone reconciliation is required. Keep any unsent work on the old phone for the office to check later; do not recapture it blindly. The optional controlled handover remains in Fleet & integrity. Revoked phones do not prevent registration of a new phone.

1. Open Admin › **Phones**.
2. Open **Filters** and choose a **Status**: **Active**, **Suspended** or **Revoked**.
3. Click the phone's row to see **Last contact**, **Waiting items**,
   **Received from this phone** and **History**.

| Action              | When                                   | Reasons you can pick                                                                                                          |
| ------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **Suspend phone**   | Lost, may turn up; reversible          | **Lost**, **Stolen**, **Suspected compromise**, **Other**                                                                     |
| **Reinstate phone** | A suspended phone was found            | **Found**, **Other**                                                                                                          |
| **Revoke phone**    | Permanent: replaced, left, transferred | **Lost**, **Stolen**, **Suspected compromise**, **Replaced by a new phone**, **Employee transferred**, **Retired**, **Other** |

Steps: click the action, choose the **Reason**, click the action button again to confirm.
**Cancel** stops.

Lost phone:

1. Find the phone and click its row.
2. **Suspend phone** with reason **Lost**.
3. Check **Received from this phone**: that work is safe with the office.
4. Work still on the phone and not sent cannot be recovered from the web. A suspended or
   revoked phone keeps its unsent work; it is not deleted. Missed visits go through the
   supervisor's normal process.
5. If the suspended phone is found, open **Setup** › **Phones**, filter **Status** to **Suspended**, and click **Reinstate phone** beside it. **Phone access** opens at the top of **Phone details**: choose **Found** or **Other**, then click **Reinstate phone** to confirm. Clicking the phone's row also opens these controls above the history. If the person gets a new phone,
   approve it under **Phones waiting to be registered**; this automatically revokes older phones for the same app.

A revoked phone can never be reinstated. A person who moved branch needs the old phone
revoked and a new enrolment.

## 14. Watching the field day (Supervision)

Open Field › Supervision (`/supervision`). For Sales managers, Administrators, Super
admins, Analysts and Viewers. Choose the **Date**, and if shown the **Branch** and
**Channel**. Tick **My team only** to see only your direct reports.

### 14.1 Team

People are grouped by channel. The cards show **Calls**, **Productive**, **Not started** and
**To review**. Each person's row shows **Calls** (done against planned), **Productive**,
**First in**, **Last out**, **Last received**, **Flags** and **Status**.

Client rule: a call is a store in the day's plan that was visited, order or not. It is
productive when any one of the listed activities was recorded (order, merchandising,
inventory retrieval, suggested order, negotiation, bad-order pickup, collection, meeting).
See Field › Coverage › **Standards** for the exact list and targets.

| Status          | Meaning                                                                |
| --------------- | ---------------------------------------------------------------------- |
| **In call**     | A call is open now.                                                    |
| **No plan**     | No planned stops and no calls today.                                   |
| **Done**        | All planned stops are done.                                            |
| **Not yet**     | No check-in yet, before the expected start time.                       |
| **Not started** | No check-in by the expected start time.                                |
| **On route**    | Has started and is working.                                            |
| **Idle**        | No update for a while during the day (shown with hours, e.g. Idle 2h). |
| **Incomplete**  | The day closed with planned stops not done.                            |
| **No calls**    | The day closed without any check-in.                                   |

**Flags** shows counts of **to review** (location to decide), **out of order**, **sent late**
(sent after the 10:00 PM close, or long after capture) and **unplanned**.

The expected start (9:00 AM) and idle time (90 minutes) are provisional settings, not
confirmed Sunpride rules.

### 14.2 Map

1. Click **Map**.
2. Choose **Everyone** or one person, and a **Territory**.
3. Click a marker to see the person, store, status and check-in time.
4. Read the stop list under the map.

Stop labels: **Not visited**, **In call**, **Productive**, **Nonproductive**, **Visited**,
plus **Unplanned** and **No pin**. Lines join visited stores in check-in order; they are not
live GPS tracking. If the map fails, **Map unavailable. List below.** — use the list.

If a notice like "First … shown. Pick a branch." appears, narrow the filters: you are not
seeing everyone.

## 15. Field exceptions: deciding location evidence

Open Field › Supervision › **Exceptions**.

- **Needs decision**: location evidence you can approve or reject.
- **Other exceptions**: items to follow up with the person; there is nothing to decide.

| Exception         | Meaning                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------- |
| **Location**      | Check-in or check-out location needs review: **Outside radius**, **No location** or **Weak fix**. |
| **Out of order**  | A stop was checked into after a later stop (against the MCP order).                               |
| **Unplanned**     | A visit to a store not in the day's plan.                                                         |
| **Nonproductive** | A visit with no productive activity, with the reason given.                                       |
| **Rescheduled**   | A planned stop was replaced by a plan revision.                                                   |
| **Cancelled**     | A planned stop was cancelled.                                                                     |
| **Not visited**   | A planned stop with no visit. Shown only after the 10:00 PM close.                                |

To decide a location exception (Sales manager or Super admin only):

1. Read the person, store, the location result, the distance and the GPS accuracy.
2. Open **History** on the row if shown.
3. Choose a **Reason**:
   - to approve: **Pin outdated**, **Large site**, **Weak signal**, **Store moved**,
     **Confirmed by call**;
   - to reject: **Not at store**, **No valid reason**, **Suspected fake location**.
4. Click **Approve** or **Reject** (only the matching button is enabled).
5. The row shows **Approved** or **Rejected**, who decided and when.

Rules: you cannot decide your own visit; each item can be decided once; the decision is
recorded separately and never changes the original location. If the pin itself is wrong
(**Pin outdated**, **Store moved**), also propose a new pin (section 12.2).

## 16. Coaching: Work-With, Talk Sheet, trainer forms

### 16.1 Work-With

Client rule: counted per position, using the memo's weekly minimums: Sr CDS 1, CDS 3, DS 4
a week.

1. Open Field › Supervision › **Work-With**.
2. Read **Trainers**, **Behind** and **Done this month**, and **Work-With cadence**.
3. Under **Sessions this month**, click **Open** to read a session.

To record your own session (**My Work-With**):

1. Choose who you are working **With** and the **Date**.
2. Choose the **Objective**: **Training** or **Sales and validation**.
3. Choose **Work with**: **Booking** or **Truck** (enter the **Truck**).
4. Click **Start**.
5. Add observations with **Add BCP** and **Add PSF**, and fill in the objective's fields.
6. Click **Save** to keep a draft. Clear everything under **Still needed to complete**.
7. Click **Save and complete**.

Only completed sessions count.

### 16.2 Trainer forms

Inside a Work-With session, under **Trainer forms**:

1. Click **Add training program**, **Add training sheet** or **Add job evaluation**.
2. Fill it in, click **Save** for a draft, then **Save and sign**.
3. The form shows **Waiting for trainee** until the trainee clicks **Acknowledge** in
   Field › **Training**. Then it shows **Acknowledged**.

### 16.3 Talk Sheet

1. Open Field › Supervision › **Talk Sheet**.
2. Read **Partners**, **Open items**, **Overdue** and **Cause review**.
3. Under **My Talk Sheets** choose the **Partner** and **Meeting date**, click
   **Add talk sheet**.
4. Click **Add gap or issue** for each item: the gap, agreement, corrective action, who is
   responsible and by when.
5. Enter **Acknowledged and committed by** and the **Next contact** date.
6. Click **Save** for a draft, clear **Still needed to sign off**, then
   **Save and sign off**.

Open items carry over to the next Talk Sheet. An item open for a month needs a root-cause
review.

## 17. Reports a supervisor reads

- Field › **Daily sales report**: click **Filters** and choose the **Date** and **Salesman**. Shows
  **Today's sale**, **MTD performance**, **MTD balance to sell**, **Productive calls**,
  **Actual coverage**, **Categories** and **Programs**. Made from recorded orders and
  visits; nobody types it. **Download** or **Print / Save PDF**.
- Field › **Call sheets**: find the account (or enter the **Outlet code**), click **Open**,
  then **Month sheet** and the **Month** under **Filters**. **Download** or **Print / Save PDF**.
- Field › **DAR / ROAR**: click **Team submissions**, choose **Week ending**, **Branch** and
  **Report**. **Filed**, **Late** and **Missing this week** summarise the week; click a
  person's day to see their calls and what they filed. Reports are due daily by 10:00 PM
  (Client rule). Statuses: **Submitted**, **Late**, **Due 10 PM**, **Missing**,
  **Off day**. Supervisors read these; there is no approve step.
- Reports (`/analytics`) › **Customer execution**: choose **As of** and **Period**, type in
  **Search stores**, then click the store. Shows **Visit regularity**, **Days since last
  order**, **Order trend (last 4 weeks)**, **Missed planned calls**, **Distribution** and
  **On-shelf availability**, then **Week by week** and **Assortment and distribution**.

## 18. Order approvals

Open **Approvals** (`/workflows`). For Sales managers, Approvers and Super admins.

1. Read **Order**, **Customer**, **Status** and **Total**. Waiting orders show **Waiting**.
2. Click **Approve** or **Reject**. The decision is made at once (no confirm step).
3. When the list is empty you see **Nothing waiting**.

You never see your own orders here. Approval sends the order on to SAP; check SAP
integration for the result.

Outside calls (a store sends a PO but is not in today's plan): the sales admin encodes the
PO under Commercial › **Outside-call POs**, and the salesperson records the activity
(Client rule).

## 19. Troubleshooting

| You see / problem                                     | Do this                                                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| A new person sees nothing after signing in            | Assign their branch in Admin › **People** (section 10.2).                                |
| **Review** tab is missing                             | Only Sales managers and Super admins approve plans.                                      |
| Approve is disabled on a plan                         | Check your reporting relationship, approval access, plan status and blocking exceptions. |
| Revise the approved coverage plan first               | Revise the MCP that uses that store/route, then make the change.                         |
| Move requires outlet reassignment first               | Reassign the route's stores first, then move the route.                                  |
| A store is missing from the coverage map              | It has no verified pin. Propose and verify one (section 12.2).                           |
| Imported visits do not show as ticks in the plan grid | Check them in **Calendar** or **Dated slots**; see section 20.                           |
| A phone cannot sync after being found                 | It may be revoked (permanent). Enrol it again as a new phone.                            |
| A list says only the first part is shown              | Narrow the **Branch** or other filters.                                                  |

## 20. Not in the system yet / open client questions

Not built yet in the web app (as of this guide):

- Phone enrolment is done by an administrator call, not from Admin › **Phones**; the
  **Phones** screen only reviews, suspends, reinstates and revokes. Enrol pilot phones with
  the development team.
- Person assignments in Admin › **People** take effect immediately; there is no future date
  there.
- A national Administrator does not see newly invited people with no branch in
  **People**; ask the Super admin to assign their first branch.
- Phone remote wipe is not available.
- Plans imported from a sheet may not show as ticks in the **Outlet / day** grid; check them
  in **Calendar** before editing.
- No reminder emails or texts for late MCPs; use **MCP deadlines**.
- No per diem screen yet; per diem is checked against the approved plan.
- New-store submission is done on the phone only, not on the web.

Waiting for Sunpride (from the 2 October call):

- Customer code format for new stores.
- KAS and Booking productive-call target: 85% (email) or 90% (memo).
- Whether a visit outside the approved plan can ever be paid, and the proof needed.
- Whether the monthly Work-With minimum is always 4 times the weekly number.
- Expected start time and idle time for the Supervision status (we use 9:00 AM and 90
  minutes for now).
- Original Daily Sales Report and Call Sheet Excel templates.
