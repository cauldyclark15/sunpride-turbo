package com.sunpride.van.telemetry

import org.junit.Assert.*
import org.junit.Test

class ErrorInfoTest {
    private fun frame(cls: String, method: String, line: Int, file: String = "F.kt") = StackTraceElement(cls, method, file, line)

    private val stack = listOf(
        frame("java.util.ArrayList", "get", 437), frame("kotlin.collections.CollectionsKt", "first", 12),
        frame("com.sunpride.van.ui.VanController", "saveReturn", 812), frame("com.sunpride.van.ui.VanController\$saveReturn\$1", "invokeSuspend", 820),
        frame("com.sunpride.van.pos.ReturnRules", "evaluate", 55), frame("com.sunpride.van.pos.Returns", "check", 90),
        frame("com.sunpride.van.ui.ReturnScreenKt", "ReturnScreen", 31), frame("com.sunpride.van.ui.VanAppKt", "VanApp", 90))

    @Test fun redactsContactTokensAndCoordinatesAndCapsTheMessageAt300() {
        val raw = "Failed for seller@example.test +63 912 345 6789 Bearer abc.def lat:14.599512 lng:120.984210 " + "z".repeat(600)
        val masked = ErrorInfo.message(raw)
        assertTrue(masked.length <= 300)
        listOf("seller@example.test", "912 345", "14.599512", "120.984210", "abc.def").forEach { assertFalse(it, masked.contains(it)) }
        assertEquals("[request body]", ErrorInfo.message("{\"customer\":\"Juan\"}"))
        assertEquals("", ErrorInfo.message(null))
    }

    @Test fun framesAreCappedAt30AndMasked() {
        val error = RuntimeException("x").apply { stackTrace = Array(80) { frame("com.sunpride.van.A", "m$it", it, "A.kt") } }
        assertEquals(30, ErrorInfo.frames(error).size)
        assertTrue(ErrorInfo.frames(error).first().startsWith("com.sunpride.van.A.m0"))
    }

    @Test fun sameBugGivesTheSameSignatureWhateverTheLineNumbersAndLambdaCounters() {
        val a = ErrorInfo.signature("java.lang.IllegalStateException", stack)
        val moved = stack.map { frame(it.className.replace("\$1", "\$7"), it.methodName, it.lineNumber + 33) }
        assertEquals(a, ErrorInfo.signature("java.lang.IllegalStateException", moved))
        assertEquals(16, a.length)
        assertTrue(a.all { it in "0123456789abcdef" })
    }

    @Test fun libraryFramesOutsideTheAppDoNotChangeTheSignature() {
        val a = ErrorInfo.signature("T", stack)
        val other = listOf(frame("android.os.Handler", "dispatch", 1)) + stack.drop(1)
        assertEquals(a, ErrorInfo.signature("T", other))
    }

    @Test fun onlyTheFirstFiveInAppFramesCount() {
        val a = ErrorInfo.signature("T", stack)
        val deeper = stack.dropLast(1) + frame("com.sunpride.van.ui.Other", "different", 1)
        assertEquals(a, ErrorInfo.signature("T", deeper))
        val earlier = stack.map { if (it.methodName == "saveReturn") frame(it.className, "saveSale", it.lineNumber) else it }
        assertNotEquals(a, ErrorInfo.signature("T", earlier))
    }

    @Test fun anotherErrorTypeOrAppIsAnotherBug() {
        assertNotEquals(ErrorInfo.signature("A", stack), ErrorInfo.signature("B", stack))
        assertNotEquals(ErrorInfo.signature("A", stack), ErrorInfo.signature("A", stack, app = "field_android"))
    }

    @Test fun withNoAppFramesTheFirstFramesStandIn() {
        val lib = listOf(frame("a.B", "c", 1), frame("a.B", "d", 2))
        assertEquals(ErrorInfo.signature("T", lib), ErrorInfo.signature("T", lib.map { frame(it.className, it.methodName, 99) }))
    }

    @Test fun refIsAShortHashNeverTheId() {
        val ref = ErrorInfo.ref("2f1c8d7e-sale-0001")
        assertEquals(16, ref.length)
        assertFalse(ref.contains("sale"))
        assertEquals(ref, ErrorInfo.ref("2f1c8d7e-sale-0001"))
    }
}
