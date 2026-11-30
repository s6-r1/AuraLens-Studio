#!/usr/bin/env python3
"""
video_spatial_engine.py
=======================
Direct binary QuickTime MOV patcher that injects Apple Spatial Audio (APAC)
metadata and TN3177 track relationships into video files, enabling the native
Audio Mix editing controls (Standard, In-Frame, Studio, Cinematic) in Apple Photos
on iOS 18+ and iOS 27.

Architecture & Specifications:
  1. Two audio tracks in alternate_group = 1:
       - Stereo fallback track: tkhd flags = 0x000003 (enabled), alternate_group = 1
       - Spatial APAC track:    tkhd flags = 0x000002 (alternate), alternate_group = 1
  2. Track reference:
       - tref/fall on the APAC track pointing to the stereo fallback track ID
  3. APAC stsd sample description extensions:
       - dapa: APAC decoder configuration (from macOS afconvert)
       - chan: AudioChannelLayout (kAudioChannelLayoutTag_Ambisonic_B_Format = 0x006C0004)
       - ngst: Ingest signaling atom ('pipa', v0x00010000, flag 0x00000001) validated by
               CoreMedia FigAudioFormatDescriptionGetCinematicAudioEffectEligibility
  4. Track ordering in moov:
       - Track 1: vide (video)
       - Track 2: soun (stereo fallback AAC)
       - Track 3: soun (spatial APAC)
  5. Metadata in moov/meta (mdta namespace):
       - com.apple.quicktime.model (e.g. iPhone 17 Pro Max)
       - com.apple.quicktime.make ("Apple")
       - com.apple.quicktime.software ("27.2")
       - com.apple.photos.audiomix ("enabled=1;default_mode=In-Frame;modes=Standard,In-Frame,Studio,Cinematic")
  6. Precise stco/co64 offset management preserving existing sample alignment
"""

import os
import sys
import shutil
import array
import struct
import tempfile
import subprocess
from pathlib import Path
from typing import List, Tuple, Dict, Optional

# Import binary helpers from style_porter
_DIR = Path(__file__).parent.resolve()
sys.path.insert(0, str(_DIR))

from style_porter import (
    _mov_boxes, _mov_child, _mov_tracks, _mov_handler, _mov_stbl,
    _mov_samples, _mov_track_id, _mov_box, _mov_full, _mov_tkhd,
    _mov_stts, _mov_stts_box, _mov_path, _mov_raw,
)

# ---------------------------------------------------------------------------
# Ambisonics Audio Synthesis & APAC Encoding
# ---------------------------------------------------------------------------

def _build_ambisonics_wav(stereo_pcm: bytes, sample_rate: int = 48000) -> bytes:
    """
    Convert raw interleaved 16-bit stereo PCM bytes to a 4-channel ambiX WAV.
    Channels: W (omni), Y (side), Z (elevation=0), X (front-back).
    Optimized with array.array for sub-second execution on multi-megabyte streams.
    """
    arr = array.array('h', stereo_pcm)
    num_frames = len(arr) // 2
    out = array.array('h', [0] * (num_frames * 4))

    # W = (L + R) * 0.7071 / 2 = (L + R) * 0.35355
    # Y = (L - R) * 0.7071 / 2 = (L - R) * 0.35355
    # Z = 0
    # X = (L + R) * 0.5000 / 2 = (L + R) * 0.25000
    for i in range(num_frames):
        l = arr[i * 2]
        r = arr[i * 2 + 1]
        out[i * 4]     = int((l + r) * 0.35355)
        out[i * 4 + 1] = int((l - r) * 0.35355)
        out[i * 4 + 2] = 0
        out[i * 4 + 3] = int((l + r) * 0.25)

    pcm4 = out.tobytes()
    num_channels = 4
    bits = 16
    byte_rate = sample_rate * num_channels * bits // 8
    block_align = num_channels * bits // 8
    wav = (
        b'RIFF' + struct.pack('<I', 36 + len(pcm4)) +
        b'WAVEfmt ' + struct.pack('<IHHIIHH',
            16, 1, num_channels, sample_rate,
            byte_rate, block_align, bits) +
        b'data' + struct.pack('<I', len(pcm4)) +
        pcm4
    )
    return wav


def _silence_wav(duration_secs: float, sample_rate: int = 48000) -> bytes:
    """Return a 4-channel silent WAV of the requested duration."""
    num_frames = max(1, int(duration_secs * sample_rate))
    pcm4 = bytes(num_frames * 4 * 2)
    byte_rate = sample_rate * 4 * 2
    wav = (
        b'RIFF' + struct.pack('<I', 36 + len(pcm4)) +
        b'WAVEfmt ' + struct.pack('<IHHIIHH',
            16, 1, 4, sample_rate, byte_rate, 8, 16) +
        b'data' + struct.pack('<I', len(pcm4)) +
        pcm4
    )
    return wav


