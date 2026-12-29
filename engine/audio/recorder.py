import io
import json
import os
import time
import uuid
import wave
import threading
from collections import deque
from pathlib import Path
from typing import Any, Callable, Deque, Dict, FrozenSet, List, Optional, Tuple

import numpy as np
from scipy.signal import resample_poly
import sounddevice as sd

from .maudio_shield import (
    inspect_windows_mmdevice_rate,
    resolve_best_input_device,
    set_maudio_endpoint_samplerate,
)
from ..storage.db import AUDIO_DIR

TARGET_SAMPLE_RATE = 16000
RECOVERY_DIR = AUDIO_DIR.parent / "recovery"
RECOVERY_DIR.mkdir(parents=True, exist_ok=True)
ACTIVE_WAL_PCM = RECOVERY_DIR / "active_session.f32"
ACTIVE_WAL_META = RECOVERY_DIR / "active_session.json"


class AudioRecorder:
    """
    Low-latency audio recorder with:
      - Dynamic M-Audio AIR 192|4 / 'communications' resolution (never uses volatile hashes)
      - 300 ms Pre-Roll ring buffer so the first syllable is never clipped
      - < 100 ms Anti-Freeze Watchdog that detects 0-byte or all-zero driver stalls and reopens
        the stream transparently mid-dictation
      - Real-time 16-bar spectrum + RMS callback for the Floating Pill waveform
    """

    # What the live preview reads: all the speech since the last accepted segment. A segment is cut after 26 s
    # at the latest, so its first words always stay in the preview, and Whisper hears whole sentences (30 s at most).
    LIVE_PREVIEW_SEC = 28.0
    # Without a graphics card a long reading takes seconds and would hold back the end of the dictation:
    # past this length the preview waits for the next accepted segment.
    LIVE_PREVIEW_CPU_SEC = 12.0

    # Held while the live backup is written or moved aside: an open file cannot be renamed on Windows.
    _wal_lock = threading.Lock()
    # Held while an archive is put in place or refused: a forgotten recording never comes back.
    _archive_lock = threading.Lock()
    _forgotten: FrozenSet[str] = frozenset()
    _backup_paused = False

    # Wait before the microphone is reopened again during a recording: short when it gave sound since the last
    # reopening, doubled each time it gave none. The number of reopenings has no limit, except for a microphone
    # that only sends zeros: its own switch is probably off, and opening it again changes nothing.
    RECOVERY_WAIT_SEC = 1.0
    RECOVERY_WAIT_MAX_SEC = 8.0
    ZERO_REOPENINGS_MAX = 3

    def __init__(
        self,
        preferred_substring: str = "M-Audio AIR 192",
        preroll_ms: int = 300,
        watchdog_timeout_ms: int = 95,
        on_level_callback: Optional[Callable[[float, List[float], bool], None]] = None,
        on_watchdog_event: Optional[Callable[[str, str], None]] = None,
    ):
        self.preferred_substring = preferred_substring
        self.preroll_ms = preroll_ms
        self.watchdog_timeout_sec = max(0.06, watchdog_timeout_ms / 1000.0)
        self.on_level_callback = on_level_callback
        self.on_watchdog_event = on_watchdog_event

        self._lock = threading.RLock()
        self._stream: Optional[sd.InputStream] = None
        self._active_device: Optional[Dict[str, Any]] = None
        self._device_samplerate: int = 48000
        self._device_channels: int = 1

        # Pre-roll buffer of 20ms chunks (~15 chunks for 300ms)
        self._preroll_chunks: Deque[np.ndarray] = deque(maxlen=max(5, int(preroll_ms / 20)))
        self._recorded_chunks: List[np.ndarray] = []
        self._streamed_chunk_idx: int = 0
        self._wal_chunk_idx: int = 0
        self._last_wal_flush_ts: float = 0.0
        self._last_tail_16k: Optional[np.ndarray] = None

        self._is_recording: bool = False
        self._record_start_ts: float = 0.0
        self._last_callback_ts: float = time.perf_counter()
        self._callbacks_since_open: int = 0
        self._last_hotplug_check_ts: float = time.perf_counter()
        self._last_recovery_ts: float = 0.0
        self._next_recovery_ts: float = 0.0
        self._silent_reopenings: int = 0
        self._sound_sec_since_open: float = 0.0
        self._consecutive_zero_sec: float = 0.0
        self._last_rms: float = 0.0
        self._last_peak: float = 0.0
        self._noise_floor_rms: float = 0.00018
        self._agc_peak_env: float = 0.0038
        self._smoothed_bars: List[float] = [0.06] * 16
        self._watchdog_recoveries_current: int = 0
        self._total_watchdog_recoveries: int = 0
        self._reopening: bool = False

        self._stop_watchdog = threading.Event()
        self._watchdog_thread = threading.Thread(
            target=self._watchdog_loop, name="MAudioWatchdog", daemon=True
        )
        self._watchdog_thread.start()

    def start_warm_standby(self) -> Dict[str, Any]:
        """Opens the audio stream in warm standby so Push-to-Talk has 0 ms startup latency and 300 ms pre-roll."""
        self._reopening = True
        try:
            with self._lock:
                self._open_stream(refresh_portaudio=False)
                return self.get_status()
        finally:
            self._reopening = False

    def _try_open_portaudio_stream(self, dev: Dict[str, Any], sr: int, ch: int) -> bool:
        self._close_stream()
        blocksize = max(256, int(sr * 0.02))
        self._callbacks_since_open = 0
        self._sound_sec_since_open = 0.0
        self._last_callback_ts = time.perf_counter()
        self._consecutive_zero_sec = 0.0
        stream = sd.InputStream(
            device=dev["index"],
            samplerate=sr,
            channels=ch,
            dtype="float32",
            blocksize=blocksize,
            latency="low",
            callback=self._audio_callback,
        )
        stream.start()
        self._device_samplerate = sr
        self._device_channels = ch
        self._last_callback_ts = time.perf_counter()
        self._stream = stream
        return True

    def _open_stream(self, refresh_portaudio: bool = False) -> None:
        self._close_stream()
        self._last_callback_ts = time.perf_counter()
        dev = resolve_best_input_device(
            preferred_substring=self.preferred_substring,
            refresh_portaudio=refresh_portaudio,
        )
        self._active_device = dev
        sr = int(dev.get("default_samplerate") or 48000)
        if sr not in (16000, 32000, 44100, 48000, 88200, 96000, 176400, 192000):
            sr = 48000
        self._device_samplerate = sr
        ch = min(2, max(1, int(dev.get("channels") or 1)))
        self._device_channels = ch

        try:
            open_err: Optional[Exception] = None
            try:
                self._try_open_portaudio_stream(dev, sr, ch)
            except Exception as err:
                open_err = err
            # Verify on M-Audio AIR 192|4 that opening succeeded AND callbacks actually flow (> 3 callbacks in 160 ms).
            # If the M-Audio hardware clock (e.g. 48k/192k Hz) disagrees with the Windows Shared Mode mix rate (44100 Hz),
            # Windows throws -9996 / MME error 32 or fires 0-2 callbacks and stalls.
            if dev.get("is_maudio"):
                if open_err is None:
                    for _ in range(8):
                        time.sleep(0.02)
                        if self._callbacks_since_open >= 4:
                            break
                if open_err is not None or self._callbacks_since_open < 4:
                    for candidate_sr in (48000, 192000, 96000, 44100):
                        if set_maudio_endpoint_samplerate(candidate_sr):
                            self._close_stream()
                            dev_synced = resolve_best_input_device(
                                preferred_substring=self.preferred_substring,
                                refresh_portaudio=True,
                            )
                            self._active_device = dev_synced
                            actual_sr = int(dev_synced.get("default_samplerate") or candidate_sr)
                            try:
                                self._try_open_portaudio_stream(dev_synced, actual_sr, ch)
                                open_err = None
                            except Exception as sync_err:
                                open_err = sync_err
                                continue
                            for _ in range(8):
                                time.sleep(0.02)
                                if self._callbacks_since_open >= 4:
                                    break
                            if self._callbacks_since_open >= 4:
                                break
            if open_err is not None:
                raise open_err
        except Exception:
            # Fallback to default input device (using its own default_samplerate) if specific index failed
            self._last_callback_ts = time.perf_counter()
            self._callbacks_since_open = 0
            self._sound_sec_since_open = 0.0
            fb_sr = sr
            try:
                def_idx = sd.default.device[0]
                if def_idx is not None and def_idx >= 0:
                    fb_sr = int(sd.query_devices(def_idx).get("default_samplerate") or sr)
            except Exception:
                pass
            blocksize = max(256, int(fb_sr * 0.02))
            stream = sd.InputStream(
                samplerate=fb_sr,
                channels=1,
                dtype="float32",
                blocksize=blocksize,
                latency="low",
                callback=self._audio_callback,
            )
            stream.start()
            self._device_samplerate = fb_sr
            self._device_channels = 1
            self._last_callback_ts = time.perf_counter()
            self._consecutive_zero_sec = 0.0
            self._stream = stream

    def _close_stream(self) -> None:
        if self._stream is not None:
            try:
                self._stream.abort(ignore_errors=True)
            except Exception:
                pass
            try:
                self._stream.close(ignore_errors=True)
            except Exception:
                pass
            self._stream = None

    def _audio_callback(self, indata: np.ndarray, frames: int, time_info: Any, status: sd.CallbackFlags) -> None:
        now = time.perf_counter()
        self._last_callback_ts = now
        self._callbacks_since_open += 1

        # Mix stereo (Line 1/2 on M-Audio AIR 192|4) down to mono without losing Line 1 or Line 2 signal
        if indata.ndim == 2 and indata.shape[1] > 1:
            # Take whichever channel has signal, or sum both
            mono = np.mean(indata, axis=1, dtype=np.float32) * 1.414
        else:
            mono = indata.reshape(-1).astype(np.float32, copy=True)

        peak = float(np.max(np.abs(mono))) if mono.size > 0 else 0.0
        rms = float(np.sqrt(np.mean(mono * mono))) if mono.size > 0 else 0.0
        self._last_peak = round(peak, 5)

        # Adaptive ambient noise floor tracker (works seamlessly on 24-bit XLR M-Audio AIR 192|4 @ 192kHz and USB mics)
        if rms < self._noise_floor_rms * 1.65:
            self._noise_floor_rms = max(0.00003, min(0.008, 0.95 * self._noise_floor_rms + 0.05 * rms))
        else:
            self._noise_floor_rms = max(0.00003, min(0.008, 0.9992 * self._noise_floor_rms + 0.0008 * rms))

        snr = rms / max(0.00004, self._noise_floor_rms)
        is_voice_active = (snr >= 1.75 and rms >= 0.00018) or (peak >= max(0.00085, self._noise_floor_rms * 3.8))
        if is_voice_active:
            if peak > self._agc_peak_env:
                self._agc_peak_env = min(0.50, 0.40 * self._agc_peak_env + 0.60 * peak)
            else:
                self._agc_peak_env = max(0.0018, self._agc_peak_env * 0.994)
        else:
            self._agc_peak_env = max(0.0022, self._agc_peak_env * 0.997)

        vis_gain = 0.88 / max(0.0018, self._agc_peak_env)
        clean_rms = max(0.0, rms - self._noise_floor_rms * 1.25)
        if is_voice_active:
            norm_rms = min(1.0, max(0.20, clean_rms * vis_gain * 2.25))
        else:
            norm_rms = min(0.09, (rms / max(0.00005, self._noise_floor_rms)) * 0.045)
        self._last_rms = round(norm_rms, 4)
        block_dur = frames / float(self._device_samplerate or 48000)

        # Check for absolute digital zero freeze (M-Audio driver 7.0.0.3504 hard stall)
        if peak < 1e-8:
            self._consecutive_zero_sec += block_dur
        else:
            self._consecutive_zero_sec = 0.0
            self._sound_sec_since_open += block_dur

        if self._is_recording:
            self._recorded_chunks.append(mono)
            # Compute RMS & 16-band spectrum for the Floating Pill animation
            if self.on_level_callback is not None:
                if is_voice_active:
                    mono_vis = np.clip(mono * vis_gain, -1.0, 1.0)
                    raw_bars = self._compute_16_bars(mono_vis, norm_rms, self._device_samplerate or 48000)
                else:
                    ambient_bar = round(max(0.05, min(0.09, norm_rms)), 3)
                    raw_bars = [ambient_bar] * 16

                # Smooth attack (65%) & release (26%) so the 16 spectrum bars glide fluidly with zero flicker!
                smoothed: List[float] = []
                prev_bars = self._smoothed_bars
                for idx in range(16):
                    rv = raw_bars[idx]
                    pv = prev_bars[idx] if idx < len(prev_bars) else 0.06
                    if rv >= pv:
                        sv = 0.65 * rv + 0.35 * pv
                    else:
                        sv = 0.26 * rv + 0.74 * pv
                    smoothed.append(round(max(0.05, min(1.0, sv)), 3))
                self._smoothed_bars = smoothed
                try:
                    self.on_level_callback(norm_rms, smoothed, False)
                except Exception:
                    pass
        else:
            self._preroll_chunks.append(mono)

    @staticmethod
    def _compute_16_bars(mono_vis: np.ndarray, norm_rms: float, samplerate: int = 48000) -> List[float]:
        if mono_vis.size < 64 or norm_rms < 0.015:
            return [0.05] * 16

        # 1. Compute 16 time-domain sub-envelopes across the AGC-normalized chunk so both left & right sides react strongly
        time_slices = np.array_split(np.abs(mono_vis), 16)
        time_env = np.array([float(np.max(s)) * 1.45 + float(np.mean(s)) * 2.4 for s in time_slices], dtype=np.float32)

        # 2. Compute vocal-range FFT (90 Hz - 2600 Hz) independent of sample rate (48kHz or 192kHz)
        windowed = mono_vis * np.hanning(mono_vis.size)
        spec = np.abs(np.fft.rfft(windowed)) / max(1.0, float(mono_vis.size) * 0.0085)
        bin_hz = max(10.0, float(samplerate or 48000) / float(mono_vis.size))
        start_bin = max(1, int(90.0 / bin_hz))
        end_bin = min(len(spec), max(start_bin + 16, int(2600.0 / bin_hz)))
        vocal_bins = spec[start_bin:end_bin]
        if vocal_bins.size >= 8:
            half_splits = np.array_split(vocal_bins, 8)
            half_bands = []
            for idx, s in enumerate(half_splits):
                tilt_boost = 1.45 + (idx * 0.52)
                band_val = float(np.mean(s)) * tilt_boost
                half_bands.append(band_val)
            # Mirror the 8 vocal formant bands symmetrically across the 16 bars (left <-> center <-> right)
            sym_spec = np.array(half_bands[::-1] + half_bands, dtype=np.float32)
        else:
            sym_spec = np.full(16, norm_rms, dtype=np.float32)

        # 3. Blend symmetric vocal formants (50%) + live temporal wave across the 16 bars (50%)
        combined = 0.50 * sym_spec + 0.50 * time_env
        arch_weights = np.array(
            [0.72, 0.80, 0.88, 0.95, 1.02, 1.08, 1.12, 1.16, 1.16, 1.12, 1.08, 1.02, 0.95, 0.88, 0.80, 0.72],
            dtype=np.float32,
        )
        bars: List[float] = []
        for i in range(16):
            v = float(np.power(max(0.0, combined[i] * arch_weights[i]), 0.62))
            bars.append(round(max(0.18, min(1.0, v)), 3))
        return bars

    def _watchdog_loop(self) -> None:
        """
        Monitors the active audio stream during active recording.
        Never loops when idle or when on a virtual fallback device (`CABLE Output`).
        """
        while not self._stop_watchdog.wait(0.05):
            # Without a stream there is nothing to watch, except while recording: opening it is tried again.
            if self._reopening or (self._stream is None and not self._is_recording):
                continue

            now = time.perf_counter()

            # USB Hotplug auto-switch & idle warm-standby health check when idle (every 3.5s)
            if not self._is_recording:
                if (now - self._last_hotplug_check_ts) > 3.5:
                    self._last_hotplug_check_ts = now
                    cur_is_maudio = bool(self._active_device and self._active_device.get("is_maudio"))
                    wants_maudio = "m-audio" in (self.preferred_substring or "").lower() or (self.preferred_substring or "").lower() in ("auto", "")
                    if wants_maudio and not cur_is_maudio:
                        mm = inspect_windows_mmdevice_rate(self.preferred_substring)
                        if mm.get("maudio_present") and (now - self._last_recovery_ts) > 6.0:
                            self._recover_from_stall("Reconnexion USB M-Audio AIR 192|4 détectée automatiquement")
                    elif (now - self._last_callback_ts) > 1.5 and (now - self._last_recovery_ts) > 8.0:
                        self._recover_from_stall(
                            f"Flux en veille figé ({int((now - self._last_callback_ts) * 1000)} ms) -> Synchronisation horloge M-Audio"
                        )
                continue

            # Continuous 0.35s disk WAL flush while recording so even a force-kill or reboot loses <350ms of speech
            if (now - self._last_wal_flush_ts) >= 0.35:
                self._last_wal_flush_ts = now
                self._flush_wal_chunks()

            if self._sound_sec_since_open >= 0.5:
                self._silent_reopenings = 0
            if now < self._next_recovery_ts:
                continue

            since_last_cb = now - self._last_callback_ts
            is_virtual_dev = bool(self._active_device and self._active_device.get("is_virtual"))

            # Condition 1: Stream stopped firing callbacks during recording
            is_callback_stalled = self._stream is None or since_last_cb > 0.25

            # Condition 2: M-Audio physical stream returns exact 0.000000 digital silence (never on virtual cable)
            is_zero_frozen = (
                (not is_virtual_dev)
                and (self._consecutive_zero_sec > 0.35)
                and self._silent_reopenings < self.ZERO_REOPENINGS_MAX
            )

            if is_callback_stalled or is_zero_frozen:
                reason = (
                    f"Callback stall ({int(since_last_cb * 1000)} ms sans données)"
                    if is_callback_stalled
                    else f"Flux M-Audio gelé à 0.000000 ({int(self._consecutive_zero_sec * 1000)} ms)"
                )
                self._recover_from_stall(reason, only_while_recording=True)

    def _recover_from_stall(self, reason: str, only_while_recording: bool = False) -> None:
        if self._reopening:
            return
        self._reopening = True
        self._last_recovery_ts = time.perf_counter()
        t0 = time.perf_counter()
        self._silent_reopenings = 0 if self._sound_sec_since_open >= 0.5 else self._silent_reopenings + 1
        wait_sec = min(self.RECOVERY_WAIT_MAX_SEC, self.RECOVERY_WAIT_SEC * 2 ** min(self._silent_reopenings, 10))
        try:
            with self._wal_lock, self._lock:
                # The recording can end, or the recorder close, while this waits for its turn.
                if self._stop_watchdog.is_set() or (only_while_recording and not self._is_recording):
                    return
                self._close_stream()
                count, old_sr = len(self._recorded_chunks), self._device_samplerate
                try:
                    self._open_stream(refresh_portaudio=True)
                finally:
                    self._convert_recorded_rate(count, old_sr)
                self._watchdog_recoveries_current += 1
                self._total_watchdog_recoveries += 1
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            details = f"{reason} -> Flux rouvert en {elapsed_ms} ms sur {self._active_device.get('name') if self._active_device else 'default'}"
            if self.on_watchdog_event:
                try:
                    self.on_watchdog_event("watchdog_reopen", details)
                except Exception:
                    pass
            if self._is_recording and self.on_level_callback:
                try:
                    self.on_level_callback(0.2, [0.2] * 16, True)
                except Exception:
                    pass
        except Exception as e:
            if self.on_watchdog_event:
                try:
                    self.on_watchdog_event("watchdog_error", str(e))
                except Exception:
                    pass
        finally:
            self._next_recovery_ts = time.perf_counter() + wait_sec
            self._reopening = False

    def _convert_recorded_rate(self, count: int, old_sr: int) -> None:
        """
        A recording has one sample rate. When the microphone comes back at another one, the first `count`
        blocks are converted to it: same number of blocks, same duration, in memory and in the live backup.
        Called with `_wal_lock` and `_lock` held.
        """
        sr = self._device_samplerate
        if not self._is_recording or count <= 0 or old_sr <= 0 or sr <= 0 or sr == old_sr:
            return
        blocks = self._recorded_chunks[:count]
        gcd = int(np.gcd(sr, old_sr))
        audio = resample_poly(np.concatenate(blocks, axis=0), sr // gcd, old_sr // gcd).astype(np.float32)
        ends = np.cumsum([block.size for block in blocks], dtype=np.int64) * sr // old_sr
        self._recorded_chunks[:count] = np.split(audio, ends[:-1])
        if self._backup_paused:
            return
        try:
            meta = json.loads(ACTIVE_WAL_META.read_text(encoding="utf-8"))
            fresh = ACTIVE_WAL_PCM.with_suffix(".tmp")
            fresh.write_bytes(audio.tobytes())
            os.replace(fresh, ACTIVE_WAL_PCM)
            ACTIVE_WAL_META.write_text(json.dumps({**meta, "samplerate": sr}), encoding="utf-8")
            self._wal_chunk_idx = count
        except Exception as err:
            print(f"[recorder] secours non converti : {type(err).__name__}", flush=True)

    def _flush_wal_chunks(self) -> None:
        with self._wal_lock:
            try:
                with self._lock:
                    if not self._is_recording or self._backup_paused:
                        return
                    total = len(self._recorded_chunks)
                    if total <= self._wal_chunk_idx:
                        return
                    new_chunks = list(self._recorded_chunks[self._wal_chunk_idx : total])
                raw_bytes = np.concatenate(new_chunks, axis=0).astype(np.float32).tobytes()
                size_before = ACTIVE_WAL_PCM.stat().st_size if ACTIVE_WAL_PCM.exists() else 0
                try:
                    with open(ACTIVE_WAL_PCM, "ab") as f:
                        f.write(raw_bytes)
                except Exception:
                    # The same blocks are written again next time: drop the part that did get through.
                    os.truncate(ACTIVE_WAL_PCM, size_before)
                    raise
                with self._lock:
                    self._wal_chunk_idx = total
            except Exception:
                pass

    def pause_backup(self, discard: bool) -> None:
        """Nothing more reaches the live backup until `resume_backup` or the next recording.
        `discard`: what it already holds goes too."""
        with self._wal_lock:
            self._backup_paused = True
            if discard:
                self.clear_active_wal()

    def resume_backup(self) -> None:
        self._backup_paused = False

    def silence_since(self, start_chunk_idx: int) -> None:
        """Replaces what was recorded since `start_chunk_idx` with silence, in memory and in the live backup.
        The recording keeps its length."""
        with self._wal_lock, self._lock:
            chunks = self._recorded_chunks
            idx = max(0, min(start_chunk_idx, len(chunks)))
            written = sum(c.size for c in chunks[idx : self._wal_chunk_idx])
            offset = sum(c.size for c in chunks[:idx]) * 4
            for i in range(idx, len(chunks)):
                chunks[i] = np.zeros_like(chunks[i])
            if written:
                try:
                    with open(ACTIVE_WAL_PCM, "r+b") as f:
                        f.seek(offset)
                        f.write(bytes(written * 4))
                except OSError:
                    # Written again from the start at the next flush, silence included.
                    try:
                        ACTIVE_WAL_PCM.unlink(missing_ok=True)
                        self._wal_chunk_idx = 0
                    except OSError:
                        pass

    def forget_recording(self, audio_rel_path: Optional[str]) -> None:
        """Deletes this recording and its backup. An archive still being written is dropped when it ends."""
        self._last_linear_16k = np.zeros(0, dtype=np.float32)
        self._last_tail_16k = None
        if not audio_rel_path:
            return
        wav_path = AUDIO_DIR / Path(audio_rel_path).name
        with self._archive_lock:
            self._forgotten |= {wav_path.name}
            try:
                wav_path.unlink(missing_ok=True)
            except OSError:
                pass
        self.discard_wal(ACTIVE_WAL_PCM.with_name(f"held_{wav_path.stem}.f32"))

    def rewrite_archive(self, wav_path: Path, audio_16k: np.ndarray) -> None:
        """Puts a cleaned-up sound in the archive, unless the recording was forgotten meanwhile."""
        with self._archive_lock:
            if wav_path.name not in self._forgotten:
                self.write_wav_16k(wav_path, audio_16k)

    def clear_active_wal(self) -> None:
        try:
            if ACTIVE_WAL_PCM.exists():
                ACTIVE_WAL_PCM.unlink()
            if ACTIVE_WAL_META.exists():
                ACTIVE_WAL_META.unlink()
        except Exception:
            pass

    def _hold_wal(self, pending_chunks: Optional[List[np.ndarray]] = None, wav_name: str = "") -> Optional[Path]:
        """
        Moves the live backup to a name of its own, so that the next recording can neither overwrite
        nor delete it. It stays on disk until the final WAV has been written and read back.
        `wav_name`: that final WAV. The backup carries its name, so a recovery restores the same file.
        """
        with self._wal_lock:
            return self._move_wal(pending_chunks, wav_name)

    def _move_wal(self, pending_chunks: Optional[List[np.ndarray]], wav_name: str) -> Optional[Path]:
        try:
            if not ACTIVE_WAL_PCM.exists():
                return None
            if pending_chunks:
                try:
                    with open(ACTIVE_WAL_PCM, "ab") as f:
                        f.write(np.concatenate(pending_chunks, axis=0).astype(np.float32).tobytes())
                except Exception:
                    pass  # no room for the last fraction of a second: keep what is already there
            stem = Path(wav_name).stem or f"kaona_interrupted_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}"
            held = ACTIVE_WAL_PCM.with_name(f"held_{stem}.f32")
            os.replace(ACTIVE_WAL_PCM, held)
            if ACTIVE_WAL_META.exists():
                os.replace(ACTIVE_WAL_META, held.with_suffix(".json"))
            return held
        except OSError:
            return None

    def discard_wal(self, wal_path: Optional[Path]) -> None:
        if wal_path is None:
            return
        delivered = wal_path.with_name(wal_path.name.replace("held_", "delivered_", 1))
        with self._wal_lock:
            for path in {wal_path, self._wal_meta(wal_path), delivered, self._wal_meta(delivered)}:
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass

    @staticmethod
    def _wal_meta(wal_path: Path) -> Path:
        return ACTIVE_WAL_META if wal_path == ACTIVE_WAL_PCM else wal_path.with_suffix(".json")

    def _rename_wal(self, wal_path: Path, new_name: str) -> None:
        """A rename needs no free space, so it also works on a full disk."""
        target = wal_path.with_name(new_name)
        with self._wal_lock:
            try:
                if self._wal_meta(wal_path).exists():
                    os.replace(self._wal_meta(wal_path), target.with_suffix(".json"))
                if wal_path.exists():
                    os.replace(wal_path, target)
            except OSError:
                pass

    def mark_delivered(self, audio_rel_path: Optional[str]) -> None:
        """
        The text of this recording was handed over, or the user dismissed it: a backup still on disk
        may only give the history its audio back, never come up as an interrupted dictation.
        """
        if audio_rel_path:
            stem = Path(audio_rel_path).stem
            self._rename_wal(ACTIVE_WAL_PCM.with_name(f"held_{stem}.f32"), f"delivered_{stem}.f32")

    def _write_verified_wav(self, wav_path: Path, audio_16k: np.ndarray) -> bool:
        """Writes the archive aside, reads it back, then puts it in place. False: nothing was saved."""
        tmp = wav_path.with_name(wav_path.name + ".tmp")
        try:
            wav_path.parent.mkdir(parents=True, exist_ok=True)
            self.write_wav_16k(tmp, audio_16k)
            with wave.open(str(tmp), "rb") as wf:
                frames = wf.getnframes()
                if frames != audio_16k.size or len(wf.readframes(frames)) != frames * 2:
                    raise OSError("incomplete WAV archive")
            with self._archive_lock:
                if wav_path.name in self._forgotten:
                    tmp.unlink(missing_ok=True)
                else:
                    os.replace(tmp, wav_path)
            return True
        except Exception as err:
            print(f"[recorder] enregistrement non archivé, secours conservé : {type(err).__name__}", flush=True)
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            return False

    def recover_interrupted_sessions(
        self,
        is_referenced: Callable[[str], bool] = lambda audio_path: False,
        on_unreadable: Callable[[str], None] = lambda name: None,
    ) -> List[Dict[str, Any]]:
        """
        Turns the backups left by an interrupted recording (crash, reboot, full disk) into WAV files.
        Each result carries its `wal_path`: the caller discards it with `discard_wal` once the recovery
        entry is saved. A backup that cannot be converted is left in place for the next start, under a
        fixed WAV name, so trying again never makes a second copy.
        `is_referenced`: tells whether an entry already uses this audio; a delivered dictation whose
        entry is gone is dropped. `on_unreadable`: receives the name of a backup that was set aside.
        """
        self._hold_wal()
        found = [p for prefix in ("held_", "delivered_") for p in sorted(ACTIVE_WAL_PCM.parent.glob(f"{prefix}*.f32"))]
        if ACTIVE_WAL_PCM.exists():
            found.append(ACTIVE_WAL_PCM)
        recovered: List[Dict[str, Any]] = []
        for wal in found:
            try:
                stem = wal.stem.split("_", 1)[1]
                if not stem.startswith("kaona_"):
                    stem = f"kaona_interrupted_{stem}"
                rec_id = f"{stem}.wav"
                if wal.name.startswith("delivered_") and not is_referenced(f"audio/{rec_id}"):
                    self.discard_wal(wal)
                    continue
                meta_path = self._wal_meta(wal)
                meta: Dict[str, Any] = {}
                if meta_path.exists():
                    try:
                        meta = json.loads(meta_path.read_text(encoding="utf-8"))
                    except Exception:
                        meta = {}
                if not isinstance(meta, dict):
                    meta = {}
                try:
                    sr = int(meta.get("samplerate") or 48000)
                except (TypeError, ValueError, OverflowError):
                    sr = 0
                if not 4000 <= sr <= 768000:
                    # Trying again would never work: keep the sound under another name.
                    self._rename_wal(wal, f"unreadable_{stem}.f32")
                    print("[recorder] fréquence du secours illisible, fichier mis de côté", flush=True)
                    on_unreadable(f"unreadable_{stem}.f32")
                    continue
                if wal.stat().st_size < 4096:
                    self.discard_wal(wal)
                    continue
                raw_bytes = wal.read_bytes()
                # A crash can leave the last sample half written.
                raw_audio = np.frombuffer(raw_bytes[: len(raw_bytes) // 4 * 4], dtype=np.float32)
                duration_sec = float(raw_audio.size) / float(sr)
                if duration_sec < 0.8:
                    self.discard_wal(wal)
                    continue
                audio_16k = self._resample_and_normalize(raw_audio, sr)
                if not self._write_verified_wav(AUDIO_DIR / rec_id, audio_16k):
                    continue
                recovered.append(
                    {
                        "audio_path": f"audio/{rec_id}",
                        "duration_sec": round(duration_sec, 2),
                        "started_at": meta.get("started_at"),
                        "reason": "Interrompue par redémarrage / fermeture",
                        "wal_path": wal,
                    }
                )
            except Exception as err:
                print(f"[recorder] reprise impossible, secours conservé : {type(err).__name__}", flush=True)
        return recovered

    def start_recording(self) -> Dict[str, Any]:
        with self._lock:
            if self._stream is None or not self._stream.active:
                self._open_stream(refresh_portaudio=False)
            self._recorded_chunks = list(self._preroll_chunks)
            self._preroll_chunks.clear()
            self._streamed_chunk_idx = 0
            self._wal_chunk_idx = 0
            self._last_wal_flush_ts = time.perf_counter()
            self._last_tail_16k = None
            self._watchdog_recoveries_current = 0
            self._silent_reopenings = 0
            self._next_recovery_ts = 0.0
            self._backup_paused = False
            self._record_start_ts = time.perf_counter()
            self._is_recording = True
            sr = self._device_samplerate or 48000
        try:
            if ACTIVE_WAL_PCM.exists() and ACTIVE_WAL_PCM.stat().st_size >= 4096:
                self._hold_wal()
            ACTIVE_WAL_PCM.write_bytes(b"")
            ACTIVE_WAL_META.write_text(
                json.dumps({"started_at": time.time(), "samplerate": sr}),
                encoding="utf-8",
            )
            self._flush_wal_chunks()
        except Exception:
            pass
        return {
            "device": self._active_device,
            "samplerate": self._device_samplerate,
        }

    def mark_sub_dictation_start(self) -> int:
        """
        Marks the chunk index inside an already-running recording (e.g. an active Conference)
        so the user can dictate and inject text into any application WITHOUT stopping the conference!
        Includes ~240ms (12 chunks) of pre-roll.
        """
        with self._lock:
            return max(0, len(self._recorded_chunks) - 12)

    def extract_sub_dictation_audio(
        self, start_chunk_idx: int, keep_audio: bool = True
    ) -> Tuple[np.ndarray, Optional[str], float]:
        """
        Slices a copy of the audio recorded since `start_chunk_idx`, resamples to 16kHz float32,
        and saves a WAV file WITHOUT stopping or clearing the ongoing Conference recording!
        `keep_audio=False`: no file is written.
        """
        with self._lock:
            idx = max(0, min(start_chunk_idx, len(self._recorded_chunks)))
            sub_chunks = list(self._recorded_chunks[idx:])
            sr = self._device_samplerate or 48000
        if not sub_chunks:
            return np.zeros(0, dtype=np.float32), None, 0.0
        raw_audio = np.concatenate(sub_chunks, axis=0).astype(np.float32)
        duration_sec = float(raw_audio.size) / float(sr)
        if duration_sec < 0.18:
            return np.zeros(0, dtype=np.float32), None, round(duration_sec, 2)
        audio_16k = self._resample_and_normalize(raw_audio, sr)
        if not keep_audio:
            return audio_16k, None, round(duration_sec, 2)
        rec_id = f"kaona_subdict_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}.wav"
        wav_path = AUDIO_DIR / rec_id
        pcm16 = np.clip(audio_16k * 32767.0, -32768, 32767).astype(np.int16)
        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(TARGET_SAMPLE_RATE)
            wf.writeframes(pcm16.tobytes())
        return audio_16k, f"audio/{rec_id}", round(duration_sec, 2)

    def cancel_recording(self, keep_audio: bool = True) -> Tuple[Optional[str], float]:
        """
        Cancels the active recording. If >= 0.8s of speech was recorded before cancellation,
        saves the audio to a recovery WAV file and returns `(audio_rel_path, duration_sec)`
        so the user can still click 'Récupérer ma dictée' if they pressed Escape by mistake.
        `keep_audio=False`: nothing is saved.
        """
        # A backup write in progress finishes first: `_wal_chunk_idx` then says exactly what is on disk.
        with self._wal_lock, self._lock:
            self._is_recording = False
            chunks = list(self._recorded_chunks)
            pending = chunks[self._wal_chunk_idx :]
            self._recorded_chunks.clear()
            self._streamed_chunk_idx = 0
            self._wal_chunk_idx = 0
            self._last_tail_16k = None
            sr = self._device_samplerate or 48000
        if not chunks or not keep_audio:
            self.clear_active_wal()
            return None, 0.0
        rec_id = f"kaona_cancel_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}.wav"
        wal = self._hold_wal(pending, rec_id)
        duration_sec = float(sum(c.size for c in chunks)) / float(sr)
        if duration_sec < 0.8:
            self.discard_wal(wal)
            return None, round(duration_sec, 2)
        try:
            raw_audio = np.concatenate(chunks, axis=0).astype(np.float32)
            audio_16k = self._resample_and_normalize(raw_audio, sr)
        except Exception:
            return None, round(duration_sec, 2)
        if not self._write_verified_wav(AUDIO_DIR / rec_id, audio_16k):
            return None, round(duration_sec, 2)
        self.discard_wal(wal)
        return f"audio/{rec_id}", round(duration_sec, 2)

    @staticmethod
    def resample_linear_16k(raw_audio: np.ndarray, sr: int) -> np.ndarray:
        if raw_audio.size == 0:
            return np.zeros(0, dtype=np.float32)
        if sr != TARGET_SAMPLE_RATE:
            gcd = int(np.gcd(TARGET_SAMPLE_RATE, sr))
            up = TARGET_SAMPLE_RATE // gcd
            down = sr // gcd
            return resample_poly(raw_audio, up, down).astype(np.float32)
        return raw_audio.astype(np.float32)

    @staticmethod
    def normalize_16k(audio_16k: np.ndarray) -> np.ndarray:
        if audio_16k.size == 0:
            return audio_16k
        peak = float(np.max(np.abs(audio_16k)))
        if 0.0006 < peak < 0.35:
            gain = min(140.0, 0.65 / peak)
            return np.clip(audio_16k * gain, -0.98, 0.98).astype(np.float32)
        return audio_16k

    def _resample_and_normalize(self, raw_audio: np.ndarray, sr: int) -> np.ndarray:
        if raw_audio.size == 0:
            return np.zeros(0, dtype=np.float32)
        return self.normalize_16k(self.resample_linear_16k(raw_audio, sr))

    def pop_completed_speech_segment(
        self,
        min_chunk_sec: float = 5.2,
        max_chunk_sec: float = 13.0,
    ) -> Optional[np.ndarray]:
        """
        Used during long dictations to slice off a completed phrase at a natural breath/silence pause
        (>= 260 ms after >= 5.2s of speech, or at the quietest 120ms valley once >= 13.0s is reached)
        so Whisper GPU can transcribe incrementally while the user continues speaking!
        """
        with self._lock:
            if not self._is_recording:
                return None
            total = len(self._recorded_chunks)
            avail = total - self._streamed_chunk_idx
            min_chunks = int(min_chunk_sec / 0.02)
            max_chunks = int(max_chunk_sec / 0.02)
            if avail < min_chunks:
                return None
            sr = self._device_samplerate or 48000
            recent_slice = list(self._recorded_chunks[self._streamed_chunk_idx : total])

        # Compute RMS of each 20ms chunk in recent_slice
        rms_vals = [float(np.sqrt(np.mean(c * c))) if c.size > 0 else 0.0 for c in recent_slice]
        pause_thresh = max(0.00018, self._agc_peak_env * 0.055)

        split_rel: Optional[int] = None
        # Case 1: User is currently in a genuine natural breath pause (last 18 chunks = 360 ms below pause_thresh)
        if len(rms_vals) >= min_chunks and all(r < pause_thresh for r in rms_vals[-18:]):
            # Ensure the segment actually contains speech above the pause threshold
            if sum(1 for r in rms_vals[:-18] if r >= pause_thresh) >= 15:
                split_rel = len(rms_vals) - 4

        # Case 2: Only split continuous speech if it reaches 26.0s (approaching Whisper's 30s acoustic window)
        elif len(rms_vals) >= max(int(26.0 / 0.02), min_chunks):
            search_start = int(len(rms_vals) * 0.62)
            search_end = len(rms_vals) - 10
            best_idx = search_end
            best_energy = 999.0
            for idx in range(search_start, search_end):
                win_e = sum(rms_vals[idx : idx + 8])
                if win_e < best_energy:
                    best_energy = win_e
                    best_idx = idx + 4
            split_rel = best_idx

        if split_rel is None or split_rel < 40:
            return None

        with self._lock:
            if not self._is_recording:
                return None
            abs_split = self._streamed_chunk_idx + split_rel
            if abs_split > len(self._recorded_chunks):
                return None
            seg_chunks = list(self._recorded_chunks[self._streamed_chunk_idx : abs_split])
            # Keep 2 chunks (40ms) overlap at the boundary so no consonant is ever clipped
            self._streamed_chunk_idx = max(0, abs_split - 2)

        if not seg_chunks:
            return None
        raw_seg = np.concatenate(seg_chunks, axis=0).astype(np.float32)
        return self._resample_and_normalize(raw_seg, sr)

    def give_back_segment(self, chunk_idx: int) -> None:
        """
        Puts the popped audio back from `chunk_idx` on: a block that gave no words is read again
        with the speech that follows it, so nothing is skipped.
        """
        with self._lock:
            if self._is_recording and 0 <= chunk_idx < self._streamed_chunk_idx:
                self._streamed_chunk_idx = chunk_idx

    def peek_unstreamed_speech_tail(
        self,
        min_sec: float = 0.55,
        max_sec: float = LIVE_PREVIEW_SEC,
    ) -> Tuple[Optional[np.ndarray], int]:
        """
        Non-destructively snapshots the active unstreamed tail (`self._streamed_chunk_idx .. len`)
        so Live Pill Streaming can display words in real time within ~0.6s of speaking AND continuously
        self-correct earlier phonetic ambiguities across the whole unstreamed sentence WITHOUT
        popping or altering `self._recorded_chunks`.
        Returns `(tail_16k_or_None, current_total_chunk_count)`.
        """
        with self._lock:
            if not self._is_recording:
                return None, 0
            total = len(self._recorded_chunks)
            avail = total - self._streamed_chunk_idx
            min_chunks = max(10, int(min_sec / 0.02))
            max_chunks = max(min_chunks + 10, int(max_sec / 0.02))
            if avail < min_chunks:
                return None, total
            sr = self._device_samplerate or 48000
            start_i = max(self._streamed_chunk_idx, total - max_chunks)
            tail_slice = list(self._recorded_chunks[start_i:total])

        if not tail_slice:
            return None, total
        rms_vals = [float(np.sqrt(np.mean(c * c))) if c.size > 0 else 0.0 for c in tail_slice]
        pause_thresh = max(0.00016, self._agc_peak_env * 0.05)
        if sum(1 for r in rms_vals if r >= pause_thresh) < 6:
            return None, total

        raw_tail = np.concatenate(tail_slice, axis=0).astype(np.float32)
        return self._resample_and_normalize(raw_tail, sr), total

    def get_last_tail_16k(self) -> Optional[np.ndarray]:
        return self._last_tail_16k

    def snapshot_chunks_from(self, from_chunk_idx: int) -> Tuple[List[np.ndarray], int, int]:
        """
        Thread-safely returns `(new_chunks, new_total_chunk_count, device_samplerate)` starting at `from_chunk_idx`
        without mutating `_recorded_chunks`, allowing incremental 16 kHz StudioVoice streaming while recording.
        """
        with self._lock:
            total = len(self._recorded_chunks)
            sr = self._device_samplerate or 48000
            idx = max(0, min(from_chunk_idx, total))
            if idx >= total:
                return [], total, sr
            return list(self._recorded_chunks[idx:total]), total, sr

    @staticmethod
    def write_wav_16k(wav_path: Path, audio_16k: np.ndarray) -> None:
        pcm16 = np.clip(audio_16k * 32767.0, -32768, 32767).astype(np.int16)
        with wave.open(str(wav_path), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(TARGET_SAMPLE_RATE)
            wf.writeframes(pcm16.tobytes())

    def stop_recording(
        self,
        defer_wav_write: bool = False,
        fast_tail_only: bool = False,
        committed_chunk_idx: Optional[int] = None,
        keep_audio: bool = True,
    ) -> Tuple[np.ndarray, Optional[str], float, int]:
        """
        Stops recording and returns:
          (audio_16k_float32, saved_wav_rel_path, duration_sec, watchdog_recoveries)
        When `defer_wav_write=True`, writes the WAV archive & clears WAL in a background thread so
        post-dictation transcription & paste start with 0 ms of disk I/O latency.
        When `fast_tail_only=True` on a long streamed dictation (> 15 s with live segments already
        transcribed), only resamples the unstreamed tail + 3 s prosody tail synchronously (< 5 ms),
        and performs full-recording resampling + WAV archival in the background thread.
        `keep_audio=False`: the whole recording comes back and neither a file nor this recorder keeps it.
        """
        with self._wal_lock, self._lock:
            self._is_recording = False
            chunks = list(self._recorded_chunks)
            # The worker may already have popped a chunk that is still being
            # decoded. Only skip samples whose transcript was actually accepted.
            streamed_idx = self._streamed_chunk_idx
            if committed_chunk_idx is not None:
                streamed_idx = committed_chunk_idx if 0 <= committed_chunk_idx <= len(chunks) else 0
            pending = chunks[getattr(self, "_wal_chunk_idx", 0) :]
            self._recorded_chunks.clear()
            self._streamed_chunk_idx = 0
            recoveries = self._watchdog_recoveries_current
            sr = self._device_samplerate or 48000

        self._last_stop_was_fast_tail = False
        if not chunks:
            self.clear_active_wal()
            self._last_linear_16k = np.zeros(0, dtype=np.float32)
            self._last_tail_16k = np.zeros(0, dtype=np.float32)
            return np.zeros(0, dtype=np.float32), None, 0.0, recoveries

        total_samples = sum(c.size for c in chunks)
        duration_sec = float(total_samples) / float(sr)

        if duration_sec < 0.18:
            self.clear_active_wal()
            self._last_linear_16k = np.zeros(0, dtype=np.float32)
            self._last_tail_16k = np.zeros(0, dtype=np.float32)
            return np.zeros(0, dtype=np.float32), None, duration_sec, recoveries

        if not keep_audio:
            self.clear_active_wal()
            self._last_linear_16k = np.zeros(0, dtype=np.float32)
            self._last_tail_16k = np.zeros(0, dtype=np.float32)
            whole = self._resample_and_normalize(np.concatenate(chunks, axis=0).astype(np.float32), sr)
            return whole, None, round(duration_sec, 2), recoveries

        rec_id = f"kaona_{int(time.time() * 1000)}_{uuid.uuid4().hex[:6]}.wav"
        wav_path = AUDIO_DIR / rec_id
        wal = self._hold_wal(pending, rec_id)

        if fast_tail_only and defer_wav_write and round(duration_sec, 2) > 15.0 and 0 < streamed_idx <= len(chunks):
            self._last_stop_was_fast_tail = True
            # On this path the linear audio is the tail's: it starts at `committed_chunk_idx`.
            self._last_linear_16k = np.zeros(0, dtype=np.float32)
            if streamed_idx < len(chunks):
                tail_chunks = chunks[streamed_idx:]
                raw_tail = np.concatenate(tail_chunks, axis=0).astype(np.float32) if tail_chunks else np.zeros(0, dtype=np.float32)
                if raw_tail.size >= int(sr * 0.18):
                    self._last_linear_16k = self.resample_linear_16k(raw_tail, sr)
                self._last_tail_16k = self.normalize_16k(self._last_linear_16k)
            else:
                self._last_tail_16k = np.zeros(0, dtype=np.float32)

            # Build a short 3.0 s terminal audio slice for prosody intonation & peak check (< 2 ms)
            need_samples = int(sr * 3.0)
            term_parts: List[np.ndarray] = []
            acc = 0
            for c in reversed(chunks):
                term_parts.append(c)
                acc += c.size
                if acc >= need_samples:
                    break
            term_raw = np.concatenate(list(reversed(term_parts)), axis=0).astype(np.float32)
            if term_raw.size > need_samples:
                term_raw = term_raw[-need_samples:]
            term_16k = self._resample_and_normalize(term_raw, sr)

            def _bg_resample_and_save() -> None:
                try:
                    full_raw = np.concatenate(chunks, axis=0).astype(np.float32)
                    full_16k = self._resample_and_normalize(full_raw, sr)
                except Exception:
                    return
                if self._write_verified_wav(wav_path, full_16k):
                    self.discard_wal(wal)

            threading.Thread(target=_bg_resample_and_save, daemon=True, name="DeferredFullWavSave").start()
            return term_16k, f"audio/{rec_id}", round(duration_sec, 2), recoveries

        raw_audio = np.concatenate(chunks, axis=0).astype(np.float32)
        linear_16k = self.resample_linear_16k(raw_audio, sr)
        self._last_linear_16k = linear_16k
        audio_16k = self.normalize_16k(linear_16k)

        if 0 < streamed_idx < len(chunks):
            tail_chunks = chunks[streamed_idx:]
            raw_tail = np.concatenate(tail_chunks, axis=0).astype(np.float32) if tail_chunks else np.zeros(0, dtype=np.float32)
            self._last_tail_16k = self._resample_and_normalize(raw_tail, sr) if raw_tail.size >= int(sr * 0.18) else np.zeros(0, dtype=np.float32)
        elif streamed_idx >= len(chunks):
            self._last_tail_16k = np.zeros(0, dtype=np.float32)
        else:
            self._last_tail_16k = audio_16k

        if defer_wav_write:
            audio_snap = audio_16k.copy()

            def _bg_save() -> None:
                if self._write_verified_wav(wav_path, audio_snap):
                    self.discard_wal(wal)

            threading.Thread(target=_bg_save, daemon=True, name="DeferredWavSave").start()
        elif self._write_verified_wav(wav_path, audio_16k):
            self.discard_wal(wal)
        elif wal is None:
            return audio_16k, None, round(duration_sec, 2), recoveries

        return audio_16k, f"audio/{rec_id}", round(duration_sec, 2), recoveries

    def get_status(self) -> Dict[str, Any]:
        mm_info = inspect_windows_mmdevice_rate(self.preferred_substring)
        return {
            "is_recording": self._is_recording,
            "stream_active": bool(self._stream and self._stream.active),
            "active_device": self._active_device,
            "device_samplerate": self._device_samplerate,
            "live_rms": self._last_rms,
            "live_peak": self._last_peak,
            "total_watchdog_recoveries": self._total_watchdog_recoveries,
            "windows_mmdevice": mm_info,
        }

    def shutdown(self) -> None:
        self._stop_watchdog.set()
        with self._lock:
            self._close_stream()

def restore_interrupted_dictations(recorder: AudioRecorder, db: Any) -> None:
    """Offers each interrupted dictation once. One entry that fails never holds back the others."""

    def _report(name: str) -> None:
        db.log_maudio_event("backup_unreadable", f"Enregistrement de secours illisible, conservé sous {name}")

    for interrupted in recorder.recover_interrupted_sessions(db.is_audio_referenced, _report):
        try:
            if not db.is_audio_referenced(interrupted["audio_path"]):
                db.add_recoverable_dictation(
                    audio_path=interrupted["audio_path"],
                    duration_sec=interrupted.get("duration_sec", 0.0),
                    reason=interrupted.get("reason", "Interrompue par redémarrage"),
                    app_name="Session interrompue",
                )
            # Only now is the backup no longer the single trace of this recording.
            recorder.discard_wal(interrupted["wal_path"])
        except Exception as err:
            print(f"[recorder] entrée de reprise non enregistrée, secours conservé : {type(err).__name__}", flush=True)
