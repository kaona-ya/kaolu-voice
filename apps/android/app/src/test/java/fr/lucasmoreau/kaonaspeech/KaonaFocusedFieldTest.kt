package fr.lucasmoreau.kaonaspeech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class KaonaFocusedFieldTest {

    private class Node(
        val name: String,
        val editable: Boolean = false,
        val focused: Boolean = false,
        val password: Boolean = false,
        vararg val children: Node
    )

    private val field = KaonaFocusedField<Node>({ it.children.asSequence() }, { it.editable }, { it.focused }, { it.password })
    private fun message(focused: Boolean = false) = Node("message", editable = true, focused = focused)
    private fun password(focused: Boolean = false) = Node("password", editable = true, focused = focused, password = true)

    @Test
    fun theFocusedFieldReceivesTheDictation() {
        val message = message(focused = true)
        assertEquals("message", field.find(Node("page", children = arrayOf(password(), message)), message)?.name)
        assertEquals("message", field.find(Node("page", children = arrayOf(password(), message)), null)?.name)
    }

    @Test
    fun aWholePageGivenAsFocusedIsNotItsFirstField() {
        val page = Node("page", children = arrayOf(message(), Node("form", children = arrayOf(password(focused = true)))))
        assertEquals("password", field.find(page, page)?.name)
    }

    @Test
    fun aFieldThatLostTheFocusGivesWayToTheFocusedOne() {
        val before = message()
        assertEquals("password", field.find(Node("page", children = arrayOf(before, password(focused = true))), before)?.name)
        assertEquals("message", field.find(Node("page", children = arrayOf(before)), before)?.name)
    }

    @Test
    fun whenNoFieldSaysItIsFocusedAPasswordFieldComesFirst() {
        val login = Node("page", children = arrayOf(message(), password()))
        assertEquals("password", field.find(login, login)?.name)
        val chat = Node("page", children = arrayOf(message(), Node("other", editable = true)))
        assertEquals("message", field.find(chat, chat)?.name)
        assertNull("nothing is focused", field.find(login, null))
    }
}