def _encode_apac(wav_bytes: bytes) -> bytes:
    """Encode a 4-channel WAV to APAC MP4 using native afconvert or compatible encoder."""
    with tempfile.NamedTemporaryFile(suffix='.wav', delete=False) as wf:
        wf.write(wav_bytes)
        wav_path = wf.name
    mp4_path = wav_path + '_apac.mp4'
    afconvert_bin = shutil.which('afconvert') or ('/usr/bin/afconvert' if os.path.exists('/usr/bin/afconvert') else None)
    if not afconvert_bin:
        raise RuntimeError("APAC spatial audio encoding requires 'afconvert' (available on macOS CoreAudio).")
    try:
        res = subprocess.run(
            [afconvert_bin, '-f', 'mp4f', '-d', 'apac', '-c', '4',
             wav_path, mp4_path],
            capture_output=True, timeout=120
        )
        if res.returncode != 0:
            raise RuntimeError(f"afconvert failed: {res.stderr.decode()}")
        return Path(mp4_path).read_bytes()
    finally:
        for p in (wav_path, mp4_path):
            try:
                os.unlink(p)
            except OSError:
                pass


def _decode_audio_to_pcm(video_bytes: bytes) -> Tuple[bytes, int]:
    """Decode audio track to raw stereo 16-bit 48kHz PCM using afconvert or ffmpeg."""
    with tempfile.NamedTemporaryFile(suffix='.mov', delete=False) as vf:
        vf.write(video_bytes)
        in_path = vf.name
    out_path = in_path + '_stereo.wav'
    afconvert_bin = shutil.which('afconvert') or ('/usr/bin/afconvert' if os.path.exists('/usr/bin/afconvert') else None)
    ffmpeg_bin = shutil.which('ffmpeg')
    try:
        if afconvert_bin:
            res = subprocess.run(
                [afconvert_bin, '-f', 'WAVE', '-d', 'LEI16@48000',
                 '-c', '2', in_path, out_path],
                capture_output=True, timeout=120
            )
        elif ffmpeg_bin:
            res = subprocess.run(
                [ffmpeg_bin, '-y', '-i', in_path, '-vn', '-acodec', 'pcm_s16le',
                 '-ar', '48000', '-ac', '2', out_path],
                capture_output=True, timeout=120
            )
        else:
            return b'', 48000

        if res.returncode != 0:
            return b'', 48000
        wav = Path(out_path).read_bytes()
        idx = wav.find(b'data')
        if idx == -1:
            return b'', 48000
        data_len = struct.unpack('<I', wav[idx+4:idx+8])[0]
        pcm = wav[idx + 8:idx + 8 + data_len]
        return pcm, 48000
    except Exception:
        return b'', 48000
    finally:
        for p in (in_path, out_path):
            try:
                os.unlink(p)
            except OSError:
                pass


# ---------------------------------------------------------------------------
# APAC Track Box Construction with chan and ngst Extension Atoms
# ---------------------------------------------------------------------------

def _extract_apac_track(apac_mp4: bytes) -> Dict:
    """Extract stsd sample entry, samples, and timing from afconvert output."""
    moov, tracks = _mov_tracks(apac_mp4)
    if not tracks:
        raise RuntimeError("APAC MP4 has no tracks")
    t = tracks[0]
    stbl = _mov_stbl(apac_mp4, t)
    stsd = stbl[b'stsd']
    stsd_data_start = stsd[0] + stsd[2] + 8
    entry_size = struct.unpack('>I', apac_mp4[stsd_data_start:stsd_data_start+4])[0]
    stsd_entry = apac_mp4[stsd_data_start:stsd_data_start + entry_size]

    mdhd = _mov_path(apac_mp4, t[0] + t[2], t[0] + t[1], [b'mdia', b'mdhd'])
    mdhd_body = apac_mp4[mdhd[0] + mdhd[2]:]
    ver = mdhd_body[0]
    if ver == 1:
        timescale = struct.unpack('>I', mdhd_body[20:24])[0]
        duration_mdhd = struct.unpack('>Q', mdhd_body[24:32])[0]
    else:
        timescale = struct.unpack('>I', mdhd_body[12:16])[0]
        duration_mdhd = struct.unpack('>I', mdhd_body[16:20])[0]

    deltas = _mov_stts(apac_mp4, stbl)
    samples = _mov_samples(apac_mp4, t)

    return {
        'stsd_entry': stsd_entry,
        'samples': samples,
        'deltas': deltas,
        'timescale': timescale,
        'duration_mdhd': duration_mdhd,
    }


