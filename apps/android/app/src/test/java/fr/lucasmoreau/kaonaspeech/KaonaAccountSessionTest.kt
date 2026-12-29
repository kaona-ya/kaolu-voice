package fr.lucasmoreau.kaonaspeech

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KaonaAccountSessionTest {

    private fun signOut(token: String, mayReachServer: Boolean, close: (String) -> Unit = {}): List<String> {
        val done = mutableListOf<String>()
        try {
            KaonaAccountSession.signOut(token, mayReachServer, { done += "close $it"; close(it) }) { done += "forget" }
        } catch (_: IllegalStateException) {
        }
        return done
    }

    @Test
    fun theServerClosesTheSessionBeforeThePhoneForgetsIt() {
        assertEquals(listOf("close token-a", "forget"), signOut("token-a", mayReachServer = true))
    }

    @Test
    fun thePhoneForgetsTheSessionWhenTheServerCannotBeAsked() {
        assertEquals(listOf("forget"), signOut("token-a", mayReachServer = false))
        assertEquals(listOf("forget"), signOut("", mayReachServer = true))
        assertEquals(listOf("close token-a", "forget"), signOut("token-a", mayReachServer = true) { error("no network") })
    }

    @Test
    fun onlyARefusalOfTheSessionOfThisPhoneEndsIt() {
        assertTrue(KaonaAccountSession.hasEnded(401, "token-a", "token-a"))
        for (status in listOf(0, 200, 403, 404, 429, 500, 503)) {
            assertFalse("$status", KaonaAccountSession.hasEnded(status, "token-a", "token-a"))
        }
        assertFalse("signed in again meanwhile", KaonaAccountSession.hasEnded(401, "token-a", "token-b"))
        assertFalse("signed out meanwhile", KaonaAccountSession.hasEnded(401, "token-a", ""))
        assertFalse(KaonaAccountSession.hasEnded(401, "", ""))
    }

    @Test
    fun theScreenSignsOutThroughTheServer() {
        val sources = File("src/main/java/fr/lucasmoreau/kaonaspeech")
        val screen = File(sources, "MainActivity.kt").readText()
        assertTrue("KaonaIdClient.signOut(this)" in screen)
        assertFalse("clearKaonaIdSession" in screen)
        assertTrue("\$BASE_URL/v1/auth/logout" in File(sources, "KaonaIdClient.kt").readText())
    }
}
