"""Follows, during one dictation, whether its words go into a password field."""

import threading
import time
from typing import Any, Callable, ClassVar, Dict, Optional

# None: the app has not answered yet.
Ask = Callable[[Dict[str, Any]], Optional[bool]]

QUICK = 0.3
# An "ordinary field" that took longer counts for nothing: the person may have left that field, and the error of
# an app that hangs reads the same.
SLOWEST = 1.0
# A question without an end stops holding its window after this.
GIVEN_UP = 30.0


class _Question:
    """Asked once. Its answer counts even when nobody waits for it any more."""

    def __init__(self, watch: "PasswordFieldWatch"):
        self.watch = watch
        self.asked = time.perf_counter()
        self.answer: Optional[bool] = None
        self.done = threading.Event()


class PasswordFieldWatch:
    """
    One per dictation. The first "yes" is kept until the end, even if the person leaves the field.
    `private`: the words are typed as heard, read by no language model and kept nowhere.
    `open`: the last answer is an ordinary field. Until then nothing leaves the computer.
    """

    # By window, whatever the dictation: an app that hangs has one question waiting, never a queue.
    _running: ClassVar[Dict[Any, _Question]] = {}
    _lock: ClassVar[threading.Lock] = threading.Lock()

    def __init__(self, ask: Ask, on_private: Callable[[], None] = lambda: None):
        self._ask = ask
        self._on_private = on_private  # called once, at the first "yes"
        self._private = threading.Event()
        self._checks = 0
        self._last_check = 0
        self._last: Optional[_Question] = None  # the question of the newest check. None: it could not be asked.
        self._before_correction: Optional[_Question] = None
        self._doubt = False
        self._slow_answer = float("-inf")  # when the app last answered after more than QUICK

    @property
    def private(self) -> bool:
        return self._private.is_set()

    @property
    def open(self) -> bool:
        last = self._last
        return last is not None and last.answer is False and not self._doubt and not self.private

    def _question(self, win_info: Dict[str, Any]) -> _Question:
        """The question this window has not answered yet, or a new one."""
        window = win_info.get("hwnd")
        with self._lock:
            running = self._running.get(window)
            if running and time.perf_counter() - running.asked < GIVEN_UP:
                return running
            question = self._running[window] = _Question(self)

        def _answer() -> None:
            try:
                answer = self._ask(win_info)
            except Exception:
                answer = None
            now = time.perf_counter()
            if answer is False and now - question.asked > SLOWEST:
                answer = None
            with self._lock:
                question.answer = answer
                if answer is not None and now - question.asked > QUICK:
                    self._slow_answer = now
                first = answer is True and not self.private
                if first:
                    self._private.set()
                if self._running.get(window) is question:
                    del self._running[window]
            if first:
                self._on_private()
            question.done.set()

        threading.Thread(target=_answer, daemon=True, name="PasswordFieldLook").start()
        return question

    def _wait(self, win_info: Dict[str, Any], timeout: float, until_known: bool) -> bool:
        deadline = time.perf_counter() + timeout
        while not self.private:
            with self._lock:
                self._checks += 1
                check = self._checks
            question = self._question(win_info)
            answered = question.done.wait(max(0.05, deadline - time.perf_counter()))
            mine = question.watch is self  # the question of an earlier dictation says nothing of this one
            with self._lock:
                if check > self._last_check:
                    self._last_check, self._last = check, question if mine else None
            if not answered or (mine and (question.answer is not None or not until_known)):
                break
            if time.perf_counter() >= deadline:
                break
            if mine:
                time.sleep(0.05)
        return self.private

    def look(self, win_info: Dict[str, Any], timeout: float = QUICK) -> bool:
        """Asks now, for `timeout` seconds at most: an app that hangs never holds the dictation. Returns `private`."""
        return self._wait(win_info, timeout, until_known=False)

    def settle(self, win_info: Dict[str, Any], timeout: float) -> bool:
        """Asks until the app answers, for `timeout` seconds at most. Returns `private`."""
        return self._wait(win_info, timeout, until_known=True)

    def settle_before_correction(self, win_info: Dict[str, Any], timeout: float) -> bool:
        """`settle`. When `open` is still false after it, the words are corrected on this computer only."""
        self.settle(win_info, timeout)
        self._before_correction = self._last
        return self.private

    def settle_before_paste(self, win_info: Dict[str, Any], since: float) -> bool:
        """`settle` once more: the field may have changed during the correction. `open` then says whether the words
        are kept: the question asked before the correction must have its answer too. The app gets 1 s, or 0.3 s when
        it says nothing since the end of the words (`since`, time.perf_counter)."""
        before = self._before_correction
        late = before is not None and not before.done.is_set() and self._slow_answer >= since
        ordinary = before is not None and before.answer is False
        self.settle(win_info, 1.0 if ordinary or late else QUICK)
        self._doubt = before is None or before.answer is not False
        return self.private
