# Load products and prices

For the office · 15 December 2026 · Use the website as an office pricing editor. Screenshots show made-up SAMPLE data in a separate test copy, not Sunpride's live products or prices.

Follow this order: **Imports > Products**, **Imports > Prices**, **Prices > Price conditions**, then **Check a price**. Find this PDF again at **Guides > For the office > Load products and prices**.

## 1. Load products / materials

1. Open **Imports**, then select **Products**. Scroll down to the Products panel and click **Template**.
2. Open the CSV in Excel using **Data > From Text/CSV**. Keep codes and barcodes as **Text**, so leading zeros are not lost. Keep the downloaded headings in their original order.
3. Fill one row for each material: **product_code**, **name**, **category**, **base_uom** and **selling_uoms**. Product codes use 3–32 letters, numbers or hyphens. Units must already exist; use the same exact unit on the product and its prices. Separate multiple selling units with a semicolon. Different pack units also need their maintained conversion before pricing them.
4. Fill **tracking_mode** with **none** or **lot**, and **allocation_policy** with **fefo**, **fifo** or **explicit_only**. A barcode is optional; if supplied it must be 8–14 digits. For a simple non-lot example, leave shelf-life dates empty and set **expiry_required** and **manufacture_date_required** to **N**, with **minimum_remaining_shelf_life_days** set to **0**. Use your real inventory policy for real materials.
5. Save as **CSV UTF-8**, choose it under **Upload file**, and click **Preview file**. Correct every rejected row before **Load rows**. Wait for the rows-confirmed message. Uploading the product does not set its selling price.

![Products panel: one SAMPLE material has passed Preview file; click Load rows next.](../img/w-products-prices-products.png "full")

> Start with one material and its base unit. Do not load the SAMPLE screenshot values as Sunpride's real product information. No real products are supplied by this guide.

<!-- pagebreak -->

## 2. Load a dated price list

6. Go to **Imports > Prices** and click **Template**. Its columns are **product_code**, **uom**, **unit_price_centavos**. Use a product already loaded in step 1.
7. This template uses **whole centavos**, not pesos: **1250 = ₱12.50**. Enter a price for each material and selling unit, without commas or a currency sign.
8. Enter **Price-list code**, **Channel**, and **Effective date (Manila)** on the screen. Channel is the existing selling/list channel, not automatically the customer's Distribution Channel number. Use the correct configured channel; SAMPLE in this picture is invented. The date is the first day these list prices apply.
9. Choose the CSV, click **Preview file**, then **Load rows**. Wait for the rows-loaded message. Use **Prices > Price lists** to review it. For later price changes, use a new effective date; do not change an earlier saved amount at the same date. A conflicting channel/date period must be corrected before loading.

![Prices panel: the SAMPLE list is ready to load. Here 1500 centavos means ₱15.00.](../img/w-products-prices-lists.png "full")

10. For a **price_list** condition, assign the list to its customers: **Customers > open the customer > Customer price list**, choose the list and click **Save price list**. The customer's **Sales organization**, **Distribution channel**, **Delivering plant** and **Pricing procedure** must describe the intended price keys. **Standard Exclusive Tax (1)** selects exclusive conditions; **Standard Inclusive Tax (2)** selects inclusive conditions.

> A price-list code used in a condition must already exist. A list's channel is separate from the condition's sales organization and distribution channel. List dates govern list prices; each condition has its own dates. A missing or unknown customer pricing procedure skips the four-level conditions and checks existing list/account prices instead.

<!-- pagebreak -->

## 3. Upload the four levels of price conditions

11. Open **Prices > Price conditions > Upload price conditions**. Click **Download price conditions template** for blank headings, or **Download example rows** for eight invented rows: all four levels on both VAT bases. Replace the sample codes with your own; the examples create no materials or customers.
12. Keep all 13 columns in order. Every row needs **level**, **vat_basis**, **sales_org_code**, **distribution_channel_code**, **material_code**, **unit**, **price_pesos**, **effective_from**, and **source**. Use the exact maintained codes as text, including leading zeros. **price_pesos** uses pesos: **12.50 = ₱12.50**, unlike the centavo template in step 2.
   - **customer**: fill **customer_code**; leave price_list_code and plant_code empty.
   - **price_list**: fill **price_list_code**; leave customer_code and plant_code empty.
   - **material**: leave customer_code, price_list_code and plant_code empty.
   - **plant**: fill **plant_code** with the customer's delivering-plant code; leave customer_code and price_list_code empty.
13. Use **inclusive** or **exclusive** for **vat_basis**. Dates use **YYYY-MM-DD**, at Philippine midnight. The start is included; **effective_to** is not included, so an end of 2027-01-01 stops the price after 31 December. Leave it empty for no end date. Set **source** to **office** for your real prices or **sample** for clearly labelled examples.
14. Save as **CSV UTF-8**, choose it under **Price conditions CSV**, then click **Check file**. It checks every row without saving. Correct the marked rows and choose the corrected file again. If all are ready, click **Upload checked prices** and wait for the prices-uploaded message. Each file supports **1–100 rows**, up to **256 KB**; if any row is wrong, none is uploaded.

![Eight SAMPLE condition rows checked, not yet saved. Upload checked prices saves them together.](../img/w-products-prices-conditions.png "wide")

> The upload adds new price periods; it does not overwrite matching dates. Use **Prices > Price conditions > Maintained prices > Replace / end-date** to change an existing price while keeping its history. Repeating the identical uploaded file does not create a second copy.

<!-- pagebreak -->

## 4. Check the price the customer will get

15. On **Prices > Price conditions**, scroll down to **Check a price**. Find and select the **Customer** and **Material** by name or code. Enter the exact **Selling unit**, choose **Price date**, then click **Check a price**.
16. Read the applied source, customer pricing procedure, VAT and selling price. The first available matching level wins in this exact order: **Customer → Pricelist → Material → Plant**. General Material comes before Plant, even if Plant has a price. The customer's list assignment and delivering plant supply those keys; names alone do not select them.
17. **VAT-inclusive** prices are used as entered. **VAT-exclusive** prices add **12% VAT**, unless the material is marked exempt under **Prices > Price conditions > VAT-exempt materials**. An exempt material has no VAT amount or rate. Check a price shows the final selling amount and the explanation of each level.

![SAMPLE customer: the customer-level VAT-inclusive price wins at ₱12.50. Other levels are shown but not applied.](../img/w-products-prices-check.png "full")

> **If a row needs fixing:** check its row number (headings are row 1), material code, active selling unit, approved sales organization/channel/plant, existing customer or list code, dates and VAT basis. “Already covers that period” means use Replace / end-date or a non-overlapping period, not upload the same key again. Nothing from a rejected condition file is saved.
>
> **If Check a price is unexpected:** check the selected date and unit, the customer's pricing procedure, sales organization, distribution channel, assigned price list and delivering plant. A higher-level match deliberately wins. A missing condition can fall back to an existing list/account price; read the explanation before changing prices.
