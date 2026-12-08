package com.sunpride.field.census

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** SP-0315: compiled screen coverage. Run on an authorized phone separately. */
class SalesOfficePickerTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val setup = CustomerCapture.Setup("1000", emptyList(), CustomerMaster.ReferenceIndex(listOf(
        CustomerMaster.RefRow("sales_organization", "", "", "", "1000", "Sample SFI"),
        CustomerMaster.RefRow("sales_organization", "", "", "", "2000", "Sample ARI"),
        CustomerMaster.RefRow("sales_office", "1000", "", "", "001", "Sample Cebu"),
        CustomerMaster.RefRow("sales_office", "2000", "", "", "130", "Sample ARI Cebu"),
    )))
    private val tag = "customer-salesOfficeCode"

    @Test fun searchDoesNotSelectUntilAResultIsTappedAndNeverOffersArbitraryText() {
        var form = CustomerCapture.start(setup)
        rule.setContent {
            var current by remember { mutableStateOf(form) }
            MaterialTheme { SalesOfficePicker(setup, current) { current = current.withDetail("salesOfficeCode", it); form = current } }
        }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-search").performTextInput("unknown office")
        rule.onAllNodesWithTag("$tag-option").assertCountEquals(0)
        rule.onNodeWithTag("$tag-no-match").assertExists()
        rule.onNodeWithText("Type another value").assertDoesNotExist()
        rule.onNodeWithTag("$tag-use-typed").assertDoesNotExist()
        rule.onNodeWithTag("$tag-cancel").performClick()
        rule.runOnIdle { assertEquals("", form.detail("salesOfficeCode")) }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-search").performTextInput("001")
        rule.onAllNodesWithTag("$tag-option").assertCountEquals(1)
        rule.onNodeWithText("Sample ARI Cebu (130)").assertDoesNotExist()
        rule.onNodeWithTag("$tag-option").performClick()
        rule.runOnIdle { assertEquals("001", form.detail("salesOfficeCode")) }
        rule.onNodeWithTag("$tag-dialog").assertDoesNotExist()
        rule.onNodeWithTag(tag).assertTextContains("Sample Cebu (001)")
    }

    @Test fun clearForDraftIsExplicitAndChangingOrganizationRequiresANewOffice() {
        var form = CustomerCapture.start(setup).withDetail("salesOfficeCode", "001")
        rule.setContent {
            var current by remember { mutableStateOf(form) }
            MaterialTheme { Column {
                SalesOfficePicker(setup, current) { current = current.withDetail("salesOfficeCode", it); form = current }
                TextButton({ current = current.withSalesOrg("2000"); form = current }, Modifier.testTag("change-org")) { Text("Change organization") }
            } }
        }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-clear").assertTextContains("Clear for draft").performClick()
        rule.runOnIdle { assertEquals("", form.detail("salesOfficeCode")) }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-option").performClick()
        rule.onNodeWithTag("change-org").performClick()
        rule.runOnIdle { assertEquals("", form.detail("salesOfficeCode")) }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithText("Sample Cebu (001)").assertDoesNotExist()
        rule.onNodeWithTag("$tag-option").assertTextContains("Sample ARI Cebu (130)").performClick()
        rule.runOnIdle { assertEquals("130", form.detail("salesOfficeCode")) }
    }

    @Test fun missingListExplainsRecoveryAndKeepsAnOlderAnswer() {
        var answer = "Older office"
        val noOffices = setup.copy(index = CustomerMaster.ReferenceIndex(setup.options("sales_organization")))
        rule.setContent { MaterialTheme {
            SalesOfficePicker(noOffices, CustomerCapture.start(noOffices).withDetail("salesOfficeCode", answer)) { answer = it }
        } }
        rule.onNodeWithTag("$tag-help").assertTextContains("reopen Add customer", substring = true)
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-search").assertDoesNotExist()
        rule.onAllNodesWithTag("$tag-option").assertCountEquals(0)
        rule.onNodeWithTag("$tag-cancel").performClick()
        rule.runOnIdle { assertEquals("Older office", answer) }
    }
}