def _build_chan_box() -> bytes:
    """
    Build QuickTime 'chan' (Channel Layout) box for 4-channel Ambisonic B-Format.
    Layout tag: kAudioChannelLayoutTag_Ambisonic_B_Format = 0x006C0004.
    """
    # size(4) + 'chan'(4) + fullbox(4: ver=0, flags=0) + layoutTag(4) + bitmap(4) + numDesc(4) = 24 bytes
    return struct.pack('>I4sIIII', 24, b'chan', 0, 0x006C0004, 0, 0)


def _build_ngst_box() -> bytes:
    """
    Build Apple 'ngst' (Cinematic Audio Ingest Signaling) atom.
    Validated by CoreMedia's FigAudioFormatDescriptionGetCinematicAudioEffectEligibility:
      - FourCC: 'pipa' (0x70697061)
      - Version: 0x00010000 (v1.0)
      - Flags: 0x00000001 (eligible / enabled)
    """
    # size(4) + 'ngst'(4) + 'pipa'(4) + 0x00010000(4) + 0x00000001(4) = 20 bytes
    return struct.pack('>I4s4sII', 20, b'ngst', b'pipa', 0x00010000, 0x00000001)


def _build_stsd_apac(stsd_entry: bytes) -> bytes:
    """
    Build a complete 'stsd' box containing the APAC sample entry with:
      - dapa: decoder configuration
      - chan: channel layout atom (Ambisonic B-format)
      - ngst: cinematic audio signaling atom
    """
    entry = bytearray(stsd_entry)
    struct.pack_into('>H', entry, 14, 1)  # data-reference-index = 1

    chan_box = _build_chan_box()
    ngst_box = _build_ngst_box()

    full_entry = bytes(entry) + chan_box + ngst_box
    # Update sample entry size header at entry[0:4]
    full_entry = struct.pack('>I', len(full_entry)) + full_entry[4:]

    return _mov_box(b'stsd', _mov_full(0), struct.pack('>I', 1), full_entry)


def _build_mdhd(timescale: int, duration: int, language: int = 0x55C4) -> bytes:
    body = struct.pack('>IIIII', 0, 0, timescale, duration, (language << 16))
    return _mov_box(b'mdhd', _mov_full(0), body)


def _build_hdlr(handler_type: bytes, name: str = '') -> bytes:
    name_bytes = name.encode('utf-8') + b'\x00'
    body = b'\x00\x00\x00\x00' + handler_type + b'\x00' * 12 + name_bytes
    return _mov_box(b'hdlr', _mov_full(0), body)


def _build_smhd() -> bytes:
    return _mov_box(b'smhd', _mov_full(0), b'\x00' * 4)


def _build_dref() -> bytes:
    url_box = _mov_box(b'url ', _mov_full(0, flags=1))
    return _mov_box(b'dref', _mov_full(0), struct.pack('>I', 1), url_box)


def _build_dinf() -> bytes:
    return _mov_box(b'dinf', _build_dref())


def _build_tkhd(track_id: int, duration_movie_units: int,
                flags: int = 0x000002, alternate_group: int = 1,
                volume: int = 0x0100) -> bytes:
    matrix = struct.pack('>9I',
        0x00010000, 0, 0,
        0, 0x00010000, 0,
        0, 0, 0x40000000)
    width_height = struct.pack('>II', 0, 0)
    full_body = struct.pack('>IIIII', 0, 0, track_id, 0, duration_movie_units)
    full_body += b'\x00' * 8
    full_body += struct.pack('>HH', 0, alternate_group)
    full_body += struct.pack('>HH', volume, 0)
    full_body += matrix
    full_body += width_height
    return _mov_box(b'tkhd', bytes([0]) + flags.to_bytes(3, 'big'), full_body)


def _build_tref_fall(fallback_track_id: int) -> bytes:
    """Build 'tref' atom containing 'fall' (audioFallback) reference."""
    fall_box = _mov_box(b'fall', struct.pack('>I', fallback_track_id))
    return _mov_box(b'tref', fall_box)


