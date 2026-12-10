package com.sunpride.field.census

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

/** SP-0331: compiled screen coverage; run only when device testing is authorized. */
class PricingProcedurePickerTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val tag = "customer-pricingProcedureCode"
    private val options = listOf(CustomerCapture.Option("1", "Standard Exclusive Tax (1)"),
        CustomerCapture.Option("2", "Standard Inclusive Tax (2)"))

    @Test fun choicesAreVisibleAndATapCommitsWithoutAnExtraConfirmationOrBlankAction() {
        val value = mutableStateOf("")
        rule.setContent { MaterialTheme {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                PricingProcedurePicker("Customer Pricing Procedure *", options, value.value, { value.value = it })
            }
        } }
        rule.onNodeWithTag(tag).assertTextContains("Customer Pricing Procedure *")
        for (option in options)
            rule.onNodeWithTag("$tag-option-${option.code}").performScrollTo().assertIsNotSelected().assertTextContains(option.label)
        rule.onNodeWithTag("$tag-option-2").performScrollTo().performClick().assertIsSelected()
        rule.runOnIdle { assertEquals("2", value.value) }
        rule.onNodeWithTag("$tag-help").assertTextContains("Selected: Standard Inclusive Tax (2).", substring = true)
        rule.onNodeWithTag("$tag-option-2").performClick().assertIsSelected()
        rule.runOnIdle { assertEquals("2", value.value) }
        rule.onNodeWithTag("$tag-option-1").performScrollTo().performClick().assertIsSelected()
        rule.onNodeWithTag("$tag-option-2").assertIsNotSelected()
        rule.runOnIdle { assertEquals("1", value.value) }
        rule.onNodeWithTag("$tag-dialog").assertDoesNotExist()
        rule.onNodeWithTag("$tag-confirm").assertDoesNotExist()
        rule.onNodeWithTag("$tag-clear-draft").assertDoesNotExist()
        rule.onAllNodesWithText("Leave blank").assertCountEquals(0)
        rule.onAllNodesWithText("Type another value").assertCountEquals(0)
    }

    @Test fun leavingAndReopeningTheFormKeepsTheTappedProcedure() {
        val open = mutableStateOf(true)
        val form = mutableStateOf(CustomerCapture.Form())
        rule.setContent { MaterialTheme {
            if (open.value) PricingProcedurePicker("Customer Pricing Procedure *", options,
                form.value.detail("pricingProcedureCode"), { form.value = form.value.withDetail("pricingProcedureCode", it) })
        } }
        rule.onNodeWithTag("$tag-option-1").performClick().assertIsSelected()
        var saved = ""
        rule.runOnIdle {
            saved = CustomerCapture.draftJson(CustomerCapture.Draft(form.value, null, null))
            open.value = false
        }
        rule.onNodeWithTag(tag).assertDoesNotExist()
        rule.runOnIdle {
            form.value = CustomerCapture.parseDraft(saved)!!.form
            open.value = true
        }
        rule.onNodeWithTag("$tag-option-1").assertIsSelected()
        rule.onNodeWithTag("$tag-option-2").assertIsNotSelected()
    }

    @Test fun aSingleOfficialOptionStillNeedsAnExplicitTap() {
        val value = mutableStateOf("")
        rule.setContent { MaterialTheme { PricingProcedurePicker("Customer Pricing Procedure *", options.take(1), value.value, { value.value = it }) } }
        rule.onNodeWithTag("$tag-option-1").assertIsNotSelected()
        rule.runOnIdle { assertEquals("", value.value) }
        rule.onNodeWithTag("$tag-help").assertTextContains("Save as draft", substring = true)
        rule.onNodeWithTag("$tag-option-1").performClick().assertIsSelected()
        rule.runOnIdle { assertEquals("1", value.value) }
    }

    @Test fun missingListExplainsRecoveryWithoutOfferingAnUnsubmittableTypedValue() {
        rule.setContent { MaterialTheme { PricingProcedurePicker("Customer Pricing Procedure *", emptyList(), "", { fail("No choice available") }) } }
        rule.onNodeWithTag("$tag-help").assertTextContains("reopen Add customer", substring = true)
        rule.onNodeWithTag("$tag-option-1").assertDoesNotExist()
        rule.onNodeWithTag("$tag-option-2").assertDoesNotExist()
        rule.onNodeWithTag("$tag-manual").assertDoesNotExist()
    }

    @Test fun anOlderUnlistedAnswerIsRetainedUntilExplicitlyReplaced() {
        val value = mutableStateOf("older-value")
        rule.setContent { MaterialTheme { PricingProcedurePicker("Customer Pricing Procedure *", options, value.value, { value.value = it }) } }
        rule.onNodeWithTag("$tag-previous").assertTextContains("Saved answer: older-value")
        rule.onNodeWithTag("$tag-help").assertTextContains("not in the current list", substring = true)
        for (option in options) rule.onNodeWithTag("$tag-option-${option.code}").assertIsNotSelected()
        rule.runOnIdle { assertEquals("older-value", value.value) }
        rule.onNodeWithTag("$tag-option-1").performClick().assertIsSelected()
        rule.onNodeWithTag("$tag-previous").assertDoesNotExist()
        rule.runOnIdle { assertEquals("1", value.value) }
    }

    @Test fun downloadingTheListDoesNotEraseOrReplaceTheKeptAnswer() {
        val value = mutableStateOf("2")
        val downloaded = mutableStateOf(emptyList<CustomerCapture.Option>())
        rule.setContent { MaterialTheme { PricingProcedurePicker("Customer Pricing Procedure *", downloaded.value, value.value, { value.value = it }) } }
        rule.onNodeWithTag("$tag-previous").assertTextContains("Saved answer: 2")
        rule.runOnIdle { assertEquals("2", value.value); downloaded.value = options }
        rule.onNodeWithTag("$tag-option-2").assertIsSelected()
        rule.onNodeWithTag("$tag-previous").assertDoesNotExist()
        rule.runOnIdle { assertEquals("2", value.value) }
    }
}
