package com.sunpride.field.storage

import android.content.Context
import androidx.room.Room
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.room.withTransaction
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import java.util.UUID
import org.json.JSONObject

/** An authenticated partition, not an employee ID or an untrusted UI-selected unit. */
data class StoreScope(val account: String, val deviceId: String, val fingerprint: String) {
    init { require(account.isNotBlank() && deviceId.isNotBlank() && fingerprint.isNotBlank()) }
}

/** Server-owned bootstrap, including account-scoped Annex C setup (not an order/stock ledger). */
data class ScopedSnapshot(val employeeJson: String, val routeJson: String?,
    val visits: List<SnapshotItem>, val outlets: List<SnapshotItem>,
    val localCustomers: List<SnapshotItem>, val tasks: List<SnapshotItem>,
    val callSheets: List<CallSheet> = emptyList(),
    /** AND-013 activity-form rules per visit intent; empty from servers that predate them. */
    val activityRules: List<ActivityRule> = emptyList(),
    /** AND-016 visit photo types; empty from servers that predate them (defaults apply). */
    val photoTypes: List<PhotoType> = emptyList(),
    val productCatalog: List<CatalogProduct> = emptyList(),
    val inventoryAvailability: List<InventoryAvailability> = emptyList())
data class SnapshotItem(val id: String, val json: String, val serviceDate: String? = null, val listPosition: Int? = null)

interface FieldStore {
    /** Stage all pages under a unique generation. No reader sees these rows before promotion. */
    suspend fun stage(snapshot: ScopedSnapshot): String
    /** Promote only after the last bootstrap page and non-null final cursor. */
    suspend fun swap(generation: String, cursor: String, leaseExpiresAt: Long, cacheExpiresAt: Long,
                     releaseHeld: Boolean = false)
    suspend fun todaysVisits(day: String): List<SnapshotItem>
    suspend fun outlets(): List<SnapshotItem>
    suspend fun callSheet(outletId: String): CallSheet? = null
    suspend fun catalog(): List<CatalogProduct> = emptyList()
    suspend fun availability(productId: String): List<InventoryAvailability> = emptyList()
    suspend fun activityRules(): List<ActivityRule> = emptyList()
    /** AND-016: downloaded photo types (may be empty; see [EvidencePhotos.offered]). */
    suspend fun photoTypes(): List<PhotoType> = emptyList()
    /** Durable photo metadata for an open call; the encrypted file is written first by the caller. */
    suspend fun addPhoto(row: EvidencePhotoRow, now: Long) { error("No photo store") }
    suspend fun visitPhotos(clientVisitId: String): List<EvidencePhotoRow> = emptyList()
    /** Photos still to upload, oldest first. Independent of the visit outbox. */
    suspend fun pendingPhotos(): List<EvidencePhotoRow> = emptyList()
    suspend fun markPhotoUploaded(localId: String, evidenceId: String, at: Long) {}
    suspend fun forgetUploadedFormPhoto(localId: String) {}
    /** Records one failed try; returns the new attempt count. */
    suspend fun countPhotoAttempt(localId: String): Int = 0
    suspend fun reviewPhoto(localId: String, code: String) {}
    suspend fun customers(): List<SnapshotItem> = emptyList()
    /** Every planned visit in the downloaded horizon, not just one day (customer detail). */
    suspend fun plannedVisits(): List<SnapshotItem> = emptyList()
    suspend fun tasks(): List<SnapshotItem> = emptyList()
    /** The active snapshot's route JSON (`{id, code}`), or null. */
    suspend fun route(): String? = null
    /** Code of the promoted snapshot's route (server `route.code`), or null when the day has no route. */
    suspend fun routeCode(): String? = route()
        ?.let { runCatching { JSONObject(it).optString("code").takeIf { code -> code.isNotBlank() } }.getOrNull() }
    suspend fun isLeaseValid(now: Long): Boolean
    /** Immutable serialized v1 operation and UUID. A crash cannot persist just one of intent/outbox. */
    suspend fun enqueue(intent: IntentRow, now: Long)
    /** F-209/F-222: same durable outbox, but a separately bounded non-call policy grant. */
    suspend fun workforcePolicy(): WorkforcePolicy? = null
    /** F-209/F-222: renew pre-feature or expired snapshots before a delta can reuse them. */
    suspend fun workforceSnapshotCurrent(): Boolean = true
    suspend fun enqueueWorkforce(intent: IntentRow, photo: EvidencePhotoRow?, now: Long, isCurrent: () -> Boolean = { true }) { error("No workforce store") }
    suspend fun pending(): List<Pair<IntentRow, OutboxRow>>
    suspend fun recordAck(requestId: String, entityId: String, eventIdsJson: String, serverTime: Long)
    /** [kept]: the server kept a copy for the office (SP-0189), so the row ends `office` instead of `review`. */
    suspend fun recordRejection(requestId: String, code: String, kept: Boolean = false)
    /**
     * FLD-176: the person read a refused item and cleared it from the phone's To review list. The refused row
     * itself stays (nothing is deleted or re-sent); it only stops counting as work on this phone.
     */
    suspend fun dismissReview(requestId: String): Boolean = false
    suspend fun dismissedReviews(): Set<String> = emptySet()
    suspend fun ack(requestId: String): AckRow?
    suspend fun cursor(): String?
    suspend fun setCursor(cursor: String?)
    suspend fun syncHealth(): String
    suspend fun setSyncHealth(value: String)
    suspend fun markSyncSuccess(now: Long) { setSyncHealth("synced") }
    suspend fun markSending(ids: List<String>) {}
    suspend fun resetSending() {}
    suspend fun status(offline: Boolean = false): com.sunpride.field.ui.syncstatus.SyncStatus =
        com.sunpride.field.ui.syncstatus.SyncStatus(offline = offline)
    /** Sign-out, revoke or scope change: freeze pending work for supervised review; never delete it. */
    suspend fun holdForReview()
    /**
     * QSR-010 confirmed revocation/suspension: hold as above AND drop the server-provided cache
     * (plan, outlets, customers, call sheets and prices, employee header, deltas, team summaries,
     * offline lease). Unsent intents, acks and photos stay encrypted for supervised recovery.
     */
    suspend fun purgeCacheForReview() = holdForReview()
    /** F-011 retained scope/snapshot grant for offline census setup, never for a held partition. */
    suspend fun censusCacheGrant(expected: StoreScope, now: Long): String? = null
    suspend fun history(): List<Pair<IntentRow, OutboxRow>> = emptyList()
    suspend fun intent(requestId: String): IntentRow? = null
    suspend fun delta(entity: String, id: String): DeltaRow? = null
    suspend fun applyDelta(changes: List<DeltaRow>, nextCursor: String) { setCursor(nextCursor) }
    /** Local-only order drafts (SP-0061): never sent by the outbox; submission is a later step. */
    suspend fun orderDrafts(): List<com.sunpride.field.orders.OrderDraft> = emptyList()
    /**
     * Insert or replace one draft after [com.sunpride.field.orders.OrderDraftRules.validate] in one transaction.
     * The retained grant has no elapsed-time deadline; an explicit partition hold still refuses new work.
     */
    suspend fun saveOrderDraft(draft: com.sunpride.field.orders.OrderDraft, now: Long): Unit = error("Order drafts unavailable")
    /** The salesperson discards their own unsent draft; a held partition stays frozen. */
    suspend fun discardOrderDraft(draftId: String): Unit = error("Order drafts unavailable")
    /**
     * SP-0060: enqueue the reviewed draft's `order_intent` [intent] and mark the draft sent in ONE
     * transaction, so a crash never leaves a queued order with an editable draft (or the reverse).
     */
    suspend fun submitOrderDraft(draftId: String, intent: IntentRow, now: Long): Unit = error("Order drafts unavailable")
    /** Role from the active bootstrap's employee header: a UI hint only, the server authorizes. */
    suspend fun employeeRole(): String? = null
    /** The signed-in employee's profile ID from the active snapshot (`employee.id`). */
    suspend fun employeeId(): String? = null
    /** F-312: verified bootstrap name for the visible photo watermark. */
    suspend fun employeeName(): String? = null
    /**
     * AND-020 small server summaries saved for offline display, kept in this partition's deltas table
     * under a reserved `local.` entity (server deltas are only `visit`/`activity`), so no migration.
     */
    suspend fun localCache(entity: String, key: String): DeltaRow? = null
    /** Save one summary and drop this entity's rows whose key does not start with [keepPrefix]. */
    suspend fun putLocalCache(entity: String, key: String, json: String, at: Long, keepPrefix: String) {}
    /**
     * Durably replace one saved summary with a refusal marker (tombstone row whose json is [reason]), so a
     * refused answer can never come back offline or after relaunch. The saved row is removed even when the
     * partition is held.
     */
    suspend fun blockLocalCache(entity: String, key: String, reason: String, at: Long) {}
    /** Phone-owned answers only, not cached authority. The transaction checks the same
     * signed-in account/device/scope before and after writing, including while held. */
    suspend fun checkpointForm(entity: String, key: String, json: String?, at: Long,
        isCurrent: () -> Boolean = { true }): Unit = error("Form checkpoint storage unavailable")
    /** SP-0136: buffer one live-map ping (wire JSON); false when the partition is held or never synced. */
    suspend fun addPing(clientPingId: String, recordedAt: Long, json: String, now: Long): Boolean = false
    /** Oldest buffered pings first, at most [limit]. */
    suspend fun pendingPings(limit: Int): List<LocationPingRow> = emptyList()
    suspend fun pendingPingCount(): Int = 0
    /** The server answered for these pings (accepted, duplicate or refused): drop them. */
    suspend fun removePings(ids: List<String>) {}
    /** A held partition sends nothing until a verified bootstrap releases it. */
    suspend fun isHeld(): Boolean = false
    fun close() {}
}

