package com.sunpride.field.auth

import com.sunpride.field.AppEnvironment
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HttpStartupTest {
    @Test fun restoringALocalSessionDoesNotConstructHttpOrCatalogueClients() {
        val environment = AppEnvironment("http://127.0.0.1:5000")
        val vault = InMemorySessionVault().apply { saveSession("sps_startup-test-only") }
        val auth = AuthClient(environment, vault)
        val functions = ServerFunctions(environment, auth)
        assertTrue(auth.isSignedIn)
        for (client in listOf(auth, functions.api)) {
            val field = client.javaClass.getDeclaredField("http").apply { isAccessible = true }
            assertNull("Default HTTP initialization belongs to the first request", field.get(client))
        }
        val images = functions.api.javaClass.getDeclaredField("catalogueImages\$delegate").apply { isAccessible = true }
        assertFalse((images.get(functions.api) as Lazy<*>).isInitialized())
    }
}
