# Adding an office price list (SP-0267)

Use an Admin, Super Admin or Operations / Sales Admin account.

1. Open **Prices > Price lists**.
2. Choose **Add price list**. On a narrow screen, the button is near the bottom right.
3. Enter the **Name**, a unique **Code**, the **Channel** (or leave it empty for a default list), and **Starts on** date. Choose **Save**.
4. The saved list opens automatically. Under **Add prices**, choose **Prices start on** and enter one row per product in the form `product code,unit,centavos`.
5. For example, `SKU001,PC,1250` means PHP 12.50 per piece. This is an illustration only: use an existing product code and its selling unit, not this example unless that product exists.
6. Choose **Save**. The price appears under **Prices**. Reopen the list to check the saved amount.

The same channel cannot have overlapping active lists. Use a later price start date for a changed price so the earlier entry remains in history. Orders already taken retain their prices.

## SAP-owned lists

The sample SAP connection does not prevent office list creation. Lists imported from SAP remain read-only and show **From SAP**. A real SAP connection keeps prices managed in SAP; the page explains where to make changes rather than offering a Save that would be refused.

Office entries are saved price-list setup, not SAP condition replicas. This change does not publish office-entered prices to the governed sales resolver or phones; selling-price approval, SAP pricing and phone distribution are separate workflows.
