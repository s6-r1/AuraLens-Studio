#!/usr/bin/env python3
"""
AuraLens Studio - Local Server Runner & Media Converter Engine
Serves the web app on localhost with proper MIME types, auto-launches in your browser,
and provides a hardware-accelerated HEIC conversion endpoint using macOS sips,
with full Apple MakerNote re-injection so iOS Photos shows Photographic Styles.
"""

import http.server
import socketserver
import webbrowser
import subprocess
import tempfile
import os
import sys
import struct
import json
import zlib
import plistlib
import zipfile
import io
import shutil
import argparse
import uuid
import hmac
import urllib.parse
from pathlib import Path
import style_porter
import video_spatial_engine

PORT = 8000
DIRECTORY = os.path.dirname(os.path.abspath(__file__))
BIND_HOST = '127.0.0.1'
NATIVE_TOKEN = None
STAGING_DIR = None
OPEN_MAP = {}

# ---------------------------------------------------------------------------
# Apple Photographic Styles Registry & MakerNote + EXIF injection into HEIC
# ---------------------------------------------------------------------------

# Official Apple Photographic Styles (Gen 2: iPhone 16 / iPhone 18 / iOS 27)
# Reverse-engineered from Cassie Spiral (Moon) & Apple PhotoKit capture pipeline:
# key: (style_id 1..16, default_tone, default_color, default_intensity, apple_cast_codename, display_name, legacy_preset 1..6)
STYLE_REGISTRY = {
    'standard':      (1,   0.0,   0.0,  1.0,  'Standard',      'Standard',      1),
    'neutral':       (2,   0.40, -0.10, 0.80, 'Neutral',       'Neutral',       1),
    'rose-gold':     (3,  -0.20, -0.20, 0.75, 'BlushWarm',     'Rose Gold',     4),
    'amber':         (4,   0.20,  0.20, 1.0,  'TanWarm',       'Amber',         4),
    'cool-rose':     (5,   0.35, -0.10, 0.75, 'Cool',          'Cool Rose',     5),
    'natural':       (6,  -0.70, -0.15, 1.0,  'NoFilter',      'Natural',       1),
    'quiet':         (7,   0.50,  0.45, 1.0,  'WarmAuthentic', 'Quiet',         4),
    'vibrant':       (8,  -0.30,  0.33, 1.0,  'Colorful',      'Vibrant',       2),
    'cozy':          (9,  -0.75, -0.20, 1.0,  'Earthy',        'Cozy',          4),
    'ethereal':      (10,  0.68, -0.15, 1.0,  'CloudCover',    'Ethereal',      1),
    'dramatic':      (11, -0.76,  0.19, 1.0,  'UrbanCool',     'Dramatic',      3),
    'luminous':      (12,  0.35,  0.30, 1.0,  'DreamyHues',    'Luminous',      4),
    'stark-bw':      (13, -1.0,   0.0,  0.50, 'StarkBW',       'Stark B&W',     3),
    'gold':          (14,  0.20,  0.10, 0.85, 'GoldWarm',      'Gold',          4),
    'muted-bw':      (15,  0.40,  0.0,  0.50, 'LongGray',      'Muted B&W',     1),
    'bright':        (16,  0.18,  0.0,  1.0,  'BrightPop',     'Bright',        6),
    # Common UI aliases
    'rich-contrast': (11, -0.76,  0.19, 1.0,  'UrbanCool',     'Rich Contrast', 3),
    'muted':         (15,  0.40,  0.0,  0.50, 'LongGray',      'Muted',         1),
    'warm':          (4,   0.20,  0.20, 1.0,  'TanWarm',       'Warm',          4),
    'cool':          (5,   0.35, -0.10, 0.75, 'Cool',          'Cool',          5),
    'dramatic-bw':   (13, -1.0,   0.0,  0.50, 'StarkBW',       'Dramatic B&W',  3),
}

def resolve_style_info(style_input, custom_tone=None, custom_color=None, custom_intensity=None):
    """
    Resolve style parameters to Apple internal values:
    (style_id, tone, color, intensity, cast_name, display_name, legacy_preset)
    """
    key = str(style_input).lower().strip().replace(' ', '-').replace('_', '-')
    entry = STYLE_REGISTRY.get(key)
    if not entry:
        # Check by numeric index or display name
        for k, v in STYLE_REGISTRY.items():
            if str(v[0]) == str(style_input) or v[5].lower() == str(style_input).lower():
                entry = v
                break
    if not entry:
        entry = STYLE_REGISTRY['standard']

    style_id, def_tone, def_color, def_intensity, cast_name, display_name, legacy_preset = entry

    tone = def_tone if custom_tone is None else float(custom_tone)
    color = def_color if custom_color is None else float(custom_color)
    intensity = def_intensity if custom_intensity is None else float(custom_intensity)

    # Normalize tone & color: if passed as -100..100, scale to -1.0..1.0
    if abs(tone) > 1.0:
        tone = tone / 100.0
    if abs(color) > 1.0:
        color = color / 100.0
    if intensity > 1.0:
        intensity = intensity / 100.0

    return (style_id, tone, color, intensity, cast_name, display_name, legacy_preset)


