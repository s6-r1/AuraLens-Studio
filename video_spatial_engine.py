#!/usr/bin/env python3
"""
video_spatial_engine.py
=======================
Synthesizes Apple Spatial Audio (APAC) + Audio Mix timed metadata tracks into
QuickTime MOV/MP4 videos via the native AVAssetWriter pipeline (`spatial_muxer`)
followed by container atom patching (`ngst` signaling atom and QuickTime
`com.apple.photos.audiomix` metadata).

Architecture & Specifications:
  1. Two audio tracks in alternate_group = 1 (created natively by AVAssetWriter):
       - Track 2 (Stereo AAC fallback): 48 kHz stereo AAC, enabled, default in group
       - Track 3 (Spatial APAC):        48 kHz 4-channel HOA_ACN_SN3D APAC with
                                        AVEncoderContentSource = AppleCapture_Spatial (2),
                                        alternate, tref/fall -> Track 2
  2. Track 4 (Cinematic Audio Timed Metadata):
       - Handler: 'meta' / 'mebx', identifier: mdta/com.apple.quicktime.cinematic-audio
       - tref/cdsc -> Track 3 (APAC track ID)
       - Sample payload: 394-byte 'cina' / 'cnhd' / 'cnpm' blob with all 44
         AUAudioMix tuning & EQ parameters accepted by AudioDSP ParseBlob()
  3. APAC Sample Entry Extensions:
       - dapa: APAC decoder configuration (generated natively by AVAssetWriter)
       - ngst: Apple Ingest Signaling atom ('pipa', v0x00010000, flag 0x00000001)
               required by CNAssetSpatialAudioInfo.checkIfContainsSpatialAudio
  4. Container Metadata (moov/meta, mdta namespace):
       - com.apple.quicktime.make ("Apple"), model, software ("27.2")
       - com.apple.photos.audiomix ("enabled=1;default_mode=...;modes=Standard,In-Frame,Studio,Cinematic")
       - Preserves non-Live-Photo creationDate & location metadata while stripping
         Live Photo micro-video tracks.
"""

import os
import sys
import struct
import tempfile
import subprocess
from pathlib import Path
from typing import Dict, List, Optional, Tuple

_DIR = Path(__file__).parent.resolve()
sys.path.insert(0, str(_DIR))


# ---------------------------------------------------------------------------
# Cinematic Audio Metadata ('cina') & Signaling ('ngst') Builders
# ---------------------------------------------------------------------------

def _build_cinematic_audio_cina_blob() -> bytes:
    """
    Build the 394-byte QuickTime 'cina' metadata payload expected by macOS/iOS
    AudioDSP AUAudioMix ParseBlob() for Spatial Audio Mix rendering.
    """
    params: List[Tuple[bytes, float]] = [
        (b'RmxA', 0.5),
        (b'DLvl', 0.0),
        (b'ALvl', 0.0),
        (b'DLds', -21.0),
        (b'ALds', -21.0),
        (b'RLds', -21.0),
        (b'kpip', 0.0),
        (b'avEQ', 0.0),
        (b'ahpf', 20.0),
        (b'ab1f', 100.0), (b'ab1G', 0.0), (b'ab1Q', 0.707),
        (b'ab2f', 500.0), (b'ab2G', 0.0), (b'ab2Q', 0.707),
        (b'ab3f', 2000.0), (b'ab3G', 0.0), (b'ab3Q', 0.707),
        (b'ab4f', 8000.0), (b'ab4G', 0.0), (b'ab4Q', 0.707),
        (b'dhpf', 20.0),
        (b'db1f', 200.0), (b'db1G', 0.0), (b'db1Q', 0.707),
        (b'db2f', 1000.0), (b'db2G', 0.0), (b'db2Q', 0.707),
        (b'db3f', 4000.0), (b'db3G', 0.0), (b'db3Q', 0.707),
        (b'bhpf', 20.0),
        (b'bb1f', 100.0), (b'bb1G', 0.0), (b'bb1Q', 0.707),
        (b'bb2f', 500.0), (b'bb2G', 0.0), (b'bb2Q', 0.707),
        (b'bb3f', 2000.0), (b'bb3G', 0.0), (b'bb3Q', 0.707),
        (b'bb4f', 8000.0), (b'bb4G', 0.0), (b'bb4Q', 0.707),
    ]
    cnhd = struct.pack('>I4sIII', 20, b'cnhd', 0, 0, 0)
    body = b''.join(struct.pack('>4sf', k, v) for k, v in params)
    cnpm = struct.pack('>I4sIH', 14 + len(body), b'cnpm', 0, len(params)) + body
    return struct.pack('>I4s', 8 + len(cnhd) + len(cnpm), b'cina') + cnhd + cnpm


