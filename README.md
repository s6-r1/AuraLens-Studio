<div align="center">
  <img src="assets/logo.png" alt="AuraLens Studio Logo" width="140" />
  <h1>AuraLens Studio</h1>
  <p><strong>Native macOS Studio for Photographic Styles, Portrait Depth &amp; Spatial Audio Mix</strong></p>
</div>

An independent media interoperability studio designed to synthesize Apple-compatible camera metadata, ISO-BMFF HEIF auxiliary structures, and QuickTime Spatial Audio (`apac`) hierarchies so media captured across diverse cameras and workflows works seamlessly with **Photographic Styles**, **Portrait Depth Control**, and **Spatial Audio Mix** in Apple Photos (iOS 18+ / iOS 26+ / macOS).

<div align="center">
  <br />
  <img src="assets/screenshot.png" alt="AuraLens Studio macOS Interface" width="900" />
  <p><em>AuraLens Studio for macOS with a sample photo loaded — showing Clear Liquid Glass stage overlays, collapsed Photo Options (Standard default), and native Save &amp; AirDrop actions.</em></p>
</div>

---

## ✨ What's New in `v1.1.0`

### 1. Apple HIG Redesign & Native macOS Chrome
- **Two-Layer Material Architecture**: Separates opaque semantic surfaces and calibrated darkroom framing from Clear Liquid Glass HUD overlays over media and Regular Liquid Glass dialogs/toasts.
- **Adaptive Light & Dark Appearance**: Automatically follows macOS Light, Dark, and Auto appearance settings, plus live **Reduce Transparency** and **Increase Contrast** accessibility support.
- **Unified Native Toolbar & Shortcuts**: Adds a native `NSToolbar` (`+` Open Media, `ⓘ` Metadata Inspector, `?` Transfer Guide) and standard macOS menu shortcuts (`⌘O` Open, `⌘E` Export, `⇧⌘A` AirDrop, `⌘I` Metadata Inspector).
- **Streamlined Default Controls**: Launches with Photo/Video options and Portrait & Metadata disclosures collapsed by default (with **Standard** selected as the default style) so exporting and AirDrop stay front and center.
- **Standalone macOS App & DMG Installer**: Compiled native AppKit + `WKWebView` bundle (`AuraLens Studio.app`) and compressed installer (`AuraLens-Studio.dmg`) wrapping a token-authenticated localhost processing engine with clean teardown on quit.

### 2. Rebuilt Native Spatial Audio Mix Engine (`spatial_muxer.swift` + `video_spatial_engine.py`)
- Replaced the legacy `afconvert` / placeholder-metadata pipeline with native Apple `AVAssetWriter` encoding and QuickTime container atom patching:
  - **Valid FOA APAC Stream**: Encodes 48 kHz 4-channel `HOA_ACN_SN3D` (`0x00BE0004`) APAC with `AVEncoderContentSource = appleCapture_Spatial (2)` alongside a 48 kHz stereo AAC fallback track (`tref/fall`, `alternate_group = 1`).
  - **Proper Timed Metadata Association**: Links the `mdta/com.apple.quicktime.cinematic-audio` timed metadata track directly to the APAC track (`tref/cdsc -> Track 3`) instead of the video track, eliminating `CNCinematicErrorDomain Code=3` (*"An error occurred when loading a higher quality version of this video"*).
  - **Verified `AUAudioMix` Parameter Blob**: Embeds the 394-byte `cina` / `cnhd` / `cnpm` QuickTime metadata payload containing all 44 expected `AUAudioMix` and ToneMeister parameters, fixing Audio Mix silence and ensuring distinct, audible output across all 4 modes (*Standard*, *In-Frame*, *Studio*, *Cinematic*).
  - **Signaling & Metadata Preservation**: Injects the 20-byte `ngst` (`pipa`) signaling atom into the `apac` sample entry and `com.apple.photos.audiomix` into `moov/meta` while preserving `ftyp = qt  `, zero-re-encode video passthrough, video transform/orientation, creation date, and location metadata.