def _build_apac_trak(
    track_id: int,
    stereo_track_id: int,
    stsd_entry: bytes,
    samples: List[bytes],
    deltas: List[int],
    media_timescale: int,
    movie_duration: int,
    movie_timescale: int,
    sample_data_placeholder: int,
) -> Tuple[bytes, bytes]:
    media_duration = sum(deltas)
    if media_duration == 0 or media_timescale == 0:
        movie_dur = movie_duration
    else:
        movie_dur = int(media_duration * movie_timescale / media_timescale)

    tkhd = _build_tkhd(track_id, movie_dur,
                       flags=0x000002, alternate_group=1, volume=0x0100)
    tref = _build_tref_fall(stereo_track_id)

    stsd = _build_stsd_apac(stsd_entry)
    stts = _mov_stts_box(deltas)
    stsc = _mov_box(b'stsc', _mov_full(0),
                    struct.pack('>I', 1),
                    struct.pack('>III', 1, len(samples), 1))
    sample_sizes = [len(s) for s in samples]
    stsz = _mov_box(b'stsz', _mov_full(0),
                    struct.pack('>II', 0, len(samples)),
                    *[struct.pack('>I', sz) for sz in sample_sizes])
    stco = _mov_box(b'stco', _mov_full(0),
                    struct.pack('>I', 1),
                    struct.pack('>I', sample_data_placeholder))

    stbl = _mov_box(b'stbl', stsd, stts, stsc, stsz, stco)
    smhd = _build_smhd()
    dinf = _build_dinf()
    minf = _mov_box(b'minf', smhd, dinf, stbl)
    mdhd = _build_mdhd(media_timescale, media_duration)
    hdlr = _build_hdlr(b'soun', 'SpatialAudio')
    mdia = _mov_box(b'mdia', mdhd, hdlr, minf)

    trak = _mov_box(b'trak', tkhd, tref, mdia)
    sample_blob = b''.join(samples)
    return trak, sample_blob


def _build_cinematic_audio_metadata_trak(
    track_id: int,
    movie_duration: int,
    movie_timescale: int,
    sample_data_placeholder: int,
    target_track_id: int = 1,
) -> Tuple[bytes, bytes]:
    """
    Build Apple Timed Metadata track (mdta/com.apple.quicktime.cinematic-audio)
    required by NeutrinoCore's +[NUVideoUtilities assetIsCinematicAudio:] and
    PhotosUIEdit's -[PEAdjustmentPreset _isSpatialAudioEditSource:].
    """
    matrix = struct.pack('>9I',
        0x00010000, 0, 0,
        0, 0x00010000, 0,
        0, 0, 0x40000000)
    tkhd_body = struct.pack('>IIIII', 0, 0, track_id, 0, movie_duration)
    tkhd_body += b'\x00' * 8
    tkhd_body += struct.pack('>HH', 0, 0)
    tkhd_body += struct.pack('>HH', 0, 0)
    tkhd_body += matrix
    tkhd_body += struct.pack('>II', 0, 0)
    tkhd = struct.pack('>I4s4s', 12 + len(tkhd_body), b'tkhd', b'\x00\x00\x00\x0f') + tkhd_body

    cdsc_box = struct.pack('>I4sI', 12, b'cdsc', target_track_id)
    tref = struct.pack('>I4s', 8 + len(cdsc_box), b'tref') + cdsc_box

    mdhd_body = struct.pack('>IIIII', 0, 0, movie_timescale, movie_duration, (0x55C4 << 16))
    mdhd = struct.pack('>I4s4s', 12 + len(mdhd_body), b'mdhd', b'\x00\x00\x00\x00') + mdhd_body

    hdlr_mdia_body = (
        b'\x00\x00\x00\x00' +
        b'mhlr' +
        b'meta' +
        b'appl' +
        b'\x00\x00\x00\x01\x00\x00\x00\x00' +
        b'\x13Core Media Metadata'
    )
    hdlr_mdia = struct.pack('>I4s', 8 + len(hdlr_mdia_body), b'hdlr') + hdlr_mdia_body

    gmin_body = b'\x00\x00\x00\x00\x00\x40\x80\x00\x80\x00\x80\x00\x00\x00\x00\x00'
    gmin = struct.pack('>I4s', 8 + len(gmin_body), b'gmin') + gmin_body
    gmhd = struct.pack('>I4s', 8 + len(gmin), b'gmhd') + gmin

    hdlr_minf_body = (
        b'\x00\x00\x00\x00' +
        b'dhlr' +
        b'alis' +
        b'appl' +
        b'\x00\x00\x00\x00\x00\x00\x00\x00' +
        b'\x17Core Media Data Handler'
    )
    hdlr_minf = struct.pack('>I4s', 8 + len(hdlr_minf_body), b'hdlr') + hdlr_minf_body

    alis_box = struct.pack('>I4s4s', 12, b'alis', b'\x00\x00\x00\x01')
    dref = struct.pack('>I4s4sI', 16 + len(alis_box), b'dref', b'\x00\x00\x00\x00', 1) + alis_box
    dinf = struct.pack('>I4s', 8 + len(dref), b'dinf') + dref

    key_val = b'com.apple.quicktime.cinematic-audio'
    keyd = struct.pack('>I4s4s', 12 + len(key_val), b'keyd', b'mdta') + key_val
    dtyp = struct.pack('>I4s8s', 16, b'dtyp', b'\x00' * 8)
    keys_payload = struct.pack('>II', len(keyd) + len(dtyp) + 8, 1) + keyd + dtyp
    keys_box = struct.pack('>I4s', 8 + len(keys_payload), b'keys') + keys_payload

    mebx_body = b'\x00' * 6 + struct.pack('>H', 1) + keys_box
    mebx = struct.pack('>I4s', 8 + len(mebx_body), b'mebx') + mebx_body

    stsd = struct.pack('>I4s4sI', 16 + len(mebx), b'stsd', b'\x00\x00\x00\x00', 1) + mebx

    stts_body = struct.pack('>II', 1, movie_duration)
    stts = struct.pack('>I4s4sI', 16 + len(stts_body), b'stts', b'\x00\x00\x00\x00', 1) + stts_body

    stsc_body = struct.pack('>III', 1, 1, 1)
    stsc = struct.pack('>I4s4sI', 16 + len(stsc_body), b'stsc', b'\x00\x00\x00\x00', 1) + stsc_body

    stsz_body = struct.pack('>II', 24, 1)
    stsz = struct.pack('>I4s4s', 12 + len(stsz_body), b'stsz', b'\x00\x00\x00\x00') + stsz_body

    stco_body = struct.pack('>I', sample_data_placeholder)
    stco = struct.pack('>I4s4sI', 16 + len(stco_body), b'stco', b'\x00\x00\x00\x00', 1) + stco_body

    stbl = struct.pack('>I4s', 8 + len(stsd) + len(stts) + len(stsc) + len(stsz) + len(stco), b'stbl') + stsd + stts + stsc + stsz + stco
    minf = struct.pack('>I4s', 8 + len(gmhd) + len(hdlr_minf) + len(dinf) + len(stbl), b'minf') + gmhd + hdlr_minf + dinf + stbl
    mdia = struct.pack('>I4s', 8 + len(mdhd) + len(hdlr_mdia) + len(minf), b'mdia') + mdhd + hdlr_mdia + minf
    trak = struct.pack('>I4s', 8 + len(tkhd) + len(tref) + len(mdia), b'trak') + tkhd + tref + mdia

    sample_payload = struct.pack('>II', 24, 1) + b'\x01\x00\x00\x00' + b'\x00' * 12
    return trak, sample_payload