def _build_ngst_box() -> bytes:
    """
    Build Apple 'ngst' (Cinematic Audio Ingest Signaling) atom (20 bytes):
      - FourCC: 'pipa' (0x70697061)
      - Version: 0x00010000
      - Flags: 0x00000001
    """
    return struct.pack('>I4s4sII', 20, b'ngst', b'pipa', 0x00010000, 0x00000001)


# ---------------------------------------------------------------------------
# QuickTime Box Parsing & Tree Patching Helpers (32-bit & 64-bit safe)
# ---------------------------------------------------------------------------

def _iter_boxes(buf: bytes, start: int, end: int):
    """Yield (pos, size, hdr_size, box_type) for boxes within [start, end)."""
    pos = start
    while pos + 8 <= end:
        sz32, box_type = struct.unpack('>I4s', buf[pos:pos + 8])
        hdr_size = 8
        if sz32 == 1:
            if pos + 16 > end:
                break
            box_size = struct.unpack('>Q', buf[pos + 8:pos + 16])[0]
            hdr_size = 16
        elif sz32 == 0:
            box_size = end - pos
        else:
            box_size = sz32
        if box_size < hdr_size or pos + box_size > end:
            break
        yield pos, box_size, hdr_size, box_type
        pos += box_size


def _update_box_size(ba: bytearray, box_pos: int, hdr_size: int, new_size: int) -> None:
    """Update a box's 32-bit or 64-bit size field in place."""
    if hdr_size == 16:
        struct.pack_into('>Q', ba, box_pos + 8, new_size)
    else:
        struct.pack_into('>I', ba, box_pos, new_size)


def _splice_with_ancestors(
    buf: bytes,
    ancestors: List[Tuple[int, int, int]],
    replace_start: int,
    replace_end: int,
    replacement: bytes,
) -> bytes:
    """
    Replace buf[replace_start:replace_end] with `replacement` and adjust the size
    of every ancestor box in `ancestors` (each a (pos, size, hdr_size) tuple).
    """
    delta = len(replacement) - (replace_end - replace_start)
    if delta == 0 and buf[replace_start:replace_end] == replacement:
        return buf
    ba = bytearray(buf)
    if delta != 0:
        for anc_pos, anc_size, anc_hdr in ancestors:
            _update_box_size(ba, anc_pos, anc_hdr, anc_size + delta)
    ba[replace_start:replace_end] = replacement
    return bytes(ba)


