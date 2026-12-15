package com.sunpride.field.census

import androidx.lifecycle.ViewModel

/** SP-0350: retain the newest form across Activity recreation, including before the disk
 * checkpoint finishes. Refresh epochs do not change ownership; account/device/scope changes do. */
class CustomerDraftSession : ViewModel() {
    private var owner: String? = null
    private val drafts = CustomerDraftHolder()

    fun forOwner(current: String?): CustomerDraftHolder {
        if (owner != current) {
            drafts.reset()
            owner = current
        }
        return drafts
    }
}
