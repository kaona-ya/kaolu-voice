package fr.lucasmoreau.kaonaspeech

/** How this phone leaves its Kaolu Account. */
object KaonaAccountSession {

    /**
     * True when the account server refused the session [sent] and this phone still has it. A session opened
     * meanwhile is another one: it stays.
     */
    fun hasEnded(status: Int, sent: String, current: String): Boolean =
        status == 401 && sent.isNotBlank() && sent == current

    /** Closes [token] on the server while it is still known here, then forgets it, whatever the server answered. */
    fun signOut(token: String, mayReachServer: Boolean, closeOnServer: (String) -> Unit, forget: () -> Unit) {
        try {
            if (mayReachServer && token.isNotBlank()) closeOnServer(token)
        } finally {
            forget()
        }
    }
}
