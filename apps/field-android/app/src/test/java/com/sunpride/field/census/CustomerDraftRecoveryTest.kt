package com.sunpride.field.census

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.util.UUID

/** SP-0290: production lifecycle/checkpoint/book code on the JVM. A file substitutes for
 * encrypted phone storage and pending lambdas substitute for the IO dispatcher; no device proof. */
class CustomerDraftRecoveryTest {
    private val partial = CustomerCapture.Draft(CustomerCapture.Form(registeredName = "Sample shop"), null, null)
    private class Owner : LifecycleOwner {
        override val lifecycle = LifecycleRegistry.createUnsafe(this)
    }
    private fun withDisk(proof: (File) -> Unit) {
        val folder = File(System.getenv("TMPDIR") ?: System.getProperty("java.io.tmpdir"))
        val file = File.createTempFile("sp290-draft-", ".json", folder)
        try { proof(file) } finally { file.delete() }
    }

    @Test fun registeredNameAloneAppearsInTheReminderCountAndReopensFromDraftsAfterRestart() = withDisk { disk ->
        val holder = CustomerDraftHolder()
        holder.keep(partial)
        assertEquals(1, holder.savedCount) // no explicit Save as draft required
        assertTrue(holder.checkpoint(partial) { disk.writeText(it!!) }())
        holder.reset()
        assertEquals(0, holder.savedCount)
        val restarted = CustomerDraftHolder().apply { restore(disk.readText()) }
        assertEquals(1, restarted.savedCount)
        assertEquals(1, CustomerDrafts.parse(disk.readText()).toCompleteCount) // morning reminder's reader
        assertEquals(partial.form, restarted.draft!!.form)
        // Home > Drafts archives the working form for the existing draft picker.
        restarted.replace(restarted.customers.save(restarted.draft!!))
        assertEquals(1, restarted.savedCount)
        val id = restarted.customers.saved.single().id
        restarted.replace(restarted.customers.open(id))
        assertEquals(1, restarted.savedCount) // not counted twice while open
        assertEquals(partial.form, restarted.draft!!.form)
        assertTrue(restarted.customers.awaitingConfirmation.isEmpty())
        assertTrue(CustomerCapture.missing(restarted.draft!!.form, null, null, false, false).isNotEmpty())
    }

    @Test fun defaultsDoNotCreateRemindersButExplicitEmptyDraftsAndSeparateWorkingCustomersCount() {
        val holder = CustomerDraftHolder()
        val empty = CustomerCapture.Draft(CustomerCapture.Form(salesOrgCode = "1000"), null, null)
        holder.keep(empty)
        assertEquals(0, holder.savedCount)
        assertNull(holder.customers.json())
        holder.replace(holder.customers.save(empty))
        assertEquals(1, holder.savedCount)
        holder.keep(partial)
        assertEquals(2, holder.savedCount)
        holder.replace(holder.customers.save(partial))
        assertEquals(2, holder.savedCount)
        holder.replace(holder.customers.open(holder.customers.saved.last().id))
        assertEquals(2, holder.savedCount)
        holder.clear()
        assertEquals(1, holder.savedCount)
    }

    @Test fun backgroundWithoutDisposalCheckpointsTheLatestFieldsAndEvidenceBeforeTheTypingDebounce() = withDisk { disk ->
        val owner = Owner()
        owner.lifecycle.currentState = Lifecycle.State.RESUMED
        val holder = CustomerDraftHolder()
        var latest = partial
        val pending = mutableListOf<() -> Boolean>()
        val checkpoints = CustomerDraftLifecycle(owner.lifecycle) {
            pending += holder.checkpoint(latest) { disk.writeText(it!!) }
        }
        assertTrue(pending.isEmpty())
        latest = partial.copy(form = partial.form.copy(mobileNo = "0917", email = "unfinished@",
            customFields = mapOf("cf_sample" to "Keep me")),
            fix = JSONObject().put("latitude", 10.3).put("longitude", 123.9), photo = byteArrayOf(1, 2, 3))
        // No typing timer and no screen disposal: Android stopping the activity must flush.
        owner.lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE)
        assertTrue(pending.isEmpty())
        owner.lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_STOP)
        assertEquals(1, pending.size)
        assertEquals(1, owner.lifecycle.observerCount)
        assertTrue(pending.single()())
        val restarted = CustomerDraftHolder().apply { restore(disk.readText()) }
        assertEquals(1, restarted.savedCount)
        assertEquals(latest.form, restarted.draft!!.form)
        assertEquals(latest.fix.toString(), restarted.draft!!.fix.toString())
        assertArrayEquals(latest.photo, restarted.draft!!.photo)
        checkpoints.close()
        assertEquals(0, owner.lifecycle.observerCount)
    }

    @Test fun leavingTheScreenFlushesAndUnregistersItsBackgroundObserver() {
        val owner = Owner()
        owner.lifecycle.currentState = Lifecycle.State.RESUMED
        val holder = CustomerDraftHolder()
        var disk: String? = null
        var flushes = 0
        val checkpoints = CustomerDraftLifecycle(owner.lifecycle) {
            flushes++
            holder.checkpoint(partial) { disk = it }()
        }
        checkpoints.close()
        assertEquals(1, flushes)
        assertEquals(partial.form, CustomerDrafts.parse(disk).active!!.form)
        owner.lifecycle.currentState = Lifecycle.State.CREATED
        assertEquals(1, flushes)
    }

    @Test fun olderBackgroundSnapshotCannotUndoSaveDiscardSubmissionOrSignOut() {
        for (action in listOf("save", "discard", "submit", "sign_out")) {
            val holder = CustomerDraftHolder()
            var disk: String? = null
            val pending = holder.checkpoint(partial) { disk = it }
            when (action) {
                "save" -> holder.replace(holder.customers.save(partial))
                "discard" -> holder.clear()
                "submit" -> holder.replace(holder.customers.queued(
                    JSONObject().put("captureId", UUID.randomUUID().toString()), partial, true))
                "sign_out" -> holder.reset()
            }
            val expected = holder.customers.json()
            assertTrue(holder.persist(holder.ticket()) { disk = expected })
            assertFalse(action, pending())
            assertEquals(action, expected, disk)
            assertEquals(if (action == "save") 1 else 0, holder.savedCount)
        }
    }

    @Test fun failedOrUnauthorizedCheckpointDoesNotForgetTheFormOrReplaceEarlierStorage() {
        val holder = CustomerDraftHolder()
        var disk: String? = CustomerDrafts().keep(partial).json()
        val previous = disk
        val latest = partial.copy(form = partial.form.copy(registeredName = "Latest sample shop"))
        var authorized = false
        val pending = holder.checkpoint(latest) {
            check(authorized) { "Session changed" }
            disk = it
        }
        assertThrows(IllegalStateException::class.java) { pending() }
        assertEquals(previous, disk)
        assertEquals(latest.form, holder.draft!!.form)
        assertEquals(1, holder.savedCount)
        authorized = true
        assertTrue(pending())
        assertEquals(latest.form, CustomerDrafts.parse(disk).active!!.form)
    }
}