/**
 * SP-0189: outbox states for a save the server did not apply. `review` = refused (older server, nothing kept);
 * `office` = refused but the server kept a full copy for the office (`kept: true`), so the phone lets go of it.
 * Business rules treat both the same (a refused Start still blocks an order on that call); no salesman screen
 * lists either of them.
 */
object OutboxState {
    const val REVIEW = "review"
    const val OFFICE = "office"
    val REFUSED = setOf(REVIEW, OFFICE)
    fun refused(state: String?): Boolean = state in REFUSED
}

object EncryptedFieldDatabase {
    val MIGRATION_1_2 = object : Migration(1, 2) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("CREATE TABLE IF NOT EXISTS `deltas` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `entity` TEXT NOT NULL, `entityId` TEXT NOT NULL, `revision` INTEGER NOT NULL, `json` TEXT, `tombstone` INTEGER NOT NULL, PRIMARY KEY(`account`, `deviceId`, `scope`, `entity`, `entityId`))")
        }
    }
    val MIGRATION_2_3 = object : Migration(2, 3) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("ALTER TABLE `partitions` ADD COLUMN `lastSuccessfulSync` INTEGER")
        }
    }
    val MIGRATION_3_4 = object : Migration(3, 4) {
        override fun migrate(db: SupportSQLiteDatabase) {
            // Existing rows keep their former entityId order; new bootstraps retain wire list order.
            db.execSQL("ALTER TABLE `snapshots` ADD COLUMN `snapshotOrder` INTEGER NOT NULL DEFAULT 0")
            db.execSQL("UPDATE snapshots SET snapshotOrder = (SELECT COUNT(*) FROM snapshots AS prior WHERE prior.account=snapshots.account AND prior.deviceId=snapshots.deviceId AND prior.scope=snapshots.scope AND prior.generation=snapshots.generation AND prior.kind=snapshots.kind AND prior.entityId<snapshots.entityId)")
        }
    }
    /** Annex C account sheets (SP-0007) layered on main's v4 field-day schema. */
    val MIGRATION_4_5 = object : Migration(4, 5) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("CREATE TABLE IF NOT EXISTS `call_sheets` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `generation` TEXT NOT NULL, `outletId` TEXT NOT NULL, `revision` INTEGER NOT NULL, `headerJson` TEXT NOT NULL, PRIMARY KEY(`account`, `deviceId`, `scope`, `generation`, `outletId`))")
            db.execSQL("CREATE TABLE IF NOT EXISTS `call_sheet_lines` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `generation` TEXT NOT NULL, `outletId` TEXT NOT NULL, `productId` TEXT NOT NULL, `position` INTEGER NOT NULL, `code` TEXT NOT NULL, `name` TEXT NOT NULL, `uom` TEXT NOT NULL, `barcode` TEXT, `pricing` TEXT, PRIMARY KEY(`account`, `deviceId`, `scope`, `generation`, `outletId`, `productId`))")
        }
    }
    /** AND-016 visit photo metadata (the encrypted JPEG stays outside the database). */
    val MIGRATION_5_6 = object : Migration(5, 6) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("CREATE TABLE IF NOT EXISTS `evidence_photos` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `localId` TEXT NOT NULL, `clientVisitId` TEXT NOT NULL, `checkInRequestId` TEXT NOT NULL, `outletId` TEXT NOT NULL, `photoType` TEXT NOT NULL, `mime` TEXT NOT NULL, `sizeBytes` INTEGER NOT NULL, `sha256` TEXT NOT NULL, `capturedAt` INTEGER NOT NULL, `createdAt` INTEGER NOT NULL, `state` TEXT NOT NULL, `attempts` INTEGER NOT NULL, `evidenceId` TEXT, `reviewCode` TEXT, `uploadedAt` INTEGER, PRIMARY KEY(`account`, `deviceId`, `scope`, `localId`))")
            db.execSQL("CREATE INDEX IF NOT EXISTS `index_evidence_photos_account_deviceId_scope_clientVisitId` ON `evidence_photos` (`account`, `deviceId`, `scope`, `clientVisitId`)")
            db.execSQL("CREATE INDEX IF NOT EXISTS `index_evidence_photos_account_deviceId_scope_state_createdAt` ON `evidence_photos` (`account`, `deviceId`, `scope`, `state`, `createdAt`)")
        }
    }
    /** Local order drafts (SP-0061), partitioned like every other row; no existing table changes. Layered on main's v6 photo table. */
    val MIGRATION_6_7 = object : Migration(6, 7) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("CREATE TABLE IF NOT EXISTS `order_drafts` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `draftId` TEXT NOT NULL, `clientVisitId` TEXT NOT NULL, `outletId` TEXT NOT NULL, `serviceDate` TEXT NOT NULL, `json` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, PRIMARY KEY(`account`, `deviceId`, `scope`, `draftId`))")
        }
    }
    /** SP-0051 scoped product catalog and inventory availability, layered on main's v7 order drafts. */
    val MIGRATION_7_8 = object : Migration(7, 8) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("CREATE TABLE IF NOT EXISTS `catalog_products` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `generation` TEXT NOT NULL, `id` TEXT NOT NULL, `code` TEXT NOT NULL, `revision` INTEGER NOT NULL, `json` TEXT NOT NULL, PRIMARY KEY(`account`, `deviceId`, `scope`, `generation`, `id`))")
            db.execSQL("CREATE TABLE IF NOT EXISTS `inventory_availability` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `generation` TEXT NOT NULL, `id` TEXT NOT NULL, `productId` TEXT NOT NULL, `locationCode` TEXT NOT NULL, `revision` INTEGER NOT NULL, `json` TEXT NOT NULL, PRIMARY KEY(`account`, `deviceId`, `scope`, `generation`, `id`))")
            db.execSQL("CREATE INDEX IF NOT EXISTS `index_inventory_availability_account_deviceId_scope_generation_productId` ON `inventory_availability` (`account`, `deviceId`, `scope`, `generation`, `productId`)")
        }
    }
    /** SP-0136 live-map ping buffer, layered on main's v8 catalog/inventory tables. */
    val MIGRATION_8_9 = object : Migration(8, 9) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("CREATE TABLE IF NOT EXISTS `location_pings` (`account` TEXT NOT NULL, `deviceId` TEXT NOT NULL, `scope` TEXT NOT NULL, `clientPingId` TEXT NOT NULL, `recordedAt` INTEGER NOT NULL, `json` TEXT NOT NULL, PRIMARY KEY(`account`, `deviceId`, `scope`, `clientPingId`))")
            db.execSQL("CREATE INDEX IF NOT EXISTS `index_location_pings_account_deviceId_scope_recordedAt` ON `location_pings` (`account`, `deviceId`, `scope`, `recordedAt`)")
        }
    }
    /**
     * SP-0189: one-time resend after this update. Every save the server refused earlier (state `review`) goes back to
     * `pending` exactly once, with its requestId and serialized operation untouched, and is sent by the normal sync.
     * Running as a Room migration is the persisted "done" mark: it can never run twice on the same phone.
     * The old phone-only "cleared from To review" list goes too; nothing is listed for the salesman any more.
     */
    const val RESEND_REFUSED_SQL = "UPDATE outbox SET state='pending', rejectionCode=NULL WHERE state='review'"
    const val FORGET_DISMISSED_SQL = "DELETE FROM deltas WHERE entity='$DISMISSED_REVIEWS'"
    val MIGRATION_9_10 = object : Migration(9, 10) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL(RESEND_REFUSED_SQL)
            db.execSQL(FORGET_DISMISSED_SQL)
        }
    }
    fun open(context: Context): StoreDatabase {
        System.loadLibrary("sqlcipher")
        val passphrase = PassphraseVault(context).passphrase()
        return Room.databaseBuilder(context.applicationContext, StoreDatabase::class.java, PassphraseVault.DB_NAME)
            .openHelperFactory(SupportOpenHelperFactory(passphrase))
            .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5, MIGRATION_5_6, MIGRATION_6_7, MIGRATION_7_8, MIGRATION_8_9, MIGRATION_9_10, SellMigration.MIGRATION_10_11)
            .build()
    }

    private var shared: StoreDatabase? = null

    /**
     * SP-0139: the app's one long-lived connection. SQLCipher derives the page key from the passphrase on
     * every open (about half a second on the mid-spec Redmi test phone, ~3 ms per query once open), so
     * opening per call made each visit action, sync and location ping take seconds and burn battery.
     * Room builds lazily: isOpen is false until its first query. Retain that unopened instance too,
     * otherwise the first Home and store readers create separate pools and derive the key twice.
     * Stores from [store] never close it; rare sign-out/revocation clean-up still uses its own [open].
     */
    @Synchronized fun shared(context: Context): StoreDatabase =
        shared ?: open(context).also { shared = it }

    /** Open only an existing encrypted database; run on a worker before the screen needs its first query. */
    fun warmExisting(context: Context) {
        if (context.databaseList().contains(PassphraseVault.DB_NAME)) shared(context).openHelper.writableDatabase
    }

    /** A scoped store on the shared connection; its [RoomFieldStore.close] leaves the connection open. */
    fun store(context: Context, scope: StoreScope) = RoomFieldStore(shared(context), scope, closesDatabase = false)

    /** A logout/revocation may happen before a scope is available; hold every local partition. */
    suspend fun holdExisting(context: Context) {
        if (!context.databaseList().contains(PassphraseVault.DB_NAME)) return
        val db = open(context)
        try { db.withTransaction { db.rows().holdAllPartitions() } }
        finally { db.close() }
    }

    /**
     * QSR-010 sign-out and confirmed revocation: hold every partition and remove every cached server
     * projection, keeping only unsent/acknowledged evidence (ADR-020). Freed pages are zeroed and the
     * WAL truncated so the removed rows do not linger in the encrypted file.
     */
    /** FLD-014/E2E-004: how much unsent work this phone still holds, whoever is (not) signed in. */
    suspend fun unsentOnPhone(context: Context): Int {
        if (!context.databaseList().contains(PassphraseVault.DB_NAME)) return 0
        // SP-0192: unsent sales in the Sell area count as unsent work too.
        val db = shared(context)
        return db.rows().unsentOnPhone() + db.sellRows().unsentOnPhone()
    }

    /** SP-0192: Sell work saved on this phone and not yet answered by the office. */
    suspend fun sellUnsent(context: Context): Int {
        if (!context.databaseList().contains(PassphraseVault.DB_NAME)) return 0
        return shared(context).sellRows().unsentOnPhone()
    }

    suspend fun purgeExisting(context: Context) {
        if (!context.databaseList().contains(PassphraseVault.DB_NAME)) return
        val db = open(context)
        try { purge(db, null) } finally { db.close() }
    }

    internal suspend fun purge(db: StoreDatabase, scope: StoreScope?) {
        val dao = db.rows()
        val (a, d, s) = Triple(scope?.account, scope?.deviceId, scope?.fingerprint)
        db.withTransaction {
            db.openHelper.writableDatabase.query("PRAGMA secure_delete=ON").use { it.moveToFirst() }
            dao.purgeSnapshots(a, d, s)
            dao.purgeCallSheets(a, d, s)
            dao.purgeCallSheetLines(a, d, s)
            dao.purgeProducts(a, d, s)
            dao.purgeAvailability(a, d, s)
            dao.purgeDeltas(a, d, s)
            dao.purgePartitionMetadata(a, d, s)
            // SP-0192: sign-out also holds the Sell area's store (unsent sales stay for the office; nothing more is sent).
            if (scope == null) db.openHelper.writableDatabase.execSQL("UPDATE sell_sync_meta SET held=1, health='held_for_review'")
        }
        runCatching { db.openHelper.writableDatabase.query("PRAGMA wal_checkpoint(TRUNCATE)").use { it.moveToFirst() } }
    }
}