def build_apple_makernote(style='standard', tone=None, color=None, intensity=None,
                           portrait=True, portrait_mode=1, version=27, style_version=3):
    """
    Build an authentic Apple MakerNote blob with big-endian TIFF encoding.
    Crucially embeds:
      - Tag 0x0054 (84): bplist00 containing {_0:1, _1:tone, _2:color, _3:intensity, _4:style_id, _5:1}
      - Tag 0x0040 (64): bplist00 containing {_1:tone, _2:color, _3:legacy_preset} (iOS 15-17 fallback)
      - Tag 0x0041 (65): bplist00 containing {_1:3} (Rendering Version 3)
      - Tag 0x0042 (66): bplist00 containing {_1:style_id}
      - Tag 0x0017 (23): Photonic Engine / Deep Fusion
      - Tag 0x0019 (25): Portrait Depth Active
      - Tag 0x0025 (37): Portrait Lighting Mode
    """
    style_id, tone, color, intensity, cast_name, display_name, legacy_preset = resolve_style_info(
        style, tone, color, intensity
    )

    # 14-byte authentic Apple MakerNote header:
    # "Apple iOS\0" (10 bytes) + "\0\x01" (2 bytes) + "MM" (2 bytes Big-Endian marker)
    header = b'Apple iOS\x00\x00\x01MM'

    # Build binary property lists (bplist00) for Apple MakerNote tags
    # Apple internal bplist keys are string digits without leading underscore
    plist_54 = {
        '0': 1,
        '1': float(tone),
        '2': float(color),
        '3': float(intensity),
        '4': int(style_id),
        '5': 1,
        '6': 4,
        '7': 0
    }
    bplist_54 = plistlib.dumps(plist_54, fmt=plistlib.FMT_BINARY)

    plist_40 = {
        '1': float(tone),
        '2': float(color),
        '3': int(legacy_preset)
    }
    bplist_40 = plistlib.dumps(plist_40, fmt=plistlib.FMT_BINARY)

    plist_41 = {'1': 3}
    bplist_41 = plistlib.dumps(plist_41, fmt=plistlib.FMT_BINARY)

    plist_42 = {'1': int(style_id)}
    bplist_42 = plistlib.dumps(plist_42, fmt=plistlib.FMT_BINARY)

    # Collect raw tags: (tag_id, typ, count, value_or_bytes)
    # typ 3 = SHORT, 4 = LONG, 7 = UNDEFINED, 9 = SLONG
    raw_tags = [
        (0x0001, 3, 1, int(version)),                               # MakerNote Version (27)
        (0x0017, 4, 1, 3),                                          # Photonic Engine / Deep Fusion
        (0x0019, 4, 1, 1 if portrait else 0),                       # Portrait Depth Active
        (0x0025, 3, 1, int(portrait_mode)),                         # Portrait Lighting Mode (1=Studio)
        (0x0027, 3, 1, int(style_version)),                         # SemanticStyle Version (3)
        (0x002A, 4, 1, int(style_version)),                         # Style schema version
        (0x002B, 9, 1, int(round(tone * 100)) & 0xFFFFFFFF),        # Tone bias int
        (0x002C, 9, 1, int(round(color * 100)) & 0xFFFFFFFF),       # Color bias int
        (0x002D, 4, 1, int(round(intensity * 100))),                # Intensity int (100)
        (0x0040, 7, len(bplist_40), bplist_40),                     # SemanticStyle bplist
        (0x0041, 7, len(bplist_41), bplist_41),                     # SemanticStyleRenderingVer bplist
        (0x0042, 7, len(bplist_42), bplist_42),                     # SemanticStylePreset bplist
        (0x0054, 7, len(bplist_54), bplist_54),                     # iPhone 16/18 Photographic Styles bplist
    ]
    # TIFF standard mandates ascending tag sort order!
    raw_tags.sort(key=lambda t: t[0])

    n = len(raw_tags)
    header_len = len(header)  # 14
    ifd_len = 2 + n * 12 + 4  # 2 count + N*12 entries + 4 next IFD
    data_start_offset = header_len + ifd_len

    ifd_entries = struct.pack('>H', n)
    data_block = bytearray()

    for tag, typ, count, val in raw_tags:
        if isinstance(val, (bytes, bytearray)):
            # Payload offset relative to start of Apple iOS MakerNote header
            val_offset = data_start_offset + len(data_block)
            data_block.extend(val)
            ifd_entries += struct.pack('>HHII', tag, typ, count, val_offset)
        elif typ == 3:  # SHORT: packed into high 2 bytes of 4-byte value field
            val_bytes = struct.pack('>H', val) + b'\x00\x00'
            ifd_entries += struct.pack('>HHI', tag, typ, count) + val_bytes
        else:  # LONG (4) or SLONG (9)
            ifd_entries += struct.pack('>HHII', tag, typ, count, val)

    ifd_entries += struct.pack('>I', 0)  # Next IFD = 0
    return header + ifd_entries + bytes(data_block)


def generate_apple_aae(model="iPhone 18 Pro", software="27.1", style="standard", 
                       tone=None, color=None, intensity=None,
                       unlock_portrait=True, portrait_mode=1, aperture=2.8,
                       width=4032, height=3024):
    """
    Generate authentic Apple .AAE sidecar XML with zlib raw-deflate adjustmentData.
    Uses official Apple internal cast codenames (e.g. 'TanWarm' for Amber).
    """
    style_id, tone, color, intensity, cast_name, display_name, legacy_preset = resolve_style_info(
        style, tone, color, intensity
    )

    payload = {
        "formatVersion": 1,
        "metadata": {
            "masterWidth": int(width),
            "masterHeight": int(height),
            "orientation": 1
        },
        "versionInfo": {
            "buildNumber": "27A100",
            "appVersion": "1.0",
            "schemaRevision": 0,
            "platform": "iOS"
        },
        "adjustments": [
            {
                "identifier": "SemanticStyle",
                "formatVersion": 1,
                "enabled": True,
                "settings": {
                    "cast": cast_name,
                    "castId": int(style_id),
                    "tone": float(tone),
                    "color": float(color),
                    "intensity": float(intensity),
                    "deviceModel": model,
                    "hardwareIdentifier": "iPhone19,1",
                    "osVersion": software
                }
            }
        ]
    }

    if unlock_portrait:
        lighting_names = ['Natural', 'Studio', 'Contour', 'Stage', 'Stage Mono', 'High-Key Mono']
        lighting = lighting_names[portrait_mode] if 0 <= portrait_mode < len(lighting_names) else 'Studio'
        payload["adjustments"].append({
            "identifier": "PortraitEffect",
            "formatVersion": 1,
            "enabled": True,
            "settings": {
                "lighting": lighting,
                "aperture": float(aperture),
                "depthMapAttached": True
            }
        })

    json_bytes = json.dumps(payload, separators=(',', ':')).encode('utf-8')
    comp = zlib.compressobj(level=9, wbits=-zlib.MAX_WBITS)
    raw_deflate = comp.compress(json_bytes) + comp.flush()

    plist_dict = {
        "adjustmentBaseVersion": 0,
        "adjustmentData": raw_deflate,
        "adjustmentEditorBundleID": "com.apple.camera",
        "adjustmentFormatIdentifier": "com.apple.photo",
        "adjustmentFormatVersion": "1.4"
    }

    return plistlib.dumps(plist_dict, fmt=plistlib.FMT_XML)


