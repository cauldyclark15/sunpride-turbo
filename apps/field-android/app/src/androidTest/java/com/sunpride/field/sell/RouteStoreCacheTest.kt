package com.sunpride.field.sell

import androidx.room.Room
import androidx.room.withTransaction
import androidx.test.platform.app.InstrumentationRegistry
import com.sunpride.field.sell.storage.CustomerRow
import com.sunpride.field.sell.storage.OutboxRow
import com.sunpride.field.storage.StoreDatabase
import kotlinx.coroutines.runBlocking
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

/** Real encrypted cache regression; no service, auth or business acceptance is claimed here. */
class RouteStoreCacheTest {
    @Test fun acknowledgedAliasReplacesOnlyItsCustomerAndKeepsPendingWork() = runBlocking {
        val context=InstrumentationRegistry.getInstrumentation().targetContext
        val name="sp380-cache-${UUID.randomUUID()}.db"
        val key=ByteArray(32).also { java.security.SecureRandom().nextBytes(it) }
        System.loadLibrary("sqlcipher")
        fun open()=Room.databaseBuilder(context,StoreDatabase::class.java,name)
            .openHelperFactory(SupportOpenHelperFactory(key.copyOf())).build()
        var db=open()
        val subject="v2|sample-capture"
        val device="sample-device"
        val alias=UUID.randomUUID().toString()
        val local=CustomerRow(subject,device,alias,"","Sample captured",null,null,"unplanned",localOnly=true)
        val other=local.copy(outletId=UUID.randomUUID().toString(),name="Not acknowledged")
        val foreign=local.copy(fullAuthSubject="v2|other-person",name="Other person")
        val frozen="{\"kind\":\"route.store.capture\",\"clientRequestId\":\"capture\",\"payload\":{\"outletId\":\"$alias\"}}"
        try {
            val dao=db.sellRows()
            dao.insertCustomer(local);dao.insertCustomer(other);dao.insertCustomer(foreign)
            dao.insertOutbox(OutboxRow(subject,device,"capture","trip","route.store.capture",frozen,1))
            val downloaded=local.copy(name="Sample confirmed",localOnly=false,priceListId="general",priceListMode="governed")
            repeat(2) {
                db.withTransaction {
                    dao.clearServerCustomers(subject,device)
                    dao.mergeServerCustomer(downloaded)
                }
            }
            db.close();db=open()
            assertEquals(downloaded,db.sellRows().customerRows(subject,device).single { it.outletId==alias })
            assertEquals(other,db.sellRows().customerRows(subject,device).single { it.outletId==other.outletId })
            assertEquals(foreign,db.sellRows().customerRows(foreign.fullAuthSubject,device).single())
            assertEquals(frozen,db.sellRows().outboxRows(subject,device).single().operationJson)
            assertFalse(context.getDatabasePath(name).readBytes().take(16).toByteArray().toString(Charsets.US_ASCII).startsWith("SQLite format 3"))
        } finally { db.close();context.deleteDatabase(name);key.fill(0) }
        Unit
    }
}
