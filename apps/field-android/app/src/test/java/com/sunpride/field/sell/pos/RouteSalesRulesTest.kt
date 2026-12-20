package com.sunpride.field.sell.pos

import com.sunpride.field.sell.data.*
import com.sunpride.field.sell.storage.SavedSale
import org.junit.Assert.*
import org.junit.Test

class RouteSalesRulesTest {
    @Test fun collectionDoesNotNeedAnOfficialReceiptToStaySeparateFromSales() {
        val receipt=SaleReceipt("collection","SAMPLE-1","Sample store",emptyList(),"PHP",100,100,0,1)
        assertTrue(SavedSale(receipt,emptyList(),collection=true).isCollection)
        assertFalse(SavedSale(receipt,emptyList()).isCollection)
    }
    @Test fun savedOfficeCreditDoesNotWaitForAnExternalAccount() {
        val buyer=Customer("store","SAMPLE","Sample store",null,null,"route",credit=CustomerCredit(30,500))
        val context=CheckoutContext(true,listOf(buyer),emptyList(),emptyList(),emptyList(),VanPolicy(routeStoreJson="{}",fiscalJson="{\"creditSnapshots\":{}}"),100,"2026-12-20")
        assertEquals(500L,CreditExposure.credit(buyer,context)?.availableMinor)
        assertNull(CreditExposure.credit(buyer,context.copy(policy=context.policy!!.copy(routeStoreJson=null))))
    }
    private fun request()=ReturnRequest("sample-return","store",null,listOf(ReturnLineInput("sample-product","EA",1,"wrong_item",ReturnDisposition.RESELLABLE,"SAMPLE-BATCH")),
        acknowledgementJson="{\"name\":\"Sample buyer\",\"accepted\":true,\"strokes\":[[[100,100],[200,500]]]}" )
    @Test fun routeReturnKeepsBatchAndStoreSignatureButPhotoIsOptional() {
        ReturnEvidence.validate(request(),photoRequired=false)
        assertThrows(IllegalStateException::class.java) {ReturnEvidence.validate(request(),photoRequired=true)}
        assertThrows(IllegalStateException::class.java) {ReturnEvidence.validate(request().copy(acknowledgementJson=null),photoRequired=false)}
        assertThrows(IllegalArgumentException::class.java) {ReturnEvidence.validate(request().copy(lines=request().lines.map {it.copy(lotNumber=null)}),photoRequired=false)}
    }
}
