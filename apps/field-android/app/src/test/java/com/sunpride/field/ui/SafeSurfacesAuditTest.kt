package com.sunpride.field.ui

import org.junit.Assert.*
import org.junit.Test
import java.io.File

/**
 * Source audits for rules a JVM test cannot render (the phone proof runs separately on the Redmi):
 * FLD-074 every bottom sheet goes through SafeBottomSheet; FLD-075 saved customers refresh the waiting-work status.
 */
class SafeSurfacesAuditTest {
    private val main = File("src/main/java/com/sunpride/field")
    private fun sources() = main.walkTopDown().filter { it.extension == "kt" }.toList()

    @Test fun fld074EveryBottomSheetOpensFullyAndClearsTheNavigationBar() {
        assertTrue(main.isDirectory)
        val raw = sources().filter { f -> Regex("""(?<![A-Za-z.])ModalBottomSheet\(|material3\.ModalBottomSheet\(""").containsMatchIn(f.readText()) }
            .map { it.name }
        assertEquals("Only SafeBottomSheet may call ModalBottomSheet", listOf("CalmComponents.kt"), raw)
        val calm = File(main, "ui/CalmComponents.kt").readText()
        val sheet = calm.substringAfter("fun SafeBottomSheet(").substringBefore("\n}\n")
        assertTrue(sheet.contains("skipPartiallyExpanded = true"))
        assertTrue(sheet.contains("verticalScroll("))
        assertTrue(sheet.contains("bottomSafe()"))
        val census = File(main, "census/CensusScreen.kt").readText()
        // SP-0241 removed the save-blocking moved-location sheet; duplicate review remains.
        assertEquals(1, Regex("""SafeBottomSheet\(""").findAll(census).count())
        assertTrue(census.contains("testTag(\"census-duplicates\")"))
        assertFalse(census.contains("testTag(\"census-moved\")"))
    }

    @Test fun sp0307AddCustomerHasOneDraftButtonInTheFixedActionBar() {
        val census = File(main, "census/CensusScreen.kt").readText()
        val buttons = Regex("""TonalButton\("Save as draft", ::saveAsDraft,""")
        assertEquals("Add customer must offer Save as draft only once", 1, buttons.findAll(census).count())
        val actions = census.substringAfter("ActionBar {").substringBefore("savedNotice?.let")
        assertEquals("Keep the draft action reachable while scrolling", 1, buttons.findAll(actions).count())
        assertTrue(actions.contains("testTag(\"customer-save-draft\")"))
        assertTrue(actions.contains("!busy && draftLoaded && backend != null && !camera"))
    }

    @Test fun draftButtonNeverQueuesNamedFormsOrRunsSubmissionValidation() {
        val census = File(main, "census/CensusScreen.kt").readText()
        val action = census.substringAfter("fun saveAsDraft()").substringBefore("fun save()")
        assertTrue(action.contains("storeDrafts(keep.customers.save("))
        assertFalse(action.contains("queue("))
        assertFalse(action.contains("saveMissing("))
        assertFalse(census.contains("PrimaryBottomButton(\"Save customer\""))
        assertTrue(census.contains("p.put(\"submitForApproval\", !p.isNull(\"location\"))"))
        assertTrue(census.contains("val complete = !CensusRules.isChange(p) && p.optBoolean(\"submitForApproval\")"))
    }

    @Test fun fld075SavedCustomerRefreshesThePillAndSyncScreen() {
        val census = File(main, "census/CensusScreen.kt").readText()
        // SP-0244: final Save now uses the atomic customer-and-draft operation, then refreshes waiting work.
        val queue = census.substringAfter("fun queue(p: JSONObject)").substringBefore("fun build(")
        assertTrue(queue.contains("backendNow.queueCustomer(p, completed.json())"))
        assertTrue(queue.substringAfter("backendNow.queueCustomer(p, completed.json())")
            .contains("onQueued?.invoke()"))
        val app = File(main, "ui/FieldApp.kt").readText()
        assertTrue(app.contains("onQueued = { controller.refreshCache() }"))
        assertTrue(app.contains("""LaunchedEffect(page) { if (page == "sync") controller.refreshCache() }"""))
    }
}
