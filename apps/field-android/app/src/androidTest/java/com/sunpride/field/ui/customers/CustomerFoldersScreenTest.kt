package com.sunpride.field.ui.customers

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.sunpride.field.census.CustomerCapture
import com.sunpride.field.census.CustomerDrafts
import com.sunpride.field.ui.mapping.MappingSave
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test

/** Fixture UI checks for the authorized device pass; compiled only in the no-phone issue lane. */
class CustomerFoldersScreenTest {
    @get:Rule val rule = createAndroidComposeRule<androidx.activity.ComponentActivity>()

    @Test fun selectionShowsCountsAndEachFolderContainsOnlyItsOwnRecords() {
        val entries = CustomerFolders.build(listOf(CustomerRecord("approved", "Approved sample", "SMP-001")),
            listOf(MappingSave("Waiting sample", null, true, 1)),
            CustomerDrafts().save(CustomerCapture.Draft(CustomerCapture.Form(registeredName = "Draft sample"), null, null)))
        val opened = mutableListOf<CustomerFolders.Entry>()
        var select: ((CustomerFolder?) -> Unit)? = null
        rule.setContent {
            var selected by remember { mutableStateOf<CustomerFolder?>(null) }
            select = { selected = it }
            MaterialTheme {
                val folder = selected
                if (folder == null) CustomerFoldersScreen(entries, onSelect = { selected = it })
                else CustomerFolderListScreen(entries, folder, onOpen = { opened += it })
            }
        }
        CustomerFolder.primary.forEach { folder ->
            rule.onNodeWithTag("customer-folder-${folder.key}").assertTextContains("1 customer").performClick()
            val expected = when (folder) {
                CustomerFolder.WAITING -> "Waiting sample"
                CustomerFolder.DRAFTS -> "Draft Sample"
                CustomerFolder.APPROVED -> "Approved sample"
                CustomerFolder.NOT_APPROVED -> error("Not a primary folder")
            }
            rule.onNodeWithText(expected).assertExists()
            listOf("Waiting sample", "Draft Sample", "Approved sample").filterNot { it == expected }.forEach {
                rule.onNodeWithText(it).assertDoesNotExist()
            }
            if (folder != CustomerFolder.WAITING) rule.onNodeWithText(expected).performClick()
            rule.runOnIdle { select!!(null) }
        }
        assertEquals(listOf(CustomerFolder.DRAFTS, CustomerFolder.APPROVED), opened.map { it.folder })
    }

    @Test fun rejectedCustomersHaveASeparateActionAndNeverAppearInTheThreeFolders() {
        val entries = CustomerFolders.build(listOf(CustomerRecord("rejected", "Rejected sample", customerState = "not_approved")),
            emptyList(), CustomerDrafts())
        var opened: CustomerFolders.Entry? = null
        rule.setContent {
            var selected by remember { mutableStateOf<CustomerFolder?>(null) }
            MaterialTheme {
                if (selected == null) CustomerFoldersScreen(entries, onSelect = { selected = it })
                else CustomerFolderListScreen(entries, selected!!, onOpen = { opened = it })
            }
        }
        CustomerFolder.primary.forEach {
            rule.onNodeWithTag("customer-folder-${it.key}").assertTextContains("0 customers")
        }
        rule.onNodeWithTag("customer-folder-not-approved").assertDoesNotExist()
        rule.onNodeWithTag("customer-not-approved").assertTextContains("Not Approved (1)").performClick()
        rule.onNodeWithTag("customer-not-approved-result").assertTextContains("Rejected sample").performClick()
        rule.runOnIdle { assertEquals(CustomerFolder.NOT_APPROVED, opened!!.folder) }
    }

    @Test fun emptyFolderAndNoSearchMatchAreDifferentStates() {
        val entries = CustomerFolders.build(listOf(CustomerRecord("approved", "Approved sample")), emptyList(), CustomerDrafts())
        rule.setContent { MaterialTheme { CustomerFolderListScreen(entries, CustomerFolder.APPROVED, onOpen = {}) } }
        rule.onNodeWithTag("customer-search").performTextInput("missing")
        rule.onNodeWithTag("customer-count").assertTextContains("0 of 1 customers")
        rule.onNodeWithTag("customer-folder-empty").assertTextContains("No customer matches")
    }
}