# ---------------------------------------------------------------------------
# Metadata Container Construction
# ---------------------------------------------------------------------------

def _build_qt_meta(model: str, audio_mix_mode: str) -> bytes:
    """Build QuickTime moov/meta box in the mdta namespace."""
    keys_data = {
        b'com.apple.quicktime.model':    model,
        b'com.apple.quicktime.make':     'Apple',
        b'com.apple.quicktime.software': '27.2',
        b'com.apple.photos.audiomix':    (
            f'enabled=1;default_mode={audio_mix_mode};'
            'modes=Standard,In-Frame,Studio,Cinematic'
        ),
    }

    key_entries = []
    ilst_entries = []
    for idx, (key_name, value) in enumerate(keys_data.items(), start=1):
        key_entry = struct.pack('>I4s', 8 + len(key_name), b'mdta') + key_name
        key_entries.append(key_entry)

        value_bytes = value.encode('utf-8')
        data_box = struct.pack('>I4sII', 16 + len(value_bytes), b'data', 1, 0) + value_bytes
        ilst_entry = struct.pack('>I', 8 + len(data_box)) + struct.pack('>I', idx) + data_box
        ilst_entries.append(ilst_entry)

    keys_box = _mov_box(b'keys',
                        _mov_full(0),
                        struct.pack('>I', len(key_entries)),
                        *key_entries)
    ilst_box = _mov_box(b'ilst', *ilst_entries)
    hdlr = _build_hdlr(b'mdta', '')

    return _mov_box(b'meta', hdlr, keys_box, ilst_box)