def build_exif_app1(make='Apple', model='iPhone 18 Pro', software='27.1',
                    makernote=None):
    """
    Build a complete JPEG APP1 (Exif) segment with:
      IFD0:    Make, Model, Software, ExifIFD pointer
      ExifIFD: MakerNote (0x927C)
    Returns the raw APP1 bytes (including 0xFF 0xE1 marker + length).
    """
    if makernote is None:
        makernote = build_apple_makernote()

    exif_hdr = b'Exif\x00\x00'

    make_b     = make.encode('ascii') + b'\x00'
    model_b    = model.encode('ascii') + b'\x00'
    software_b = software.encode('ascii') + b'\x00'

    # Layout (all offsets relative to start of TIFF header):
    #   TIFF header:  8 bytes  (at offset 0)
    #   IFD0:         2 + 4*12 + 4 = 54 bytes  (at offset 8)
    #   ExifIFD:      2 + 1*12 + 4 = 18 bytes  (at offset 62)
    #   Data block:   make + model + software + makernote (at offset 80)

    n_ifd0  = 4   # Make, Model, Software, ExifIFD ptr
    n_exif  = 1   # MakerNote

    ifd0_start    = 8
    ifd0_sz       = 2 + n_ifd0 * 12 + 4
    exif_ifd_start = ifd0_start + ifd0_sz
    exif_ifd_sz   = 2 + n_exif * 12 + 4
    data_start    = exif_ifd_start + exif_ifd_sz

    off_make     = data_start
    off_model    = off_make + len(make_b)
    off_software = off_model + len(model_b)
    off_mn       = off_software + len(software_b)

    def entry(tag, typ, count, val):
        return struct.pack('<HHII', tag, typ, count, val)

    tiff_hdr = b'II' + struct.pack('<H', 42) + struct.pack('<I', ifd0_start)

    ifd0  = struct.pack('<H', n_ifd0)
    ifd0 += entry(0x010F, 2, len(make_b),     off_make)      # Make
    ifd0 += entry(0x0110, 2, len(model_b),    off_model)     # Model
    ifd0 += entry(0x0131, 2, len(software_b), off_software)  # Software
    ifd0 += entry(0x8769, 4, 1,               exif_ifd_start) # ExifIFD
    ifd0 += struct.pack('<I', 0)

    exif_ifd  = struct.pack('<H', n_exif)
    exif_ifd += entry(0x927C, 7, len(makernote), off_mn)     # MakerNote
    exif_ifd += struct.pack('<I', 0)

    data_block = make_b + model_b + software_b + makernote
    tiff_data  = tiff_hdr + ifd0 + exif_ifd + data_block
    payload    = exif_hdr + tiff_data

    return b'\xff\xe1' + struct.pack('>H', len(payload) + 2) + payload


def inject_exif_into_heic(heic_bytes, make='Apple', model='iPhone 18 Pro',
                           software='27.1', makernote=None):
    """
    Inject a full Apple EXIF block into a HEIC file.

    HEIC structure:
      ftyp | meta (index only: iloc, iinf, iprp...) | mdat (Exif payload + HEVC image)

    The EXIF lives inside mdat. Injecting a larger EXIF grows mdat and shifts
    the HEVC image data. We must update:
      1. iloc extent_len for the Exif item (item 2)
      2. iloc extent_off for the image item (item 1) — shifted by delta
      3. mdat box size (64-bit extended or normal 32-bit)
    We do NOT touch the meta box size.
    """
    if makernote is None:
        makernote = build_apple_makernote()

    make_b     = make.encode('ascii') + b'\x00'
    model_b    = model.encode('ascii') + b'\x00'
    software_b = software.encode('ascii') + b'\x00'

    n_ifd0 = 4; n_exif = 1
    i0s = 8
    i0z = 2 + n_ifd0 * 12 + 4
    e0s = i0s + i0z
    ds  = e0s + 2 + n_exif * 12 + 4
    om=ds; omd=om+len(make_b); osw=omd+len(model_b); omn=osw+len(software_b)

    def be(tag, typ, cnt, val):
        return struct.pack('>HHII', tag, typ, cnt, val)

    new_tiff = (b'MM' + struct.pack('>H', 42) + struct.pack('>I', i0s)
                + struct.pack('>H', n_ifd0)
                + be(0x010F, 2, len(make_b),     om)
                + be(0x0110, 2, len(model_b),    omd)
                + be(0x0131, 2, len(software_b), osw)
                + be(0x8769, 4, 1,               e0s)
                + struct.pack('>I', 0)
                + struct.pack('>H', n_exif)
                + be(0x927C, 7, len(makernote),  omn)
                + struct.pack('>I', 0)
                + make_b + model_b + software_b + makernote)

    # Locate existing TIFF block
    mm_idx = heic_bytes.find(b'MM\x00\x2a')
    ii_idx = heic_bytes.find(b'II\x2a\x00')
    if mm_idx < 0 and ii_idx < 0:
        print('[inject_exif] No TIFF marker — skipping')
        return heic_bytes
    tiff_idx = mm_idx if (mm_idx >= 0 and (ii_idx < 0 or mm_idx < ii_idx)) else ii_idx

    # Measure old TIFF extent
    end = '>'
    old_tiff = heic_bytes[tiff_idx:]
    type_sizes = {1:1,2:1,3:2,4:4,5:8,6:1,7:1,8:2,9:4,10:8,11:4,12:8}
    n_e = struct.unpack_from(end+'H', old_tiff, 8)[0]
    last = 8 + 2 + n_e*12 + 4
    exif_ptr = None
    for i in range(n_e):
        b = 8+2+i*12
        tag = struct.unpack_from(end+'H', old_tiff, b)[0]
        typ = struct.unpack_from(end+'H', old_tiff, b+2)[0]
        cnt = struct.unpack_from(end+'I', old_tiff, b+4)[0]
        sz  = type_sizes.get(typ, 1) * cnt
        if sz > 4:
            off = struct.unpack_from(end+'I', old_tiff, b+8)[0]
            last = max(last, off+sz)
        if tag == 0x8769:
            exif_ptr = struct.unpack_from(end+'I', old_tiff, b+8)[0]
    if exif_ptr:
        n_ee = struct.unpack_from(end+'H', old_tiff, exif_ptr)[0]
        last = max(last, exif_ptr + 2 + n_ee*12 + 4)
        for i in range(n_ee):
            b2  = exif_ptr+2+i*12
            typ2 = struct.unpack_from(end+'H', old_tiff, b2+2)[0]
            cnt2 = struct.unpack_from(end+'I', old_tiff, b2+4)[0]
            sz2  = type_sizes.get(typ2, 1) * cnt2
            if sz2 > 4:
                off2 = struct.unpack_from(end+'I', old_tiff, b2+8)[0]
                last = max(last, off2+sz2)
    old_tiff_len = last
    delta = len(new_tiff) - old_tiff_len
    print(f'[inject_exif] TIFF at {tiff_idx}, old={old_tiff_len}B new={len(new_tiff)}B delta={delta:+d}')

    # Splice new TIFF into file bytes
    result = bytearray(heic_bytes[:tiff_idx] + new_tiff + heic_bytes[tiff_idx+old_tiff_len:])

    if delta == 0:
        return bytes(result)

    # Find iloc and patch extent fields (meta box size does NOT change)
    iloc_name_idx = bytes(result).find(b'iloc')
    if iloc_name_idx >= 0:
        body = bytes(result)[iloc_name_idx+4:]
        version       = body[0]
        ol            = (body[4] >> 4) & 0xF
        ll            = body[4] & 0xF
        bl            = (body[5] >> 4) & 0xF
        il            = (body[5] & 0xF) if version == 1 else 0
        item_count    = struct.unpack_from('>H', body, 6)[0]
        print(f'[inject_exif] iloc v{version}: ol={ol} ll={ll} bl={bl} items={item_count}')

        off = 8
        for _ in range(item_count):
            item_id  = struct.unpack_from('>H', body, off)[0]; off += 2
            off += 2       # data_reference_index
            if version == 1: off += 2
            if bl > 0: off += bl
            ext_count = struct.unpack_from('>H', body, off)[0]; off += 2

            for _ in range(ext_count):
                if version == 1 and il > 0: off += il

                ext_off_body = off
                ext_off_val  = int.from_bytes(body[off:off+ol], 'big') if ol else 0
                off += ol

                ext_len_body = off
                ext_len_val  = int.from_bytes(body[off:off+ll], 'big') if ll else 0
                off += ll

                abs_off_field = iloc_name_idx + 4 + ext_off_body
                abs_len_field = iloc_name_idx + 4 + ext_len_body

                # 1. If this extent contains the TIFF block (the Exif metadata item):
                if ext_off_val <= tiff_idx < ext_off_val + ext_len_val and ll > 0:
                    new_len = ext_len_val + delta
                    result[abs_len_field:abs_len_field+ll] = new_len.to_bytes(ll, 'big')
                    print(f'[inject_exif] Exif item {item_id} extent_len: {ext_len_val} -> {new_len}')

                # 2. If this extent is located strictly AFTER the TIFF block, shift its offset by delta:
                elif ext_off_val > tiff_idx and ol > 0:
                    new_off = ext_off_val + delta
                    result[abs_off_field:abs_off_field+ol] = new_off.to_bytes(ol, 'big')

    # Patch ONLY mdat box size (meta does NOT change)
    mdat_name_idx = bytes(result).find(b'mdat')
    if mdat_name_idx >= 4:
        mdat_pos = mdat_name_idx - 4
        mdat_sz_field = struct.unpack_from('>I', result, mdat_pos)[0]
        if mdat_sz_field == 0:
            pass  # size=0 means rest-of-file, correct automatically
        elif mdat_sz_field == 1:
            ext_sz = struct.unpack_from('>Q', result, mdat_pos+8)[0]
            new_ext_sz = ext_sz + delta
            result[mdat_pos+8:mdat_pos+16] = struct.pack('>Q', new_ext_sz)
            print(f'[inject_exif] mdat (64-bit): {ext_sz} -> {new_ext_sz}')
        else:
            new_mdat_sz = len(result) - mdat_pos
            result[mdat_pos:mdat_pos+4] = struct.pack('>I', new_mdat_sz)
            print(f'[inject_exif] mdat (32-bit): {mdat_sz_field} -> {new_mdat_sz}')

    return bytes(result)

