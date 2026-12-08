package com.sunpride.field.census

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** SP-0313: compiled screen coverage; run only when device testing is authorized. */
class PricingProcedurePickerTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val tag = "customer-pricingProcedureCode"
    private val options = listOf(CustomerCapture.Option("1", "Standard Exclusive Tax (1)"),
        CustomerCapture.Option("2", "Standard Inclusive Tax (2)"))

    @Test fun choosingNeedsConfirmationAndCancelNeverErasesTheSavedAnswer() {
        val value = mutableStateOf("")
        rule.setContent { MaterialTheme { PricingProcedurePicker("Customer Pricing Procedure *", options, value.value, { value.value = it }) } }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-confirm").assertIsNotEnabled()
        rule.onAllNodesWithText("Leave blank").assertCountEquals(0)
        rule.onAllNodesWithText("Type another value").assertCountEquals(0)
        rule.onNodeWithTag("$tag-option-2").performClick().assertIsSelected()
        rule.runOnIdle { assertEquals("", value.value) }
        rule.onNodeWithTag("$tag-confirm").assertIsEnabled().performClick()
        rule.runOnIdle { assertEquals("2", value.value) }
        rule.onNodeWithTag(tag).assertTextContains("Standard Inclusive Tax (2)")
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-option-1").performClick()
        rule.onNodeWithTag("$tag-cancel").performClick()
        rule.runOnIdle { assertEquals("2", value.value) }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-option-2").assertIsSelected()
        rule.onNodeWithTag("$tag-clear-draft").performClick()
        rule.runOnIdle { assertEquals("", value.value) }
        rule.onNodeWithTag("$tag-help").assertTextContains("Save as draft", substring = true)
    }

    @Test fun missingListExplainsRecoveryWithoutOfferingAnUnsubmittableTypedValue() {
        rule.setContent { MaterialTheme { PricingProcedurePicker("Customer Pricing Procedure *", emptyList(), "", { fail("No choice available") }) } }
        rule.onNodeWithTag("$tag-help").assertTextContains("reopen Add customer", substring = true)
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("$tag-manual").assertDoesNotExist()
        rule.onNodeWithTag("$tag-cancel").performClick()
    }

    @Test fun anOlderUnlistedAnswerIsRetainedUntilExplicitlyReplaced() {
        val value = mutableStateOf("older-value")
        rule.setContent { MaterialTheme { PricingProcedurePicker("Customer Pricing Procedure *", options, value.value, { value.value = it }) } }
        rule.onNodeWithTag(tag).assertTextContains("older-value")
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-confirm").assertIsNotEnabled()
        rule.onNodeWithTag("$tag-cancel").performClick()
        rule.runOnIdle { assertEquals("older-value", value.value) }
        rule.onNodeWithTag(tag).performClick()
        rule.onNodeWithTag("$tag-option-1").performClick()
        rule.onNodeWithTag("$tag-confirm").performClick()
        rule.runOnIdle { assertEquals("1", value.value) }
    }
}