def _inject_ngst_into_mov(mov_bytes: bytes) -> bytes:
    """
    Inject the 20-byte 'ngst' atom into the APAC AudioSampleEntry inside moov/trak/.../stsd
    unless 'ngst' is already present.
    """
    moov_info = next((b for b in _iter_boxes(mov_bytes, 0, len(mov_bytes)) if b[3] == b'moov'), None)
    if moov_info is None:
        raise RuntimeError("Missing 'moov' atom in spatial_muxer output")
    moov_pos, moov_sz, moov_hdr, _ = moov_info

    for trak_pos, trak_sz, trak_hdr, trak_t in _iter_boxes(mov_bytes, moov_pos + moov_hdr, moov_pos + moov_sz):
        if trak_t != b'trak':
            continue
        mdia = next((b for b in _iter_boxes(mov_bytes, trak_pos + trak_hdr, trak_pos + trak_sz) if b[3] == b'mdia'), None)
        if mdia is None:
            continue
        mdia_pos, mdia_sz, mdia_hdr, _ = mdia
        minf = next((b for b in _iter_boxes(mov_bytes, mdia_pos + mdia_hdr, mdia_pos + mdia_sz) if b[3] == b'minf'), None)
        if minf is None:
            continue
        minf_pos, minf_sz, minf_hdr, _ = minf
        stbl = next((b for b in _iter_boxes(mov_bytes, minf_pos + minf_hdr, minf_pos + minf_sz) if b[3] == b'stbl'), None)
        if stbl is None:
            continue
        stbl_pos, stbl_sz, stbl_hdr, _ = stbl
        stsd = next((b for b in _iter_boxes(mov_bytes, stbl_pos + stbl_hdr, stbl_pos + stbl_sz) if b[3] == b'stsd'), None)
        if stsd is None:
            continue
        stsd_pos, stsd_sz, stsd_hdr, _ = stsd

        # stsd is a FullBox: version/flags (4) + entry_count (4)
        entries_start = stsd_pos + stsd_hdr + 8
        for entry_pos, entry_sz, entry_hdr, entry_t in _iter_boxes(mov_bytes, entries_start, stsd_pos + stsd_sz):
            if entry_t != b'apac':
                continue

            # Determine AudioSampleEntry fixed header size from version field at +16
            ae_ver = struct.unpack('>H', mov_bytes[entry_pos + 16:entry_pos + 18])[0]
            fixed_hdr = 72 if ae_ver == 2 else (52 if ae_ver == 1 else 36)

            already_has_ngst = any(
                sub_t == b'ngst'
                for _, _, _, sub_t in _iter_boxes(mov_bytes, entry_pos + fixed_hdr, entry_pos + entry_sz)
            )
            if already_has_ngst:
                return mov_bytes

            ngst = _build_ngst_box()
            ancestors = [
                (moov_pos, moov_sz, moov_hdr),
                (trak_pos, trak_sz, trak_hdr),
                (mdia_pos, mdia_sz, mdia_hdr),
                (minf_pos, minf_sz, minf_hdr),
                (stbl_pos, stbl_sz, stbl_hdr),
                (stsd_pos, stsd_sz, stsd_hdr),
                (entry_pos, entry_sz, entry_hdr),
            ]
            insert_at = entry_pos + entry_sz
            return _splice_with_ancestors(mov_bytes, ancestors, insert_at, insert_at, ngst)

    raise RuntimeError("Missing 'apac' sample entry in spatial_muxer output")