### 3. Photo Export & Stability Fixes
- Restored HEIC export pipeline (`server.py` `shutil` import & canonical `TEXTURE_STYLES_BLOB`).

---

> ### ⚖️ Legal Notice & Non-Affiliation Disclaimer
>
> - **Independent Project:** AuraLens Studio is an independent, community-developed open-source software project. It is **not affiliated with, endorsed by, sponsored by, or associated with Apple Inc. or any related entities.**
> - **Trademark Notices:** *Apple*, *iPhone*, *Apple Photos*, *AirDrop*, *Photographic Styles*, *Photonic Engine*, *ProRAW*, and *ProRes* are registered trademarks of Apple Inc. in the United States and other jurisdictions. All product names, logos, and brands referenced herein are the property of their respective holders and are used strictly under **nominative fair use** to describe technical format compatibility and interoperability.
> - **Disclaimer of Warranty & Limitation of Liability:** THIS SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER LIABILITY ARISING FROM THE USE OF THIS SOFTWARE. **ALWAYS MAINTAIN BACKUP COPIES OF ORIGINAL MEDIA FILES.**
> - **Zero-Retention Privacy Guarantee:** AuraLens Studio processes media locally in volatile memory / temporary files scrubbed immediately after export. No user photographs, videos, or personal data are stored, logged, or transmitted to external servers.

---

## 🎯 Features & Interoperability Capabilities

### 1. 🎨 Photographic Styles Interoperability (ISO/IEC 23008-12)
- Synthesizes MakerNote Tag `0x0040` (Style index) and Tag `0x0027` (SemanticStyle adjustment curves).
- Programmatically constructs ISO-BMFF HEIF auxiliary image items:
  - 10-bit HEVC linear thumbnail frames (`tag:apple.com,2023:photo:aux:linearthumbnail`).
  - Spatial delta grid items (`tag:apple.com,2023:photo:aux:styledeltamap`).
  - Programmatic Texture and Film Grain configuration plists.
- Supports all 15 style palettes (Amber, Gold, Rose Gold, Quiet, Cozy, Ethereal, Dramatic B&W, etc.) with interactive 2D Tone (-100 to +100) and Color (-100 to +100) pad control.

### 2. 🎭 Portrait Mode & Depth Interoperability
- Synthesizes standard depth metadata (`MakerApple.0x0025`, `0x0019`) and camera optics metrics.
- Enables native interactive aperture adjustment (f/1.4 through f/16) and Portrait Lighting modes in Apple Photos.

### 3. 🎙️ Spatial Audio Mix Engine (QuickTime MOV & MP4)
- **Zero Video Re-encoding:** Original H.264 / HEVC / ProRes video bitstreams and preferred transforms are preserved via passthrough.
- **Dual-Track Hierarchy (TN3177):**
  - Track 2: Stereo AAC fallback audio (`alternate_group = 1`, enabled).
  - Track 3: 4-channel First-Order Ambisonics (`HOA_ACN_SN3D`) `apac` stream with `ngst` (`pipa`) signaling and `tref/fall` fallback reference.
  - Track 4: Timed metadata track (`mdta/com.apple.quicktime.cinematic-audio`) referencing Track 3 (`cdsc`) with a 394-byte `cina` parameter payload enabling *Standard*, *In-Frame*, *Studio*, and *Cinematic* Audio Mix controls.
- **Live In-Browser Audio Mix Simulator:** Audition directional voice beamforming, studio room dampening, and cinema surround stages directly inside the app via Web Audio API.

---

## 🚀 Getting Started

