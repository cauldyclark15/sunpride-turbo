package com.sunpride.field.ui

import com.sunpride.field.auth.AuthFailure
import com.sunpride.field.auth.PasswordChangeFailure
import com.sunpride.field.census.CustomerCapture
import com.sunpride.field.census.CustomerLocation
import com.sunpride.field.storage.PhotoFailureText
import com.sunpride.field.storage.QueueFailureText
import com.sunpride.field.storage.RecordingClosed
import com.sunpride.field.ui.syncstatus.SyncFeedback
import com.sunpride.field.ui.syncstatus.SyncStatus
import org.junit.Assert.*
import org.junit.Test
import java.io.File

/** Presentation rules only; business rules and state/code values stay unchanged. */
class ShortCopyTest {
    private fun shortPlain(text: String, max: Int = 11) {
        assertTrue("Too long: $text", text.trim().split(Regex("\\s+")).size <= max)
        assertFalse("Technical copy: $text", Regex("\\b(sync|outbox|queue|projection|version|envelope|idempotency|server|integrity)\\b|SP-\\d+", RegexOption.IGNORE_CASE).containsMatchIn(text))
    }

    @Test fun signInAndPasswordFailuresAreShortPlainAndKeepTheRealWait() {
        AuthFailure.Kind.entries.forEach { shortPlain(it.message) }
        PasswordChangeFailure.Kind.entries.forEach { shortPlain(it.text) }
        shortPlain(AuthFailure.PHONE_REMOVED)
        assertEquals("Too many attempts. Try again in 2 minutes.", AuthFailure.text(AuthFailure.Kind.RATE_LIMITED, 60_001))
        shortPlain(AuthFailure.text(AuthFailure.Kind.RATE_LIMITED, 60_001))
    }

    @Test fun everySendRefusalAndFeedbackStaysShortWithoutExposingCodes() {
        SyncStatus.REASONS.keys.forEach { code ->
            val text = SyncStatus.salesmanReason(code)
            shortPlain(text)
            assertFalse("Raw code $code", text.contains(code))
        }
        assertEquals("Phone removed. Ask the office for help.", SyncStatus.salesmanReason("device_revoked"))
        listOf(null, "Sync to see published month targets", "Refresh authorization to see targets", "Authorization changed; refresh targets",
            "Targets are not available for this account", "Targets are unavailable for the current account", "Offline · saved office actuals", "unknown").forEach { message ->
            com.sunpride.catalogue.TargetProgressText.fieldMessage(message)?.let { shortPlain(it) }
        }
        assertEquals("Saved figures", com.sunpride.catalogue.TargetProgressText.fieldMessage("Offline · saved office actuals", true))
        listOf(com.sunpride.field.remit.RemitCash.GUIDANCE, com.sunpride.field.remit.RemitCash.SAVED,
            com.sunpride.field.ui.team.TeamText.kind(com.sunpride.field.ui.team.TeamException(
                "sample", "out_of_sequence", true, "sample-person", "Sample Ana", "SAMPLE", "Sample store", null,
                null, null, 1, 2, null, null), 0, Long.MAX_VALUE)).forEach { shortPlain(it) }
        listOf(SyncFeedback.RUNNING, SyncFeedback.UPDATED, SyncFeedback.WAITING, SyncFeedback.UNAVAILABLE,
            SyncFeedback.UPDATE, SyncFeedback.REFRESHING, RecordingClosed.DAY_CLOSED, RecordingClosed.HELD,
            QueueFailureText.GENERIC, PhotoFailureText.GENERIC, CollectorDraft.SAVED,
            JointCallDraft.SAVED_DRAFT, JointCallDraft.SAVED_FINISH).forEach { shortPlain(it) }
    }

    @Test fun missingCustomerFieldsAndLocationStayActionableAndShort() {
        assertEquals("Location", CustomerCapture.label("coordinates"))
        assertEquals("Business type", CustomerCapture.label("typeOfBusiness"))
        assertEquals("Supply site", CustomerCapture.label("deliveringPlantCode"))
        assertEquals("Delivery name", CustomerCapture.label("shipToParty"))
        assertEquals("Delivery address", CustomerCapture.label("shipToAddress"))
        listOf(CustomerCapture.REGISTERED_NAME_REQUIRED, CustomerCapture.CONTACT_PERSON_REQUIRED,
            CustomerCapture.CUSTOMER_MOBILE_REQUIRED, CustomerCapture.DELIVERY_MOBILE_REQUIRED,
            CustomerCapture.TAX_CLASSIFICATION_REQUIRED, CustomerLocation.SEARCHING,
            CustomerLocation.KEPT, CustomerLocation.UNCONFIRMED).forEach { shortPlain(it) }
    }

    @Test fun customerFormatFailuresKeepTheirRulesButUseShortCorrections() {
        val codes = listOf("invalid_tin", "invalid_mobile", "invalid_email", "invalid_credit_limit", "too_long", "required",
            "invalid_option", "choose_parent_first", "not_for_sales_org", "not_for_channel", "not_for_group1", "not_applicable", "geography_mismatch", "unknown")
        for (code in codes) {
            val original = com.sunpride.field.census.CustomerMaster.Error(code, "sample-field", "Contact Person", "Delivery", "Long original explanation")
            shortPlain(CustomerCapture.errorText(original))
            assertEquals(code, original.code)
            assertEquals("sample-field", original.field)
        }
    }

    @Test fun issueLinkAndItsUrlBuilderAreDeletedNotJustHidden() {
        val root = File("src/main/java/com/sunpride/field")
        val files = listOf("FieldFeatures.kt", "sell/VanFeatures.kt", "ui/FieldApp.kt", "ui/MoreScreen.kt")
        files.forEach { path ->
            val source = File(root, path).readText()
            listOf("Report an issue", "reportIssueUrl", "onReportIssue", "issues/new").forEach { token ->
                assertFalse("$path still has $token", source.contains(token))
            }
        }
    }
}
