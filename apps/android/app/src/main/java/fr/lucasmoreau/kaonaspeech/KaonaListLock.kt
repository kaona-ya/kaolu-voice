package fr.lucasmoreau.kaonaspeech

import java.util.concurrent.locks.ReentrantLock

/**
 * The lists of this phone are read whole and written whole, by the screens, the bubble, the keyboard and
 * the sync at once. [edit] makes the reading and the writing one step, so that nobody writes over what
 * somebody else has just added. [tell] runs once, after the outermost step and outside the lock.
 *
 * Pure Kotlin: the JVM tests run it.
 */
class KaonaListLock(private val tell: () -> Unit) {

    private val lock = ReentrantLock()
    private var changed = false

    fun <T> edit(step: () -> T): T {
        var tellNow = false
        lock.lock()
        try {
            return step()
        } finally {
            if (lock.holdCount == 1) {
                tellNow = changed
                changed = false
            }
            lock.unlock()
            if (tellNow) tell()
        }
    }

    /** To call inside [edit], once something is written. */
    fun changed() {
        changed = true
    }
}
