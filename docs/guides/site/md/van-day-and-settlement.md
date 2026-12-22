# Van day, reloads and trip settlement

For the office, warehouse and authorized approvers · 23 December 2026 · Pictures are from the Business Processes walkthrough, using made-up sample data in a separate test copy, not Sunpride's live trips, stock or cash.

The office prepares loads; the salesman uses **Truck selling** in Field. The warehouse receives goods and a different authorized person receives cash. Requests, approvals and printouts are not receipts.

## 1. Check the Board

1. Open **Operations > Van day > Board**.
2. Choose the working date.
3. Read each truck's trip, load status and next action. Open **View trip** for the full trip.

![Van day > Board: suggested loads and trips still needing action.](../img/process-51-route-sales-van-day-board.png "web")

## 2. Maintain the weekly Roster

4. Open **Operations > Van day > Roster**.
5. Click **Add roster line**, or **Edit** on an existing line.
6. Choose **Truck**, **Route**, **Seller**, and the **Helper** and **Driver** if used.
7. Set **From** and the days of the week, then click **Save**.
8. Check the saved truck, people, route and weekdays in the list.

![Roster: recurring truck, route and people assignments.](../img/process-52-route-sales-van-day-roster.png "web")

**Before a trip:** check truck, depot, prices, receipt numbers and Truck selling access. Wave 1 Route Sales needs no coverage plan or fixed route order. Use **Work > Stock requests** for the request, Channel Development Manager review and loading; the Roster and Suggested loads below are separate optional office tools. A roster does not load stock.

<!-- pagebreak -->

## 3. Review Suggested loads

9. Open **Operations > Van day > Suggested loads** and choose the trip.
10. Check each product, cases and pieces, its suggestion reason and any warning.
11. Change quantities while the load is still a suggestion, then click **Save changes**.
12. Click **Approve load** only after checking it. The Board also offers an **Approve … clean loads** button for suggestions without warnings; check which trips it includes first.
13. If appropriate, use **Copy yesterday** to start from the truck's earlier load, then check it for today's route rather than treating yesterday's quantities as today's count.

![Suggested loads: check the trip and its state before opening it. Some sample loads are not approved yet.](../img/process-53-route-sales-van-day-loads.png "web")

**Next:** the warehouse prepares goods. On the phone's **Loaded stock** screen, the salesman checks the real goods, enters **Actual** quantities and taps **Confirm**. Differences need review; load approval is not physical acceptance.

## 4. Approve and dispatch a reload

14. Open **Vans & cash > Van trips**, open the active trip and find **En-route reloads**.
15. Check the requested product, quantity and reason. Enter a **Decision note** before taking an action.
16. An authorized approver clicks **Approve reload request**.
17. The warehouse dispatches with **Dispatch governed FEFO batches**: stock is selected from the earliest-expiring eligible batches first.
18. Check that the request is in transit. It is not sellable truck stock yet.
19. When it arrives, the salesman checks the delivery on the phone and taps **Confirm exact dispatched quantities received**. Check the trip again for the seller's receipt.

![Where En-route reloads appears on a trip. This sample has no reload recorded; the action buttons appear when a request is waiting.](../img/process-75-route-sales-trip-reloads.png "web")

<!-- pagebreak -->

## 5. Find the trips still needing settlement

20. Open **Vans & cash > Van trips** and choose the date.
21. Read each truck's status, sales, expected cash, remitted cash, difference and next action.
22. Open the trip. Read its next action before trying to finish it. Use **Print settlement** or **Export trip CSV** for a copy.

![Van trips: an accountability list with open trips and next actions, not a settled day.](../img/process-82-route-sales-settle-day-board.png "wide")

![Open trip: the status and next action explain what is missing. Print settlement does not finish the trip.](../img/process-83-route-sales-settle-trip-top.png "web")

**What the salesman does first.** On the phone he opens **End day**, uses **Count cash** and **Count stock**, confirms the actual counts and ends the day. The office must check the physical return and receive cash; the phone's count alone is not an office receipt.

