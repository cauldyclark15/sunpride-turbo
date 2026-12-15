package com.sunpride.field.census

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** SP-0316: local Compose fixtures, not a live enrollment or device proof. */
class TaxClassificationFieldTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()
    private val setup = CustomerCapture.Setup("1000", emptyList(), CustomerMaster.ReferenceIndex(listOf(
        CustomerMaster.RefRow("tax_classification", "", "", "", "0", "Tax Exempt"),
        CustomerMaster.RefRow("tax_classification", "", "", "", "1", "Liable for Taxes"),
    )))
    private val tag = "customer-taxClassificationCode"

    @Test fun choicesAreVisibleWithoutOpeningAMenuAndTappingZeroCommitsItWithoutABlankAction() {
        val value = mutableStateOf("")
        rule.setContent {
            MaterialTheme {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    TaxClassificationField(setup, value.value, { value.value = it },
                        if (value.value.isEmpty()) "Tax Classification is required." else null)
                }
            }
        }
        rule.onNodeWithTag(tag).assertTextContains("Tax Classification *")
        rule.onNodeWithTag("$tag-option-0").performScrollTo().assertIsNotSelected().assertTextContains("Tax Exempt (0)")
        rule.onNodeWithTag("$tag-option-1").performScrollTo().assertIsNotSelected().assertTextContains("Liable for Taxes (1)")
        rule.onNodeWithTag("$tag-selected").assertTextContains("No tax classification selected.")
        rule.onNodeWithTag("$tag-help").assertTextContains("even if TIN is blank", substring = true)
        rule.onNodeWithTag("customer-missing-taxClassificationCode").assertExists()
        val errorBounds = rule.onNodeWithTag("customer-missing-taxClassificationCode").fetchSemanticsNode().boundsInRoot
        val optionsBounds = rule.onNodeWithTag("$tag-option-0").fetchSemanticsNode().boundsInRoot
        org.junit.Assert.assertTrue(errorBounds.bottom <= optionsBounds.top)
        rule.onNodeWithTag("$tag-option-0").performScrollTo().performClick().assertIsSelected()
        rule.onNodeWithTag("$tag-selected").assertTextContains("Selected: Tax Exempt (0)")
        rule.runOnIdle { assertEquals("0", value.value) }
        rule.onNodeWithTag("customer-missing-taxClassificationCode").assertDoesNotExist()
        rule.onNodeWithTag("$tag-option-0").performClick().assertIsSelected()
        rule.onAllNodesWithText("Leave blank").assertCountEquals(0)
        rule.onAllNodesWithText("Type another value").assertCountEquals(0)
        rule.onNodeWithTag("$tag-option-1").performScrollTo().performClick().assertIsSelected()
        rule.onNodeWithTag("$tag-option-0").assertIsNotSelected()
        rule.runOnIdle { assertEquals("1", value.value) }
    }

    @Test fun restoredZeroIsSelectedRatherThanTreatedAsMissing() {
        val draft = CustomerCapture.Draft(CustomerCapture.Form().withDetail("taxClassificationCode", "0"), null, null)
        val restored = CustomerCapture.parseDraft(CustomerCapture.draftJson(draft))!!.form
        rule.setContent { MaterialTheme { TaxClassificationField(setup, restored.detail("taxClassificationCode"), {}, null) } }
        rule.onNodeWithTag("$tag-option-0").assertIsSelected()
        rule.onNodeWithTag("$tag-selected").assertTextContains("Selected: Tax Exempt (0)")
        rule.onNodeWithTag("$tag-option-1").assertIsNotSelected()
        rule.onNodeWithTag("$tag-previous").assertDoesNotExist()
    }

    @Test fun missingListsExplainHowToResumeAndDoNotReplaceTheKeptAnswer() {
        val value = mutableStateOf("0")
        rule.setContent { MaterialTheme { TaxClassificationField(null, value.value, { value.value = it }, null) } }
        rule.onNodeWithTag("$tag-help").assertTextContains("Connect to the internet, reopen Add customer, then open your draft.", substring = true)
        rule.onNodeWithTag("$tag-help").assertTextContains("Save as draft", substring = true)
        rule.onNodeWithTag("$tag-previous").assertTextContains("Saved answer: 0.", substring = true)
        rule.onNodeWithTag("$tag-option-0").assertDoesNotExist()
        rule.runOnIdle { assertEquals("0", value.value) }
    }

    @Test fun unrecognizedOlderAnswerIsKeptUntilAnExplicitChoice() {
        val value = mutableStateOf("Not sure yet")
        rule.setContent { MaterialTheme { TaxClassificationField(setup, value.value, { value.value = it }, null) } }
        rule.onNodeWithTag("$tag-previous").assertTextContains("Saved answer: Not sure yet.", substring = true)
        rule.onNodeWithTag("$tag-option-0").assertIsNotSelected()
        rule.onNodeWithTag("$tag-option-1").assertIsNotSelected()
        rule.runOnIdle { assertEquals("Not sure yet", value.value) }
        rule.onNodeWithTag("$tag-option-1").performClick().assertIsSelected()
        rule.onNodeWithTag("$tag-previous").assertDoesNotExist()
    }
}
