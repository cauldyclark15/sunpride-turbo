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
    @Test fun routeCancellationDoesNotNeedAnOfficeCodeButOtherModesStillDo() {
        val policy=VanPolicy(routeStoreJson="{}",voidReasons=listOf("wrong_items"))
        assertFalse(VoidRules.needsApproval(policy,200))
        assertEquals("none",VoidRules.authorize(policy,"trip","receipt",200,"wrong_items",null,null).method)
        assertTrue(VoidRules.needsApproval(policy.copy(routeStoreJson=null),200))
        assertThrows(VoidRefused::class.java) {VoidRules.authorize(policy,"trip","receipt",200,"unknown",null,null)}
    }
    @Test fun routeReceiptCopiesHaveNoInventedThreeCopyLimit() {
        val prints=(0..5).map {n->com.sunpride.field.sell.printing.PrintAttempt("print-$n","sale",
            if(n==0)com.sunpride.field.sell.printing.PrintKind.ORIGINAL else com.sunpride.field.sell.printing.PrintKind.REPRINT,
            n,"customer_copy",com.sunpride.field.sell.printing.PrintOutcome.CONFIRMED,n.toLong())}
        assertEquals(com.sunpride.field.sell.printing.PrintDecision.Print(com.sunpride.field.sell.printing.PrintKind.REPRINT,6,"customer_copy"),
            com.sunpride.field.sell.printing.ReprintRules.decide(prints,true,"customer_copy",unlimited=true))
        assertEquals(com.sunpride.field.sell.printing.PrintDecision.Refused(com.sunpride.field.sell.printing.PrintRefusal.LIMIT_REACHED),
            com.sunpride.field.sell.printing.ReprintRules.decide(prints,true,"customer_copy"))
        assertEquals(com.sunpride.field.sell.printing.PrintDecision.Refused(com.sunpride.field.sell.printing.PrintRefusal.ALREADY_PRINTED),
            com.sunpride.field.sell.printing.ReprintRules.decide(prints,false,"customer_copy",unlimited=true))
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