> **Not counted**, **Not captured** and **Cost not set** mean information is missing, not zero. A trip with an unresolved difference or an open next action is not settled because its report can be printed.

<!-- pagebreak -->

## 6. Receive stock and cash independently

23. Compare **Loaded**, **Reloaded**, **Sold**, **Returned**, **Damaged**, **Expected**, **Counted**, **Warehouse received** and **Variance**. Keep damaged goods and returns separate from sellable stock.
24. Under **Receive unsold goods, returns and empties**, count the goods by batch and the containers. Enter actual quantities and a **Decision note**, then **Confirm physical receipt**. A manifest alone does not return stock.
25. Expected cash is **Opening float + cash sales + collections − refunds**. Compare **Seller counted**, **Remitted** and **Variance**; credit sales are not cash.
26. At **Waiting for cash receipt**, an authorized person other than the seller counts the money, enters **Received cash (₱)** and **Hand-in reference**, then clicks **Confirm cash received**.
27. Recheck the trip. The phone automatically retries closing after cash receipt; follow any remaining next action.

![Stock and cash: Remitted and Variance are not counted in this sample, not balanced.](../img/process-84-route-sales-settle-cash.png "wide")

## 7. Sign off or correct the settlement

28. Under **Settlement · Copy**, the authorized supervisor checks the facts, enters a **Decision note**, then clicks **Sign off** or **Return for correction**. The result reads **Approved** or **Returned for correction**; there is no SAP posting step to wait for.
29. For a difference, use **Resolve receipt and cash differences**, select the correction and enter facts and **Reason and evidence**, then **Prepare correction for a second reviewer**.
30. A different authorized reviewer checks the correction and chooses **Independently approve** or **Reject**, with a reason.
31. Once corrections are approved, use **Prepare a correction** for a rejected settlement. Check the new copy and remaining next actions.

> Confirm only goods and money actually received. Keep the first receipt and count; never invent zero to clear a difference.

<!-- pagebreak -->

## 8. Record weekly truck stock

32. At the bottom of **Vans & cash > Van trips**, find **Weekly truck stock**.
33. Choose the week with **Previous week** or **Next week**, then click **Add salesman stock**.
34. Choose **Salesman** and **Truck (returns to its issuing depot)**. Choose the pricing channel for the cashier stock value if needed.
35. Tick **POS trips included in this week** before stock is served. Another trip for the same salesman is not included automatically. Match the included trips to the actual working week; Wave 1 does not wait for coverage-plan approval.
36. Choose each **Product** and enter **Requested** and **Actually loaded** using the units and scale stated on the form. Add more lines with **Add product**.
37. Click **Save** and check the saved row. The stock request and actual load are separate facts.

![Weekly stock entry: choose the salesman, truck and included trips before saving product quantities.](../img/process-85-route-sales-weekly-add.png "full")

<!-- pagebreak -->

## 9. Follow the Saturday count and print the week

38. On Saturday the salesman counts the remaining truck stock in the Field app under **More > Truck stock**.
39. Open his weekly row and compare **Requested**, **Loaded**, **Short**, **Sold**, **Counted**, **Should be left** and **Difference**.
40. Follow up **Waiting for Saturday count** or **Not counted yet**. If more was sold than loaded, check the included trips and actual service records; do not call it balanced.
41. Use the weekly section's print choices for the stock request, actual service, Saturday count or cashier report. Use **Download CSV** for the weekly list.

![Weekly comparison: this sample still awaits its Saturday count and includes differences to investigate.](../img/process-86-route-sales-weekly-list.png "full")

> **If something is missing:** check the selected day or week, the truck and salesman, included trips and the goods or cash still awaiting receipt. Wave 1 selling does not wait for a coverage plan. Buttons depend on your access and the trip's stage. Ask the office administrator if you can read a trip but cannot perform the needed action.
