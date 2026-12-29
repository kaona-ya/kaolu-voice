package fr.lucasmoreau.kaonaspeech

/**
 * Which field of a window receives a dictation.
 *
 * Pure Kotlin: the JVM tests run it on a small tree of their own.
 */
class KaonaFocusedField<T : Any>(
    private val children: (T) -> Sequence<T>,
    private val isEditable: (T) -> Boolean,
    private val isFocused: (T) -> Boolean,
    private val isPassword: (T) -> Boolean
) {

    /**
     * [focus]: what Android gives as focused in the window of [root]. It can be a whole page: the field that
     * says it is focused is then looked for. When none says so, a password field of that page comes first:
     * nothing tells that it is not the one.
     */
    fun find(root: T, focus: T?): T? {
        if (focus != null && isEditable(focus) && isFocused(focus)) return focus
        editables(root).firstOrNull(isFocused)?.let { return it }
        if (focus == null) return null
        if (isEditable(focus)) return focus
        val candidates = editables(focus).toList()
        return candidates.firstOrNull(isPassword) ?: candidates.firstOrNull()
    }

    private fun editables(node: T): Sequence<T> = sequence {
        if (isEditable(node)) yield(node)
        for (child in children(node)) yieldAll(editables(child))
    }
}
