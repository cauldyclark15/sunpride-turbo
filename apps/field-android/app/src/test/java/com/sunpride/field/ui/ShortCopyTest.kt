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
        listOf(SyncFeedback.RUNNING, SyncFeedback.UPDATED, SyncFeedback.WAITING, SyncFeedback.UNAVAILABLE,
            SyncFeedback.UPDATE, SyncFeedback.REFRESHING, RecordingClosed.DAY_CLOSED, RecordingClosed.HELD,
            QueueFailureText.GENERIC, PhotoFailureText.GENERIC, CollectorDraft.SAVED,
            JointCallDraft.SAVED_DRAFT, JointCallDraft.SAVED_FINISH).forEach { shortPlain(it) }
    }

    @Test fun missingCustomerFieldsAndLocationStayActionableAndShort() {
        listOf(CustomerCapture.REGISTERED_NAME_REQUIRED, CustomerCapture.CONTACT_PERSON_REQUIRED,
            CustomerCapture.CUSTOMER_MOBILE_REQUIRED, CustomerCapture.DELIVERY_MOBILE_REQUIRED,
            CustomerCapture.TAX_CLASSIFICATION_REQUIRED, CustomerLocation.SEARCHING,
            CustomerLocation.KEPT, CustomerLocation.UNCONFIRMED).forEach { shortPlain(it) }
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
