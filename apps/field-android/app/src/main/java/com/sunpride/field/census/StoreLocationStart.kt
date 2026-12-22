package com.sunpride.field.census

/** A refused Android start is not a satellite timeout. No network connection is needed. */
enum class StoreLocationStart(val code: String?) {
    STARTED(null), PERMISSION_OFF("permission_off"), LOCATION_OFF("location_off"),
    START_BLOCKED("start_blocked"), PROVIDER_ERROR("provider_error");

    class Failure(val reason: StoreLocationStart) : IllegalStateException(reason.code)

    companion object {
        fun fromCode(code: String): StoreLocationStart? = entries.firstOrNull { it.code == code }

        /** Shared by the request and service-side registration, including permission races. */
        fun attempt(permission: () -> Boolean, gpsEnabled: () -> Boolean, launch: () -> Unit): StoreLocationStart {
            val allowed = try { permission() } catch (_: Exception) { return PROVIDER_ERROR }
            if (!allowed) return PERMISSION_OFF
            val enabled = try { gpsEnabled() } catch (_: Exception) { return PROVIDER_ERROR }
            if (!enabled) return LOCATION_OFF
            return try { launch(); STARTED } catch (e: Exception) { failure(e, permission) }
        }

        fun failure(error: Exception, permission: () -> Boolean): StoreLocationStart = when (error) {
            is SecurityException -> if (runCatching(permission).getOrDefault(false)) START_BLOCKED else PERMISSION_OFF
            is IllegalStateException -> START_BLOCKED
            else -> PROVIDER_ERROR
        }
    }
}
