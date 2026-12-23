# Territories and routes

For the office · Checked 23 December 2026. Pictures show made-up SAMPLE records in our test copy, not live customer records.

1. Sign in as an office administrator. These screens are under **Setup > Places**.
2. Dated changes accept **today or later**, in Philippine time. An end date is the first day no longer covered; it must be after the start.
3. For **territories**, choose **Reason (required)** from the list before every save. The office maintains it in **Setup > Territory reasons**. For **routes**, **Reason (optional)** may be blank.

## A. Add a territory

4. Open **Setup > Territories > Add territory**. Enter **Name**.
5. Choose **Territory type**: **Location** or **Customer group**. Search, click **Add** beside the intended places or groups, and check the selected list. Manual store assignments take priority.
6. Choose **Distribution Channel** from the list, or keep **Select channel (optional)**. Do not type your own wording. Leave **Map boundary (optional)** blank unless the office supplied one.
7. Choose **Owning branch** and, if known, **Assign Salesperson**.
8. Choose **Effective date**, today or later. Leave **End date** blank if no end is planned.
9. Select **Reason (required)**, then **Save**.
10. Find it **by name**. Click **Edit** to check the owner, dates, coverage, **Ownership history** and **Current salespeople**.

The reference is automatic and cannot be edited. Find territories **by name, not by reference**.

![Add territory, lower part: Distribution Channel, branch, optional salesperson, dates and required reason.](../img/w-territories-add.png "wide")

<!-- pagebreak -->

## B. Add a territory salesperson later

11. In **Setup > Territories**, click **Edit** beside the territory, then **Add salesperson**.
12. Choose **Effective date**, today or later while the territory is active. Use **Search salespeople** and the page buttons, then choose **Salesperson**.
13. Select **Reason (required)** and click **Save**. End an existing main assignment before adding another, or use the replacement option below.

If a person is missing, check the chosen date, their active status in **Setup > People** and your access. A future assignment appears under **Current salespeople** only when it starts.

Any active person within your access can be assigned, even from another branch. Only one main salesperson is allowed at a time; the same person cannot have overlapping assignments on the same territory.

## C. Remove or replace a territory salesperson

14. Open the territory with **Edit**. Under **Current salespeople**, click **Remove** beside the person.
15. Check **Remove salesperson:** shows the correct name. You do **not** choose the old person again; there is no **Assignment** list.
16. Choose **Effective date**, today or later, after that assignment started and before it already ends.
17. Leave **New salesperson (optional)** at **No new salesperson** to end only the old assignment. Or choose a different person to replace them on that date.
18. Select **Reason (required)** and click **Save**. Removal and an optional replacement are saved together. This ends the assignment, **not the person's account**.

![Territory removal: Ana is already selected; Ben is an optional replacement in this sample.](../img/w-territories-person-end.png "wide")

The person remains current until the chosen date. Do not add a future assignment again because it is not yet in today's list.

<!-- pagebreak -->

## D. Add a route and its visit days

The territory and its owning branch must cover the route's **whole active period**, with no gap. Leave the end date blank only when there is no planned end. Setup does not create a monthly visit plan; Wave 1 truck selling does not wait for one.

19. Open **Setup > Routes**, then **Add route**. The list's **Territory** filter can narrow the routes shown.
20. Choose **Territory**, then enter **Code** and **Name**. Unlike territory references, route codes are entered by the office.
21. Under **Weekday template (Monday=1)**, tick the usual days: **1 = Monday, 2 = Tuesday, 3 = Wednesday, 4 = Thursday, 5 = Friday, 6 = Saturday, 7 = Sunday**.
22. Use **Cycle days (optional, 1–366)** only for a repeating day cycle. **7** means seven days; leave it blank if unused. These settings do not create a person's visits by themselves.
23. Choose **Effective date**, today or later, within the territory's active dates. An optional **End date** must be after the start and no later than the territory's end.
24. Add a note under **Reason (optional)** if helpful, then click **Save**. Find the route and click **Edit** to check **Weekdays**, **Cycle**, dates and **Association history**.

![Add route: 1, 3 and 5 mean Monday, Wednesday and Friday; the sample cycle is seven days.](../img/w-territories-route-add.png "wide")

<!-- pagebreak -->

## E. Add or remove a route salesperson

25. In **Setup > Routes**, click **Edit** beside the route, then **Add salesperson**.
26. Choose **Salesperson**. Keep **Primary owner** ticked for the main person; untick it only for an additional, secondary person.
27. Choose **Effective date**, today or later while the route is active, then click **Save**. **Reason (optional)** may be left blank.

One main person is allowed at a time, and the same person cannot have overlapping assignments on this route. A territory assignment does not also assign its routes.

![Route salesperson: Primary owner is the main salesperson; Reason is optional here.](../img/w-territories-route-person.png "wide")

