package com.sunpride.field.census

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** SP-0336: presentation fixtures only, not satellite or background-service proof. */
class StoreLocationProgressTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()

    @Test fun timeoutExplainsThatCustomerIsKeptAndOffersANextVisitRetry() {
        val status = mutableStateOf(StoreLocationTag.Status.WAITING)
        var taps = 0
        rule.setContent { MaterialTheme {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                StoreLocationProgress(status.value, null, false, { taps++ })
            }
        } }
        rule.onNodeWithText(StoreLocationTag.Status.WAITING.message).assertExists()
        rule.onNodeWithText("Check GPS again").performScrollTo().assertIsEnabled()
        rule.runOnIdle { status.value = StoreLocationTag.Status.TIMED_OUT }
        rule.onNodeWithText(StoreLocationTag.Status.TIMED_OUT.message).performScrollTo().assertExists()
        rule.onNodeWithText("Tag location now").performScrollTo().assertIsEnabled().performClick()
        rule.runOnIdle { assertEquals(1, taps); status.value = StoreLocationTag.Status.KEPT }
        rule.onNodeWithText(StoreLocationTag.Status.KEPT.message).performScrollTo().assertExists()
    }

    @Test fun startupFailureIsVisibleBesideRetryAndStartingCannotBeDoubleTapped() {
        val busy = mutableStateOf(true)
        val message = "Could not start tagging. Your customer is still saved."
        rule.setContent { MaterialTheme {
            Column { StoreLocationProgress(StoreLocationTag.Status.STOPPED, message, busy.value, {}) }
        } }
        rule.onNodeWithText(message).assertExists()
        rule.onNodeWithText("Starting GPS…").assertIsNotEnabled()
        rule.runOnIdle { busy.value = false }
        rule.onNodeWithText("Tag location now").assertIsEnabled()
    }
}