### Option 1: Install from `.dmg` (macOS)
1. Download `AuraLens-Studio.dmg` from [GitHub Releases](https://github.com/s6-r1/AuraLens-Studio/releases).
2. Open the DMG and drag **AuraLens Studio** into **Applications**.
3. If macOS Gatekeeper prompts on first launch (ad-hoc signed open-source build), right-click **AuraLens Studio.app → Open**, or run `xattr -cr "/Applications/AuraLens Studio.app"`.

### Option 2: Build the macOS App & DMG from Source
Requires macOS with Xcode / Swift toolchain and Python 3:
```bash
git clone git@github.com:s6-r1/AuraLens-Studio.git
cd AuraLens-Studio
bash macos/build_app.sh
```
This outputs:
- `dist/AuraLens Studio.app` — Signed native AppKit + WebKit macOS app bundle (embedding `server.py` and `Contents/MacOS/spatial_muxer`).
- `dist/AuraLens-Studio.dmg` — Compressed drag-to-Applications macOS installer disk image.

### Option 3: Local Python Server (CLI / Browser Mode)
```bash
python3 server.py
```
Starts the local server on `http://localhost:8000` and opens your default browser.

---

## 📱 How to Transfer to Apple Photos on iPhone

1. **Process your file:** Drop a photo or video onto **AuraLens Studio**, tune Photographic Style / Depth or Audio Mix mode, and export (or click **AirDrop** directly from the macOS app).
2. **Send via AirDrop:** Send the exported `.heic` or `.mov` to your iPhone. iOS saves it straight to **Photos**.
3. **Edit in Apple Photos (iOS 18+):** Tap **Edit** to adjust interactive **Styles**, **Portrait f-stop**, or **Audio Mix** (*Standard*, *In-Frame*, *Studio*, *Cinematic*).

---

## 📁 Repository Structure

```
AuraLens-Studio/
├── assets/
│   ├── logo.png               # 512×512 app icon / README logo
│   └── screenshot.png         # macOS app interface screenshot with sample photo
├── macos/
│   ├── AppMain.swift          # Native AppKit + WKWebView wrapper, Liquid Glass & AirDrop bridge
│   ├── GenerateIcon.swift     # Vector-antialiased macOS .iconset generator
│   ├── Info.plist             # macOS bundle metadata & media file associations
│   └── build_app.sh           # Compiles app + spatial_muxer, signs bundle, builds .dmg
├── spatial_muxer.swift        # Native AVAssetWriter Spatial APAC + timed metadata muxer
├── video_spatial_engine.py    # Spatial Audio orchestrator, ngst & audiomix atom patcher
├── style_porter.py            # ISO-BMFF HEIF Photographic Style interoperability engine
├── server.py                  # Local HTTP backend with native token auth & HEIC/MOV endpoints
├── index.html                 # Liquid Glass workspace markup
├── style.css                  # Native macOS Liquid Glass design system & viewport layout
├── app.js                     # Application controller, uploader, queues & UI state
├── metadata-engine.js         # Exif, MakerNote & QuickTime atom synthesis helpers
├── audio-engine.js            # Web Audio API real-time Audio Mix preview simulator
├── piexif.js                  # Client-side JPEG EXIF editor (MIT License)
├── jszip.min.js               # Client-side ZIP archiving (MIT License)
├── pako.min.js                # Client-side zlib compression (MIT License)
├── heic2any.min.js            # Client-side HEIC-to-JPEG converter (MIT License)
└── README.md                  # Documentation, changelog, legal notices & specifications
```

---

## 📄 Open Source Attributions & Licenses

- **JSZip:** Copyright © Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso. Licensed under the [MIT License](https://github.com/Stuk/jszip/blob/master/LICENSE.markdown).
- **Pako:** Copyright © Vitaly Puzrin, Andrei Tuputcyn. Licensed under the [MIT License](https://github.com/nodeca/pako/blob/master/LICENSE).
- **heic2any:** Licensed under the [MIT License](https://github.com/alexcorvi/heic2any/blob/master/LICENSE).
- **piexifjs:** Copyright © hMatoba. Licensed under the [MIT License](https://github.com/hmatoba/piexifjs/blob/master/LICENSE.txt).
