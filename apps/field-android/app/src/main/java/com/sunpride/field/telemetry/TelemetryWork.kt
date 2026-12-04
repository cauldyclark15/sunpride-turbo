package com.sunpride.field.telemetry

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * SP-0277: telemetry goes out through WorkManager, only with a connection: a periodic run, plus a one-off run at
 * launch, when the app goes to the background and when the phone comes back online. Never an exact alarm or a
 * foreground service.
 */
object TelemetryWork {
    const val NOW = "field-telemetry-send"
    const val PERIODIC = "field-telemetry-periodic"
    private val online = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()

    fun request(): OneTimeWorkRequest = OneTimeWorkRequestBuilder<TelemetryWorker>().setConstraints(online)
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 60, TimeUnit.SECONDS).build()

    /** Call off the main thread (it asks WorkManager what is already waiting). */
    fun flush(context: Context) {
        runCatching { com.sunpride.field.sync.work.CoalescedWork.enqueue(context, NOW, ::request) }
        runCatching {
            WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(PERIODIC, ExistingPeriodicWorkPolicy.KEEP,
                PeriodicWorkRequestBuilder<TelemetryWorker>(1, TimeUnit.HOURS).setConstraints(online).addTag(PERIODIC).build())
        }
    }
}

class TelemetryWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        try {
            when (Telemetry.upload(applicationContext)) {
                // The one-off run retries with WorkManager's backoff; the periodic run simply comes back later.
                TelemetryUploader.Result.RETRY ->
                    if (!tags.contains(TelemetryWork.PERIODIC) && runAttemptCount < 5) Result.retry() else Result.success()
                else -> Result.success()
            }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
        catch (_: Exception) { Result.success() }
    }
}