def _patch_stereo_track_tkhd(video_bytes: bytes, audio_trak) -> bytes:
    """Set alternate_group = 1 and flags = 0x000003 on the stereo audio track."""
    p, s, h = audio_trak
    trak_raw = bytearray(video_bytes[p:p + s])
    tkhd = _mov_child(video_bytes, p + h, p + s, b'tkhd')
    if tkhd is None:
        return bytes(trak_raw)
    tp, ts_box, th = tkhd
    rel = tp - p
    ver = trak_raw[rel + th]

    # Flags: bytes 1-3 of fullbox = 0x000003
    trak_raw[rel + th + 1] = 0x00
    trak_raw[rel + th + 2] = 0x00
    trak_raw[rel + th + 3] = 0x03

    # alternate_group field offset
    if ver == 0:
        ag_off = rel + th + 4 + 20 + 8 + 2
    else:
        ag_off = rel + th + 4 + 32 + 8 + 2
    struct.pack_into('>H', trak_raw, ag_off, 1)
    return bytes(trak_raw)


# ---------------------------------------------------------------------------
# Main Unlock Pipeline
# ---------------------------------------------------------------------------

_PLACEHOLDER_TAG = 0xDEAD0000

def unlock_video_spatial_audio(
    video_bytes: bytes,
    model: str = 'iPhone 17 Pro Max',
    audio_mix_mode: str = 'In-Frame',
) -> bytes:
    """
    Inject Spatial Audio APAC stream, TN3177 alternate groups, and Photos Audio Mix
    metadata into a QuickTime MOV/MP4 video.
    """
    # Normalize mode to proper Title-Case matching Apple's internal presets
    mode_map = {
        'in-frame': 'In-Frame',
        'standard': 'Standard',
        'studio': 'Studio',
        'cinematic': 'Cinematic',
    }
    audio_mix_mode = mode_map.get(str(audio_mix_mode).lower(), 'In-Frame')

    # Ensure device model is Audio-Mix capable (iPhone 16 or newer)
    if not any(x in str(model) for x in ['16', '17', '18', '19', '20', 'Ultra', 'Vision']):
        model = 'iPhone 17 Pro Max'
    # 1. Parse input container from original bytes
    moov, tracks = _mov_tracks(video_bytes)
    mp, ms, mh = moov

    video_trak = next((t for t in tracks if _mov_handler(video_bytes, t) == b'vide'), None)
    audio_trak = next((t for t in tracks if _mov_handler(video_bytes, t) == b'soun'), None)

    if video_trak is None:
        raise RuntimeError("No video track found in input MOV")

    # Locate mdat offset in the original file
    mdat_offset = None
    for p_box, s_box, h_box, t_box in _mov_boxes(video_bytes, 0, len(video_bytes)):
        if t_box == b'mdat':
            mdat_offset = p_box
            break
    if mdat_offset is None:
        mdat_offset = mp + ms

    # Movie timing from mvhd
    mvhd = _mov_child(video_bytes, mp + mh, mp + ms, b'mvhd')
    mvhd_body = video_bytes[mvhd[0] + mvhd[2]:]
    mvhd_ver = mvhd_body[0]
    if mvhd_ver == 1:
        movie_timescale = struct.unpack('>I', mvhd_body[28:32])[0]
        movie_duration  = struct.unpack('>Q', mvhd_body[32:40])[0]
    else:
        movie_timescale = struct.unpack('>I', mvhd_body[12:16])[0]
        movie_duration  = struct.unpack('>I', mvhd_body[16:20])[0]

    duration_secs = movie_duration / movie_timescale if movie_timescale else 0

    # 2. Extract or synthesize audio from ORIGINAL bytes (before ftyp brand modification)
    print(f"[video_spatial_engine] Processing audio ({duration_secs:.2f}s)...")
    if audio_trak is not None:
        stereo_pcm, sr = _decode_audio_to_pcm(video_bytes)
    else:
        stereo_pcm, sr = b'', 48000

    if stereo_pcm:
        wav_4ch = _build_ambisonics_wav(stereo_pcm, sr)
    else:
        wav_4ch = _silence_wav(max(0.1, duration_secs))

    # 3. Encode APAC via afconvert
    print("[video_spatial_engine] Encoding APAC via afconvert...")
    apac_mp4 = _encode_apac(wav_4ch)

    # 4. Extract APAC track components
    apac_info = vse_extract = _extract_apac_track(apac_mp4)
    samples = apac_info['samples']

    # Canonical Apple track IDs:
    #   Track 1: Video (ID=1)
    #   Track 2: Stereo fallback audio (ID=2)
    #   Track 3: Spatial APAC audio (ID=3)
    #   Track 4: Cinematic Audio Metadata (ID=4)
    #   Track 5+: Any remaining metadata tracks (excluding Live Photo)
    stereo_track_id = 2
    apac_track_id = 3
    cinematic_meta_track_id = 4
    PLACEHOLDER_APAC = _PLACEHOLDER_TAG + apac_track_id
    PLACEHOLDER_META = _PLACEHOLDER_TAG + cinematic_meta_track_id

    # 5. Build APAC trak with chan and ngst extension atoms
    media_duration = sum(apac_info['deltas'])
    movie_dur = int(media_duration * movie_timescale / apac_info['timescale']) if apac_info['timescale'] else movie_duration

    apac_trak, apac_sample_blob = _build_apac_trak(
        track_id          = apac_track_id,
        stereo_track_id   = stereo_track_id,
        stsd_entry        = apac_info['stsd_entry'],
        samples           = samples,
        deltas            = apac_info['deltas'],
        media_timescale   = apac_info['timescale'],
        movie_duration    = movie_dur,
        movie_timescale   = movie_timescale,
        sample_data_placeholder = PLACEHOLDER_APAC,
    )

    cinematic_meta_trak, meta_sample_payload = _build_cinematic_audio_metadata_trak(
        track_id          = cinematic_meta_track_id,
        movie_duration    = movie_duration,
        movie_timescale   = movie_timescale,
        sample_data_placeholder = PLACEHOLDER_META,
        target_track_id   = 1,
    )

    # 6. Rebuild moov preserving strict track order:
    #    vide (Track 1) -> stereo soun (Track 2) -> apac soun (Track 3) ->
    #    cinematic audio meta (Track 4) -> metadata (Track 5+)
    #    Live Photo metadata tracks (com.apple.quicktime.live-photo-info) are stripped so Photos
    #    app categorizes the file strictly as a Video (type 2) rather than a Live Photo micro-video.
    new_meta = _build_qt_meta(model, audio_mix_mode)

    video_traks = []
    audio_traks = []
    other_traks = []
    mvhd_raw = None

    for p, s, h, t in _mov_boxes(video_bytes, mp + mh, mp + ms):
        raw = video_bytes[p:p + s]
        if t == b'mvhd':
            mvhd_raw = raw
        elif t == b'trak':
            handler = _mov_handler(video_bytes, (p, s, h))
            # Filter out Live Photo metadata tracks
            if b'live-photo-info' in raw or b'live-photo' in raw:
                print("[video_spatial_engine] Stripping Live Photo metadata track...")
                continue
            if handler == b'vide':
                video_traks.append(raw)
            elif handler == b'soun':
                audio_traks.append(raw)
            else:
                other_traks.append(raw)
        elif t in (b'meta', b'udta'):
            continue  # Replaced with updated new_meta

    # Patch stereo audio track: flags = 0x000003, alternate_group = 1, track_id = 2
    patched_audio_traks = []
    for raw in audio_traks:
        tba = bytearray(raw)
        tkhd_child = _mov_child(raw, 8, len(raw), b'tkhd')
        if tkhd_child:
            tp, ts, th = tkhd_child
            v = tba[tp + th]
            # Flags = 0x000003
            tba[tp + th + 1] = 0x00
            tba[tp + th + 2] = 0x00
            tba[tp + th + 3] = 0x03
            # track_id = 2
            id_off = tp + th + 4 + (16 if v == 1 else 8)
            struct.pack_into('>I', tba, id_off, stereo_track_id)
            # alternate_group = 1
            ag_off = tp + th + 4 + (32 if v == 1 else 20) + 8 + 2
            struct.pack_into('>H', tba, ag_off, 1)
        patched_audio_traks.append(bytes(tba))

    # Renumber subsequent metadata tracks consecutively starting from Track 5
    next_id = 5
    patched_other_traks = []
    for raw in other_traks:
        tba = bytearray(raw)
        tkhd_child = _mov_child(raw, 8, len(raw), b'tkhd')
        if tkhd_child:
            tp, ts, th = tkhd_child
            v = tba[tp + th]
            id_off = tp + th + 4 + (16 if v == 1 else 8)
            struct.pack_into('>I', tba, id_off, next_id)
            next_id += 1
        patched_other_traks.append(bytes(tba))

    parts = []
    if mvhd_raw:
        patched_mvhd = mvhd_raw[:-4] + struct.pack('>I', next_id)
        parts.append(patched_mvhd)

    parts.extend(video_traks)
    parts.extend(patched_audio_traks)
    parts.append(apac_trak)
    parts.append(cinematic_meta_trak)
    parts.extend(patched_other_traks)
    parts.append(new_meta)

    new_moov = _mov_box(b'moov', *parts)

    # 7. Update ftyp in pre_moov to an ISO-BMFF brand (iso4)
    # MediaToolbox bundles audio sample entries into VerbatimSampleDescription when ftyp
    # major brand is 'qt  ', skipping SampleDescriptionExtensionAtoms (chan, ngst).
    # Declaring 'iso4' enables CoreMedia's FigAudioFormatDescriptionGetCinematicAudioEffectEligibility.
    pre_moov = bytearray(video_bytes[:mp])
    for p, s, h, t in _mov_boxes(pre_moov, 0, min(len(pre_moov), 1024)):
        if t == b'ftyp':
            if pre_moov[p+h : p+h+4] == b'qt  ':
                pre_moov[p+h : p+h+4] = b'iso4'
            for comp_off in range(p + h + 8, p + s, 4):
                if pre_moov[comp_off : comp_off + 4] == b'qt  ':
                    pre_moov[comp_off : comp_off + 4] = b'iso4'
            print("[video_spatial_engine] Patched pre_moov ftyp brand to iso4")
            break
    pre_moov = bytes(pre_moov)

    # 8. Offset calculations for stco / co64
    old_moov_size = ms
    new_moov_size = len(new_moov)

    # If mdat is before moov, mdat did not move -> stco_delta = 0
    # If mdat is after moov, mdat shifted by (new_moov_size - old_moov_size)
    if mdat_offset < mp:
        stco_delta = 0
        apac_data_offset = len(pre_moov) + new_moov_size + len(video_bytes[mp+ms:]) + 8
    else:
        stco_delta = new_moov_size - old_moov_size
        apac_data_offset = len(pre_moov) + new_moov_size + (len(video_bytes) - mp - ms) + 8

    meta_data_offset = apac_data_offset + len(apac_sample_blob)

    # Patch stco / co64 boxes in new_moov
    new_moov_ba = bytearray(new_moov)
    for box_name, entry_fmt, entry_sz in [(b'stco', '>I', 4), (b'co64', '>Q', 8)]:
        idx = 0
        while True:
            pos = new_moov_ba.find(box_name, idx)
            if pos == -1:
                break
            if pos < 4:
                idx = pos + 1
                continue
            box_start = pos - 4
            box_size = struct.unpack('>I', new_moov_ba[box_start:box_start+4])[0]
            if box_size < 16 or box_start + box_size > len(new_moov_ba):
                idx = pos + 1
                continue
            body_start = pos + 8  # skip box header and fullbox ver/flags
            count = struct.unpack('>I', new_moov_ba[body_start:body_start+4])[0]
            body_start += 4
            for i in range(count):
                off = struct.unpack(entry_fmt, new_moov_ba[body_start + i*entry_sz:body_start + (i+1)*entry_sz])[0]
                if off == PLACEHOLDER_APAC:
                    struct.pack_into(entry_fmt, new_moov_ba, body_start + i*entry_sz, apac_data_offset)
                elif off == PLACEHOLDER_META:
                    struct.pack_into(entry_fmt, new_moov_ba, body_start + i*entry_sz, meta_data_offset)
                elif off > 0 and off < _PLACEHOLDER_TAG:
                    if stco_delta != 0:
                        struct.pack_into(entry_fmt, new_moov_ba, body_start + i*entry_sz, off + stco_delta)
            idx = pos + 4

    new_moov = bytes(new_moov_ba)

    # 9. Assemble final QuickTime/ISO container
    post_moov = video_bytes[mp + ms:]
    combined_mdat = _mov_box(b'mdat', apac_sample_blob + meta_sample_payload)

    result = pre_moov + new_moov + post_moov + combined_mdat
    print(f"[video_spatial_engine] Successfully synthesized {len(result)} bytes "
          f"(tracks: {next_id-1}, stco_delta: {stco_delta:+}, apac_offset: {apac_data_offset})")
    return result


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print("Usage: video_spatial_engine.py <in.mov> <out.mov> [model] [audio_mix_mode]")
        sys.exit(1)
    in_bytes = open(sys.argv[1], 'rb').read()
    model_arg = sys.argv[3] if len(sys.argv) > 3 else 'iPhone 17 Pro Max'
    mode_arg  = sys.argv[4] if len(sys.argv) > 4 else 'In-Frame'
    out_bytes = unlock_video_spatial_audio(in_bytes, model_arg, mode_arg)
    open(sys.argv[2], 'wb').write(out_bytes)
    print(f"Done: {sys.argv[1]} -> {sys.argv[2]} ({len(out_bytes)} bytes)")
