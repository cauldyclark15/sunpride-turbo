package com.sunpride.field.sell.ui

import com.sunpride.field.sell.pos.ReturnDisposition
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ReturnCopyTest {
    @Test fun goodsChoicesAreShortWithoutChangingTheirSavedMeaning() {
        assertEquals("Sell again", returnGoodsLabel(ReturnDisposition.RESELLABLE))
        assertEquals("Take back", returnGoodsLabel(ReturnDisposition.BAD_STOCK))
        assertEquals("Throw away", returnGoodsLabel(ReturnDisposition.DISPOSED_AT_OUTLET))
        ReturnDisposition.entries.forEach {
            assertTrue(returnGoodsLabel(it).split(" ").size <= 3)
            assertEquals(it, ReturnDisposition.of(it.wire))
        }
    }
}