def _inject_audiomix_meta_into_mov(mov_bytes: bytes, audio_mix_mode: str) -> bytes:
    """
    Merge 'com.apple.photos.audiomix' into moov/meta (mdta keys/ilst) while preserving
    all existing metadata entries (make, model, software, creationDate, location).
    """
    moov_info = next((b for b in _iter_boxes(mov_bytes, 0, len(mov_bytes)) if b[3] == b'moov'), None)
    if moov_info is None:
        raise RuntimeError("Missing 'moov' atom")
    moov_pos, moov_sz, moov_hdr, _ = moov_info

    key_name = b'com.apple.photos.audiomix'
    value_bytes = (
        f'enabled=1;default_mode={audio_mix_mode};'
        'modes=Standard,In-Frame,Studio,Cinematic'
    ).encode('utf-8')
    data_box = struct.pack('>I4sII', 16 + len(value_bytes), b'data', 1, 0) + value_bytes

    meta_info = next((b for b in _iter_boxes(mov_bytes, moov_pos + moov_hdr, moov_pos + moov_sz) if b[3] == b'meta'), None)
    if meta_info is None:
        # Build a fresh QuickTime meta box at the end of moov
        hdlr_body = b'\x00\x00\x00\x00' + b'\x00\x00\x00\x00' + b'mdta' + b'\x00' * 12 + b'\x00'
        hdlr = struct.pack('>I4s', 8 + len(hdlr_body), b'hdlr') + hdlr_body
        key_entry = struct.pack('>I4s', 8 + len(key_name), b'mdta') + key_name
        keys_box = struct.pack('>I4sII', 16 + len(key_entry), b'keys', 0, 1) + key_entry
        ilst_entry = struct.pack('>II', 8 + len(data_box), 1) + data_box
        ilst_box = struct.pack('>I4s', 8 + len(ilst_entry), b'ilst') + ilst_entry
        meta_body = hdlr + keys_box + ilst_box
        meta_box = struct.pack('>I4s', 8 + len(meta_body), b'meta') + meta_body
        insert_at = moov_pos + moov_sz
        return _splice_with_ancestors(
            mov_bytes, [(moov_pos, moov_sz, moov_hdr)], insert_at, insert_at, meta_box
        )

    meta_pos, meta_sz, meta_hdr, _ = meta_info
    meta_content_start = meta_pos + meta_hdr
    meta_prefix = b''
    # Handle both QuickTime 'meta' (children immediately follow header) and ISO BMFF FullBox 'meta'
    if mov_bytes[meta_content_start:meta_content_start + 4] == b'\x00\x00\x00\x00':
        meta_prefix = b'\x00\x00\x00\x00'
        meta_content_start += 4

    meta_children = list(_iter_boxes(mov_bytes, meta_content_start, meta_pos + meta_sz))
    keys_info = next((b for b in meta_children if b[3] == b'keys'), None)
    ilst_info = next((b for b in meta_children if b[3] == b'ilst'), None)

    if keys_info is None or ilst_info is None:
        raise RuntimeError("Existing 'meta' atom is missing 'keys' or 'ilst'")

    # Parse existing keys
    kp, ks, kh, _ = keys_info
    key_count = struct.unpack('>I', mov_bytes[kp + kh + 4:kp + kh + 8])[0]
    raw_keys: List[bytes] = []
    pos = kp + kh + 8
    target_idx: Optional[int] = None
    for idx in range(1, key_count + 1):
        ksz = struct.unpack('>I', mov_bytes[pos:pos + 4])[0]
        raw_k = mov_bytes[pos:pos + ksz]
        raw_keys.append(raw_k)
        if mov_bytes[pos + 4:pos + 8] == b'mdta' and mov_bytes[pos + 8:pos + ksz] == key_name:
            target_idx = idx
        pos += ksz

    if target_idx is None:
        raw_keys.append(struct.pack('>I4s', 8 + len(key_name), b'mdta') + key_name)
        target_idx = len(raw_keys)

    keys_payload = b''.join(raw_keys)
    new_keys = struct.pack('>I4sII', 16 + len(keys_payload), b'keys', 0, len(raw_keys)) + keys_payload

    # Parse existing ilst items and replace or append target_idx
    ip, isz, ih, _ = ilst_info
    raw_ilst: List[bytes] = []
    replaced = False
    pos = ip + ih
    new_ilst_item = struct.pack('>II', 8 + len(data_box), target_idx) + data_box
    while pos + 8 <= ip + isz:
        esz, eidx = struct.unpack('>II', mov_bytes[pos:pos + 8])
        if esz < 8 or pos + esz > ip + isz:
            break
        if eidx == target_idx:
            raw_ilst.append(new_ilst_item)
            replaced = True
        else:
            raw_ilst.append(mov_bytes[pos:pos + esz])
        pos += esz
    if not replaced:
        raw_ilst.append(new_ilst_item)

    ilst_payload = b''.join(raw_ilst)
    new_ilst = struct.pack('>I4s', 8 + len(ilst_payload), b'ilst') + ilst_payload

    # Reassemble meta children preserving order and any other sub-boxes (e.g. hdlr)
    rebuilt_children: List[bytes] = []
    for cp, csz, _, ct in meta_children:
        if ct == b'keys':
            rebuilt_children.append(new_keys)
        elif ct == b'ilst':
            rebuilt_children.append(new_ilst)
        else:
            rebuilt_children.append(mov_bytes[cp:cp + csz])

    new_meta_body = meta_prefix + b''.join(rebuilt_children)
    if meta_hdr == 16:
        new_meta = struct.pack('>I4sQ', 1, b'meta', 16 + len(new_meta_body)) + new_meta_body
    else:
        new_meta = struct.pack('>I4s', 8 + len(new_meta_body), b'meta') + new_meta_body

    return _splice_with_ancestors(
        mov_bytes, [(moov_pos, moov_sz, moov_hdr)], meta_pos, meta_pos + meta_sz, new_meta
    )