/** FLD-176: local-only list of refused items the person cleared from To review (kept in the partition's deltas). */
const val DISMISSED_REVIEWS = "local.review.dismissed"



class RoomFieldStore(private val db: StoreDatabase, private val identity: StoreScope,
    private val closesDatabase: Boolean = true) : FieldStore {
    private val dao = db.rows()
    /** F-007: all scopes for THIS account/device, never other people on a shared phone. */
    fun freezeForRecovery() {
        db.openHelper.writableDatabase.execSQL("update partitions set held=1,syncHealth='held_for_review' where account=? and deviceId=?",arrayOf(identity.account,identity.deviceId))
    }
    fun recoveryBundle(): JSONObject = com.sunpride.integrity.PartitionRecovery.snapshot(db.openHelper.writableDatabase,
        com.sunpride.integrity.PartitionRecovery.Partition("account",identity.account,identity.deviceId))
    fun eraseRecoveredAccount() = com.sunpride.integrity.PartitionRecovery.erase(db.openHelper.writableDatabase,
        com.sunpride.integrity.PartitionRecovery.Partition("account",identity.account,identity.deviceId))
    override fun close() { if (closesDatabase) db.close() }
    private val a get() = identity.account
    private val d get() = identity.deviceId
    private val s get() = identity.fingerprint
    private suspend fun metadata() = dao.partition(a, d, s) ?: PartitionRow(a, d, s)

    override suspend fun stage(snapshot: ScopedSnapshot): String {
        require(snapshot.employeeJson.isNotBlank())
        val generation = UUID.randomUUID().toString()
        val groups = listOf("visit" to snapshot.visits, "outlet" to snapshot.outlets,
            "customer" to snapshot.localCustomers, "task" to snapshot.tasks,
            // Rules ride the generic snapshot table (keyed by intent): no schema migration.
            "activity_rule" to snapshot.activityRules.map { SnapshotItem(it.intent, ActivityRules.encode(it).toString()) },
            // AND-016 photo types ride the same table, in wire order (keyed by code).
            "photo_type" to snapshot.photoTypes.map { SnapshotItem(it.code, EvidencePhotos.encode(it).toString()) })
        db.withTransaction {
            for ((kind, items) in groups) for ((position, item) in items.withIndex()) {
                require(item.id.isNotBlank() && item.json.isNotBlank())
                dao.insertSnapshot(SnapshotRow(a, d, s, generation, kind, item.id, item.json, item.serviceDate, position))
            }
            for (sheet in snapshot.callSheets) {
                // Validate before storing: empty setup lines are allowed, duplicate products are not.
                CallSheetCodec.decode(CallSheetCodec.encode(sheet))
                dao.insertCallSheet(CallSheetRow(a, d, s, generation, sheet.outletId, sheet.revision,
                    CallSheetCodec.encodeHeader(sheet.header).toString()))
                sheet.lines.forEachIndexed { index, p ->
                    dao.insertCallSheetLine(CallSheetLineRow(a, d, s, generation, sheet.outletId,
                        p.productId, index, p.code, p.name, p.uom, p.barcode, p.pricing))
                }
            }
            for (p in snapshot.productCatalog) {
                val json = ReferenceDataCodec.encode(p)
                ReferenceDataCodec.product(json)
                dao.insertProduct(CatalogProductRow(a, d, s, generation, p.id, p.code, p.revision, json.toString()))
            }
            for (i in snapshot.inventoryAvailability) {
                val json = ReferenceDataCodec.encode(i)
                ReferenceDataCodec.availability(json)
                dao.insertAvailability(InventoryAvailabilityRow(a, d, s, generation, i.id, i.productId,
                    i.locationCode, i.revision, json.toString()))
            }
            // Stage metadata is deliberately not active. Empty snapshots are valid; marker row carries metadata.
            dao.insertSnapshot(SnapshotRow(a, d, s, generation, "meta", "bootstrap",
                JSONObject().put("employee", snapshot.employeeJson)
                    .put("route", snapshot.routeJson ?: JSONObject.NULL).toString()))
        }
        return generation
    }

    override suspend fun swap(generation: String, cursor: String, leaseExpiresAt: Long, cacheExpiresAt: Long,
                              releaseHeld: Boolean) {
        require(generation.isNotBlank() && cursor.isNotBlank() && leaseExpiresAt > 0 && cacheExpiresAt > 0)
        db.withTransaction {
            val marker = dao.snapshot(a, d, s, generation, "meta", null).singleOrNull()
                ?: error("Unstaged snapshot")
            val old = metadata()
            val header = JSONObject(marker.json)
            dao.putPartition(old.copy(activeGeneration = generation, employeeJson = header.getString("employee"),
                routeJson = if (header.isNull("route")) null else header.getString("route"),
                cursor = if (old.held && !releaseHeld) null else cursor, leaseExpiresAt = leaseExpiresAt,
                cacheExpiresAt = cacheExpiresAt, held = old.held && !releaseHeld,
                syncHealth = if (old.held && !releaseHeld) "held_for_review" else "synced",
                lastSuccessfulSync = if (old.held && !releaseHeld) old.lastSuccessfulSync else System.currentTimeMillis()))
            dao.discardOldSnapshots(a, d, s, generation)
            dao.discardOldCallSheets(a, d, s, generation)
            dao.discardOldCallSheetLines(a, d, s, generation)
            dao.discardOldProducts(a, d, s, generation)
            dao.discardOldAvailability(a, d, s, generation)
            // No intent, ack, or outbox table is touched by promotion or cursor reset.
        }
    }

    private suspend fun read(kind: String, day: String? = null): List<SnapshotItem> {
        val generation = metadata().activeGeneration ?: return emptyList()
        return dao.snapshot(a, d, s, generation, kind, day).map { SnapshotItem(it.entityId, it.json, it.serviceDate, it.snapshotOrder) }
    }
    override suspend fun todaysVisits(day: String): List<SnapshotItem> =
        VisitCallRules.ordered(read("visit", day))
    override suspend fun outlets(): List<SnapshotItem> = com.sunpride.field.census.LocalCustomers.outlets(this, read("outlet"))
    /** Home needs account headers, not every product on every customer's call sheet. */
    suspend fun directoryHeaders(outlets: List<SnapshotItem>): Map<String, CallSheetHeader> = db.withTransaction {
        val generation = metadata().activeGeneration ?: return@withTransaction emptyMap()
        val headers = dao.callSheetHeaders(a, d, s, generation).associate {
            it.outletId to CallSheetCodec.header(JSONObject(it.headerJson))
        }.toMutableMap()
        for (row in outlets) {
            val request = com.sunpride.field.census.LocalCustomers.requestId(row.id) ?: continue
            val original = intent(request) ?: continue
            val payload = com.sunpride.field.census.LocalCustomers.payload(original) ?: continue
            headers[row.id] = ack(request)?.entityId?.let { headers[it] } ?: CallSheetHeader(
                payload.getString("name"), payload.optString("address"),
                payload.getJSONObject("customer").optString("customerName"), null, null, null, null, null, null,
                "Customer saved here: prices and credit confirmed by the office")
        }
        headers
    }
    override suspend fun callSheet(outletId: String): CallSheet? = db.withTransaction {
        com.sunpride.field.census.LocalCustomers.callSheet(this@RoomFieldStore, outletId)?.let { return@withTransaction it }
        val generation = metadata().activeGeneration ?: return@withTransaction null
        val row = dao.callSheet(a, d, s, generation, outletId) ?: return@withTransaction null
        CallSheet(row.outletId, row.revision, CallSheetCodec.header(JSONObject(row.headerJson)),
            dao.callSheetLines(a, d, s, generation, outletId).map {
                CallSheetProduct(it.productId, it.code, it.name, it.uom, it.barcode, it.pricing)
            })
    }
    override suspend fun catalog(): List<CatalogProduct> = db.withTransaction {
        val generation = metadata().activeGeneration ?: return@withTransaction emptyList()
        dao.catalog(a, d, s, generation).map { ReferenceDataCodec.product(JSONObject(it.json)) }
    }
    override suspend fun availability(productId: String): List<InventoryAvailability> = db.withTransaction {
        val generation = metadata().activeGeneration ?: return@withTransaction emptyList()
        dao.availability(a, d, s, generation, productId).map { ReferenceDataCodec.availability(JSONObject(it.json)) }
    }
    override suspend fun activityRules(): List<ActivityRule> =
        read("activity_rule").map { ActivityRules.decode(JSONObject(it.json)) }
    override suspend fun photoTypes(): List<PhotoType> =
        read("photo_type").map { EvidencePhotos.decode(JSONObject(it.json)) }
    override suspend fun addPhoto(row: EvidencePhotoRow, now: Long) {
        require(row.account == a && row.deviceId == d && row.scope == s)
        db.withTransaction {
            if (!isLeaseValid(now)) throw RecordingClosed(metadata().held)
            EvidencePhotos.validate(row, photoTypes(), history().map { it.first to it.second.state },
                dao.visitPhotos(a, d, s, row.clientVisitId).size)
            ConfiguredFieldCalls.validatePhoto(this@RoomFieldStore,row.clientVisitId)
            dao.insertPhoto(row)
        }
    }
    override suspend fun visitPhotos(clientVisitId: String): List<EvidencePhotoRow> = dao.visitPhotos(a, d, s, clientVisitId)
    override suspend fun pendingPhotos(): List<EvidencePhotoRow> = dao.pendingPhotos(a, d, s)
    override suspend fun forgetUploadedFormPhoto(localId: String) {
        db.withTransaction {
            val photo=dao.photo(a,d,s,localId)?:return@withTransaction
            check(photo.photoType in WorkforceForms.PHOTO_TYPES && photo.state=="uploaded" && dao.outbox(a,d,s,photo.checkInRequestId)?.state=="done" && dao.ack(a,d,s,photo.checkInRequestId)!=null)
            dao.deleteUploadedFormPhoto(a,d,s,localId)
        }
    }
    override suspend fun markPhotoUploaded(localId: String, evidenceId: String, at: Long) {
        require(evidenceId.isNotBlank())
        db.withTransaction {
            val row = dao.photo(a, d, s, localId) ?: error("Unknown photo")
            // A replayed success for an already-uploaded photo must name the same server row.
            if (row.state == "uploaded") check(row.evidenceId == evidenceId) { "Conflicting evidence" }
            else check(dao.markPhotoUploaded(a, d, s, localId, evidenceId, at) == 1)
        }
    }
    override suspend fun countPhotoAttempt(localId: String): Int = db.withTransaction {
        check(dao.countPhotoAttempt(a, d, s, localId) == 1)
        dao.photo(a, d, s, localId)!!.attempts
    }
    override suspend fun reviewPhoto(localId: String, code: String) {
        require(code.isNotBlank())
        db.withTransaction { check(dao.reviewPhoto(a, d, s, localId, code) == 1) }
    }
    override suspend fun customers(): List<SnapshotItem> = read("customer")
    override suspend fun plannedVisits(): List<SnapshotItem> = read("visit")
    override suspend fun tasks(): List<SnapshotItem> = read("task")
    override suspend fun route(): String? = metadata().takeIf { it.activeGeneration != null }?.routeJson
    override suspend fun censusCacheGrant(expected: StoreScope, now: Long): String? =
        if(expected != identity) null else metadata().let {
            it.activeGeneration?.takeIf { _ -> !it.held && it.cacheExpiresAt != null }
        }
    override suspend fun isLeaseValid(now: Long): Boolean = metadata().let {
        !it.held && it.leaseExpiresAt != null && it.activeGeneration != null
    }

    override suspend fun workforceSnapshotCurrent(): Boolean {
        val m=metadata()
        return !m.held && m.activeGeneration!=null && m.cacheExpiresAt!=null &&
            m.employeeJson?.let { JSONObject(it).optBoolean("workforceNegotiated",false) }==true
    }
    override suspend fun workforcePolicy(): WorkforcePolicy? {
        val meta=metadata()
        if(meta.held || meta.activeGeneration==null || meta.cacheExpiresAt==null)return null
        return meta.employeeJson?.let { JSONObject(it).optJSONObject("workforce") }?.let(WorkforcePolicy::decode)
    }
    override suspend fun enqueueWorkforce(intent: IntentRow, photo: EvidencePhotoRow?, now: Long, isCurrent: () -> Boolean) {
        require(intent.account==a && intent.deviceId==d && intent.scope==s && WorkforceForms.isForm(intent.kind))
        db.withTransaction {
            check(isCurrent()) { "Sign in again before saving." }
            val policy=workforcePolicy()?:error("Refresh today's field forms.")
            check(policy.valid(now)) { "Field form window expired." }
            val payload=WorkforceForms.payload(intent)
            require(payload.getString("policyId")==policy.id && payload.getInt("policyVersion")==policy.version && payload.getString("policyHash")==policy.hash)
            val rows=history().map { it.first to it.second.state }
            val view=WorkforceForms.view(policy,rows,now)
            require(if(intent.kind=="workforce.prospect")policy.canProspect else if(intent.kind=="workforce.clockIn")view.canClockIn(now) else view.canClockOut(now)) { "Attendance state changed; refresh before saving." }
            if(intent.kind=="workforce.clockOut")require(payload.getString("clockInRequestId")==view.clockInRequestId)
            else require(photo!=null && photo.localId==intent.requestId && photo.account==a && photo.deviceId==d && photo.scope==s && photo.photoType==WorkforceForms.photoType(intent.kind) && photo.sha256==payload.getJSONObject("photo").getString("checksum"))
            check(pending().count { WorkforceForms.isForm(it.first.kind) }<100) { "Sync the saved forms before adding more." }
            val ordered=maxOf(intent.createdAt,(dao.latestCreatedAt(a,d,s)?:Long.MIN_VALUE)+1)
            dao.insertIntent(intent.copy(createdAt=ordered))
            if(photo!=null)dao.insertPhoto(photo)
            dao.insertOutbox(OutboxRow(a,d,s,intent.requestId,ordered))
            check(isCurrent()) { "Authorization changed while saving." }
        }
    }
    /** F-407/F-223/F-613: bounded domain forms use the existing atomic intent/outbox transaction. */
    suspend fun enqueueDomain(intent:IntentRow,now:Long,isCurrent:()->Boolean){
        require(intent.account==a&&intent.deviceId==d&&intent.scope==s&&com.sunpride.field.sync.DomainOutbox.isDomain(intent.kind))
        require(intent.serializedOperation.length in 1..100000)
        db.withTransaction{
            // Stock requests have no offline time limit. Keep the verified account/device/scope
            // and revocation checks, without extending any other form's recording window.
            val recordingAllowed=if(intent.kind=="truckweek.request") metadata().let {
                !it.held && it.activeGeneration!=null && it.employeeJson!=null
            } else isLeaseValid(now)
            check(isCurrent()&&recordingAllowed){"Refresh the current account before recording."}
            check(pending().count{com.sunpride.field.sync.DomainOutbox.isDomain(it.first.kind)}<100){"Sync saved forms first."}
            val ordered=maxOf(intent.createdAt,(dao.latestCreatedAt(a,d,s)?:Long.MIN_VALUE)+1)
            dao.insertIntent(intent.copy(createdAt=ordered));dao.insertOutbox(OutboxRow(a,d,s,intent.requestId,ordered))
            check(isCurrent()){"Authorization changed while recording."}
        }
    }
    override suspend fun enqueue(intent: IntentRow, now: Long) = enqueueWithCheckpoint(intent, now) {}

    /** SP-0244: keep the phone book and its office-sharing outbox rows in one transaction.
     * SP-0350: a refresh hold must not reject unfinished typing. These rows stay in this
     * account/device/scope; the hold still prevents sending and customer submission.
     */
    suspend fun saveCustomerDraftBook(json: String?, now: Long, retainWhileHeld: Boolean = false, isCurrent: () -> Boolean = { true }) {
        db.withTransaction {
            check(isCurrent()) { "Session changed" }
            if (retainWhileHeld && isHeld()) {
                checkpointForm("local.customerdraft", "draft", json, now, isCurrent)
                return@withTransaction // retain only: no sharing, submission or permission changes
            }
            check(!isHeld()) { "Session changed" }
            val previous = localCache("local.customerdraft", "draft")?.takeUnless { it.tombstone }?.json
            val at = maxOf(now, (dao.latestCreatedAt(a, d, s) ?: Long.MIN_VALUE) + 1)
            val known = history().filter { it.first.kind == com.sunpride.field.census.CustomerDraftSharing.KIND }
                .map { it.first.clientVisitId }.toSet()
            val changes = com.sunpride.field.census.CustomerDraftSharing.changes(StoreScope(a, d, s), previous, json, at, known)
            changes.forEachIndexed { index, intent ->
                dao.insertIntent(intent.copy(createdAt = at + index))
                dao.insertOutbox(OutboxRow(a, d, s, intent.requestId, at + index))
            }
            if (json == null) blockLocalCache("local.customerdraft", "draft", "discarded", at)
            else putLocalCache("local.customerdraft", "draft", json, at, "draft")
            check(localCache("local.customerdraft", "draft")?.takeUnless { it.tombstone }?.json == json)
            check(isCurrent()) { "Session changed" }
        }
    }

    /** Save, draft removal, sharing and the resumable GPS attempt commit together, even if the screen closes. */
    suspend fun enqueueCustomerCapture(intent: IntentRow, remainingDrafts: String?, now: Long): List<com.sunpride.field.census.StoreLocationAttempts.Report> =
        db.withTransaction {
            enqueue(intent, now)
            val reports = com.sunpride.field.census.StoreLocationTag.forCapture(intent, now)?.let { session ->
                com.sunpride.field.census.StoreLocationAttempts.replace(this@RoomFieldStore, session, now).reports
            }.orEmpty()
            val config = localCache("local.census", "config")?.takeUnless { it.tombstone }?.json?.let { JSONObject(it).optJSONObject("config") }
            val customerCatalog = com.sunpride.field.census.LocalCustomers.catalog(config, catalog())
            putLocalCache(com.sunpride.field.census.LocalCustomers.CATALOG, intent.requestId, customerCatalog, now, "")
            saveCustomerDraftBook(remainingDrafts, now)
            reports
        }

    /** Test seam: throwing after the intent insertion proves Room rolls back both rows. */
    internal suspend fun enqueueWithCheckpoint(intent: IntentRow, now: Long, checkpoint: () -> Unit) {
        require(intent.account == a && intent.deviceId == d && intent.scope == s)
        require(intent.requestId.isNotBlank() && intent.clientVisitId.isNotBlank() &&
            intent.kind in setOf("visit.checkIn", "visit.activity", "visit.checkOut", VisitCollection.KIND, com.sunpride.field.census.CensusRules.KIND, com.sunpride.field.census.StoreLocationTag.KIND, "availability.record", "availability.proposal", RetailCaptureQueue.KIND, MockAttempts.KIND) &&
            intent.serializedOperation.isNotBlank())
        db.withTransaction {
            if (!isLeaseValid(now)) throw RecordingClosed(metadata().held)
            MockAttempts.validate(intent)
            val prepared = ConfiguredFieldCalls.prepare(this@RoomFieldStore,intent)
            val payload = JSONObject(prepared.serializedOperation).optJSONObject("payload")
            if (intent.kind == "visit.checkIn") {
                val day = payload?.getString("serviceDate") ?: error("Missing service date")
                VisitCallRules.requireStart(payload.optString("plannedVisitId").takeUnless { it.isBlank() || it == "null" },
                    payload.getString("outletId"), day, todaysVisits(day), history().map { it.first to it.second.state },
                    if (payload.has("callFlowSnapshot")) payload.optString("sequenceReason") else null)
            } else if (intent.kind == "visit.checkOut") {
                VisitCallRules.requireEnd(intent.clientVisitId, payload ?: error("Missing outcome"),
                    history().map { it.first to it.second.state })
            }
            if (intent.kind == com.sunpride.field.census.CensusRules.KIND)
                com.sunpride.field.census.CensusRules.validate(payload ?: error("Missing census capture"))
            VisitCollection.requireOpen(this@RoomFieldStore, intent)
            if (intent.kind == "visit.checkIn") com.sunpride.field.census.LocalCustomers.requestId(payload!!.getString("outletId"))?.let { id ->
                val parent = dao.intent(a, d, s, id) ?: error("Save the customer first")
                require(com.sunpride.field.census.LocalCustomers.payload(parent) != null && !OutboxState.refused(dao.outbox(a,d,s,id)?.state))
            }
            VisitCompletion.requireOpenForActivity(intent, history().map { it.first to it.second.state })
            RetailQueueRules.validate(this@RoomFieldStore, intent)
            CallSheetQueueRules.validate(this@RoomFieldStore, intent)
            ActivityQueueRules.validate(this@RoomFieldStore, intent)
            RetailCaptureQueue.validate(this@RoomFieldStore, intent)
            com.sunpride.field.orders.OrderQueueRules.validate(this@RoomFieldStore, intent)
            val orderedAt = maxOf(intent.createdAt, (dao.latestCreatedAt(a, d, s) ?: Long.MIN_VALUE) + 1)
            dao.insertIntent(prepared.copy(createdAt = orderedAt))
            checkpoint()
            dao.insertOutbox(OutboxRow(a, d, s, intent.requestId, orderedAt))
        }
    }

    /** F-212/F-213: checklist, proposal decisions and order draft commit together. */
    suspend fun <T> retailTransaction(block: suspend () -> T): T = db.withTransaction { block() }

    override suspend fun pending(): List<Pair<IntentRow, OutboxRow>> = dao.pending(a, d, s)
        .map { row -> (dao.intent(a, d, s, row.requestId) ?: error("Orphaned outbox")) to row }

    override suspend fun recordAck(requestId: String, entityId: String, eventIdsJson: String, serverTime: Long) {
        db.withTransaction {
            val row = dao.outbox(a, d, s, requestId) ?: error("Unknown request")
            check(row.state in setOf("pending", "sending", "done"))
            val prior = dao.ack(a, d, s, requestId)
            val ack = AckRow(a, d, s, requestId, entityId, eventIdsJson, serverTime)
            if (prior == null) dao.insertAck(ack) else check(prior == ack) { "Conflicting ack" }
            check(row.state == "done" || dao.markDone(a, d, s, requestId) == 1)
        }
    }
    override suspend fun recordRejection(requestId: String, code: String, kept: Boolean) {
        require(code.isNotBlank())
        db.withTransaction { check((if (kept) dao.keepForOffice(a, d, s, requestId, code) else dao.reject(a, d, s, requestId, code)) == 1) }
    }
    suspend fun recordSavedReview(requestId: String, code: String) {
        require(code in setOf("office_review_pending", "office_review_approved", "office_review_rejected"))
        db.withTransaction { check(dao.savedReview(a, d, s, requestId, code) == 1) }
    }
    /** Phone-owned recovery state is not cached authority. Unlike summaries it must
     * survive a held/purged partition, without releasing that hold or restoring data. */
    suspend fun putSavedWorkState(entity: String, key: String, json: String, at: Long, keepPrefix: String) {
        require(entity in setOf("local.savedWorkWire", "local.savedPhotoWire", "local.savedPhotoDecision") && keepPrefix.isEmpty())
        require(key.isNotBlank() && json.isNotBlank() && at > 0)
        db.withTransaction {
            val prior=dao.delta(a,d,s,entity,key)
            if(entity=="local.savedPhotoDecision") {
                require(json in setOf("office_review_pending","office_review_approved","office_review_rejected"))
                if(prior!=null && prior.json!="office_review_pending")check(prior.json==json) { "Conflicting office decision" }
                check(dao.savedPhotoDecision(a,d,s,key,json)==1) { "Saved photo is missing" }
            } else check(prior==null || prior.json==json) { "Saved recovery bytes changed" }
            dao.putDelta(DeltaRow(a,d,s,entity,key,at,json,false))
        }
    }
    override suspend fun dismissReview(requestId: String): Boolean = db.withTransaction {
        if (dao.outbox(a, d, s, requestId)?.state != "review") return@withTransaction false
        val ids = dismissedReviews() + requestId
        dao.putDelta(DeltaRow(a, d, s, DISMISSED_REVIEWS, "all", System.currentTimeMillis(),
            org.json.JSONArray(ids.sorted()).toString(), false))
        true
    }
    override suspend fun dismissedReviews(): Set<String> = dao.delta(a, d, s, DISMISSED_REVIEWS, "all")?.json
        ?.let { runCatching { org.json.JSONArray(it).let { a -> (0 until a.length()).map(a::getString).toSet() } }.getOrNull() }
        ?: emptySet()
    override suspend fun ack(requestId: String): AckRow? = dao.ack(a, d, s, requestId)
    override suspend fun cursor(): String? = metadata().cursor
    override suspend fun setCursor(cursor: String?) {
        db.withTransaction {
            val old = metadata()
            check(cursor == null || !old.held) { "Partition held" }
            dao.putPartition(old.copy(cursor = cursor))
        }
    }
    override suspend fun syncHealth(): String = metadata().syncHealth
    override suspend fun setSyncHealth(value: String) {
        require(value.isNotBlank())
        db.withTransaction {
            val old = metadata()
            check(!old.held || value == "held_for_review") { "Partition held" }
            dao.putPartition(old.copy(syncHealth = value))
        }
    }
    override suspend fun markSyncSuccess(now: Long) {
        db.withTransaction {
            val old = metadata()
            check(!old.held)
            dao.putPartition(old.copy(syncHealth = "synced", lastSuccessfulSync = now))
        }
    }
    override suspend fun markSending(ids: List<String>) {
        db.withTransaction { ids.forEach { check(dao.markSending(a, d, s, it) == 1) } }
    }
    override suspend fun resetSending() {
        db.withTransaction { dao.resetSending(a, d, s) }
    }
    override suspend fun status(offline: Boolean): com.sunpride.field.ui.syncstatus.SyncStatus =
        com.sunpride.field.ui.syncstatus.SyncStatus.fromRoom(dao.partition(a, d, s),
            dao.outstandingForDevice(a, d), offline, history().map { it.first }, dismissedReviews())
            .copy(photosWaiting = dao.waitingPhotos(a, d, s),
                notAccepted = com.sunpride.field.ui.syncstatus.SyncStatus.notAcceptedFrom(history(), dismissedReviews(), System.currentTimeMillis()))
    override suspend fun history(): List<Pair<IntentRow, OutboxRow>> = dao.allOutbox(a, d, s)
        .map { row -> (dao.intent(a, d, s, row.requestId) ?: error("Orphaned outbox")) to row }
    override suspend fun intent(requestId: String): IntentRow? = dao.intent(a, d, s, requestId)
    override suspend fun delta(entity: String, id: String): DeltaRow? = db.withTransaction {
        if (entity !in setOf("product", "inventory")) return@withTransaction dao.delta(a, d, s, entity, id)
        val generation = metadata().activeGeneration ?: return@withTransaction null
        if (entity == "product") dao.product(a, d, s, generation, id)?.let {
            DeltaRow(a, d, s, entity, id, it.revision, it.json, false)
        } else dao.inventory(a, d, s, generation, id)?.let {
            DeltaRow(a, d, s, entity, id, it.revision, it.json, false)
        }
    }
    override suspend fun applyDelta(changes: List<DeltaRow>, nextCursor: String) {
        require(nextCursor.isNotBlank())
        db.withTransaction {
            val old = metadata()
            check(!old.held && old.activeGeneration != null)
            // Keep server changes in a separate revision projection: a pending local visit intent
            // never gets overwritten by an upsert or tombstone. UI can overlay it explicitly.
            for (change in changes) {
                require(change.account == a && change.deviceId == d && change.scope == s &&
                    change.entity in setOf("visit", "activity", "product", "inventory") && change.revision > 0)
                val generation = old.activeGeneration
                when (change.entity) {
                    "product" -> {
                        val p = ReferenceDataCodec.productChange(change)
                        val prior = dao.product(a, d, s, generation, p.id)
                        if (prior == null || p.revision >= prior.revision) {
                            dao.putProduct(CatalogProductRow(a, d, s, generation, p.id, p.code, p.revision,
                                ReferenceDataCodec.encode(p).toString()))
                            dao.refreshCallSheetProduct(a, d, s, p.id, p.code, p.name, p.uom,
                                p.barcodes.firstOrNull()?.barcode)
                        }
                    }
                    "inventory" -> {
                        val i = ReferenceDataCodec.inventoryChange(change)
                        val prior = dao.inventory(a, d, s, generation, i.id)
                        if (prior == null || i.revision >= prior.revision)
                            dao.putAvailability(InventoryAvailabilityRow(a, d, s, generation, i.id,
                                i.productId, i.locationCode, i.revision, ReferenceDataCodec.encode(i).toString()))
                    }
                    else -> {
                        val prior = dao.delta(a, d, s, change.entity, change.entityId)
                        if (prior == null || change.revision > prior.revision) dao.putDelta(change)
                    }
                }
            }
            dao.putPartition(old.copy(cursor = nextCursor))
        }
    }
    override suspend fun orderDrafts(): List<com.sunpride.field.orders.OrderDraft> =
        dao.orderDrafts(a, d, s).map { com.sunpride.field.orders.OrderDraftCodec.decode(it.json) }
    override suspend fun saveOrderDraft(draft: com.sunpride.field.orders.OrderDraft, now: Long) {
        require(draft.updatedAt == now) { "Draft time must be the save time" }
        db.withTransaction {
            val meta = metadata()
            if (meta.held) throw com.sunpride.field.orders.OrderDraftFailure(com.sunpride.field.orders.OrderDraftFailure.Code.HELD)
            check(meta.activeGeneration != null) { "No cached snapshot" }

            val existing = dao.orderDraft(a, d, s, draft.draftId)?.let { com.sunpride.field.orders.OrderDraftCodec.decode(it.json) }
            com.sunpride.field.orders.OrderDraftRules.validate(this@RoomFieldStore, draft, existing)
            dao.putOrderDraft(OrderDraftRow(a, d, s, draft.draftId, draft.clientVisitId, draft.outletId, draft.serviceDate,
                com.sunpride.field.orders.OrderDraftCodec.encode(draft), draft.createdAt, draft.updatedAt))
        }
    }
    override suspend fun discardOrderDraft(draftId: String) {
        db.withTransaction {
            if (metadata().held) throw com.sunpride.field.orders.OrderDraftFailure(com.sunpride.field.orders.OrderDraftFailure.Code.HELD)
            val existing = dao.orderDraft(a, d, s, draftId) ?: error("Unknown draft")
            if (com.sunpride.field.orders.OrderDraftCodec.decode(existing.json).submittedRequestId != null)
                throw com.sunpride.field.orders.OrderDraftFailure(com.sunpride.field.orders.OrderDraftFailure.Code.SUBMITTED)
            check(dao.deleteOrderDraft(a, d, s, draftId) == 1) { "Unknown draft" }
        }
    }
    override suspend fun submitOrderDraft(draftId: String, intent: IntentRow, now: Long) {
        db.withTransaction {
            if (metadata().held) throw com.sunpride.field.orders.OrderDraftFailure(com.sunpride.field.orders.OrderDraftFailure.Code.HELD)

            val existing = dao.orderDraft(a, d, s, draftId)?.let { com.sunpride.field.orders.OrderDraftCodec.decode(it.json) }
                ?: error("Unknown draft")
            if (existing.submittedRequestId != null)
                throw com.sunpride.field.orders.OrderDraftFailure(com.sunpride.field.orders.OrderDraftFailure.Code.SUBMITTED)
            com.sunpride.field.orders.OrderQueueRules.requireIntentFor(draftId, intent)
            // Order rules first, so an ended call reads as an order refusal (CALL_ENDED), not a generic visit one.
            com.sunpride.field.orders.OrderQueueRules.validate(this@RoomFieldStore, intent)
            enqueue(intent, now) // OrderQueueRules re-checks the request against this unsent draft.
            val sent = existing.copy(submittedRequestId = intent.requestId, submittedAt = now)
            dao.putOrderDraft(OrderDraftRow(a, d, s, sent.draftId, sent.clientVisitId, sent.outletId, sent.serviceDate,
                com.sunpride.field.orders.OrderDraftCodec.encode(sent), sent.createdAt, sent.updatedAt))
        }
    }
    override suspend fun employeeRole(): String? = metadata().takeIf { it.activeGeneration != null }?.employeeJson
        ?.let { runCatching { JSONObject(it).optString("role") }.getOrNull() }?.takeIf { it.isNotBlank() }
    override suspend fun employeeName(): String? = metadata().takeIf { it.activeGeneration != null }?.employeeJson
        ?.let { runCatching { JSONObject(it).optString("name") }.getOrNull() }?.takeIf { it.isNotBlank() }
    override suspend fun employeeId(): String? = metadata().takeIf { it.activeGeneration != null }?.employeeJson
        ?.let { runCatching { JSONObject(it).optString("id") }.getOrNull() }?.takeIf { it.isNotBlank() }
    suspend fun masterScopeId(): String = JSONObject(checkNotNull(metadata().employeeJson)).getString("orgUnitId")
    suspend fun masterReadUntil(): Long = if (isLeaseValid(System.currentTimeMillis())) Long.MAX_VALUE else 0L
    override suspend fun checkpointForm(entity: String, key: String, json: String?, at: Long, isCurrent: () -> Boolean) {
        val row = FormCheckpoint.row(StoreScope(a, d, s), entity, key, json, at)
        db.withTransaction {
            check(isCurrent() && metadata().activeGeneration != null) { "Session changed" }
            // Do not use the summary cache writer: it deliberately refuses held partitions.
            // Only this row changes; other drafts, immutable commands, keys and holds stay intact.
            dao.putDelta(row)
            check(isCurrent()) { "Session changed" }
        }
    }
    override suspend fun localCache(entity: String, key: String): DeltaRow? {
        require(entity.startsWith("local."))
        return dao.delta(a, d, s, entity, key)
    }
    override suspend fun putLocalCache(entity: String, key: String, json: String, at: Long, keepPrefix: String) {
        require(entity.startsWith("local.") && key.startsWith(keepPrefix) && json.isNotBlank() && at > 0)
        db.withTransaction {
            val old = metadata()
            // A held or never-bootstrapped partition keeps no new summaries.
            if (old.held || old.activeGeneration == null) return@withTransaction
            dao.deleteLocalDeltas(a, d, s, entity, keepPrefix)
            dao.putDelta(DeltaRow(a, d, s, entity, key, at, json, false))
        }
    }
    override suspend fun blockLocalCache(entity: String, key: String, reason: String, at: Long) {
        require(entity.startsWith("local.") && reason.isNotBlank() && at > 0)
        db.withTransaction {
            dao.deleteDelta(a, d, s, entity, key)
            val old = metadata()
            if (old.held || old.activeGeneration == null) return@withTransaction
            dao.putDelta(DeltaRow(a, d, s, entity, key, at, reason, true))
        }
    }
    override suspend fun addPing(clientPingId: String, recordedAt: Long, json: String, now: Long): Boolean =
        db.withTransaction {
            val meta = metadata()
            if (meta.held || meta.activeGeneration == null) return@withTransaction false
            require(recordedAt >= 0)
            dao.insertPing(LocationPingRow(a, d, s, clientPingId, recordedAt, json))
            true
        }
    override suspend fun pendingPings(limit: Int): List<LocationPingRow> = dao.pendingPings(a, d, s, limit)
    override suspend fun pendingPingCount(): Int = dao.pendingPingCount(a, d, s)
    override suspend fun removePings(ids: List<String>) {
        db.withTransaction { ids.forEach { dao.deletePing(a, d, s, it) } }
    }
    override suspend fun isHeld(): Boolean = metadata().held
    override suspend fun holdForReview() {
        db.withTransaction {
            dao.putPartition(metadata().copy(held = true, cursor = null, syncHealth = "held_for_review"))
            // Pending rows remain durable. Reauthorization must explicitly reconcile before retry.
        }
    }
    override suspend fun purgeCacheForReview() {
        dao.putPartition(metadata()) // ensure the partition row exists so the hold is recorded
        EncryptedFieldDatabase.purge(db, identity)
    }
}
