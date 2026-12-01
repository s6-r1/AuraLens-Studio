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
    selectedStyle: 'standard',
    toneBias: 0,
    colorBias: 0,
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

  const optionsDropdown = document.getElementById('optionsDropdown');
  const optionsSummaryBadge = document.getElementById('optionsSummaryBadge');
  const advancedSummaryBadge = document.getElementById('advancedSummaryBadge');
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
  const btnNativeAirDrop = document.getElementById('btnNativeAirDrop');
  const btnDownloadAllZip = document.getElementById('btnDownloadAllZip');
  const btnToggleBeforeAfter = document.getElementById('btnToggleBeforeAfter');

  window.__syncNativeAccessibility = (reduceTransparency, increaseContrast) => {
    document.body.classList.toggle('reduce-transparency', Boolean(reduceTransparency));
    document.body.classList.toggle('increase-contrast', Boolean(increaseContrast));
  };

  const nativeEnv = window.__AURALENS_NATIVE__ || null;
  if (nativeEnv) {
    document.body.classList.add('native-macos');
    if (btnNativeAirDrop) {
      btnNativeAirDrop.style.display = 'inline-flex';
    }
    window.__syncNativeAccessibility(nativeEnv.reduceTransparency, nativeEnv.increaseContrast);
  }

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
    const isWarn = icon === '⚠️' || icon === '!' || icon === '⚠';
    const isInfo = icon === 'ℹ️' || icon === 'i';
    const iconColor = isWarn ? 'var(--signal-amber)' : (isInfo ? 'var(--accent)' : 'var(--signal-green)');
    const iconSvg = isWarn
      ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${iconColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>`
      : isInfo
        ? `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${iconColor}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>`
        : `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="${iconColor}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>`;

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `${iconSvg}<span>${message}</span>`;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(10px)';
      toast.style.transition = 'all 0.28s ease';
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
      card.title = style.description || style.name;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-pressed', key === state.selectedStyle ? 'true' : 'false');

      card.innerHTML = `
        <div class="style-color-dot" style="background:${dotColors[key] || '#fff'};"></div>
        <span class="style-card-name">${style.name}</span>
        <span class="style-card-desc">${style.description}</span>
      `;

      const activateStyle = () => {
        document.querySelectorAll('.style-card').forEach(c => {
          c.classList.remove('active');
          c.setAttribute('aria-pressed', 'false');
        });
        card.classList.add('active');
        card.setAttribute('aria-pressed', 'true');
        state.selectedStyle = key;
        state.toneBias = style.tone;
        state.colorBias = style.color;
        styleNameBadge.textContent = style.name;
        updatePuckPositionFromValues(style.tone, style.color);
        updateOptionsSummaryBadge();
        updatePhotoPreview();
      };

      card.addEventListener('click', activateStyle);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateStyle();
        }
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

  const LIGHTING_SHORT_LABELS = ['Natural', 'Studio', 'Contour', 'Stage', 'Stage Mono', 'High-Key'];
  const AUDIO_MODE_LABELS = {
    'standard': 'Standard',
    'in-frame': 'In-Frame',
    'studio': 'Studio',
    'cinematic': 'Cinematic'
  };

  function updateAdvancedSummaryBadge() {
    if (!advancedSummaryBadge) return;
    const parts = [];
    if (state.unlockPortrait) {
      const lightingIdx = parseInt(selectPortraitLighting.value, 10);
      const lightingName = LIGHTING_SHORT_LABELS[lightingIdx] || 'Studio';
      parts.push(`f/${state.aperture.toFixed(1)}`);
      parts.push(lightingName);
    }
    if (state.unlockTexture) parts.push('Texture');
    if (state.unlockProRaw) parts.push('ProRAW');
    if (state.unlockSpatial) parts.push('Spatial');
    if (state.removeLocation) parts.push('No GPS');
    advancedSummaryBadge.textContent = parts.length > 0 ? parts.join(' • ') : 'Standard';
  }

  function updateOptionsSummaryBadge() {
    if (!optionsSummaryBadge) return;
    const profile = DEVICE_PROFILES[state.selectedDevice] || {};
    const modelName = profile.model || 'iPhone 18 Pro';
    const current = state.files[state.activeIndex];
    const isVideoMode = state.activeMode === 'video' || Boolean(current && current.isVideo);

    if (isVideoMode) {
      const audioLabel = AUDIO_MODE_LABELS[state.activeAudioMode] || 'In-Frame';
      optionsSummaryBadge.textContent = `${modelName} • ${audioLabel} • Spatial Audio`;
      return;
    }

    const style = PHOTOGRAPHIC_STYLES[state.selectedStyle] || { name: 'Standard' };
    const formatLabel = (selectFormat && selectFormat.value === 'jpeg') ? 'JPEG' : 'HEIC';
    optionsSummaryBadge.textContent = `${modelName} • ${style.name} • ${formatLabel}`;
  }

  sliderAperture.addEventListener('input', (e) => {
    valAperture.textContent = `f/${parseFloat(e.target.value).toFixed(1)}`;
    state.aperture = parseFloat(e.target.value);
    updateAdvancedSummaryBadge();
  });

  selectPortraitLighting.addEventListener('change', () => {
    updateAdvancedSummaryBadge();
  });

  chkRenderStyle.addEventListener('change', (e) => {
    state.renderStyle = e.target.checked;
    updatePhotoPreview();
  });

  chkUnlockPortrait.addEventListener('change', (e) => {
    state.unlockPortrait = e.target.checked;
    portraitOptionsGroup.style.display = e.target.checked ? '' : 'none';
    updateAdvancedSummaryBadge();
  });

  chkUnlockTexture.addEventListener('change', (e) => {
    state.unlockTexture = e.target.checked;
    updateAdvancedSummaryBadge();
  });

  chkUnlockProRaw.addEventListener('change', (e) => {
    state.unlockProRaw = e.target.checked;
    updateAdvancedSummaryBadge();
  });

  chkUnlockSpatial.addEventListener('change', (e) => {
    state.unlockSpatial = e.target.checked;
    updateAdvancedSummaryBadge();
  });

  chkRemoveLocation.addEventListener('change', (e) => {
    state.removeLocation = e.target.checked;
    updateAdvancedSummaryBadge();
  });

  selectDevice.addEventListener('change', (e) => {
    state.selectedDevice = e.target.value;
    const profile = DEVICE_PROFILES[state.selectedDevice];
    chipLabel.textContent = profile.chip;
    cameraProfileBadge.innerHTML = `
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path>
        <circle cx="12" cy="13" r="4"></circle>
      </svg>
      Shot on ${profile.model}
    `;
    updateOptionsSummaryBadge();
    updateMetadataLab();
  });

  // Audio Mix Mode Selection
  audioCards.forEach(card => {
    const activateAudio = () => {
      audioCards.forEach(c => {
        c.classList.remove('active');
        c.setAttribute('aria-pressed', 'false');
      });
      card.classList.add('active');
      card.setAttribute('aria-pressed', 'true');
      const mode = card.dataset.audiomode;
      state.activeAudioMode = mode;
      audioEngine.setMode(mode, state.audioIntensity);
      updateOptionsSummaryBadge();
      showToast(`Audio Mix switched to ${mode.toUpperCase()}`);
    };
    card.setAttribute('aria-pressed', card.classList.contains('active') ? 'true' : 'false');
    card.addEventListener('click', activateAudio);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateAudio();
      }
    });
  });

  sliderAudioIntensity.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    valAudioIntensity.textContent = `${val}%`;
    state.audioIntensity = val / 100;
    audioEngine.setMode(state.activeAudioMode, state.audioIntensity);
  });

  // Studio Mode Switching & In-Place Metadata Inspector
  const inspectorModeTitle = document.getElementById('inspectorModeTitle');
  const btnToggleMetadata = document.getElementById('btnToggleMetadata');
  const outputFormatCol = document.getElementById('outputFormatCol');

  function setModeActive(mode) {
    state.activeMode = mode;

    photoControls.style.display = mode === 'photo' ? 'block' : 'none';
    videoControls.style.display = mode === 'video' ? 'block' : 'none';
    metadataLab.style.display = mode === 'metadata' ? 'block' : 'none';

    if (mode === 'metadata') {
      if (optionsDropdown) {
        optionsDropdown.open = true;
      }
      updateMetadataLab();
    }
    if (btnToggleMetadata) {
      btnToggleMetadata.classList.toggle('active', mode === 'metadata');
    }
    if (inspectorModeTitle) {
      if (mode === 'metadata') {
        inspectorModeTitle.textContent = 'Metadata Inspector';
      } else if (mode === 'video') {
        inspectorModeTitle.textContent = 'Video Options';
      } else {
        inspectorModeTitle.textContent = 'Photo Options';
      }
    }
    updateOptionsSummaryBadge();
  }

  if (btnToggleMetadata) {
    btnToggleMetadata.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const current = state.files[state.activeIndex];
      const baseMode = current && current.isVideo ? 'video' : 'photo';
      setModeActive(state.activeMode === 'metadata' ? baseMode : 'metadata');
    });
  }

  window.__nativeToolbarAction = (act) => {
    if (act === 'camera' && btnOpenVirtualCamera) {
      btnOpenVirtualCamera.click();
    } else if ((act === 'guide' || act === 'openGuide') && guideModal) {
      guideModal.classList.add('active');
    } else if ((act === 'legal' || act === 'openLegal') && legalModal) {
      legalModal.classList.add('active');
    } else if (act === 'toggleMetadata') {
      if (state.files.length === 0) {
        showToast('Open a photo or video first to inspect tags.', 'ℹ️');
        return;
      }
      const current = state.files[state.activeIndex];
      const baseMode = current && current.isVideo ? 'video' : 'photo';
      setModeActive(state.activeMode === 'metadata' ? baseMode : 'metadata');
    } else if (act === 'export' && btnProcessAndDownload) {
      btnProcessAndDownload.click();
    } else if (act === 'airdrop' && btnNativeAirDrop) {
      btnNativeAirDrop.click();
    }
  };

  /* ==========================================================================
     File Loading & Conversion Handling
     ========================================================================== */

  const btnAddMedia = document.getElementById('btnAddMedia');
  if (btnAddMedia) {
    btnAddMedia.addEventListener('click', () => {
      fileInput.value = '';
      fileInput.click();
    });
  }

  fileInput.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  dropzone.addEventListener('click', (e) => {
    if (e.target !== fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  });

  dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.value = '';
      fileInput.click();
    }
  });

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

  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.target && dropzone.contains(e.target)) return;
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(Array.from(e.dataTransfer.files));
    }
  });

  fileInput.addEventListener('change', (e) => {
    const picked = Array.from(e.target.files || []);
    fileInput.value = '';
    if (picked.length > 0) {
      handleFiles(picked);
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
    const startIdx = state.files.length;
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
    if (state.files.length > startIdx) {
      selectActiveFile(startIdx); // Select first newly added file
    }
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

      item.setAttribute('role', 'button');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-label', `Select ${fileObj.name}`);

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
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectActiveFile(idx);
        }
      });

      batchList.appendChild(item);
    });
  }

  btnClearBatch.addEventListener('click', () => {
    state.files.forEach((f) => {
      if (f && typeof f.origDataUrl === 'string' && f.origDataUrl.startsWith('blob:')) {
        try { URL.revokeObjectURL(f.origDataUrl); } catch (_e) {}
      }
    });
    fileInput.value = '';
    videoPlayer.pause();
    videoPlayer.removeAttribute('src');
    videoPlayer.load();
    const ctx = photoCanvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, photoCanvas.width, photoCanvas.height);
    }
    state.files = [];
    state.activeIndex = 0;
    currentImageElement = null;
    document.body.classList.add('empty-state');
    dropzone.style.display = '';
    mediaStageArea.classList.remove('active');
    photoCanvas.style.display = 'none';
    videoPlayer.style.display = 'none';
    renderBatchList();
    updateMetadataLab();
    showToast('Batch cleared');
  });

  function selectActiveFile(index) {
    if (index < 0 || index >= state.files.length) return;
    state.activeIndex = index;
    const fileObj = state.files[index];

    document.body.classList.remove('empty-state');
    dropzone.style.display = 'none';
    mediaStageArea.classList.add('active');
    renderBatchList();

    if (optionsDropdown) {
      optionsDropdown.open = false;
    }

    if (fileObj.isVideo) {
      // Switch UI to Video options
      if (outputFormatCol) outputFormatCol.style.display = 'none';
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
      // Switch UI to Photo options
      if (outputFormatCol) outputFormatCol.style.display = '';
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
      updateOptionsSummaryBadge();
    });
  }

  const PRIMARY_EXPORT_BTN_HTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
          <polyline points="7 10 12 15 17 10"></polyline>
          <line x1="12" y1="15" x2="12" y2="3"></line>
        </svg>
        ${nativeEnv ? 'Save Exported File' : 'AirDrop to iPhone (Single .HEIC)'}
      `;
  if (nativeEnv) {
    btnProcessAndDownload.innerHTML = PRIMARY_EXPORT_BTN_HTML;
  }
  const AIRDROP_BTN_HTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M4.93 19.07a10 10 0 0 1 0-14.14"></path>
          <path d="M7.76 16.24a6 6 0 0 1 0-8.48"></path>
          <circle cx="12" cy="12" r="2"></circle>
          <path d="M16.24 7.76a6 6 0 0 1 0 8.48"></path>
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
        </svg>
        Send via AirDrop
      `;

  async function dataUrlToBlob(dataUrl) {
    const resp = await fetch(dataUrl);
    return await resp.blob();
  }

  /**
   * Build the processed export artifact (single blob, or photo+AAE pair in JPEG bundle mode)
   * without duplicating video/photo payload logic across Download and AirDrop actions.
   */
  async function exportActiveMediaBlob({ preferHeic = false } = {}) {
    const current = state.files[state.activeIndex];
    const baseName = current.name.replace(/\.[^/.]+$/, '');
    const profile = metadataEngine.profiles[state.selectedDevice] || metadataEngine.profiles['iphone-18-pro'] || metadataEngine.profiles['iphone-16-pro'];
    const modelTag = profile.model.replace(/\s+/g, '');

    if (current.isVideo) {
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
          return {
            blob: videoBlob,
            filename: `${baseName}-${modelTag}.mov`,
            toastMessage: `Downloaded ${baseName}-${modelTag}.mov! Unlocked with 4-channel Spatial Audio & Audio Mix!`,
            toastIcon: '✓'
          };
        }
        throw new Error(`Server export failed with status ${resp.status}`);
      } catch (err) {
        console.warn('Backend spatial audio export failed, falling back to client metadata:', err);
        const injectedBlob = await metadataEngine.injectVideoMetadata(current.buffer, {
          deviceProfile: state.selectedDevice,
          unlockSpatialAudio: state.unlockSpatialAudio,
          audioMixDefault: state.activeAudioMode.toUpperCase()
        });
        return {
          blob: injectedBlob,
          filename: `${baseName}-${modelTag}.mov`,
          toastMessage: `Video downloaded with client-side metadata atoms.`,
          toastIcon: '⚠️'
        };
      }
    }

    // Image Processing
    const sourceJpegDataUrl = state.renderStyle
      ? photoCanvas.toDataURL('image/jpeg', 0.98)
      : current.origDataUrl;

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

    const chosenFormat = preferHeic ? 'heic' : (selectFormat ? selectFormat.value : 'heic');
    const styleObj = metadataEngine.styles[state.selectedStyle] || metadataEngine.styles['standard'];

    if (chosenFormat === 'heic' && window.location.protocol.startsWith('http')) {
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
          style_key: state.selectedStyle || 'standard',
          style_name: styleObj ? styleObj.name : 'Standard',
          style_index: styleObj ? styleObj.id : 1,
          style_version: profile.makerNoteVersion || 27,
          tone: Number((state.toneBias / 100).toFixed(2)),
          color: Number((state.colorBias / 100).toFixed(2)),
          intensity: Number(state.intensity.toFixed(2)),
          portrait: state.unlockPortrait,
          portrait_mode: parseInt(selectPortraitLighting.value, 10) || 1,
          aperture: state.aperture || 2.8,
          width: (currentImageElement && currentImageElement.naturalWidth) || 4032,
          height: (currentImageElement && currentImageElement.naturalHeight) || 3024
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
          return {
            blob: heicBlob,
            filename: `${baseName}-${modelTag}.heic`,
            toastMessage: `Downloaded ${baseName}-${modelTag}.heic! AirDrop this single file to your iPhone to open directly in Photos.`,
            toastIcon: '✓'
          };
        }
        return {
          dataUrl: result.dataUrl,
          blob: await dataUrlToBlob(result.dataUrl),
          filename: `${baseName}-${modelTag}.jpg`,
          toastMessage: 'HEIC export server error — exported JPEG instead.',
          toastIcon: '⚠️'
        };
      } catch (e) {
        console.warn('HEIC export endpoint error, falling back to JPEG:', e);
        return {
          dataUrl: result.dataUrl,
          blob: await dataUrlToBlob(result.dataUrl),
          filename: `${baseName}-${modelTag}.jpg`,
          toastMessage: 'HEIC export error — exported JPEG instead.',
          toastIcon: '⚠️'
        };
      }
    }

    // JPEG / AAE Bundle Mode
    return {
      dataUrl: result.dataUrl,
      blob: await dataUrlToBlob(result.dataUrl),
      filename: `${baseName}-${modelTag}.jpg`,
      aaeBlob: new Blob([aaeContent], { type: 'application/xml' }),
      aaeFilename: `${baseName}-${modelTag}.AAE`,
      toastMessage: `Downloaded ${baseName}-${modelTag}.jpg + .AAE sidecar for Mac Photos / iCloud!`,
      toastIcon: '✓'
    };
  }

  btnProcessAndDownload.addEventListener('click', async () => {
    if (state.files.length === 0) {
      showToast('Please upload a photo or video first!', '⚠️');
      return;
    }

    btnProcessAndDownload.disabled = true;
    btnProcessAndDownload.innerHTML = `<span>Processing & Injecting Metadata...</span>`;

    try {
      const exported = await exportActiveMediaBlob({ preferHeic: false });
      const hasNativeBridge = Boolean(nativeEnv && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nativeBridge);

      if (hasNativeBridge) {
        await deliverNativeFile(exported.blob, exported.filename, 'saveFile');
        if (exported.aaeBlob && exported.aaeFilename) {
          setTimeout(() => {
            deliverNativeFile(exported.aaeBlob, exported.aaeFilename, 'saveFile').catch((err) => {
              showToast('Sidecar save failed: ' + err.message, '⚠️');
            });
          }, 300);
        }
      } else {
        if (exported.dataUrl) {
          downloadDataUrl(exported.dataUrl, exported.filename);
        } else {
          downloadBlob(exported.blob, exported.filename);
        }
        if (exported.aaeBlob && exported.aaeFilename) {
          setTimeout(() => downloadBlob(exported.aaeBlob, exported.aaeFilename), 300);
        }
        showToast(exported.toastMessage, exported.toastIcon);
      }
    } catch (err) {
      console.error('Processing error:', err);
      showToast('Error processing metadata: ' + err.message, '⚠️');
    } finally {
      btnProcessAndDownload.disabled = false;
      btnProcessAndDownload.innerHTML = PRIMARY_EXPORT_BTN_HTML;
    }
  });

  if (btnNativeAirDrop) {
    btnNativeAirDrop.addEventListener('click', async () => {
      if (state.files.length === 0) {
        showToast('Please upload a photo or video first!', '⚠️');
        return;
      }

      btnNativeAirDrop.disabled = true;
      btnNativeAirDrop.innerHTML = `<span>Preparing for AirDrop...</span>`;

      try {
        const exported = await exportActiveMediaBlob({ preferHeic: true });
        await deliverNativeFile(exported.blob, exported.filename, 'airDropFile');
      } catch (err) {
        console.error('AirDrop processing error:', err);
        showToast('AirDrop preparation failed: ' + err.message, '⚠️');
      } finally {
        btnNativeAirDrop.disabled = false;
        btnNativeAirDrop.innerHTML = AIRDROP_BTN_HTML;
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

  async function deliverNativeFile(blob, filename, action = 'saveFile') {
    if (!nativeEnv || !window.webkit || !window.webkit.messageHandlers || !window.webkit.messageHandlers.nativeBridge) {
      throw new Error('Native macOS bridge unavailable');
    }
    const resp = await fetch('/api/native-stage', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-AuraLens-Token': nativeEnv.token,
        'X-Filename': encodeURIComponent(filename)
      },
      body: blob
    });
    if (!resp.ok) {
      throw new Error(`Native staging failed (${resp.status})`);
    }
    const staged = await resp.json();
    window.webkit.messageHandlers.nativeBridge.postMessage({
      action,
      stagedId: staged.stagedId,
      filename: staged.filename || filename
    });
  }

  window.__onNativeActionResult = (res) => {
    if (!res) return;
    if (res.status === 'ok') {
      if (res.action === 'airDropFile') {
        showToast(`Opened AirDrop for ${res.filename}. Select your iPhone to transfer!`, '✓');
      } else {
        showToast(`Saved ${res.filename}!`, '✓');
      }
    } else if (res.status === 'cancelled') {
      showToast('Action cancelled.', 'ℹ️');
    } else {
      showToast(res.error || 'Native export action failed.', '⚠️');
    }
  };

  window.__openNativeFiles = async (descriptors) => {
    if (!nativeEnv || !Array.isArray(descriptors) || descriptors.length === 0) return;
    const loadedFiles = [];
    for (const item of descriptors) {
      try {
        const resp = await fetch(`/api/native-open?id=${encodeURIComponent(item.id)}`, {
          headers: { 'X-AuraLens-Token': nativeEnv.token }
        });
        if (!resp.ok) continue;
        const blob = await resp.blob();
        loadedFiles.push(new File([blob], item.name, { type: item.type || blob.type || 'application/octet-stream' }));
      } catch (err) {
        console.warn('Failed to open native file:', item, err);
      }
    }
    if (loadedFiles.length > 0) {
      await handleFiles(loadedFiles);
    }
  };

  function downloadDataUrl(dataUrl, filename) {
    if (nativeEnv && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nativeBridge) {
      dataUrlToBlob(dataUrl)
        .then((blob) => deliverNativeFile(blob, filename, 'saveFile'))
        .catch((err) => showToast('Save failed: ' + err.message, '⚠️'));
      return;
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function downloadBlob(blob, filename) {
    if (nativeEnv && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.nativeBridge) {
      deliverNativeFile(blob, filename, 'saveFile')
        .catch((err) => showToast('Save failed: ' + err.message, '⚠️'));
      return;
    }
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

  if (btnOpenVirtualCamera) {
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
  }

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

  if (btnOpenGuide) btnOpenGuide.addEventListener('click', () => guideModal.classList.add('active'));
  if (btnCloseGuide) btnCloseGuide.addEventListener('click', () => guideModal.classList.remove('active'));
  if (btnDismissGuide) btnDismissGuide.addEventListener('click', () => guideModal.classList.remove('active'));

  if (btnOpenLegal) btnOpenLegal.addEventListener('click', () => legalModal.classList.add('active'));
  if (btnCloseLegal) btnCloseLegal.addEventListener('click', () => legalModal.classList.remove('active'));
  if (btnDismissLegal) btnDismissLegal.addEventListener('click', () => legalModal.classList.remove('active'));
  if (linkFooterLegal) linkFooterLegal.addEventListener('click', (e) => {
    e.preventDefault();
    legalModal.classList.add('active');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (cameraModal && cameraModal.classList.contains('active')) {
      stopCamera();
    } else if (guideModal && guideModal.classList.contains('active')) {
      guideModal.classList.remove('active');
    } else if (legalModal && legalModal.classList.contains('active')) {
      legalModal.classList.remove('active');
    }
  });

  // Initialize Styles Grid, Summary Badges & Default Puck Position
  initStylesGrid();
  updatePuckPositionFromValues(0, 0);
  updateOptionsSummaryBadge();
  updateAdvancedSummaryBadge();
});
