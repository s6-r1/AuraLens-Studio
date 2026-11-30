# 📸 AuraLens Studio

An independent, cross-platform media interoperability studio designed to synthesize camera metadata, ISO-BMFF HEIF auxiliary structures, and QuickTime spatial audio hierarchies. 

AuraLens Studio allows media captured across diverse devices, cameras, and workflows to interoperate seamlessly with modern photo editing suites—including native interactive **Photographic Styles**, **Portrait depth control**, and **Spatial Audio Mix** in iOS 18+ and macOS Sequoia Apple Photos.

---

> ### ⚖️ Legal Notice & Non-Affiliation Disclaimer
> 
> - **Independent Project:** AuraLens Studio is an independent, community-developed open-source software project. It is **not affiliated with, endorsed by, sponsored by, or associated with Apple Inc., Kevin Shah, or any related entities.**
> - **Trademark Notices:** *Apple*, *iPhone*, *Apple Photos*, *AirDrop*, *Photographic Styles*, *Photonic Engine*, *ProRAW*, and *ProRes* are registered trademarks of Apple Inc. in the United States and other jurisdictions. All product names, logos, and brands referenced herein are the property of their respective holders and are used strictly under **nominative fair use** to describe technical format compatibility and interoperability.
> - **Disclaimer of Warranty & Limitation of Liability:** THIS SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER LIABILITY ARISING FROM THE USE OF THIS SOFTWARE. **ALWAYS MAINTAIN BACKUP COPIES OF ORIGINAL MEDIA FILES.**
> - **Zero-Retention Privacy Guarantee:** AuraLens Studio processes media locally in volatile memory. No user photographs, videos, or personal data are stored, logged, transmitted to external servers, or retained on disk.

---

## ✨ Features & Interoperability Capabilities

### 1. 🎨 Photographic Styles Interoperability (ISO/IEC 23008-12)
- Synthesizes MakerNote Tag `0x0040` (Style index) and Tag `0x0027` (SemanticStyle adjustment curves).
- Programmatically constructs ISO-BMFF HEIF auxiliary image items:
  - 10-bit HEVC linear thumbnail frames (`tag:apple.com,2023:photo:aux:linearthumbnail`).
  - Spatial delta grid items (`tag:apple.com,2023:photo:aux:styledeltamap`).
  - Programmatic Texture and Film Grain configuration plists.
- Supports all 15 style palettes (Amber, Gold, Rose Gold, Quiet, Cozy, Ethereal, Dramatic B&W, etc.).
- Interactive 2D Tone (-100 to +100) and Color (-100 to +100) puck control.

### 2. 🎭 Portrait Mode & Depth Interoperability
- Synthesizes standard depth metadata (`MakerApple.0x0025`, `0x0019`) and camera optics metrics.
- Enables native interactive aperture adjustment (f/1.4 through f/16) and Portrait Lighting modes in supported viewing applications.

### 3. 🎙️ Spatial Audio Mix Engine (QuickTime MOV & MP4)
- **Zero Video Re-encoding:** Video bitstreams (H.264, HEVC, ProRes) are preserved with 100% byte fidelity.
- **ISO-BMFF Brand Conformance:** Normalizes container major and compatible brands to `iso4` to ensure sample description extensions are recognized by modern media frameworks.
- **Dual-Track Hierarchy (TN3177):**
  - Track 2: Stereo AAC fallback audio (`alternate_group = 1`, `flags = 0x000003`).
  - Track 3: 4-channel Ambisonics (ambiX B-format) spatial audio stream encoded in Apple Lossless Spatial Audio (`apac`) with `chan` (`0x006C0004`) and `ngst` (`pipa`) ingest signaling.
  - Track 4: Timed metadata track (`mdta/com.apple.quicktime.cinematic-audio`) enabling native Audio Mix controls (*Standard*, *In-Frame*, *Studio*, *Cinematic*).
- **Live In-Browser Audio Mix Simulator:** Test and audition directional voice beamforming, studio room dampening, and cinema surround stages using the Web Audio API.

### 4. 📦 Batch Processing & Zero-Retention Security
- Process multiple photos or videos concurrently.
- Instant single `.heic` or `.mov` download, or batch `.zip` archive via JSZip.
- Strict zero-retention guarantee: temporary transformation files are scrubbed from disk immediately after processing.

---

## 🚀 Getting Started

### Local Python Server (Recommended)
```bash
# Clone or navigate to the repository
cd PhotoUnlocked-Web

# Start the local server
python3 server.py
```
The server will open `http://localhost:8000` in your default browser. 
- On macOS, it leverages native `/usr/bin/sips` and CoreAudio acceleration.
- On Linux or Docker environments, it automatically falls back to `ffmpeg` and `libheif`.

### Direct Browser Launch (Safari)
For client-side photo processing without running a local server, double-click `index.html` in Safari. Safari natively decodes and renders HEIC files in-browser.

---

## 📱 How to Transfer to Apple Photos on iPhone

1. **Process your files:** Select your media, adjust style or audio settings, and click **Download**.
2. **Direct AirDrop (Recommended for Photos):**
   - Transfer the single exported `.heic` file directly to your iPhone via AirDrop.
   - iOS places the photo straight into your **Photos Camera Roll**.
3. **Open in Apple Photos (iOS 18+):**
   - Tap **Edit** at top right to reveal the interactive **Styles** tab, **Portrait f-stop slider**, or **Audio Mix** controls.

---

## 📁 Repository Structure

```
PhotoUnlocked-Web/
├── index.html            # UI & responsive glassmorphic workspace
├── style.css             # Design system, dark mode, animations & 2D pad
├── app.js                # Application controller, batch queue, camera & event listeners
├── metadata-engine.js    # Exif, MakerNote & QuickTime atom synthesis engine
├── audio-engine.js       # Web Audio API real-time Audio Mix simulator
├── server.py             # Local server with hardware acceleration & Linux fallbacks
├── style_porter.py       # ISO-BMFF HEIF Photographic Style interoperability engine
├── video_spatial_engine.py # QuickTime spatial audio & cinematic metadata builder
├── piexif.js             # Client-side JPEG EXIF editor (MIT License)
├── jszip.min.js          # Client-side ZIP archiving (MIT License)
├── pako.min.js           # Client-side zlib compression (MIT License)
├── heic2any.min.js       # Client-side HEIC-to-JPEG converter (MIT License)
└── README.md             # Documentation, legal notices & specifications
```

---

## 📄 Open Source Attributions & Licenses

- **JSZip:** Copyright © Stuart Knightley, David Duponchel, Franz Buchinger, António Afonso. Licensed under the [MIT License](https://github.com/Stuk/jszip/blob/master/LICENSE.markdown).
- **Pako:** Copyright © Vitaly Puzrin, Andrei Tuputcyn. Licensed under the [MIT License](https://github.com/nodeca/pako/blob/master/LICENSE).
- **heic2any:** Licensed under the [MIT License](https://github.com/alexcorvi/heic2any/blob/master/LICENSE).
- **piexifjs:** Copyright © hMatoba. Licensed under the [MIT License](https://github.com/hmatoba/piexifjs/blob/master/LICENSE.txt).
