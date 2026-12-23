package com.sunpride.field.census

import android.accessibilityservice.AccessibilityServiceInfo
import android.graphics.Bitmap
import android.graphics.Rect
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.AppEnvironment
import com.sunpride.field.BuildConfig
import com.sunpride.field.auth.EnrollmentState
import com.sunpride.field.auth.KeystoreSessionVault
import com.sunpride.field.device.KeystoreDeviceKey
import com.sunpride.field.telemetry.TrackForm
import com.sunpride.field.ui.LiveFieldBackend
import com.sunpride.field.ui.SunprideTokens
import com.sunpride.field.ui.diagnosticvisit.AndroidVisitLocation
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import java.io.File
import java.net.InetSocketAddress
import java.net.Socket

/** SP-0428 opt-in physical proof. Real keyboard taps, live lane service and SQLCipher storage.
 * Credentials arrive in a private DEV-only file; no production customer/account is used.
 * Compose semantics are used only to navigate/read, never to supply the typing under test. */
class CustomerTypingPhoneTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val instrumentation get() = InstrumentationRegistry.getInstrumentation()
    private val context get() = rule.activity.applicationContext
    private val output get() = File(context.filesDir, "sp428").apply { mkdirs() }
    private val results = JSONArray()
    private fun save(name: String, value: String) = File(output, name).writeText(value)
    private fun shot(name: String) {
        rule.waitForIdle()
        checkNotNull(instrumentation.uiAutomation.takeScreenshot()).let { bitmap ->
            File(output, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
            bitmap.recycle()
        }
    }
    private fun waitTag(tag: String) = rule.waitUntil(30_000) { rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isNotEmpty() }
    private fun gate(name: String) {
        save("$name-ready", "ready")
        val go = File(output, "$name-go")
        val until = SystemClock.elapsedRealtime() + 180_000
        while (!go.exists() && SystemClock.elapsedRealtime() < until) Thread.sleep(100)
        check(go.exists()) { "Host did not acknowledge $name" }
    }
    private fun node(tag: String) = rule.onNodeWithTag(tag)
    private fun text(tag: String) = node(tag).fetchSemanticsNode().config[SemanticsProperties.EditableText].text
    private fun hide() { androidx.test.espresso.Espresso.closeSoftKeyboard(); rule.waitForIdle() }
    private fun descendants(n: AccessibilityNodeInfo): List<AccessibilityNodeInfo> = buildList {
        add(n)
        for (i in 0 until n.childCount) n.getChild(i)?.let { addAll(descendants(it)) }
    }
    private fun keyboard(): List<AccessibilityNodeInfo> = instrumentation.uiAutomation.windows
        .filter { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }.flatMap { it.root?.let(::descendants).orEmpty() }
    private fun tap(rect: Rect) {
        val time = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            val event = MotionEvent.obtain(time, SystemClock.uptimeMillis(), action, rect.exactCenterX(), rect.exactCenterY(), 0)
            event.source = InputDevice.SOURCE_TOUCHSCREEN
            check(instrumentation.uiAutomation.injectInputEvent(event, true))
            event.recycle()
        }
    }
    private fun keyboardMap(): Map<String, Rect> = keyboard().mapNotNull { n ->
        val raw = (n.contentDescription ?: n.text)?.toString()?.lowercase() ?: return@mapNotNull null
        val label = when (raw) { "period" -> "."; "at sign" -> "@"; else -> raw }
        val bounds = Rect().also(n::getBoundsInScreen)
        // Tiny superscript numbers on letter keys are long-press hints, not number keys.
        val screen = Rect(0, 0, context.resources.displayMetrics.widthPixels, context.resources.displayMetrics.heightPixels)
        if (bounds.height() < 50 || bounds.width() < 28 || !screen.contains(bounds)) null else label to bounds
    }.groupBy({ it.first }, { it.second }).mapValues { (_, boxes) -> boxes.maxBy { it.width() * it.height() } }
    private fun stableKeyboard(): Map<String, Rect> {
        // Compose idling does not wait for the separate keyboard's resize/layout animation.
        Thread.sleep(400)
        var previous = keyboardMap()
        val until = SystemClock.elapsedRealtime() + 10_000
        while (SystemClock.elapsedRealtime() < until) {
            Thread.sleep(150)
            val next = keyboardMap()
            if (next.isNotEmpty() && next == previous) return next
            previous = next
        }
        error("Keyboard bounds did not settle; no typing trial started")
    }
    private fun type(tag: String, expected: String, phase: String) {
        hide()
        val input = node(tag)
        // Dialog search boxes have no scroll parent; they still must actually be visible.
        runCatching { input.performScrollTo() }
        input.assertIsDisplayed().performClick()
        rule.waitUntil(10_000) { keyboard().isNotEmpty() }
        // The OS keyboard owns case/autocorrection. Use its shown keys and read back every trial.
        var keys = stableKeyboard()
        save("keyboard-$phase-${tag.removePrefix("customer-")}.json", JSONObject(keys.mapValues { it.value.toShortString() }).toString())
        val start = SystemClock.elapsedRealtime()
        for ((i, ch) in expected.withIndex()) {
            fun findKey() = keys[ch.toString()] ?: if (ch == ' ') keys.entries.firstOrNull { it.key.contains("space") }?.value else null
            if (findKey() == null) {
                val switch = if (ch.isLetter()) keys.entries.firstOrNull { it.key.contains("alphabet") || it.key == "abc" || it.key == "letters" }
                    else keys.entries.firstOrNull { it.key == "symbol keyboard" || it.key == "?123" }
                checkNotNull(switch) { "No keyboard layout for '$ch': ${keys.keys}" }
                tap(switch.value); keys = stableKeyboard()
            }
            val key = checkNotNull(findKey()) { "Keyboard key '$ch' not exposed: ${keys.keys}" }
            tap(key)
            Thread.sleep(if (i == 3) 500 else 80) // checkpoint partial text, then resume a fast burst
        }
        val elapsed = SystemClock.elapsedRealtime() - start
        rule.waitForIdle()
        val actual = text(tag)
        results.put(JSONObject().put("phase", phase).put("tag", tag).put("expected", expected).put("actual", actual)
            .put("elapsedMs", elapsed).put("exactIgnoringKeyboardCase", expected.equals(actual, ignoreCase = true)))
        save("typing.json", results.toString(2))
        assertEquals("$phase $tag", expected.lowercase(), actual.lowercase())
        instrumentation.sendStatus(2, android.os.Bundle().apply { putString("sp428", "$phase $tag verified") })
    }
    @Test fun allCustomerTextBoxesKeepFastKeyboardEntryOnlineAndOffline() {
        val input = File(context.filesDir, "sp428-proof.json")
        val requested = InstrumentationRegistry.getArguments().getString("sp428UsbProof") == "SP-0428"
        assumeTrue("Explicit isolated sample proof input and SP-0428 argument required", requested && input.exists())
        check(BuildConfig.APPLICATION_ID == "com.sunpride.field.dev" && BuildConfig.DEBUG)
        val config = JSONObject(input.readText())
        check(config.getString("origin") == "http://127.0.0.1:5030")
        val automation = instrumentation.uiAutomation
        automation.serviceInfo = automation.serviceInfo.apply {
            flags = flags or AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        }
        val backend = LiveFieldBackend(AppEnvironment(config.getString("origin")),
            KeystoreSessionVault(context, "sp428-session", "sp428-session-aes"), context) {
            KeystoreDeviceKey.loadOrCreate(context, "sp428-typing-device")
        }
        backend.signIn(config.getString("email"), config.getString("password"))
        val ready = backend.refreshEnrollment(backend.loadSigner()) as EnrollmentState.Ready
        backend.today(ready.deviceId, backend.loadSigner(), true)
        val setup = checkNotNull(CustomerCapture.setup(backend.censusConfig()))
        val geography = checkNotNull(backend.customerGeography(setup.provinceCodes))
        // Only explicit SAMPLE form choices; no guessed client answers or submission.
        val province = geography.provinces.first()
        val municipality = geography.municipalitiesOf(province.code).first()
        val initial = CustomerCapture.start(setup).copy(distributionChannelCode = CustomerMaster.ADP_CHANNEL,
            regionCode = province.regionCode, provinceCode = province.code, municipalityCode = municipality.code,
            sameAsCustomer = false)
        var holder by mutableStateOf(CustomerDraftHolder().apply { keep(CustomerCapture.Draft(initial, null, null)) })
        var visible by mutableStateOf(true)
        rule.setContent { MaterialTheme(colorScheme = SunprideTokens.lightColors) {
            if (visible) Box(Modifier.statusBarsPadding()) { TrackForm("customer_enrollment", "create") {
                CensusScreen(backend, AndroidVisitLocation(context), {}, draftHolder = holder)
            } }
        } }
        waitTag("customer-registeredName")
        if (InstrumentationRegistry.getArguments().getString("sp428Probe") == "true") {
            node("customer-registeredName").performScrollTo().performClick()
            Thread.sleep(1500); shot("keyboard-probe")
            save("keyboard-probe.json", JSONObject(keyboardMap().mapValues { it.value.toShortString() }).toString(2))
            return
        }
        val fields = linkedMapOf(
            "registeredName" to "maria reyes santos", "tradeName" to "sample store", "firstName" to "maria",
            "middleName" to "reyes", "lastName" to "santos", "email" to "sample@example.com",
            "mobileNo" to "09171234567", "telNo" to "0321234567", "tin" to "123456789000",
            "houseNo" to "12345", "street1" to "sample street", "street2" to "second street",
            "floor" to "second floor", "roomStallNo" to "stall twelve", "postalCode" to "6000",
            "creditLimit" to "12345", "shipToParty" to "sample delivery", "shipToAddress" to "sample delivery road",
            "contactPerson" to "maria reyes santos", "shipToMobileNo" to "09179876543", "shipToEmail" to "ship@example.com")
        for (field in CustomerMaster.CUSTOMER_FIELDS.filter { it.adp }) fields[field.key] = "qwertyuiop"
        val snapshots = JSONObject()
        for (phase in listOf("online", "offline")) {
            if (phase == "offline") {
                hide(); gate("offline")
                assertTrue("Lane service must really be unreachable", runCatching {
                    Socket().use { it.connect(InetSocketAddress("127.0.0.1", 5030), 1000) }
                }.isFailure)
            }
            for ((key, value) in fields) {
                if (phase == "offline") { hide(); node("customer-$key").performScrollTo().performTextClearance() }
                type("customer-$key", value, phase)
            }
            hide()
            // Enumerate, rather than silently miss, every inline text/search control, including ADP.
            val inline = rule.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().mapNotNull {
                it.config.getOrNull(SemanticsProperties.TestTag)
            }.filter { it.startsWith("customer-") }.toSet()
            val searches = inline.filter { it.endsWith("-search") }
            assertEquals("Every editable answer is covered", fields.keys.map { "customer-$it" }.toSet(), inline - searches.toSet())
            for (tag in searches) type(tag, "qwertyuiop", phase)
            // Search-only dialogs do not alter any chosen customer answer.
            for (key in listOf("regionCode", "municipalityCode", "barangayCode", "salesOfficeCode",
                "customerGroup1Code", "customerGroup2Code", "paymentTermsCode")) {
                hide(); val tag = "customer-$key"
                if (rule.onAllNodesWithTag(tag).fetchSemanticsNodes().isEmpty()) continue
                if (node(tag).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Disabled) != null) continue
                node(tag).performScrollTo().performClick()
                rule.waitForIdle()
                if (rule.onAllNodesWithTag("$tag-search").fetchSemanticsNodes().isNotEmpty()) type("$tag-search", "qwertyuiop", phase)
                hide(); androidx.test.espresso.Espresso.pressBack(); rule.waitForIdle()
            }
            hide(); node("customer-registeredName").performScrollTo(); shot("$phase-entered")
            Thread.sleep(700)
            val held = rule.runOnIdle { holder.draft!!.form }
            val disk = CustomerDrafts.parse(backend.customerDraft()).active!!.form
            assertEquals("Automatic SQLCipher checkpoint", held, disk)
            snapshots.put(phase, JSONObject(CustomerCapture.draftJson(CustomerCapture.Draft(disk, null, null))))
            save("snapshots.json", snapshots.toString(2))
            node("customer-save-draft").performClick(); waitTag("customer-drafts-empty".let { "customer-draft-state" })
            rule.waitUntil(15_000) { rule.runOnIdle { holder.customers.saved.isNotEmpty() && holder.customers.active == null } }
            val id = rule.runOnIdle { holder.customers.saved.last().id }
            // Throw away only screen memory. Reopen the real encrypted draft through a fresh holder.
            rule.runOnIdle { visible = false }; rule.waitForIdle()
            rule.runOnIdle { holder = CustomerDraftHolder(); visible = true }
            waitTag("customer-draft-$id"); node("customer-draft-$id").performClick(); waitTag("customer-registeredName")
            val reopened = rule.runOnIdle { holder.draft!!.form }
            assertEquals("Explicit save and fresh encrypted reopen", held, reopened)
            node("customer-registeredName").performScrollTo(); shot("$phase-reopened")
            save("$phase-reopened.json", JSONObject().put("allFieldsEqual", true).put("typedBoxes", fields.size).toString())
        }
        save("complete.json", JSONObject().put("passed", true).put("typedBoxesPerPhase", fields.size)
            .put("trials", results.length()).put("storage", "production LiveFieldBackend and SQLCipher").toString())
    }
}
