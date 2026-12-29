package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class KaonaListLockTest {

    @Test
    fun nothingAddedAtTheSameMomentIsLost() {
        val lists = KaonaListLock {}
        var stored = emptyList<Int>()
        val go = CountDownLatch(1)
        val writers = (0 until 8).map { w ->
            thread {
                go.await()
                for (i in 0 until 200) {
                    lists.edit {
                        val read = stored
                        if (i % 50 == 0) Thread.sleep(1)
                        stored = read + (w * 1000 + i)
                    }
                }
            }
        }
        go.countDown()
        writers.forEach { it.join(TimeUnit.SECONDS.toMillis(20)) }
        assertEquals(1600, stored.toSet().size)
    }

    @Test
    fun screensAreToldOnceAndOutsideTheLock() {
        var told = 0
        lateinit var lists: KaonaListLock
        lists = KaonaListLock {
            told++
            // Another thread can use the lists while a screen redraws.
            val other = thread { lists.edit {} }
            other.join(5_000L)
            assertTrue(!other.isAlive)
        }
        lists.edit {
            lists.edit { lists.changed() }
            lists.edit { lists.changed() }
            assertEquals(0, told)
        }
        assertEquals(1, told)
        lists.edit { }
        assertEquals(1, told)
    }

    /** Every list of the phone is written through the lock, by a function that holds it from the reading on. */
    @Test
    fun everyListIsWrittenUnderTheLock() {
        val dir = File("src/main/java/fr/lucasmoreau/kaonaspeech")
        val store = File(dir, "KaonaConfigStore.kt").readText()
        for (key in listOf("custom_dict_json", "snippets_json", "voice_notes_json", "dictation_history_json")) {
            assertEquals(key, 0, Regex("putString\\(\"$key\"").findAll(store).count())
            assertEquals(key, 1, Regex("saveList\\(context, \"$key\"").findAll(store).count())
        }
        val writes = Regex("""\b(saveDictionaryMap|saveSnippets|saveNotes|saveHistory)\(""")
        for (part in store.split(Regex("""\n    (?=(?:private |internal )?fun )""")).drop(1)) {
            if (part.startsWith("fun save") || !writes.containsMatchIn(part)) continue
            if (part.startsWith("fun clearHistory")) continue
            assertTrue(part.lineSequence().first(), part.contains("editLists {"))
        }
    }
}