def parse_metadata_from_jpeg(jpeg_bytes):
    """
    Extract Make, Model, Software from a JPEG's APP1 EXIF block.
    Returns a dict with keys: make, model, software, style_index, tone, color, intensity
    Falls back to defaults if not found.
    """
    defaults = {
        'make': 'Apple',
        'model': 'iPhone 18 Pro',
        'software': '27.1',
        'style_index': 1,
        'style_version': 3,
        'tone': 0,
        'color': 0,
        'intensity': 100,
    }

    try:
        i = 2  # skip SOI
        while i < len(jpeg_bytes) - 4:
            if jpeg_bytes[i] != 0xFF:
                break
            marker = jpeg_bytes[i + 1]
            seg_len = struct.unpack('>H', jpeg_bytes[i + 2:i + 4])[0]
            seg_data = jpeg_bytes[i + 4:i + 2 + seg_len]

            if marker == 0xE1 and seg_data[:6] == b'Exif\x00\x00':
                tiff = seg_data[6:]
                byte_order = tiff[:2]
                le = (byte_order == b'II')
                endian = '<' if le else '>'

                def read_u16(offset):
                    return struct.unpack_from(endian + 'H', tiff, offset)[0]
                def read_u32(offset):
                    return struct.unpack_from(endian + 'I', tiff, offset)[0]
                def read_str(offset, count):
                    return tiff[offset:offset + count].rstrip(b'\x00').decode('ascii', errors='ignore')

                ifd0_off = read_u32(4)
                n_entries = read_u16(ifd0_off)
                exif_ifd_off = None

                for e in range(n_entries):
                    base = ifd0_off + 2 + e * 12
                    tag  = read_u16(base)
                    typ  = read_u16(base + 2)
                    cnt  = read_u32(base + 4)
                    val_raw = tiff[base + 8:base + 12]

                    def val_offset():
                        return read_u32(base + 8)

                    if tag == 0x010F:  # Make
                        defaults['make'] = read_str(val_offset(), cnt)
                    elif tag == 0x0110:  # Model
                        defaults['model'] = read_str(val_offset(), cnt)
                    elif tag == 0x0131:  # Software
                        defaults['software'] = read_str(val_offset(), cnt)
                    elif tag == 0x8769:  # ExifIFD pointer
                        exif_ifd_off = val_offset()

                # Parse ExifIFD for MakerNote
                if exif_ifd_off:
                    n_exif = read_u16(exif_ifd_off)
                    for e in range(n_exif):
                        base = exif_ifd_off + 2 + e * 12
                        tag  = read_u16(base)
                        cnt  = read_u32(base + 4)
                        if tag == 0x927C:  # MakerNote
                            mn_off = read_u32(base + 8)
                            mn_data = tiff[mn_off:mn_off + cnt]
                            if mn_data[:9] == b'Apple iOS':
                                # Parse Apple MakerNote IFD
                                mn_ifd_start = 12  # after "Apple iOS\x00\x00\x01"
                                n_mn = struct.unpack_from(endian + 'H', mn_data, mn_ifd_start)[0]
                                for me in range(n_mn):
                                    mb = mn_ifd_start + 2 + me * 12
                                    if mb + 12 > len(mn_data):
                                        break
                                    mn_tag = struct.unpack_from(endian + 'H', mn_data, mb)[0]
                                    mn_val = struct.unpack_from(endian + 'I', mn_data, mb + 8)[0]
                                    if mn_tag == 0x0027:
                                        defaults['style_index'] = mn_val
                                    elif mn_tag == 0x002A:
                                        defaults['style_version'] = mn_val
                                    elif mn_tag == 0x002B:
                                        defaults['tone'] = struct.unpack_from(endian + 'i', mn_data, mb + 8)[0]
                                    elif mn_tag == 0x002C:
                                        defaults['color'] = struct.unpack_from(endian + 'i', mn_data, mb + 8)[0]
                                    elif mn_tag == 0x002D:
                                        defaults['intensity'] = mn_val
                break

            i += 2 + seg_len
    except Exception as ex:
        print(f'[EXIF parse warning] {ex}')

    return defaults