28. To end it, open the route with **Edit**, then click **Remove** beside the person under **Salespeople**.
29. Check the name after **Remove salesperson:**. There is no **Assignment** list. Choose the end **Effective date**, after the assignment started and before it already ends, then **Save**. **Reason (optional)** may be blank.
30. To replace them, use **Add salesperson** afterwards. Start the replacement on the old assignment's end date or later, not before it.

![Route removal: the person is already selected; enter the date and Save.](../img/w-territories-route-end.png "wide")

<!-- pagebreak -->

## F. Move a route to another territory

31. First move every store off the route in **Setup > Assignments**. Choose another route or **No route (territory only)**. Check **Preview date** and **Route stops**, including future store assignments, so none continues past the move date.
32. Return to **Setup > Routes**, open the empty route with **Edit**, then **Move to another territory**.
33. Choose **Destination territory** and **Effective date**, today or later while the route is active. The destination and its branch must cover the route's remaining active dates.
34. Click **Save**; **Reason (optional)** may be blank. Check **Association history** for the new territory and date.

![Move an empty route; the destination must cover its remaining dates.](../img/w-territories-move.png "wide")

## G. Stop using a route or territory

The buttons **Remove route** and **Remove territory** stop future use from the chosen date; they do not erase history.

35. For a route, first move its current and future stores off in **Setup > Assignments**. Open **Setup > Routes > Edit > Remove route**.
36. Choose **Effective date**, today or later, after its start and before an existing end date. Click **Save**; the route's reason is optional.
37. For a territory, first move or end its routes and store assignments. No current or future route or store may continue there after its stop date.
38. Open **Setup > Territories > Edit > Remove territory**, choose **Effective date**, select **Reason (required)** and click **Save**.

![Remove territory: choose the stop date and a reason from the list.](../img/w-territories-remove.png "wide")

If changing places or groups would take a store out of an approved plan, revise the plan first or use the date in the message. This does not freeze every route or salesperson change.

<!-- pagebreak -->

## H. Common messages and what to do

**“Select a reason for this territory change.” / “Reason is required” / “Choose a reason from the list. Reload if the choices have changed.”** — Select **Reason (required)**. Use **Reload reasons** if loading failed; the office maintains the list in **Setup > Territory reasons**. Route notes remain optional.

**“Distribution channels could not be loaded.” / “No distribution channels available.”** — Use **Try again** after a loading failure. Ask the office to check the Distribution Channel choices; do not invent a typed channel.

**“Name is required” / “Code is required” / “Invalid code”** — Enter the name. Only routes ask for a code: start with a letter or number and use up to 40 letters, numbers, hyphens or underscores, without spaces. Territory references are automatic.

**“Select a territory” / “Select a route” / “Selection is invalid” / “Select a salesperson to remove.”** — Open the correct row with **Edit**. For removal, close the form and click **Remove** beside the intended person; do not look for an Assignment list.

**“Choose today or a future effective date.” / “Invalid date” / “Invalid effective interval” / “Not active at effective time”** — Check the Philippine date, active period and end date. Yesterday is refused. An assignment end must be after its start and before it already ends.

**“Territory does not cover interval” / “Territory ownership gap” / “Territory owner does not cover interval” / “Branch does not cover effective interval”** — The territory and branch must cover the route's whole period without a gap. Correct their dates or shorten the route's period.

**“Territory has no owner” / “Route has no territory”** — Check **Ownership history** or **Association history** and the effective date.

**“Person is not active” / “Future employee assignment needs revalidation”** — Check **Setup > People** and any scheduled branch or role changes. Being in a different branch alone is not a reason to refuse an active person.

**“Overlapping salesperson assignment” / “A duplicate or overlapping record already exists”** — Check for an existing route code or overlapping assignment. End the old main assignment before the replacement starts; do not assign the same person twice for overlapping dates.

**“No open salesperson assignment” / “Choose a different new salesperson.”** — Check the person and dates. For a territory replacement, choose someone other than the person being removed, or leave **No new salesperson**.

**“Reassign route stops before moving route” / “Active or future dependents prevent deactivation”** — Move stores off first, including future assignments. A territory must also have no continuing routes. Check **Setup > Assignments** for the intended date.

**A place or group “already belongs to” another territory** — Remove it from the old territory first or choose another. If a change would take a store out of an approved coverage plan, revise the plan or wait until the date in that message.

**“Future interval conflicts”** — A later change is already scheduled. Check the histories before adding another.

**“Invalid weekday template” / “Invalid weekdays” / “Enter a whole number from 1 to 366”** — Tick only 1–7 for weekdays. Use a whole number from 1 to 366 for Cycle days, or leave it blank when adding a route.

**“Invalid boundary” / “Invalid GeoJSON” / “Boundary must be a polygon”** — Leave **Map boundary (optional)** blank unless the office provides a correct boundary. It is not an address box.

**“Territory access required.” / “Route access required.”** — Ask the office administrator to check your access; do not change people's branches just to reveal a missing row.

> **Still stuck?** Send the office a screenshot, the territory or route name, chosen date and what you clicked. The office records and follows the problem in **Issues**.