def _shift_chunk_offsets_if_needed(mov_bytes: bytes, old_moov_end: int, delta: int) -> bytes:
    """
    If 'moov' appeared before 'mdat', shift all stco/co64 entries inside 'moov' by `delta`.
    """
    if delta == 0:
        return mov_bytes
    mdat_info = next((b for b in _iter_boxes(mov_bytes, 0, len(mov_bytes)) if b[3] == b'mdat'), None)
    moov_info = next((b for b in _iter_boxes(mov_bytes, 0, len(mov_bytes)) if b[3] == b'moov'), None)
    if mdat_info is None or moov_info is None:
        return mov_bytes
    if mdat_info[0] < moov_info[0]:
        return mov_bytes  # mdat precedes moov; chunk offsets unchanged

    moov_pos, moov_sz, moov_hdr, _ = moov_info
    ba = bytearray(mov_bytes)
    for trak_pos, trak_sz, trak_hdr, trak_t in _iter_boxes(mov_bytes, moov_pos + moov_hdr, moov_pos + moov_sz):
        if trak_t != b'trak':
            continue
        mdia = next((b for b in _iter_boxes(mov_bytes, trak_pos + trak_hdr, trak_pos + trak_sz) if b[3] == b'mdia'), None)
        if not mdia:
            continue
        minf = next((b for b in _iter_boxes(mov_bytes, mdia[0] + mdia[2], mdia[0] + mdia[1]) if b[3] == b'minf'), None)
        if not minf:
            continue
        stbl = next((b for b in _iter_boxes(mov_bytes, minf[0] + minf[2], minf[0] + minf[1]) if b[3] == b'stbl'), None)
        if not stbl:
            continue
        for sub_pos, sub_sz, sub_hdr, sub_t in _iter_boxes(mov_bytes, stbl[0] + stbl[2], stbl[0] + stbl[1]):
            if sub_t == b'stco':
                count = struct.unpack('>I', ba[sub_pos + sub_hdr + 4:sub_pos + sub_hdr + 8])[0]
                base = sub_pos + sub_hdr + 8
                for i in range(count):
                    off = struct.unpack_from('>I', ba, base + i * 4)[0]
                    if off >= old_moov_end:
                        struct.pack_into('>I', ba, base + i * 4, off + delta)
            elif sub_t == b'co64':
                count = struct.unpack('>I', ba[sub_pos + sub_hdr + 4:sub_pos + sub_hdr + 8])[0]
                base = sub_pos + sub_hdr + 8
                for i in range(count):
                    off = struct.unpack_from('>Q', ba, base + i * 8)[0]
                    if off >= old_moov_end:
                        struct.pack_into('>Q', ba, base + i * 8, off + delta)
    return bytes(ba)


# ---------------------------------------------------------------------------
# Spatial Muxer Binary Resolution
# ---------------------------------------------------------------------------

def _find_or_build_spatial_muxer() -> str:
    """
    Locate compiled `spatial_muxer` executable, or compile `spatial_muxer.swift`
    on the fly into a cached temp binary.
    """
    candidates = [
        _DIR / 'spatial_muxer',
        _DIR.parent.parent / 'MacOS' / 'spatial_muxer',
    ]
    for cand in candidates:
        if cand.is_file() and os.access(cand, os.X_OK):
            return str(cand)

    swift_src = _DIR / 'spatial_muxer.swift'
    if not swift_src.is_file():
        raise RuntimeError("Missing spatial_muxer binary and spatial_muxer.swift source")

    cached_bin = Path(tempfile.gettempdir()) / 'auralens_spatial_muxer'
    needs_compile = (
        not cached_bin.is_file()
        or cached_bin.stat().st_mtime < swift_src.stat().st_mtime
    )
    if needs_compile:
        print("[video_spatial_engine] Compiling spatial_muxer.swift on first run...")
        mod_cache = Path(tempfile.gettempdir()) / 'auralens_swift_modcache'
        mod_cache.mkdir(parents=True, exist_ok=True)
        res = subprocess.run(
            [
                'swiftc', '-O',
                '-module-cache-path', str(mod_cache),
                '-framework', 'Foundation',
                '-framework', 'AVFoundation',
                '-framework', 'CoreMedia',
                str(swift_src),
                '-o', str(cached_bin),
            ],
            capture_output=True,
            text=True,
            timeout=120,
        )
        if res.returncode != 0:
            raise RuntimeError(f"Failed to compile spatial_muxer.swift: {res.stderr}")

    return str(cached_bin)