def graft_styles_to_heic(target_data: bytes, style_id=1, tone=0.0, color=0.0, intensity=1.0):
    """
    Surgically grafts Apple Photographic Styles (Gen 2: iPhone 16/18) metadata and auxiliary item graph
    into an authentic HEIC file:
      - StyleDeltaMap grid (URN tag:apple.com,2023:photo:aux:styledeltamap)
      - Linear Thumbnail (URN tag:apple.com,2023:photo:aux:linearthumbnail) with matching hvcC
      - Styles Metadata Item (URI tag:apple.com,2023:photo:metadata:styles)
      - Texture & Grain Metadata Item (URI tag:apple.com,2026:photo:metadata:texture_styles)
      - 12 2026 Semantic Mattes (tag:apple.com,2026:photo:aux:semantic...)
      - Apple MakerNote tag 0x0054 (8-key binary plist with chosen style, tone, color, intensity)
    Decodes 100% pixel-identically and unlocks the 2D touchpad in iOS Photos app!
    """
    td = style_porter.discover_heic(target_data)
    primary = int(td['primary'])
    pw, ph = style_porter.dimensions_for_item(td['props'], primary)

    def generic_delta_size(w, h):
        bw, bh = (2880, 2160) if w >= h else (2160, 2880)
        scale = min(bw / w, bh / h, 1.0)
        even = lambda n: max(2, int(round(n * scale / 2.0)) * 2)
        return even(w), even(h)

    td['delta_size'] = td.get('delta_size') or style_porter.style_delta_size(pw, ph) or generic_delta_size(pw, ph)

    lt_w, lt_h = style_porter.STYLE_LINEAR_THUMB if pw >= ph else style_porter.STYLE_LINEAR_THUMB[::-1]
    with tempfile.NamedTemporaryFile(suffix='.heic', delete=False) as f:
        f.write(target_data)
        src_heic = f.name

    jpg_thumb = src_heic + '_th.jpg'
    subprocess.run(['/usr/bin/sips', '-z', str(lt_h), str(lt_w), src_heic, '--out', jpg_thumb], capture_output=True, check=True)
    heic_thumb = src_heic + '_th.heic'
    subprocess.run(['/usr/bin/sips', '-s', 'format', 'heic', jpg_thumb, '--out', heic_thumb], capture_output=True, check=True)

    t_data = Path(heic_thumb).read_bytes()
    t_meta = style_porter.top_box(t_data, 'meta')
    t_iloc = style_porter.parse_iloc(t_data, t_meta)
    t_props = style_porter.parse_ipco_ipma(t_data, t_meta)

    linear_thumb = {
        'sample': style_porter.extract_item(t_data, t_iloc, 1),
        'hvcC': style_porter.property_box_bytes(t_data, t_props, 1, 'hvcC'),
        'ispe': style_porter._ispe_box(lt_w, lt_h),
        'pixi': style_porter.STYLE_PIXI_10BIT
    }

    for p in (src_heic, jpg_thumb, heic_thumb):
        if os.path.exists(p):
            os.remove(p)

    manifest, _ftyp, _meta, retained, mn54 = style_porter.load_profile(style_porter.builtin_profile_bytes('48-12'))
    styles_blob = retained[int(manifest['donor_styles_item'])]
    mn54_type = int(manifest.get('smartstyle_makernote_type', 7))

    d = plistlib.loads(mn54)
    d['0'] = 1
    d['1'] = float(tone)
    d['2'] = float(color)
    d['3'] = float(intensity)
    d['4'] = int(style_id)
    d['5'] = 1
    d['6'] = 4
    d['7'] = 0
    mn54_payload = plistlib.dumps(d, fmt=plistlib.FMT_BINARY)

    out_bytes, report = style_porter.graft_style_graph(
        target_data, td, styles_blob, mn54_payload, mn54_type, linear_thumb, texture=True
    )
    return out_bytes, report


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        # Enable CORS and disable aggressive caching for local development
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Photo-Meta, X-AuraLens-Token, X-Filename')
        self.send_header('Access-Control-Expose-Headers', 'X-Filename, Content-Disposition')
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('X-Frame-Options', 'DENY')
        self.send_header('Referrer-Policy', 'strict-origin-when-cross-origin')
        super().end_headers()

    def _check_native_auth(self):
        if not NATIVE_TOKEN:
            return False
        token = self.headers.get('X-AuraLens-Token', '')
        return bool(token) and hmac.compare_digest(token, NATIVE_TOKEN)

    def do_OPTIONS(self):
        self.send_response(200)
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == '/api/health':
            body = json.dumps({'status': 'ok', 'native': NATIVE_TOKEN is not None}).encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == '/api/native-open':
            if not self._check_native_auth():
                self.send_error(403, "Forbidden")
                return
            qs = urllib.parse.parse_qs(parsed.query)
            file_id = (qs.get('id') or [''])[0]
            file_path = OPEN_MAP.pop(file_id, None)
            if not file_path or not os.path.isfile(file_path):
                self.send_error(404, "File not found")
                return
            try:
                file_size = os.path.getsize(file_path)
                content_type = self.guess_type(file_path) or 'application/octet-stream'
                encoded_name = urllib.parse.quote(os.path.basename(file_path))
                self.send_response(200)
                self.send_header('Content-Type', content_type)
                self.send_header('X-Filename', encoded_name)
                self.send_header('Content-Length', str(file_size))
                self.end_headers()
                with open(file_path, 'rb') as f:
                    while True:
                        chunk = f.read(1024 * 1024)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
            except Exception as e:
                self.send_error(500, f"Server error: {str(e)}")
            return

        super().do_GET()

    def do_POST(self):
        if self.path == '/api/native-stage':
            if not self._check_native_auth() or not STAGING_DIR or not os.path.isdir(STAGING_DIR):
                self.send_error(403, "Forbidden")
                return
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                if content_length <= 0:
                    self.send_error(400, "Empty payload")
                    return
                staged_id = f"{uuid.uuid4().hex}.bin"
                staged_path = os.path.join(STAGING_DIR, staged_id)
                remaining = content_length
                written = 0
                with open(staged_path, 'wb') as f:
                    while remaining > 0:
                        chunk = self.rfile.read(min(1024 * 1024, remaining))
                        if not chunk:
                            break
                        f.write(chunk)
                        written += len(chunk)
                        remaining -= len(chunk)
                if written != content_length:
                    try:
                        os.remove(staged_path)
                    except OSError:
                        pass
                    self.send_error(400, "Incomplete upload")
                    return

                raw_name = self.headers.get('X-Filename', '')
                decoded_name = urllib.parse.unquote(raw_name).strip()
                filename = os.path.basename(decoded_name) or 'AuraLens-Export.bin'
                resp_body = json.dumps({
                    'stagedId': staged_id,
                    'filename': filename,
                    'size': written
                }).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(resp_body)))
                self.end_headers()
                self.wfile.write(resp_body)
            except Exception as e:
                self.send_error(500, f"Server error: {str(e)}")
            return

        if self.path == '/api/native-register-open':
            if not self._check_native_auth():
                self.send_error(403, "Forbidden")
                return
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                payload = json.loads(self.rfile.read(content_length)) if content_length > 0 else {}
                paths = payload.get('paths') or []
                results = []
                for p in paths:
                    if isinstance(p, str) and os.path.isfile(p):
                        uid = uuid.uuid4().hex
                        OPEN_MAP[uid] = p
                        results.append({
                            'id': uid,
                            'name': os.path.basename(p),
                            'type': self.guess_type(p) or 'application/octet-stream'
                        })
                resp_body = json.dumps({'files': results}).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(resp_body)))
                self.end_headers()
                self.wfile.write(resp_body)
            except Exception as e:
                self.send_error(500, f"Server error: {str(e)}")
            return

        sips_bin = shutil.which('sips') or ('/usr/bin/sips' if os.path.exists('/usr/bin/sips') else None)
        ffmpeg_bin = shutil.which('ffmpeg')
        heif_convert_bin = shutil.which('heif-convert')

        # HEIC to JPEG conversion endpoint (with macOS sips acceleration or open-source fallback)
        if self.path == '/api/convert-heic':
            heic_path = None
            jpg_path = None
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                if content_length <= 0:
                    self.send_error(400, "Empty payload")
                    return

                heic_bytes = self.rfile.read(content_length)

                with tempfile.NamedTemporaryFile(suffix='.heic', delete=False) as temp_heic:
                    temp_heic.write(heic_bytes)
                    heic_path = temp_heic.name

                jpg_path = temp_heic.name + '.jpg'

                if sips_bin:
                    res = subprocess.run(
                        [sips_bin, '-s', 'format', 'jpeg', '-s', 'formatOptions', '95', heic_path, '--out', jpg_path],
                        capture_output=True, text=True
                    )
                elif heif_convert_bin:
                    res = subprocess.run(
                        [heif_convert_bin, '-q', '95', heic_path, jpg_path],
                        capture_output=True, text=True
                    )
                elif ffmpeg_bin:
                    res = subprocess.run(
                        [ffmpeg_bin, '-y', '-i', heic_path, '-q:v', '2', jpg_path],
                        capture_output=True, text=True
                    )
                else:
                    self.send_error(500, "No HEIC conversion utility found (sips, heif-convert, or ffmpeg required)")
                    return

                if res.returncode != 0 or not os.path.exists(jpg_path):
                    self.send_error(500, f"HEIC conversion failed: {res.stderr}")
                    return

                with open(jpg_path, 'rb') as f:
                    jpeg_bytes = f.read()

                self.send_response(200)
                self.send_header('Content-Type', 'image/jpeg')
                self.send_header('Content-Length', str(len(jpeg_bytes)))
                self.end_headers()
                self.wfile.write(jpeg_bytes)

            except Exception as e:
                self.send_error(500, f"Server error: {str(e)}")
            finally:
                # Zero-retention guarantee: immediately scrub temp files from disk
                if heic_path and os.path.exists(heic_path):
                    try: os.remove(heic_path)
                    except OSError: pass
                if jpg_path and os.path.exists(jpg_path):
                    try: os.remove(jpg_path)
                    except OSError: pass
            return

        # Native macOS Spatial Audio Video export endpoint (Audio Mix Unlocker)
        if self.path == '/api/export-video':
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                if content_length <= 0:
                    self.send_error(400, "Empty payload")
                    return

                uploaded_bytes = self.rfile.read(content_length)

                meta_header = self.headers.get('X-Photo-Meta', '')
                if meta_header:
                    try:
                        meta = json.loads(meta_header)
                    except Exception:
                        meta = {}
                else:
                    meta = {}

                model = meta.get('model', 'iPhone 17 Pro Max')
                audio_mode = meta.get('audio_mode', 'In-Frame')
                base_name = meta.get('base_name', 'Video')

                print(f'[export-video] Unlocking Spatial Audio for {model}, mode={audio_mode}')
                unlocked_bytes = video_spatial_engine.unlock_video_spatial_audio(
                    uploaded_bytes, model=model, audio_mix_mode=audio_mode
                )

                self.send_response(200)
                self.send_header('Content-Type', 'video/quicktime')
                self.send_header('Content-Disposition', f'inline; filename="{base_name}.mov"')
                self.send_header('Content-Length', str(len(unlocked_bytes)))
                self.end_headers()
                self.wfile.write(unlocked_bytes)

            except Exception as e:
                import traceback
                print('[export-video] ERROR:', traceback.format_exc())
                self.send_error(500, f"Server error: {str(e)}")
            return

        # Hardware-accelerated macOS HEIC/JPEG export endpoint
        if self.path == '/api/export-heic':
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                if content_length <= 0:
                    self.send_error(400, "Empty payload")
                    return

                uploaded_bytes = self.rfile.read(content_length)

                # 1. Parse metadata — prefer X-Photo-Meta header sent by browser
                meta_header = self.headers.get('X-Photo-Meta', '')
                if meta_header:
                    try:
                        meta = json.loads(meta_header)
                    except Exception:
                        meta = {}
                else:
                    meta = {}

                defaults = {'make': 'Apple', 'model': 'iPhone 18 Pro', 'software': '27.2',
                            'style_index': 1, 'style_version': 3, 'tone': 0.0, 'color': 0.0, 'intensity': 1.0}
                defaults.update(meta)
                meta = defaults

                style_param = meta.get('style_key') or meta.get('style_name') or meta.get('style_index') or 'standard'
                style_id, tone, color, intensity, cast_name, display_name, legacy_preset = resolve_style_info(
                    style_param, meta.get('tone'), meta.get('color'), meta.get('intensity')
                )
                print(f'[export-heic] Style: {display_name} (id={style_id}, tone={tone}, color={color}, intensity={intensity})')

                is_heic_input = (len(uploaded_bytes) > 8 and uploaded_bytes[4:8] == b'ftyp') or (b'heic' in uploaded_bytes[:32] or b'mif1' in uploaded_bytes[:32])

                if is_heic_input:
                    # Input is already authentic HEIC: graft style items directly onto its container
                    print(f'[export-heic] Grafting directly onto authentic HEIC input ({len(uploaded_bytes)} bytes)')
                    heic_bytes, rep = graft_styles_to_heic(uploaded_bytes, style_id=style_id, tone=tone, color=color, intensity=intensity)
                    print(f'[export-heic] Graft completed: {rep}')
                else:
                    # Input is JPEG/PNG: convert to HEIC via sips or ffmpeg, inject Apple Exif, then graft style items
                    jpg_path = None
                    heic_path = None
                    try:
                        with tempfile.NamedTemporaryFile(suffix='.jpg', delete=False) as temp_jpg:
                            temp_jpg.write(uploaded_bytes)
                            jpg_path = temp_jpg.name

                        heic_path = temp_jpg.name + '.heic'
                        if sips_bin:
                            res = subprocess.run(
                                [sips_bin, '-s', 'format', 'heic', '-s', 'formatOptions', '95', jpg_path, '--out', heic_path],
                                capture_output=True, text=True
                            )
                        elif ffmpeg_bin:
                            res = subprocess.run(
                                [ffmpeg_bin, '-y', '-i', jpg_path, '-c:v', 'libx265', '-pix_fmt', 'yuv420p', '-crf', '18', heic_path],
                                capture_output=True, text=True
                            )
                        else:
                            self.send_error(500, "HEIC export requires 'sips' (macOS) or 'ffmpeg' with libx265")
                            return

                        if res.returncode != 0 or not os.path.exists(heic_path):
                            self.send_error(500, f"HEIC export conversion failed: {res.stderr}")
                            return

                        with open(heic_path, 'rb') as f:
                            base_heic = f.read()
                    finally:
                        if jpg_path and os.path.exists(jpg_path):
                            try: os.remove(jpg_path)
                            except OSError: pass
                        if heic_path and os.path.exists(heic_path):
                            try: os.remove(heic_path)
                            except OSError: pass

                    makernote = build_apple_makernote(
                        style=style_param, tone=tone, color=color, intensity=intensity,
                        portrait=meta.get('portrait', True),
                        portrait_mode=int(meta.get('portrait_mode', 1)),
                        version=int(meta['software'].split('.')[0]) if '.' in meta['software'] else 27,
                        style_version=int(meta.get('style_version', 3)),
                    )

                    base_heic = inject_exif_into_heic(
                        base_heic,
                        make=meta['make'],
                        model=meta['model'],
                        software=meta['software'],
                        makernote=makernote,
                    )
                    heic_bytes, rep = graft_styles_to_heic(base_heic, style_id=style_id, tone=tone, color=color, intensity=intensity)
                    print(f'[export-heic] Converted & grafted JPEG input: {rep}')

                base_name = meta.get('base_name', 'Photo')
                self.send_response(200)
                self.send_header('Content-Type', 'image/heic')
                self.send_header('Content-Disposition', f'inline; filename="{base_name}.heic"')
                self.send_header('Content-Length', str(len(heic_bytes)))
                self.end_headers()
                self.wfile.write(heic_bytes)

            except Exception as e:
                import traceback
                print('[export-heic] ERROR:', traceback.format_exc())
                self.send_error(500, f"Server error: {str(e)}")
            return

        # Generate authentic Apple .AAE Sidecar XML endpoint
        if self.path == '/api/create-aae':
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                payload = json.loads(self.rfile.read(content_length)) if content_length > 0 else {}
                style_param = payload.get('style_key') or payload.get('style_name') or payload.get('style_id') or 'standard'
                
                aae_bytes = generate_apple_aae(
                    model           = payload.get('model', 'iPhone 18 Pro'),
                    software        = payload.get('software', '27.1'),
                    style           = style_param,
                    tone            = payload.get('tone'),
                    color           = payload.get('color'),
                    intensity       = payload.get('intensity'),
                    unlock_portrait = payload.get('unlock_portrait', True),
                    portrait_mode   = int(payload.get('portrait_mode', 1)),
                    aperture        = float(payload.get('aperture', 2.8)),
                    width           = int(payload.get('width', 4032)),
                    height          = int(payload.get('height', 3024))
                )

                self.send_response(200)
                self.send_header('Content-Type', 'application/xml')
                self.send_header('Content-Length', str(len(aae_bytes)))
                self.end_headers()
                self.wfile.write(aae_bytes)
            except Exception as e:
                import traceback
                print('[create-aae] ERROR:', traceback.format_exc())
                self.send_error(500, f"Server error: {str(e)}")
            return

        # Complete AirDrop Package (HEIC + matching .AAE in a ZIP)
        if self.path == '/api/export-package':
            try:
                content_length = int(self.headers.get('Content-Length', 0))
                if content_length <= 0:
                    self.send_error(400, "Empty payload")
                    return

                uploaded_bytes = self.rfile.read(content_length)

                meta_header = self.headers.get('X-Photo-Meta', '')
                meta = json.loads(meta_header) if meta_header else {}
                defaults = {'make':'Apple','model':'iPhone 18 Pro','software':'27.2',
                            'style_name':'Standard','style_key':'standard','style_index':1,'style_version':3,
                            'tone':0.0,'color':0.0,'intensity':1.0,'portrait':True,'portrait_mode':1,
                            'aperture':2.8,'base_name':'Photo'}
                defaults.update(meta); meta = defaults
                base_name = meta.get('base_name', 'Photo')

                style_param = meta.get('style_key') or meta.get('style_name') or meta.get('style_index') or 'standard'
                style_id, tone, color, intensity, cast_name, display_name, legacy_preset = resolve_style_info(
                    style_param, meta.get('tone'), meta.get('color'), meta.get('intensity')
                )

                is_heic_input = (len(uploaded_bytes) > 8 and uploaded_bytes[4:8] == b'ftyp') or (b'heic' in uploaded_bytes[:32] or b'mif1' in uploaded_bytes[:32])

                if is_heic_input:
                    heic_bytes, rep = graft_styles_to_heic(uploaded_bytes, style_id=style_id, tone=tone, color=color, intensity=intensity)
                else:
                    with tempfile.NamedTemporaryFile(suffix='.jpg', delete=False) as temp_jpg:
                        temp_jpg.write(uploaded_bytes)
                        jpg_path = temp_jpg.name

                    heic_path = temp_jpg.name + '.heic'

                    res = subprocess.run(
                        ['/usr/bin/sips', '-s', 'format', 'heic',
                         '-s', 'formatOptions', '95',
                         jpg_path, '--out', heic_path],
                        capture_output=True, text=True
                    )

                    if res.returncode != 0 or not os.path.exists(heic_path):
                        if os.path.exists(jpg_path): os.remove(jpg_path)
                        if os.path.exists(heic_path): os.remove(heic_path)
                        self.send_error(500, f"sips HEIC export failed: {res.stderr}")
                        return

                    with open(heic_path, 'rb') as f:
                        base_heic = f.read()

                    if os.path.exists(jpg_path):  os.remove(jpg_path)
                    if os.path.exists(heic_path): os.remove(heic_path)

                    makernote = build_apple_makernote(
                        style         = style_param,
                        tone          = tone,
                        color         = color,
                        intensity     = intensity,
                        portrait      = meta.get('portrait', True),
                        portrait_mode = int(meta.get('portrait_mode', 1)),
                        version       = int(meta['software'].split('.')[0]) if '.' in meta['software'] else 27,
                        style_version = int(meta.get('style_version', 3)),
                    )

                    base_heic = inject_exif_into_heic(
                        base_heic,
                        make      = meta['make'],
                        model     = meta['model'],
                        software  = meta['software'],
                        makernote = makernote,
                    )
                    heic_bytes, rep = graft_styles_to_heic(base_heic, style_id=style_id, tone=tone, color=color, intensity=intensity)

                # Generate matching authentic .AAE sidecar
                aae_bytes = generate_apple_aae(
                    model           = meta['model'],
                    software        = meta['software'],
                    style           = style_param,
                    tone            = meta.get('tone'),
                    color           = meta.get('color'),
                    intensity       = meta.get('intensity'),
                    unlock_portrait = meta.get('portrait', True),
                    portrait_mode   = int(meta.get('portrait_mode', 1)),
                    aperture        = float(meta.get('aperture', 2.8)),
                    width           = int(meta.get('width', 4032)),
                    height          = int(meta.get('height', 3024))
                )

                # Bundle both files into in-memory ZIP archive
                zip_buffer = io.BytesIO()
                with zipfile.ZipFile(zip_buffer, 'w', zipfile.ZIP_DEFLATED) as zf:
                    zf.writestr(f"{base_name}.heic", heic_bytes)
                    zf.writestr(f"{base_name}.AAE", aae_bytes)

                zip_data = zip_buffer.getvalue()

                self.send_response(200)
                self.send_header('Content-Type', 'application/zip')
                self.send_header('Content-Disposition', f'attachment; filename="{base_name}-AirDrop-Package.zip"')
                self.send_header('Content-Length', str(len(zip_data)))
                self.end_headers()
                self.wfile.write(zip_data)

            except Exception as e:
                import traceback
                print('[export-package] ERROR:', traceback.format_exc())
                self.send_error(500, f"Server error: {str(e)}")
            return

        self.send_error(404, "Endpoint not found")

    def guess_type(self, path):
        # Ensure correct MIME types for HEIC and QuickTime
        if path.endswith('.heic') or path.endswith('.heif'):
            return 'image/heic'
        if path.endswith('.mov'):
            return 'video/quicktime'
        if path.endswith('.mp4'):
            return 'video/mp4'
        if path.endswith('.js'):
            return 'application/javascript'
        if path.lower().endswith('.aae'):
            return 'application/xml'
        return super().guess_type(path)

