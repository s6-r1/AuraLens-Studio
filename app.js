/**
 * AuraLens Studio - Main Application Controller
 * Coordinates UI, Live Previews, Batch Queue, Camera, and Metadata Injection
 */

document.addEventListener('DOMContentLoaded', () => {
  // Engines
  const metadataEngine = new MetadataEngine();
  const audioEngine = new AudioMixEngine();

  // App State
  const state = {
    activeMode: 'photo', // 'photo' | 'video' | 'metadata'
    files: [], // Array of { id, file, type, name, origDataUrl, buffer, processedBlob, processedDataUrl }
    activeIndex: 0,
    selectedDevice: 'iphone-18-pro',
    selectedStyle: 'amber',
    toneBias: 20,
    colorBias: 40,
    intensity: 1.0,
    renderStyle: true,
    unlockPortrait: true,
    portraitMode: 1, // Studio
    aperture: 2.8,
    unlockTexture: true,
    unlockProRaw: false,
    unlockSpatial: false,
    removeLocation: false,
    activeAudioMode: 'in-frame',
    audioIntensity: 1.0,
    unlockSpatialAudio: true,
    cameraStream: null,
    cameraZoom: 1.0
  };

  // DOM Elements
  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('fileInput');
  const mediaStageArea = document.getElementById('mediaStageArea');
  const photoCanvas = document.getElementById('photoCanvas');
  const videoPlayer = document.getElementById('videoPlayer');
  const batchContainer = document.getElementById('batchContainer');
  const batchList = document.getElementById('batchList');
  const batchCount = document.getElementById('batchCount');
  const btnClearBatch = document.getElementById('btnClearBatch');

  const photoControls = document.getElementById('photoControlsSection');
  const videoControls = document.getElementById('videoControlsSection');
  const metadataLab = document.getElementById('metadataLabSection');
  const metadataLabContent = document.getElementById('metadataLabContent');

  const selectDevice = document.getElementById('selectDevice');
  const chipLabel = document.getElementById('chipLabel');
  const cameraProfileBadge = document.getElementById('cameraProfileBadge');
  const unlockedFeatureBadge = document.getElementById('unlockedFeatureBadge');

  const styleGrid = document.getElementById('styleGrid');
  const styleNameBadge = document.getElementById('styleNameBadge');
  const stylePadArea = document.getElementById('stylePadArea');
  const stylePuck = document.getElementById('stylePuck');
  const padToneVal = document.getElementById('padToneVal');
  const padColorVal = document.getElementById('padColorVal');
  const sliderIntensity = document.getElementById('sliderIntensity');
  const valIntensity = document.getElementById('valIntensity');
  const chkRenderStyle = document.getElementById('chkRenderStyle');

  const chkUnlockPortrait = document.getElementById('chkUnlockPortrait');
  const portraitOptionsGroup = document.getElementById('portraitOptionsGroup');
  const sliderAperture = document.getElementById('sliderAperture');
  const valAperture = document.getElementById('valAperture');
  const selectPortraitLighting = document.getElementById('selectPortraitLighting');
  const chkUnlockTexture = document.getElementById('chkUnlockTexture');
  const chkUnlockProRaw = document.getElementById('chkUnlockProRaw');
  const chkUnlockSpatial = document.getElementById('chkUnlockSpatial');
  const chkRemoveLocation = document.getElementById('chkRemoveLocation');

  const audioCards = document.querySelectorAll('.audio-mode-card');
  const sliderAudioIntensity = document.getElementById('sliderAudioIntensity');
  const valAudioIntensity = document.getElementById('valAudioIntensity');
  const chkUnlockSpatialAudio = document.getElementById('chkUnlockSpatialAudio');

  const btnProcessAndDownload = document.getElementById('btnProcessAndDownload');
  const btnDownloadAllZip = document.getElementById('btnDownloadAllZip');
  const btnToggleBeforeAfter = document.getElementById('btnToggleBeforeAfter');

  // Modals & Camera
  const btnOpenVirtualCamera = document.getElementById('btnOpenVirtualCamera');
  const cameraModal = document.getElementById('cameraModal');
  const btnCloseCamera = document.getElementById('btnCloseCamera');
  const cameraVideo = document.getElementById('cameraVideo');
  const btnCapturePhoto = document.getElementById('btnCapturePhoto');
  const lensButtons = document.querySelectorAll('.lens-btn');

  const btnOpenGuide = document.getElementById('btnOpenGuide');
  const guideModal = document.getElementById('guideModal');
  const btnCloseGuide = document.getElementById('btnCloseGuide');
  const btnDismissGuide = document.getElementById('btnDismissGuide');

  const btnOpenLegal = document.getElementById('btnOpenLegal');
  const legalModal = document.getElementById('legalModal');
  const btnCloseLegal = document.getElementById('btnCloseLegal');
  const btnDismissLegal = document.getElementById('btnDismissLegal');
  const linkFooterLegal = document.getElementById('linkFooterLegal');

  const toastContainer = document.getElementById('toastContainer');

  // Working image instance for canvas
  let currentImageElement = null;

  /* ==========================================================================
     UI Initialization & Helpers
     ========================================================================== */

  function showToast(message, icon = '✓') {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span style="color:var(--accent-green); font-weight:700;">${icon}</span> <span>${message}</span>`;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 3200);
  }

  // Render Photographic Styles Cards
  function initStylesGrid() {
    styleGrid.innerHTML = '';
    const styleEntries = Object.entries(PHOTOGRAPHIC_STYLES);

    // Color swatches mapping
    const dotColors = {
      'standard': '#e5e5ea',
      'amber': '#ff9f0a',
      'gold': '#ffd60a',
      'rose-gold': '#ff375f',
      'neutral': '#a1a1a6',
      'cool-rose': '#bf5af2',
      'quiet': '#8e8e93',
      'cozy': '#d97706',
      'ethereal': '#bbf2f6',
      'muted': '#78716c',
      'rich-contrast': '#3a3a3c',
      'vibrant': '#30d158',
      'warm': '#f97316',
      'cool': '#0a84ff',
      'dramatic-bw': '#ffffff'
    };

    styleEntries.forEach(([key, style]) => {
      const card = document.createElement('div');
      card.className = `style-card ${key === state.selectedStyle ? 'active' : ''}`;
      card.dataset.style = key;

      card.innerHTML = `
        <div class="style-color-dot" style="background:${dotColors[key] || '#fff'};"></div>
        <span class="style-card-name">${style.name}</span>
        <span class="style-card-desc">${style.description}</span>
      `;

      card.addEventListener('click', () => {
        document.querySelectorAll('.style-card').forEach(c => c.classList.remove('active'));
        card.classList.add('active');
        state.selectedStyle = key;
        state.toneBias = style.tone;
        state.colorBias = style.color;
        styleNameBadge.textContent = style.name;
        updatePuckPositionFromValues(style.tone, style.color);
        updatePhotoPreview();
      });

      styleGrid.appendChild(card);
    });
  }

  // 2D Style Pad Drag Logic
  function updatePuckPositionFromValues(tone, color) {
    // color: -100 to +100 -> left: 0% to 100%
    // tone: -100 to +100 -> top: 100% to 0% (up is positive tone)
    const xPct = ((color + 100) / 200) * 100;
    const yPct = ((100 - tone) / 200) * 100;
    stylePuck.style.left = `${Math.max(5, Math.min(95, xPct))}%`;
    stylePuck.style.top = `${Math.max(5, Math.min(95, yPct))}%`;
    padToneVal.textContent = (tone >= 0 ? '+' : '') + Math.round(tone);
    padColorVal.textContent = (color >= 0 ? '+' : '') + Math.round(color);
  }

  function handlePadMove(e) {
    const rect = stylePadArea.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;

    let x = (clientX - rect.left) / rect.width;
    let y = (clientY - rect.top) / rect.height;

    x = Math.max(0, Math.min(1, x));
    y = Math.max(0, Math.min(1, y));

    const color = Math.round((x * 200) - 100);
    const tone = Math.round(100 - (y * 200));

    state.colorBias = color;
    state.toneBias = tone;

    updatePuckPositionFromValues(tone, color);
    updatePhotoPreview();
  }

  let isDraggingPad = false;
  stylePadArea.addEventListener('mousedown', (e) => {
    isDraggingPad = true;
    handlePadMove(e);
  });
  window.addEventListener('mousemove', (e) => {
    if (isDraggingPad) handlePadMove(e);
  });
  window.addEventListener('mouseup', () => {
    isDraggingPad = false;
  });
  stylePadArea.addEventListener('touchstart', (e) => {
    isDraggingPad = true;
    handlePadMove(e);
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (isDraggingPad) handlePadMove(e);
  }, { passive: true });
  window.addEventListener('touchend', () => {
    isDraggingPad = false;
  });

  // Slider Events
  sliderIntensity.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    valIntensity.textContent = `${val}%`;
    state.intensity = val / 100;
    updatePhotoPreview();
  });

  sliderAperture.addEventListener('input', (e) => {
    valAperture.textContent = `f/${parseFloat(e.target.value).toFixed(1)}`;
    state.aperture = parseFloat(e.target.value);
  });

  chkRenderStyle.addEventListener('change', (e) => {
    state.renderStyle = e.target.checked;
    updatePhotoPreview();
  });

  chkUnlockPortrait.addEventListener('change', (e) => {
    state.unlockPortrait = e.target.checked;
    portraitOptionsGroup.style.display = e.target.checked ? 'block' : 'none';
  });

  chkUnlockTexture.addEventListener('change', (e) => {
    state.unlockTexture = e.target.checked;
  });

  chkUnlockProRaw.addEventListener('change', (e) => {
    state.unlockProRaw = e.target.checked;
  });

  chkUnlockSpatial.addEventListener('change', (e) => {
    state.unlockSpatial = e.target.checked;
  });

  chkRemoveLocation.addEventListener('change', (e) => {
    state.removeLocation = e.target.checked;
  });

  selectDevice.addEventListener('change', (e) => {
    state.selectedDevice = e.target.value;
    const profile = DEVICE_PROFILES[state.selectedDevice];
    chipLabel.textContent = profile.chip;
    cameraProfileBadge.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
        <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.63-.77 1.06-1.85.94-2.92-1 .04-2.17.65-2.85 1.44-.57.65-1.06 1.74-.93 2.8 1.11.08 2.22-.57 2.84-1.32z"/>
      </svg>
      Shot on ${profile.model}
    `;
    updateMetadataLab();
  });

  // Audio Mix Mode Selection
  audioCards.forEach(card => {
    card.addEventListener('click', () => {
      audioCards.forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      const mode = card.dataset.audiomode;
      state.activeAudioMode = mode;
      audioEngine.setMode(mode, state.audioIntensity);
      showToast(`Audio Mix switched to ${mode.toUpperCase()}`);
    });
  });

  sliderAudioIntensity.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    valAudioIntensity.textContent = `${val}%`;
    state.audioIntensity = val / 100;
    audioEngine.setMode(state.activeAudioMode, state.audioIntensity);
  });

  // Segmented Mode Switcher
  const modeBtns = document.querySelectorAll('.mode-btn');
  modeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      modeBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const mode = btn.dataset.mode;
      state.activeMode = mode;

      photoControls.style.display = mode === 'photo' ? 'block' : 'none';
      videoControls.style.display = mode === 'video' ? 'block' : 'none';
      metadataLab.style.display = mode === 'metadata' ? 'block' : 'none';

      if (mode === 'metadata') {
        updateMetadataLab();
      }
    });
  });

  /* ==========================================================================
     File Loading & Conversion Handling
     ========================================================================== */

  dropzone.addEventListener('click', () => fileInput.click());

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });

  dropzone.addEventListener('dragleave', () => {
    dropzone.classList.remove('dragover');
  });

  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(Array.from(e.dataTransfer.files));
    }
  });

  fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(Array.from(e.target.files));
    }
  });

  /* ==========================================================================
     HEIC Conversion Engine (Multi-Tier)
     Tier 1: Native browser decode (Safari / WebKit / Chromium with HEIC support)
     Tier 2: Local Python server hardware endpoint (/api/convert-heic using macOS sips)
     Tier 3: Client-side heic2any WebAssembly/Worker fallback
     ========================================================================== */

  async function convertHeicFile(file) {
    // Tier 1A: Native createImageBitmap (Fastest, 0 overhead)
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        if (bitmap && bitmap.width > 0) {
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          const dataUrl = canvas.toDataURL('image/jpeg', 0.98);
          return { dataUrl, method: 'Native Browser Decoder' };
        }
      } catch (e) {
        // Not natively supported in this browser, proceed to next tier
      }
    }

    // Tier 1B: Native Image Element Decode (Safari)
    try {
      const nativeUrl = URL.createObjectURL(file);
      const nativeImg = new Image();
      const loaded = await new Promise((resolve) => {
        nativeImg.onload = () => resolve(true);
        nativeImg.onerror = () => resolve(false);
        nativeImg.src = nativeUrl;
      });
      if (loaded && nativeImg.naturalWidth > 0) {
        const canvas = document.createElement('canvas');
        canvas.width = nativeImg.naturalWidth;
        canvas.height = nativeImg.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(nativeImg, 0, 0);
        URL.revokeObjectURL(nativeUrl);
        return { dataUrl: canvas.toDataURL('image/jpeg', 0.98), method: 'Native Safari Decoder' };
      }
      URL.revokeObjectURL(nativeUrl);
    } catch (e) {
      // Proceed to Tier 2
    }

    // Tier 2: Local Server Hardware Endpoint (/api/convert-heic via macOS sips)
    if (window.location.protocol.startsWith('http')) {
      try {
        const resp = await fetch('/api/convert-heic', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file
        });
        if (resp.ok) {
          const blob = await resp.blob();
          const dataUrl = await blobToDataUrl(blob);
          return { dataUrl, method: 'macOS Hardware Acceleration' };
        }
      } catch (e) {
        console.warn('Local server endpoint unavailable, proceeding to heic2any:', e);
      }
    }

    // Tier 3: Client-side heic2any
    if (typeof heic2any === 'function') {
      try {
        const blob = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.95 });
        const convertedBlob = Array.isArray(blob) ? blob[0] : blob;
        const dataUrl = await blobToDataUrl(convertedBlob);
        return { dataUrl, method: 'Client-Side heic2any' };
      } catch (err) {
        console.warn('heic2any worker error:', err);
      }
    }

    throw new Error('HEIC requires running python3 server.py or opening in Safari');
  }

  function showHeicHelpModal(filename) {
    const isFileProto = window.location.protocol === 'file:';
    alert(
      `⚠️ Could not decode "${filename}" in this browser.\n\n` +
      `HEIC is an Apple proprietary container format. To convert it instantly on Mac:\n\n` +
      `1. Open in Safari: Safari natively decodes Apple HEIC photos without any plugins!\n\n` +
      `2. OR Run Local Server: Open Terminal, go to the folder and run "python3 server.py". This enables hardware-accelerated HEIC decoding via macOS's built-in /usr/bin/sips!`
    );
  }

  async function handleFiles(files) {
    showToast(`Loading ${files.length} file(s)...`);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const isVideo = file.type.startsWith('video/') || file.name.match(/\.(mov|mp4)$/i);
      const isHeic = file.name.match(/\.(heic|heif)$/i) || file.type.includes('heic');

      const fileObj = {
        id: 'file_' + Date.now() + '_' + i,
        file: file,
        name: file.name,
        isVideo: isVideo,
        isHeic: isHeic,
        status: 'ready',
        buffer: null,
        rawBuffer: null,
        origDataUrl: null,
        processedBlob: null
      };

      try {
        fileObj.rawBuffer = await file.arrayBuffer();
      } catch (err) {
        console.warn('Could not cache raw file buffer:', err);
      }

      if (isHeic) {
        showToast(`Converting HEIC: ${file.name}...`);
        try {
          const result = await convertHeicFile(file);
          fileObj.origDataUrl = result.dataUrl;
          fileObj.name = file.name.replace(/\.(heic|heif)$/i, '.jpg');
          showToast(`HEIC converted via ${result.method}!`);
        } catch (err) {
          console.error('HEIC conversion failed:', err);
          showToast(`HEIC conversion failed for ${file.name}`, '⚠️');
          showHeicHelpModal(file.name);
          continue;
        }
      } else if (isVideo) {
        fileObj.buffer = await file.arrayBuffer();
        fileObj.origDataUrl = URL.createObjectURL(file);
      } else {
        // Normal image (JPEG, PNG)
        fileObj.origDataUrl = await blobToDataUrl(file);
        // If PNG, convert to JPEG for EXIF injection support
        if (file.type === 'image/png' || file.name.match(/\.png$/i)) {
          fileObj.origDataUrl = await convertPngToJpegDataUrl(fileObj.origDataUrl);
          fileObj.name = file.name.replace(/\.png$/i, '.jpg');
        }
      }

      state.files.push(fileObj);
    }

    renderBatchList();
    selectActiveFile(state.files.length - files.length); // Select first newly added file
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.readAsDataURL(blob);
    });
  }

  function convertPngToJpegDataUrl(pngDataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0);
        resolve(c.toDataURL('image/jpeg', 0.98));
      };
      img.src = pngDataUrl;
    });
  }

  /* ==========================================================================
     Batch Queue Management
     ========================================================================== */

  function renderBatchList() {
    if (state.files.length === 0) {
      batchContainer.style.display = 'none';
      btnDownloadAllZip.style.display = 'none';
      return;
    }

    batchContainer.style.display = 'block';
    batchCount.textContent = state.files.length;
    btnDownloadAllZip.style.display = state.files.length > 1 ? 'flex' : 'none';
    batchList.innerHTML = '';

    state.files.forEach((fileObj, idx) => {
      const item = document.createElement('div');
      item.className = `batch-item ${idx === state.activeIndex ? 'active' : ''}`;
      item.title = fileObj.name;

      if (fileObj.isVideo) {
        item.innerHTML = `
          <div style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; background:#1c1c24;">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#0a84ff" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>
          </div>
          <div class="batch-item-status">✓</div>
        `;
      } else {
        item.innerHTML = `
          <img src="${fileObj.origDataUrl}" alt="${fileObj.name}">
          <div class="batch-item-status">✓</div>
        `;
      }

      item.addEventListener('click', () => {
        selectActiveFile(idx);
      });

      batchList.appendChild(item);
    });
  }

  btnClearBatch.addEventListener('click', () => {
    state.files = [];
    state.activeIndex = 0;
    currentImageElement = null;
    mediaStageArea.classList.remove('active');
    photoCanvas.style.display = 'none';
    videoPlayer.style.display = 'none';
    renderBatchList();
    showToast('Batch cleared');
  });

  function selectActiveFile(index) {
    if (index < 0 || index >= state.files.length) return;
    state.activeIndex = index;
    const fileObj = state.files[index];

    mediaStageArea.classList.add('active');
    renderBatchList();

    if (fileObj.isVideo) {
      // Switch UI to Video mode
      setModeActive('video');
      photoCanvas.style.display = 'none';
      videoPlayer.style.display = 'block';
      videoPlayer.src = fileObj.origDataUrl;
      unlockedFeatureBadge.textContent = 'Audio Mix Unlocked';

      // Attach Audio Engine to video
      videoPlayer.onplay = () => {
        audioEngine.init(videoPlayer);
        audioEngine.resume();
      };
    } else {
      // Switch UI to Photo mode
      setModeActive('photo');
      videoPlayer.style.display = 'none';
      photoCanvas.style.display = 'block';
      unlockedFeatureBadge.textContent = 'Photographic Styles Unlocked';

      // Load Image onto Canvas
      currentImageElement = new Image();
      currentImageElement.onload = () => {
        updatePhotoPreview();
      };
      currentImageElement.src = fileObj.origDataUrl;
    }

    updateMetadataLab();
  }

  function setModeActive(mode) {
    modeBtns.forEach(b => {
      if (b.dataset.mode === mode) b.classList.add('active');
      else b.classList.remove('active');
    });
    state.activeMode = mode;
    photoControls.style.display = mode === 'photo' ? 'block' : 'none';
    videoControls.style.display = mode === 'video' ? 'block' : 'none';
    metadataLab.style.display = mode === 'metadata' ? 'block' : 'none';
  }

  /* ==========================================================================
     Canvas Photographic Style Preview Pipeline
     ========================================================================== */

  let isShowingOriginal = false;

  function updatePhotoPreview() {
    if (!currentImageElement || state.files.length === 0) return;
    const current = state.files[state.activeIndex];
    if (current.isVideo) return;

    const w = currentImageElement.naturalWidth;
    const h = currentImageElement.naturalHeight;

    photoCanvas.width = w;
    photoCanvas.height = h;
    const ctx = photoCanvas.getContext('2d');

    // 1. Draw base image
    ctx.drawImage(currentImageElement, 0, 0);

    // If "Hold to View Original" is pressed or style rendering is turned off
    if (isShowingOriginal || !state.renderStyle) {
      return;
    }

    // 2. Apply Photographic Style color transformation
    metadataEngine.applyPhotographicStyleToCanvas(
      ctx,
      w,
      h,
      state.selectedStyle,
      state.toneBias,
      state.colorBias,
      state.intensity
    );
  }

  // Before / After Hold Listener
  btnToggleBeforeAfter.addEventListener('mousedown', () => {
    isShowingOriginal = true;
    updatePhotoPreview();
  });
  window.addEventListener('mouseup', () => {
    if (isShowingOriginal) {
      isShowingOriginal = false;
      updatePhotoPreview();
    }
  });
  btnToggleBeforeAfter.addEventListener('touchstart', () => {
    isShowingOriginal = true;
    updatePhotoPreview();
  }, { passive: true });
  window.addEventListener('touchend', () => {
    if (isShowingOriginal) {
      isShowingOriginal = false;
      updatePhotoPreview();
    }
  });

  /* ==========================================================================
     Processing & Download Operations
     ========================================================================== */

  const selectFormat = document.getElementById('selectFormat');
  const valFormat = document.getElementById('valFormat');
  if (selectFormat) {
    selectFormat.addEventListener('change', (e) => {
      if (valFormat) {
        valFormat.textContent = e.target.value === 'heic' ? 'High Efficiency HEIC' : 'Standard JPEG';
      }
    });
  }

  btnProcessAndDownload.addEventListener('click', async () => {
    if (state.files.length === 0) {
      showToast('Please upload a photo or video first!', '⚠️');
      return;
    }

    const current = state.files[state.activeIndex];
    btnProcessAndDownload.disabled = true;
    btnProcessAndDownload.innerHTML = `<span>Processing & Injecting Metadata...</span>`;

    try {
      const baseName = current.name.replace(/\.[^/.]+$/, '');
      const profile = metadataEngine.profiles[state.selectedDevice] || metadataEngine.profiles['iphone-16-pro'];
      const modelTag = profile.model.replace(/\s+/g, '');

      if (current.isVideo) {
        // Video Processing: Inject genuine 4-Channel APAC Spatial Audio & TN3177 Alternate Group
        try {
          const metaPayload = {
            model: profile.model || 'iPhone 17 Pro Max',
            software: profile.software || '27.2',
            base_name: `${baseName}-${modelTag}`,
            audio_mode: (state.activeAudioMode || 'in-frame').toLowerCase()
          };

          const resp = await fetch('/api/export-video', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-Photo-Meta': JSON.stringify(metaPayload)
            },
            body: current.rawBuffer || current.buffer
          });

          if (resp.ok) {
            const videoBlob = await resp.blob();
            downloadBlob(videoBlob, `${baseName}-${modelTag}.mov`);
            showToast(`Downloaded ${baseName}-${modelTag}.mov! Unlocked with 4-channel Spatial Audio & Audio Mix!`, '✓');
          } else {
            throw new Error(`Server export failed with status ${resp.status}`);
          }
        } catch (err) {
          console.warn('Backend spatial audio export failed, falling back to client metadata:', err);
          const injectedBlob = await metadataEngine.injectVideoMetadata(current.buffer, {
            deviceProfile: state.selectedDevice,
            unlockSpatialAudio: state.unlockSpatialAudio,
            audioMixDefault: state.activeAudioMode.toUpperCase()
          });
          downloadBlob(injectedBlob, `${baseName}-${modelTag}.mov`);
          showToast(`Video downloaded with client-side metadata atoms.`, '⚠️');
        }
      } else {
        // Image Processing
        let sourceJpegDataUrl;
        if (state.renderStyle) {
          // Export rendered canvas
          sourceJpegDataUrl = photoCanvas.toDataURL('image/jpeg', 0.98);
        } else {
          // Untouched pixels
          sourceJpegDataUrl = current.origDataUrl;
        }

        const result = metadataEngine.injectJpegMetadata(sourceJpegDataUrl, {
          deviceProfile: state.selectedDevice,
          photographicStyle: state.selectedStyle,
          tone: state.toneBias,
          color: state.colorBias,
          intensity: state.intensity,
          unlockPortrait: state.unlockPortrait,
          portraitMode: parseInt(selectPortraitLighting.value, 10),
          unlockTexture: state.unlockTexture,
          unlockSpatial: state.unlockSpatial,
          unlockProRaw: state.unlockProRaw,
          removeLocation: state.removeLocation
        });

        // 1. Generate Apple .AAE Sidecar for native Apple Photos editing
        const aaeContent = metadataEngine.createAppleAaeSidecar({
          deviceProfile: state.selectedDevice,
          photographicStyle: state.selectedStyle,
          tone: state.toneBias,
          color: state.colorBias,
          intensity: state.intensity,
          unlockPortrait: state.unlockPortrait,
          portraitMode: parseInt(selectPortraitLighting.value, 10),
          aperture: state.aperture
        });

        const chosenFormat = selectFormat ? selectFormat.value : 'heic';
        const styleObj = metadataEngine.styles[state.selectedStyle] || metadataEngine.styles['amber'];

        if (chosenFormat === 'heic' && window.location.protocol.startsWith('http')) {
          // ── STANDALONE HEIC MODE (Direct AirDrop to iPhone Photos App) ──
          // Downloads ONLY the single .heic file with embedded Apple 0x0054 MakerNote
          // AirDropping a single .heic file lands straight into the iOS Photos camera roll!
          try {
            const isHeicSrc = current.rawBuffer && (current.isHeic || (current.file && current.file.name.match(/\.(heic|heif)$/i)));
            let uploadBlob;
            let uploadContentType;

            if (isHeicSrc) {
              uploadBlob = new Blob([current.rawBuffer], { type: 'image/heic' });
              uploadContentType = 'image/heic';
            } else {
              const byteString = atob(result.dataUrl.split(',')[1]);
              const ab = new ArrayBuffer(byteString.length);
              const ia = new Uint8Array(ab);
              for (let i = 0; i < byteString.length; i++) {
                ia[i] = byteString.charCodeAt(i);
              }
              uploadBlob = new Blob([ab], { type: 'image/jpeg' });
              uploadContentType = 'image/jpeg';
            }

            const metaPayload = {
              make: profile.make || 'Apple',
              model: profile.model,
              software: profile.software,
              base_name: `${baseName}-${modelTag}`,
              style_key: state.selectedStyle || 'amber',
              style_name: styleObj ? styleObj.name : 'Amber',
              style_index: styleObj ? styleObj.id : 4,
              style_version: profile.makerNoteVersion || 27,
              tone: Number((state.toneBias / 100).toFixed(2)),
              color: Number((state.colorBias / 100).toFixed(2)),
              intensity: Number(state.intensity.toFixed(2)),
              portrait: state.unlockPortrait,
              portrait_mode: parseInt(selectPortraitLighting.value, 10) || 1,
              aperture: state.aperture || 2.8,
              width: currentImageElement.naturalWidth || 4032,
              height: currentImageElement.naturalHeight || 3024
            };

            const resp = await fetch('/api/export-heic', {
              method: 'POST',
              headers: {
                'Content-Type': uploadContentType,
                'X-Photo-Meta': JSON.stringify(metaPayload)
              },
              body: uploadBlob
            });

            if (resp.ok) {
              const heicBlob = await resp.blob();
              downloadBlob(heicBlob, `${baseName}-${modelTag}.heic`);
              showToast(`Downloaded ${baseName}-${modelTag}.heic! AirDrop this single file to your iPhone to open directly in Photos.`, '✓');
            } else {
              // Server-side failure → fallback: JPEG
              downloadDataUrl(result.dataUrl, `${baseName}-${modelTag}.jpg`);
              showToast('HEIC export server error — downloaded JPEG instead.', '⚠️');
            }
          } catch (e) {
            console.warn('HEIC export endpoint error, falling back to JPEG:', e);
            downloadDataUrl(result.dataUrl, `${baseName}-${modelTag}.jpg`);
            showToast('HEIC export error — downloaded JPEG instead.', '⚠️');
          }
        } else {
          // ── JPEG / AAE BUNDLE MODE ──
          downloadDataUrl(result.dataUrl, `${baseName}-${modelTag}.jpg`);
          const aaeBlob = new Blob([aaeContent], { type: 'application/xml' });
          setTimeout(() => downloadBlob(aaeBlob, `${baseName}-${modelTag}.AAE`), 300);
          showToast(`Downloaded ${baseName}-${modelTag}.jpg + .AAE sidecar for Mac Photos / iCloud!`, '✓');
        }
      }
    } catch (err) {
      console.error('Processing error:', err);
      showToast('Error processing metadata: ' + err.message, '⚠️');
    } finally {
      btnProcessAndDownload.disabled = false;
      btnProcessAndDownload.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="7 10 12 15 17 10"></polyline>
          <line x1="12" y1="15" x2="12" y2="3"></line>
        </svg>
        AirDrop to iPhone (Single .HEIC)
      `;
    }
  });

  // AirDrop Package (.zip) Download
  const btnDownloadAirDropZip = document.getElementById('btnDownloadAirDropZip');
  if (btnDownloadAirDropZip) {
    btnDownloadAirDropZip.addEventListener('click', async () => {
      if (state.files.length === 0) {
        showToast('Please upload a photo first!', '⚠️');
        return;
      }

      const current = state.files[state.activeIndex];
      btnDownloadAirDropZip.disabled = true;
      btnDownloadAirDropZip.innerHTML = `<span>Packing AirDrop ZIP...</span>`;

      try {
        const baseName = current.name.replace(/\.[^/.]+$/, '');
        const profile = metadataEngine.profiles[state.selectedDevice] || metadataEngine.profiles['iphone-18-pro'];
        const modelTag = profile.model.replace(/\s+/g, '');

        let sourceJpegDataUrl;
        if (state.renderStyle) {
          sourceJpegDataUrl = photoCanvas.toDataURL('image/jpeg', 0.98);
        } else {
          sourceJpegDataUrl = current.origDataUrl;
        }

        const result = metadataEngine.injectJpegMetadata(sourceJpegDataUrl, {
          deviceProfile: state.selectedDevice,
          photographicStyle: state.selectedStyle,
          tone: state.toneBias,
          color: state.colorBias,
          intensity: state.intensity,
          unlockPortrait: state.unlockPortrait,
          portraitMode: parseInt(selectPortraitLighting.value, 10),
          unlockTexture: state.unlockTexture,
          unlockSpatial: state.unlockSpatial,
          unlockProRaw: state.unlockProRaw,
          removeLocation: state.removeLocation
        });

        const isHeicSrc = current.rawBuffer && (current.isHeic || (current.file && current.file.name.match(/\.(heic|heif)$/i)));
        let uploadBlob;
        let uploadContentType;

        if (isHeicSrc) {
          uploadBlob = new Blob([current.rawBuffer], { type: 'image/heic' });
          uploadContentType = 'image/heic';
        } else {
          const byteString = atob(result.dataUrl.split(',')[1]);
          const ab = new ArrayBuffer(byteString.length);
          const ia = new Uint8Array(ab);
          for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
          uploadBlob = new Blob([ab], { type: 'image/jpeg' });
          uploadContentType = 'image/jpeg';
        }

        const styleObj = metadataEngine.styles[state.selectedStyle] || metadataEngine.styles['amber'];

        if (window.location.protocol.startsWith('http')) {
          const resp = await fetch('/api/export-package', {
            method: 'POST',
            headers: {
              'Content-Type': uploadContentType,
              'X-Photo-Meta': JSON.stringify({
                make: profile.make || 'Apple',
                model: profile.model,
                software: profile.software,
                base_name: `${baseName}-${modelTag}`,
                style_key: state.selectedStyle || 'amber',
                style_name: styleObj ? styleObj.name : 'Amber',
                style_index: styleObj ? styleObj.id : 4,
                style_version: profile.makerNoteVersion || 27,
                tone: Number((state.toneBias / 100).toFixed(2)),
                color: Number((state.colorBias / 100).toFixed(2)),
                intensity: Number(state.intensity.toFixed(2)),
                portrait: state.unlockPortrait,
                portrait_mode: parseInt(selectPortraitLighting.value, 10),
                aperture: state.aperture
              })
            },
            body: jpgBlob
          });

          if (resp.ok) {
            const zipBlob = await resp.blob();
            downloadBlob(zipBlob, `${baseName}-${modelTag}-AirDrop-Package.zip`);
            showToast(`Downloaded ${baseName}-${modelTag}-AirDrop-Package.zip (.heic + .AAE sidecar for Mac Photos)!`, '✓');
            return;
          }
        }

        // Fallback: build client-side ZIP with JSZip
        const zip = new JSZip();
        const aaeContent = metadataEngine.createAppleAaeSidecar({
          deviceProfile: state.selectedDevice,
          photographicStyle: state.selectedStyle,
          tone: state.toneBias,
          color: state.colorBias,
          intensity: state.intensity,
          unlockPortrait: state.unlockPortrait,
          portraitMode: parseInt(selectPortraitLighting.value, 10),
          aperture: state.aperture
        });

        const base64Data = result.dataUrl.split(',')[1];
        zip.file(`${baseName}-${modelTag}.jpg`, base64Data, { base64: true });
        zip.file(`${baseName}-${modelTag}.AAE`, aaeContent);
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        downloadBlob(zipBlob, `${baseName}-${modelTag}-AirDrop-Package.zip`);
        showToast(`Downloaded AirDrop Package (.zip)! AirDrop both files to iPhone.`, '✓');
      } catch (err) {
        console.error('AirDrop Package error:', err);
        showToast('Error building package: ' + err.message, '⚠️');
      } finally {
        btnDownloadAirDropZip.disabled = false;
        btnDownloadAirDropZip.innerHTML = `
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path>
            <polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline>
            <line x1="12" y1="22.08" x2="12" y2="12"></line>
          </svg>
          AirDrop Package (.zip)
        `;
      }
    });
  }

  // Batch ZIP Download
  btnDownloadAllZip.addEventListener('click', async () => {
    if (state.files.length === 0) return;

    btnDownloadAllZip.disabled = true;
    btnDownloadAllZip.textContent = 'Archiving ZIP...';
    showToast(`Processing batch of ${state.files.length} files...`);

    const zip = new JSZip();
    const profile = metadataEngine.profiles[state.selectedDevice] || metadataEngine.profiles['iphone-18-pro'];
    const modelTag = profile.model.replace(/\s+/g, '');

    try {
      for (let i = 0; i < state.files.length; i++) {
        const item = state.files[i];
        const itemBase = item.name.replace(/\.[^/.]+$/, '');

        if (item.isVideo) {
          try {
            const resp = await fetch('/api/export-video', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'X-Photo-Meta': JSON.stringify({
                  model: profile.model || 'iPhone 17 Pro Max',
                  software: profile.software || '27.2',
                  base_name: `${itemBase}-${modelTag}`,
                  audio_mode: (state.activeAudioMode || 'in-frame').toLowerCase()
                })
              },
              body: item.rawBuffer || item.buffer
            });
            if (resp.ok) {
              const arrayBuffer = await resp.arrayBuffer();
              zip.file(`${itemBase}-${modelTag}.mov`, arrayBuffer);
            } else {
              throw new Error(`Server returned ${resp.status}`);
            }
          } catch (_e) {
            const videoBlob = await metadataEngine.injectVideoMetadata(item.buffer, {
              deviceProfile: state.selectedDevice,
              unlockSpatialAudio: state.unlockSpatialAudio,
              audioMixDefault: state.activeAudioMode.toUpperCase()
            });
            const arrayBuffer = await videoBlob.arrayBuffer();
            zip.file(`${itemBase}-${modelTag}.mov`, arrayBuffer);
          }
        } else {
          // Offscreen render
          const img = new Image();
          await new Promise((res) => {
            img.onload = res;
            img.src = item.origDataUrl;
          });

          const offCanvas = document.createElement('canvas');
          offCanvas.width = img.naturalWidth;
          offCanvas.height = img.naturalHeight;
          const offCtx = offCanvas.getContext('2d');
          offCtx.drawImage(img, 0, 0);

          if (state.renderStyle) {
            metadataEngine.applyPhotographicStyleToCanvas(
              offCtx,
              offCanvas.width,
              offCanvas.height,
              state.selectedStyle,
              state.toneBias,
              state.colorBias,
              state.intensity
            );
          }

          const jpegDataUrl = offCanvas.toDataURL('image/jpeg', 0.98);
          const result = metadataEngine.injectJpegMetadata(jpegDataUrl, {
            deviceProfile: state.selectedDevice,
            photographicStyle: state.selectedStyle,
            tone: state.toneBias,
            color: state.colorBias,
            intensity: state.intensity,
            unlockPortrait: state.unlockPortrait,
            portraitMode: parseInt(selectPortraitLighting.value, 10),
            unlockTexture: state.unlockTexture,
            unlockSpatial: state.unlockSpatial,
            unlockProRaw: state.unlockProRaw,
            removeLocation: state.removeLocation
          });

          // Generate companion .AAE sidecar
          const aaeContent = metadataEngine.createAppleAaeSidecar({
            deviceProfile: state.selectedDevice,
            photographicStyle: state.selectedStyle,
            tone: state.toneBias,
            color: state.colorBias,
            intensity: state.intensity,
            unlockPortrait: state.unlockPortrait,
            portraitMode: parseInt(selectPortraitLighting.value, 10),
            aperture: state.aperture
          });

          // Package into ZIP according to chosen format
          const chosenFormat = selectFormat ? selectFormat.value : 'heic';
          if (chosenFormat === 'heic' && window.location.protocol.startsWith('http')) {
            try {
              const isItemHeic = item.rawBuffer && (item.isHeic || (item.file && item.file.name.match(/\.(heic|heif)$/i)));
              let uploadBlob2;
              let uploadContentType2;

              if (isItemHeic) {
                uploadBlob2 = new Blob([item.rawBuffer], { type: 'image/heic' });
                uploadContentType2 = 'image/heic';
              } else {
                const byteString = atob(result.dataUrl.split(',')[1]);
                const ab2 = new ArrayBuffer(byteString.length);
                const ia2 = new Uint8Array(ab2);
                for (let k = 0; k < byteString.length; k++) ia2[k] = byteString.charCodeAt(k);
                uploadBlob2 = new Blob([ia2], { type: 'image/jpeg' });
                uploadContentType2 = 'image/jpeg';
              }

              const heicResp = await fetch('/api/export-heic', {
                method: 'POST',
                headers: {
                  'Content-Type': uploadContentType2,
                  'X-Photo-Meta': JSON.stringify({
                    make: profile.make || 'Apple',
                    model: profile.model,
                    software: profile.software,
                    style_index: state.selectedStyle || 1,
                    style_version: profile.makerNoteVersion || 27,
                    tone: state.toneBias || 0,
                    color: state.colorBias || 0,
                    intensity: state.intensity || 100
                  })
                },
                body: uploadBlob2
              });
              if (heicResp.ok) {
                const heicAb = await heicResp.arrayBuffer();
                zip.file(`${itemBase}-${modelTag}.heic`, heicAb);
                zip.file(`${itemBase}-${modelTag}.AAE`, aaeContent);
              } else {
                // fallback to JPEG + AAE on HEIC failure
                const base64Data = result.dataUrl.split(',')[1];
                zip.file(`${itemBase}-${modelTag}.jpg`, base64Data, { base64: true });
                zip.file(`${itemBase}-${modelTag}.AAE`, aaeContent);
              }
            } catch (_e) {
              const base64Data = result.dataUrl.split(',')[1];
              zip.file(`${itemBase}-${modelTag}.jpg`, base64Data, { base64: true });
              zip.file(`${itemBase}-${modelTag}.AAE`, aaeContent);
            }
          } else {
            // JPEG mode: .jpg + .AAE pair
            const base64Data = result.dataUrl.split(',')[1];
            zip.file(`${itemBase}-${modelTag}.jpg`, base64Data, { base64: true });
            zip.file(`${itemBase}-${modelTag}.AAE`, aaeContent);
          }
        }
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      downloadBlob(zipBlob, `AuraLens-Batch-${modelTag}.zip`);
      showToast('All batch files and .AAE sidecars successfully packaged & downloaded!');
    } catch (err) {
      console.error('Batch ZIP error:', err);
      showToast('Batch download failed: ' + err.message, '⚠️');
    } finally {
      btnDownloadAllZip.disabled = false;
      btnDownloadAllZip.textContent = 'Download All (ZIP)';
    }
  });

  function downloadDataUrl(dataUrl, filename) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    downloadDataUrl(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  /* ==========================================================================
     Metadata Lab Inspector
     ========================================================================== */

  function updateMetadataLab() {
    if (state.files.length === 0) {
      metadataLabContent.innerHTML = `<p>Upload a file to inspect its native EXIF and QuickTime atoms compared with the injected iPhone 16 metadata.</p>`;
      return;
    }

    const current = state.files[state.activeIndex];
    const profile = DEVICE_PROFILES[state.selectedDevice];
    const style = PHOTOGRAPHIC_STYLES[state.selectedStyle];

    let html = `
      <table class="metadata-diff-table">
        <thead>
          <tr>
            <th>Metadata Field</th>
            <th>Original Tag</th>
            <th>Injected Tag (iPhone 16)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Camera Make</td>
            <td>(Standard/Original)</td>
            <td class="tag-highlight">${profile.make}</td>
          </tr>
          <tr>
            <td>Camera Model</td>
            <td>(Standard/Original)</td>
            <td class="tag-highlight">${profile.model}</td>
          </tr>
          <tr>
            <td>iOS Firmware</td>
            <td>—</td>
            <td class="tag-highlight">${profile.software} (iOS 18.2)</td>
          </tr>
          <tr>
            <td>Lens Specification</td>
            <td>—</td>
            <td class="tag-highlight">${profile.lensModel}</td>
          </tr>
    `;

    if (current.isVideo) {
      html += `
          <tr>
            <td>QuickTime Atom ©mak</td>
            <td>—</td>
            <td class="tag-highlight">Apple</td>
          </tr>
          <tr>
            <td>QuickTime Atom ©mod</td>
            <td>—</td>
            <td class="tag-highlight">${profile.model}</td>
          </tr>
          <tr>
            <td>Spatial Audio Track</td>
            <td>Stereo 2.0</td>
            <td class="tag-highlight">Periphonic Ambisonics 4-Ch (B-Format)</td>
          </tr>
          <tr>
            <td>iOS 18 Audio Mix</td>
            <td>Disabled</td>
            <td class="tag-highlight">Active: ${state.activeAudioMode.toUpperCase()} (In-Frame, Studio, Cinematic)</td>
          </tr>
      `;
    } else {
      html += `
          <tr>
            <td>Photographic Style</td>
            <td>None</td>
            <td class="tag-highlight">${style.name} (Tone: ${state.toneBias}, Color: ${state.colorBias})</td>
          </tr>
          <tr>
            <td>Apple MakerNote 0x0040</td>
            <td>—</td>
            <td class="tag-highlight">Style ID #${style.id}</td>
          </tr>
          <tr>
            <td>Portrait Mode (f-stop)</td>
            <td>${state.unlockPortrait ? 'Enabled (f/' + state.aperture.toFixed(1) + ')' : 'Disabled'}</td>
            <td class="tag-highlight">Tag 0x0025: Studio Lighting Mode</td>
          </tr>
          <tr>
            <td>Photonic Engine Deep Fusion</td>
            <td>—</td>
            <td class="tag-highlight">Tag 0x0017: Scene Optimized</td>
          </tr>
          <tr>
            <td>UserComment JSON</td>
            <td>—</td>
            <td class="tag-highlight">SemanticStyle Adjustment Payload v2</td>
          </tr>
      `;
    }

    html += `
        </tbody>
      </table>
    `;

    metadataLabContent.innerHTML = html;
  }

  /* ==========================================================================
     Virtual Camera (Live Viewfinder & Shutter)
     ========================================================================== */

  btnOpenVirtualCamera.addEventListener('click', async () => {
    try {
      cameraModal.classList.add('active');
      state.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
      cameraVideo.srcObject = state.cameraStream;
    } catch (err) {
      console.warn('Camera access denied or unavailable:', err);
      showToast('Could not open camera: ' + err.message, '⚠️');
      cameraModal.classList.remove('active');
    }
  });

  function stopCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach(track => track.stop());
      state.cameraStream = null;
    }
    cameraModal.classList.remove('active');
  }

  btnCloseCamera.addEventListener('click', stopCamera);

  lensButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      lensButtons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const lens = btn.dataset.lens;
      // Digital focal length zoom
      const zoomMap = { '24': 1.0, '28': 1.15, '35': 1.45, '48': 2.0 };
      state.cameraZoom = zoomMap[lens] || 1.0;
      cameraVideo.style.transform = `scale(${state.cameraZoom})`;
      showToast(`Switched to ${lens}mm lens`);
    });
  });

  btnCapturePhoto.addEventListener('click', () => {
    if (!cameraVideo.videoWidth) return;

    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = cameraVideo.videoWidth;
    snapCanvas.height = cameraVideo.videoHeight;
    const snapCtx = snapCanvas.getContext('2d');

    // Draw with lens zoom crop
    const z = state.cameraZoom;
    const cropW = snapCanvas.width / z;
    const cropH = snapCanvas.height / z;
    const startX = (snapCanvas.width - cropW) / 2;
    const startY = (snapCanvas.height - cropH) / 2;

    snapCtx.drawImage(cameraVideo, startX, startY, cropW, cropH, 0, 0, snapCanvas.width, snapCanvas.height);

    const jpegDataUrl = snapCanvas.toDataURL('image/jpeg', 0.98);
    stopCamera();

    const fileObj = {
      id: 'camera_' + Date.now(),
      name: `iPhone16Pro_Capture_${Date.now()}.jpg`,
      isVideo: false,
      isHeic: false,
      status: 'ready',
      origDataUrl: jpegDataUrl,
      buffer: null
    };

    state.files.push(fileObj);
    renderBatchList();
    selectActiveFile(state.files.length - 1);
    showToast('Photo captured! Photographic Style applied.');
  });

  /* ==========================================================================
     Guide & Legal Modals
     ========================================================================== */

  btnOpenGuide.addEventListener('click', () => guideModal.classList.add('active'));
  btnCloseGuide.addEventListener('click', () => guideModal.classList.remove('active'));
  btnDismissGuide.addEventListener('click', () => guideModal.classList.remove('active'));

  if (btnOpenLegal) btnOpenLegal.addEventListener('click', () => legalModal.classList.add('active'));
  if (btnCloseLegal) btnCloseLegal.addEventListener('click', () => legalModal.classList.remove('active'));
  if (btnDismissLegal) btnDismissLegal.addEventListener('click', () => legalModal.classList.remove('active'));
  if (linkFooterLegal) linkFooterLegal.addEventListener('click', (e) => {
    e.preventDefault();
    legalModal.classList.add('active');
  });

  // Initialize Styles Grid & Default Puck Position
  initStylesGrid();
  updatePuckPositionFromValues(20, 40);
});
