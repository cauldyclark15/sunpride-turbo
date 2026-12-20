package com.sunpride.field.sell.ui

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.sunpride.field.sell.pos.CheckoutRules
import com.sunpride.field.sell.pos.PosMoney

/** Credit comes from the office's saved terms, not an external accounting service. */
@Composable fun SaleCreditPanel(c: VanController, onExpiry: () -> Unit) {
    val customer = c.sale?.customer ?: return
    val available = CheckoutRules.creditLeft(customer, c.saleContext())
    Text(available?.let { "Available ${PosMoney.format(it,"PHP")}" } ?: "No credit terms",
        modifier = Modifier.testTag("credit-available"))
}