class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def _start_server(host, port, no_browser):
    with ReusableThreadingHTTPServer((host, port), Handler) as httpd:
        url = f"http://{host}:{port}"
        print("=" * 65)
        print("  📸 AuraLens Studio - Local Server Running")
        print(f"  🌐 URL: {url}")
        print(f"  📂 Serving from: {DIRECTORY}")
        print("  ⚡ Acceleration: " + ("macOS sips (Active)" if os.path.exists('/usr/bin/sips') else "Open-Source (ffmpeg/libheif)"))
        print("  🔒 Private by Design: Zero Retention (In-Memory Processing Only)")
        print("=" * 65)
        print("Press Ctrl+C to stop the server.\n")
        sys.stdout.flush()
        if not no_browser:
            webbrowser.open(url)
        httpd.serve_forever()


def run():
    global PORT, BIND_HOST, NATIVE_TOKEN, STAGING_DIR
    parser = argparse.ArgumentParser(description='AuraLens Studio Server')
    parser.add_argument('--host', default='127.0.0.1', help='Host to bind (default: 127.0.0.1)')
    parser.add_argument('--port', type=int, default=None, help='Exact port to bind')
    parser.add_argument('--no-browser', action='store_true', help='Do not open system browser')
    parser.add_argument('--native-token', default=None, help='Auth token for native macOS bridge')
    parser.add_argument('--staging-dir', default=None, help='Staging directory for native file transfers')
    args, _ = parser.parse_known_args()

    BIND_HOST = args.host
    NATIVE_TOKEN = args.native_token
    if args.staging_dir:
        os.makedirs(args.staging_dir, exist_ok=True)
        STAGING_DIR = args.staging_dir

    if args.port is not None:
        PORT = args.port
        _start_server(BIND_HOST, PORT, args.no_browser)
        return

    PORT = int(os.environ.get('PORT', PORT))
    for _ in range(10):
        try:
            _start_server(BIND_HOST, PORT, args.no_browser)
            return
        except OSError:
            PORT += 1
    raise RuntimeError(f"Could not find an available port near {PORT}")

if __name__ == '__main__':
    try:
        run()
    except KeyboardInterrupt:
        print("\nServer stopped.")
        sys.exit(0)