# ---------------------------------------------------------------------------
# Main Unlock Pipeline
# ---------------------------------------------------------------------------

def _detect_input_suffix(video_bytes: bytes) -> str:
    """Detect QuickTime MOV vs MP4/M4V from container header."""
    header = video_bytes[:32]
    if b'qt  ' in header:
        return '.mov'
    return '.mp4'


def unlock_video_spatial_audio(
    video_bytes: bytes,
    model: str = 'iPhone 17 Pro Max',
    audio_mix_mode: str = 'In-Frame',
) -> bytes:
    """
    Synthesize Spatial Audio (APAC) + Cinematic Audio Mix metadata into a QuickTime
    MOV container using Apple's AVAssetWriter + ngst/audiomix atom patching.
    """
    mode_map: Dict[str, str] = {
        'in-frame': 'In-Frame',
        'standard': 'Standard',
        'studio': 'Studio',
        'cinematic': 'Cinematic',
    }
    audio_mix_mode = mode_map.get(str(audio_mix_mode).lower(), 'In-Frame')

    if not any(x in str(model) for x in ['16', '17', '18', '19', '20', 'Ultra', 'Vision']):
        model = 'iPhone 17 Pro Max'

    muxer_bin = _find_or_build_spatial_muxer()
    in_suffix = _detect_input_suffix(video_bytes)

    in_path: Optional[str] = None
    out_path: Optional[str] = None
    try:
        with tempfile.NamedTemporaryFile(suffix=in_suffix, delete=False) as tf_in:
            tf_in.write(video_bytes)
            in_path = tf_in.name
        out_path = in_path + '_spatial.mov'

        print(f"[video_spatial_engine] Running spatial_muxer ({model}, mode={audio_mix_mode})...")
        res = subprocess.run(
            [muxer_bin, in_path, out_path, model, audio_mix_mode],
            capture_output=True,
            text=True,
            timeout=300,
        )
        if res.returncode != 0 or not os.path.exists(out_path):
            detail = (res.stderr or res.stdout or '').strip()
            raise RuntimeError(f"spatial_muxer failed (code {res.returncode}): {detail}")

        raw_mov = Path(out_path).read_bytes()
    finally:
        for p in (in_path, out_path):
            if p:
                try:
                    os.unlink(p)
                except OSError:
                    pass

    # Record initial moov end offset in case moov precedes mdat
    orig_moov = next((b for b in _iter_boxes(raw_mov, 0, len(raw_mov)) if b[3] == b'moov'), None)
    orig_moov_end = (orig_moov[0] + orig_moov[1]) if orig_moov else 0

    patched = _inject_ngst_into_mov(raw_mov)
    patched = _inject_audiomix_meta_into_mov(patched, audio_mix_mode)
    patched = _shift_chunk_offsets_if_needed(patched, orig_moov_end, len(patched) - len(raw_mov))

    print(f"[video_spatial_engine] Successfully synthesized {len(patched)} bytes (Spatial Audio Ready)")
    return patched


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print("Usage: video_spatial_engine.py <in.mov> <out.mov> [model] [audio_mix_mode]")
        sys.exit(1)
    in_bytes = open(sys.argv[1], 'rb').read()
    model_arg = sys.argv[3] if len(sys.argv) > 3 else 'iPhone 17 Pro Max'
    mode_arg = sys.argv[4] if len(sys.argv) > 4 else 'In-Frame'
    out_bytes = unlock_video_spatial_audio(in_bytes, model_arg, mode_arg)
    open(sys.argv[2], 'wb').write(out_bytes)
    print(f"Done: {sys.argv[1]} -> {sys.argv[2]} ({len(out_bytes)} bytes)")
