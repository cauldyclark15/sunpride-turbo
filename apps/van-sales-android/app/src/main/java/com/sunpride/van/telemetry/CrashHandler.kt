package com.sunpride.van.telemetry

/**
 * SP-0278: the uncaught-exception handler. It writes a `crash` event to the queue (synchronously: the process is about to die),
 * then hands the exception to whichever handler was installed before it, so the system crash dialog and any earlier
 * handler behave exactly as they did. A failure inside telemetry is swallowed and never hides the original crash.
 */
class CrashHandler(private val core: TelemetryCore, private val uptimeMs: () -> Long,
                   private val previous: Thread.UncaughtExceptionHandler?) : Thread.UncaughtExceptionHandler {
    private val busy = ThreadLocal<Boolean>()

    override fun uncaughtException(thread: Thread, error: Throwable) {
        if (busy.get() != true) {
            busy.set(true)
            try { core.crash(thread.name, error, uptimeMs()) } catch (_: Throwable) { } finally { busy.set(false) }
        }
        previous?.uncaughtException(thread, error)
    }

    companion object {
        /** Puts the handler in front of the current default handler. Installing twice does not stack. */
        fun install(core: TelemetryCore, uptimeMs: () -> Long): CrashHandler? {
            val current = Thread.getDefaultUncaughtExceptionHandler()
            if (current is CrashHandler) return null
            return CrashHandler(core, uptimeMs, current).also { Thread.setDefaultUncaughtExceptionHandler(it) }
        }
    }
}
