
// State variables
let contentArea = null;
let selectedElement = null;
let isManualSelection = false;
let resizeObserver = null;
let scrollListener = null;
let savedSelector = null;

// Listen for messages from popup and background scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'ping':
      sendResponse({ ready: true });
      break;
      
    case 'detectContentArea':
      const result = detectContentArea();
      sendResponse(result);
      break;
      
    case 'getContentArea':
      if (!contentArea) {
        const result = detectContentArea();
        if (result.success) {
          sendResponse({ success: true, contentArea: contentArea });
        } else {
          sendResponse(result);
        }
      } else {
        sendResponse({ success: true, contentArea: contentArea });
      }
      break;

    // NEW: Provide viewport metrics for accurate CSS->video mapping in offscreen/tabCapture fallback
    case 'getViewportInfo':
      try {
        const vv = window.visualViewport;
        const info = {
          width: vv?.width || window.innerWidth,
          height: vv?.height || window.innerHeight,
          pageX: vv?.pageLeft || window.pageXOffset || 0,
          pageY: vv?.pageTop || window.pageYOffset || 0,
          dpr: window.devicePixelRatio || 1
        };
        sendResponse({ success: true, viewport: info });
      } catch (e) {
        sendResponse({ success: false, message: e.message });
      }
      break;
      
    case 'startManualSelection':
      startManualSelection();
      sendResponse({ success: true });
      break;

    case 'downloadRecording':
      downloadRecording(message.chunks);
      sendResponse({ success: true });
      break;

    case 'startRecording':
      startRecording(message.settings)
        .then(result => sendResponse(result))
        .catch(error => sendResponse({ success: false, message: error.message }));
      return true; // Indicates async response

    case 'stopRecording':
      stopRecording()
        .then(result => sendResponse(result))
        .catch(error => sendResponse({ success: false, message: error.message }));
      return true; // Indicates async response
  }
});

// Initialize when content script loads
function init() {
  // Try to load saved selector
  chrome.storage.sync.get(['savedContentSelector'], function(result) {
    if (result.savedContentSelector) {
      savedSelector = result.savedContentSelector;
      tryUsingSavedSelector();
    }
  });
  
  // Set up event listeners for resize and scroll
  setupEventListeners();
}

// Try to use a saved selector
function tryUsingSavedSelector() {
  if (!savedSelector) return;
  
  try {
    const element = document.querySelector(savedSelector);
    if (element && isElementVisible(element)) {
      selectedElement = element;
      contentArea = getElementRect(element);
      console.log('Using saved selector for content area:', savedSelector);
    } else {
      console.log('Saved selector not valid or element not visible');
    }
  } catch (error) {
    console.error('Error using saved selector:', error);
  }
}

// Setup event listeners for window resize and scroll
function setupEventListeners() {
  // Window resize listener
  resizeObserver = new ResizeObserver(() => {
    if (selectedElement && !isManualSelection) {
      updateContentArea();
    }
  });
  
  // Scroll listener
  scrollListener = () => {
    if (selectedElement && !isManualSelection) {
      updateContentArea();
    }
  };
  
  window.addEventListener('scroll', scrollListener, { passive: true });
  
  // Start observing the body for size changes
  if (document.body) {
    resizeObserver.observe(document.body);
  }
}

// Detect the main content area automatically
function detectContentArea() {
  // Common selectors for main content areas in dashboard layouts
  const commonSelectors = [
    // Generic dashboard layouts
    'main',
    '[role="main"]',
    '.main-content',
    '.content',
    '.main',
    '#main',
    '#content',
    
    // Bitly-specific selectors
    '.dashboard-content',
    '.analytics-content',
    '.main-dashboard',
    
    // Bootstrap and other frameworks
    '.container-fluid',
    '.container',
    '.col-md-9',
    '.col-lg-9',
    '.col-xl-9',
    
    // Material Design
    '.mdc-drawer-app-content',
    '.main-content-wrapper',
    
    // Angular/Material
    'mat-sidenav-content',
    
    // Ant Design
    '.ant-layout-content',
    
    // Semantic UI
    '.ui.main.container',
    
    // Generic patterns
    '[class*="content"]',
    '[class*="main"]',
    '[id*="content"]',
    '[id*="main"]'
  ];
  
  // Try each selector
  for (const selector of commonSelectors) {
    try {
      const elements = document.querySelectorAll(selector);
      if (elements.length > 0) {
        // Find the best candidate
        const bestCandidate = findBestContentCandidate(elements);
        if (bestCandidate) {
          selectedElement = bestCandidate;
          contentArea = getElementRect(bestCandidate);
          
          // Save the selector for future use
          chrome.storage.sync.set({ savedContentSelector: selector });
          
          console.log('Content area detected with selector:', selector);
          return { success: true, message: 'Content area detected automatically' };
        }
      }
    } catch (error) {
      console.error('Error with selector:', selector, error);
    }
  }
  
  // Fallback: try to detect content area by layout analysis
  const detectedByLayout = detectContentByLayout();
  if (detectedByLayout) {
    selectedElement = detectedByLayout;
    contentArea = getElementRect(detectedByLayout);
    
    // Save the element's selector
    const selector = generateSelector(detectedByLayout);
    chrome.storage.sync.set({ savedContentSelector: selector });
    
    console.log('Content area detected by layout analysis');
    return { success: true, message: 'Content area detected by layout analysis' };
  }
  
  return { success: false, message: 'Could not automatically detect content area. Please use manual selection.' };
}

// Find the best candidate from a list of elements
function findBestContentCandidate(elements) {
  let bestCandidate = null;
  let bestScore = 0;
  
  for (const element of elements) {
    if (!isElementVisible(element)) continue;
    
    const rect = getElementRect(element);
    if (rect.width < 300 || rect.height < 200) continue; // Too small to be main content
    
    // Score based on various factors
    let score = 0;
    
    // Larger elements get higher scores
    score += Math.min(rect.width * rect.height / 10000, 50);
    
    // Elements with certain tags get higher scores
    if (element.tagName === 'MAIN') score += 30;
    if (element.getAttribute('role') === 'main') score += 30;
    
    // Elements with certain classes get higher scores
    if (element.className.includes('content')) score += 20;
    if (element.className.includes('main')) score += 20;
    
    // Elements with certain IDs get higher scores
    if (element.id.includes('content')) score += 20;
    if (element.id.includes('main')) score += 20;
    
    // Prefer elements that are not too close to the edges
    const margin = 50;
    if (rect.left > margin && rect.right < window.innerWidth - margin) score += 10;
    
    // Prefer elements that are not too close to the top
    if (rect.top > 100) score += 10;
    
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = element;
    }
  }
  
  return bestCandidate;
}

// Detect content area by analyzing the page layout
function detectContentByLayout() {
  // This is a fallback method that tries to identify the main content area
  // by analyzing the layout of the page
  
  // Look for large divs that might be content containers
  const allDivs = document.querySelectorAll('div');
  let bestCandidate = null;
  let bestScore = 0;
  
  for (const div of allDivs) {
    if (!isElementVisible(div)) continue;
    
    const rect = getElementRect(div);
    if (rect.width < 400 || rect.height < 300) continue;
    
    // Calculate score based on size and position
    let score = 0;
    
    // Prefer horizontally centered elements
    const centerDistance = Math.abs(rect.left + rect.width/2 - window.innerWidth/2);
    if (centerDistance < window.innerWidth/4) score += 20;
    
    // Prefer elements that are not too close to edges
    if (rect.left > 100 && rect.right < window.innerWidth - 100) score += 15;
    if (rect.top > 100) score += 10;
    
    // Larger elements get higher scores
    score += Math.min(rect.width * rect.height / 10000, 30);
    
    // Elements with lots of text content get higher scores
    const textContent = div.textContent || '';
    if (textContent.length > 500) score += 15;
    
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = div;
    }
  }
  
  return bestCandidate;
}

// Start manual selection mode
function startManualSelection() {
  isManualSelection = true;
  
  // Create overlay
  const overlay = document.createElement('div');
  overlay.id = 'focused-recorder-overlay';
  overlay.style.position = 'fixed';
  overlay.style.top = '0';
  overlay.style.left = '0';
  overlay.style.width = '100%';
  overlay.style.height = '100%';
  overlay.style.backgroundColor = 'rgba(0, 0, 0, 0.5)';
  overlay.style.zIndex = '999999';
  overlay.style.cursor = 'crosshair';
  
  // Create instruction text
  const instruction = document.createElement('div');
  instruction.textContent = 'Click on the main content area to select it';
  instruction.style.position = 'fixed';
  instruction.style.top = '50px';
  instruction.style.left = '50%';
  instruction.style.transform = 'translateX(-50%)';
  instruction.style.backgroundColor = 'white';
  instruction.style.padding = '10px 20px';
  instruction.style.borderRadius = '5px';
  instruction.style.fontFamily = 'Arial, sans-serif';
  instruction.style.fontSize = '14px';
  instruction.style.zIndex = '1000000';
  
  overlay.appendChild(instruction);
  document.body.appendChild(overlay);
  
  // Add click handler
  overlay.addEventListener('click', handleManualSelectionClick);
  
  // Add hover effect
  overlay.addEventListener('mousemove', handleManualSelectionHover);
}

// Handle click during manual selection
function handleManualSelectionClick(event) {
  // Remove overlay
  const overlay = document.getElementById('focused-recorder-overlay');
  if (overlay) {
    overlay.remove();
  }
  
  // Get the element under the click
  const element = document.elementFromPoint(event.clientX, event.clientY);
  if (element && element !== overlay) {
    selectedElement = findBestParentForContent(element);
    contentArea = getElementRect(selectedElement);
    
    // Save the selector
    const selector = generateSelector(selectedElement);
    chrome.storage.sync.set({ savedContentSelector: selector });
    
    console.log('Content area selected manually:', selector);
    
    // Notify background script
    try {
      chrome.runtime.sendMessage({
        type: 'contentAreaDetected',
        contentArea: contentArea
      }, () => {
        const err = chrome.runtime.lastError;
        if (err) console.log('Failed to notify background:', err);
      });
    } catch (error) {
      console.log('Failed to notify background:', error);
    }
  }
  
  isManualSelection = false;
}

// Handle hover during manual selection (show green highlight for the container that would be selected)
function handleManualSelectionHover(event) {
  const overlay = document.getElementById('focused-recorder-overlay');
  if (!overlay) return;

  // Temporarily allow pointer events to pass through to detect the underlying element
  overlay.style.pointerEvents = 'none';
  const element = document.elementFromPoint(event.clientX, event.clientY);
  overlay.style.pointerEvents = 'auto';

  if (element && element.id !== 'focused-recorder-overlay') {
    const candidate = findBestParentForContent(element);
    const rect = candidate.getBoundingClientRect();

    let highlight = document.getElementById('focused-recorder-highlight');
    if (!highlight) {
      highlight = document.createElement('div');
      highlight.id = 'focused-recorder-highlight';
      highlight.style.position = 'fixed';
      highlight.style.pointerEvents = 'none';
      highlight.style.border = '3px solid #00ff00';
      highlight.style.boxShadow = '0 0 0 2px rgba(0,255,0,0.4), 0 0 12px rgba(0,255,0,0.7)';
      highlight.style.zIndex = '1000001';
      overlay.appendChild(highlight);
    }

    highlight.style.top = rect.top + 'px';
    highlight.style.left = rect.left + 'px';
    highlight.style.width = rect.width + 'px';
    highlight.style.height = rect.height + 'px';
  }
}

// Find the best parent element for content
function findBestParentForContent(element) {
  let current = element;
  let bestCandidate = element;
  let bestScore = 0;
  
  // Go up the DOM tree to find the best container
  while (current && current !== document.body) {
    if (!isElementVisible(current)) {
      current = current.parentElement;
      continue;
    }
    
    const rect = getElementRect(current);
    
    // Score based on size
    let score = rect.width * rect.height;
    
    // Prefer elements with certain classes
    if (current.className.includes('content')) score += 1000;
    if (current.className.includes('main')) score += 1000;
    
    // Prefer elements with certain IDs
    if (current.id.includes('content')) score += 1000;
    if (current.id.includes('main')) score += 1000;
    
    if (score > bestScore) {
      bestScore = score;
      bestCandidate = current;
    }
    
    current = current.parentElement;
  }
  
  return bestCandidate;
}

// Generate a CSS selector for an element
function generateSelector(element) {
  if (element.id) {
    return `#${element.id}`;
  }
  
  if (element.className) {
    const classes = element.className.split(' ').filter(c => c.trim());
    if (classes.length > 0) {
      return `.${classes.join('.')}`;
    }
  }
  
  // Fallback to tag name with nth-child
  const parent = element.parentElement;
  if (parent) {
    const siblings = Array.from(parent.children);
    const index = siblings.indexOf(element);
    return `${element.tagName.toLowerCase()}:nth-child(${index + 1})`;
  }
  
  return element.tagName.toLowerCase();
}

// Check if an element is visible
function isElementVisible(element) {
  if (!element) return false;
  
  const rect = element.getBoundingClientRect();
  const style = window.getComputedStyle(element);
  
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.opacity !== '0'
  );
}

// Get the bounding rectangle of an element
function getElementRect(element) {
  const rect = element.getBoundingClientRect();
  
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    left: rect.left,
    right: rect.right,
    top: rect.top,
    bottom: rect.bottom
  };
}

// Update the content area when the element changes
function updateContentArea() {
  if (!selectedElement) return;
  
  contentArea = getElementRect(selectedElement);
  
  // Notify background script of the update
  try {
    chrome.runtime.sendMessage({
      type: 'contentAreaDetected',
      contentArea: contentArea
    }, () => {
      const err = chrome.runtime.lastError;
      if (err) console.log('Failed to notify background of update:', err);
    });
  } catch (error) {
    console.log('Failed to notify background of update:', error);
  }
}

// Download recording function
function downloadRecording(chunks) {
  console.log('Content script received chunks:', chunks.length);
  console.log('Total data size in content:', chunks.reduce((sum, chunk) => sum + (chunk.size || 0), 0));

  if (!chunks || chunks.length === 0) {
    try {
      chrome.runtime.sendMessage({
        type: 'downloadReady',
        success: false,
        message: 'No recorded data available'
      }, () => {
        const err = chrome.runtime.lastError;
        if (err) console.log('downloadReady error:', err);
      });
    } catch (e) {
      console.log('downloadReady exception:', e);
    }
    return;
  }

  const blob = new Blob(chunks, { type: 'video/webm' });
  console.log('Created blob of size:', blob.size);

  const url = URL.createObjectURL(blob);

  // Generate filename with timestamp
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `focused-recording-${timestamp}.webm`;

  // Create a temporary link and trigger download
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  // Clean up
  URL.revokeObjectURL(url);

  // Notify background of success
  try {
    chrome.runtime.sendMessage({
      type: 'downloadReady',
      success: true,
      message: `Recording saved as ${filename}`
    }, () => {
      const err = chrome.runtime.lastError;
      if (err) console.log('downloadReady error:', err);
    });
  } catch (e) {
    console.log('downloadReady exception:', e);
  }
}

// Recording variables
let contentMediaRecorder = null;
let contentRecordedChunks = [];
let canvas = null;
let canvasContext = null;
let canvasStream = null;
let animationFrameId = null;
let screenVideo = null;
let displayStream = null;
let imageCapture = null;
// Listener to detect Chrome banner "Stop sharing" and auto-reset UI
let onDisplayStreamEnded = null;

// Recording functions in content script
async function startRecording(settings) {
  try {
    console.log('CONTENT: Starting focused screen recording');

    if (!contentArea) {
      throw new Error('No content area detected for focused recording');
    }

    // Use getDisplayMedia for screen recording (store globally so we can stop it)
    // Prefer capturing the current tab content to avoid including browser chrome/toolbars
    displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        preferCurrentTab: true,
        cursor: 'always',
        frameRate: settings?.frameRate || 30
      },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        sampleRate: 44100
      }
    });

    console.log('CONTENT: Display stream created, tracks:', displayStream.getTracks().length);
    
    if (displayStream.getVideoTracks().length === 0) {
      throw new Error('No video tracks in display stream');
    }
    
    // Hook: if the user clicks Chrome’s bottom “Stop sharing” banner, tracks end/inactivate.
    // We auto-stop the recorder, clean up, and push UI reset to popup/background.
    try {
      onDisplayStreamEnded = () => {
        console.log('CONTENT: Display stream ended/inactive (banner stop). Forcing recorder stop and UI reset.');
        // Stop recorder if still recording
        try {
          if (contentMediaRecorder && contentMediaRecorder.state === 'recording') {
            contentMediaRecorder.stop();
          }
        } catch (e) {}
        // Clean up local resources
        cleanupRecording();
        // Broadcast non-recording status and timer reset so popup immediately reflects the change
        try {
          chrome.runtime.sendMessage({ type: 'recordingStatus', isRecording: false }, () => {
            const err = chrome.runtime.lastError; if (err) console.log('recordingStatus send error:', err);
          });
          chrome.runtime.sendMessage({ type: 'timerUpdate', seconds: 0 }, () => {
            const err = chrome.runtime.lastError; if (err) console.log('timerUpdate send error:', err);
          });
          // Also trigger forceUiReset for redundancy
          chrome.runtime.sendMessage({ type: 'forceUiReset' }, () => {
            const err = chrome.runtime.lastError; if (err) console.log('forceUiReset send error:', err);
          });
        } catch (e) {
          console.log('CONTENT: UI reset messaging exception:', e);
        }
      };
    
      // MediaStream inactive when all tracks end
      displayStream.addEventListener('inactive', onDisplayStreamEnded);
      // Track-level ended hooks
      displayStream.getVideoTracks().forEach(track => {
        try { track.addEventListener('ended', onDisplayStreamEnded); } catch (e) { track.onended = onDisplayStreamEnded; }
      });
      displayStream.getAudioTracks().forEach(track => {
        try { track.addEventListener('ended', onDisplayStreamEnded); } catch (e) { track.onended = onDisplayStreamEnded; }
      });
    } catch (e) {
      console.log('CONTENT: Failed to attach banner stop listeners:', e);
    }

    // Set up canvas for focused recording (crop using DPR-aware coordinates)
    const videoTrack = displayStream.getVideoTracks()[0];
    try {
      await videoTrack.applyConstraints({
        frameRate: settings?.frameRate || 30
      });
    } catch (e) {
      console.warn('CONTENT: applyConstraints failed:', e);
    }
    const videoSettings = videoTrack.getSettings();
    console.log('CONTENT: Video settings:', videoSettings);

    // Try Region Capture (CropTarget) for best-quality element cropping (no canvas resample)
    if (typeof CropTarget !== 'undefined' && typeof videoTrack.cropTo === 'function' && selectedElement) {
      try {
        // Require tab surface to support element cropping
        if (videoSettings.displaySurface && videoSettings.displaySurface !== 'browser') {
          console.warn('CONTENT: displaySurface is not "browser"; Region Capture may not be supported. Falling back to canvas.');
        } else {
          const target = await CropTarget.fromElement(selectedElement);
          await videoTrack.cropTo(target);

          // Build stream directly from cropped video track (+ audio if available)
          const audioTracksRC = displayStream.getAudioTracks();
          const combinedStreamRC = new MediaStream([videoTrack, ...audioTracksRC]);

          // Recorder options (prefer VP8 at high bitrate; fallback to VP9)
          let optionsRC;
          const wantVp8WithAudioRC = { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 20000000, audioBitsPerSecond: 128000 };
          const wantVp8NoAudioRC   = { mimeType: 'video/webm;codecs=vp8',      videoBitsPerSecond: 20000000 };
          const wantVp9WithAudioRC = { mimeType: 'video/webm;codecs=vp9,opus', videoBitsPerSecond: 14000000, audioBitsPerSecond: 128000 };
          const wantVp9NoAudioRC   = { mimeType: 'video/webm;codecs=vp9',      videoBitsPerSecond: 14000000 };

          if (audioTracksRC.length > 0) {
            optionsRC = MediaRecorder.isTypeSupported(wantVp8WithAudioRC.mimeType) ? wantVp8WithAudioRC
                      : MediaRecorder.isTypeSupported(wantVp9WithAudioRC.mimeType) ? wantVp9WithAudioRC
                      : { videoBitsPerSecond: 10000000, audioBitsPerSecond: 128000 };
          } else {
            optionsRC = MediaRecorder.isTypeSupported(wantVp8NoAudioRC.mimeType) ? wantVp8NoAudioRC
                      : MediaRecorder.isTypeSupported(wantVp9NoAudioRC.mimeType) ? wantVp9NoAudioRC
                      : { videoBitsPerSecond: 10000000 };
          }

          contentMediaRecorder = new MediaRecorder(combinedStreamRC, optionsRC);
          console.log('CONTENT: MediaRecorder (Region Capture) created with mimeType:', contentMediaRecorder.mimeType);
          contentRecordedChunks = [];

          contentMediaRecorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) {
              contentRecordedChunks.push(event.data);
            }
          };

          contentMediaRecorder.onstop = () => {
            saveRecordingFromContent(contentRecordedChunks);
            cleanupRecording();
          };

          console.log('CONTENT: Starting focused recording via Region Capture...');
          contentMediaRecorder.start();
          console.log('CONTENT: Recording started, state:', contentMediaRecorder.state);

          // Region Capture path succeeds; skip canvas pipeline
          return { success: true };
        }
      } catch (rcErr) {
        console.warn('CONTENT: Region Capture cropTo failed; falling back to canvas:', rcErr);
      }
    }
    // Allow Window/Screen capture for now; proceed with canvas pipeline but warn in logs.
    if (videoSettings.displaySurface && videoSettings.displaySurface !== 'browser') {
      console.warn('CONTENT: Proceeding with non-tab capture (displaySurface="%s"). Cropping may include browser UI.', videoSettings.displaySurface);
    }
    // Hint encoder to preserve UI/text detail over motion when possible
    if (videoTrack && 'contentHint' in videoTrack) {
      try { videoTrack.contentHint = 'text'; } catch (e) { /* ignore */ }
    }

    const dpr = window.devicePixelRatio || 1;
    const contentRect = contentArea;

    // Optional padding from settings (CSS pixels)
    const padLeft = Math.max(0, parseInt(settings?.leftPadding ?? 0));
    const padRight = Math.max(0, parseInt(settings?.rightPadding ?? 0));
    const padTop = Math.max(0, parseInt(settings?.topPadding ?? 0));
    const padBottom = Math.max(0, parseInt(settings?.bottomPadding ?? 0));

    // Apply padding around the detected content area (CSS pixels)
    const paddedXCss = contentRect.x - padLeft;
    const paddedYCss = contentRect.y - padTop;
    const paddedWCss = contentRect.width + padLeft + padRight;
    const paddedHCss = contentRect.height + padTop + padBottom;

    // Map CSS pixels to video pixels using the actual captured ratio
    // Map CSS pixels to video pixels using per-axis ratios derived from captured track and viewport
    const cssWidth = (window.visualViewport?.width || window.innerWidth);
    const cssHeight = (window.visualViewport?.height || window.innerHeight);
    const videoW0 = videoSettings.width || Math.round(cssWidth * dpr);
    const videoH0 = videoSettings.height || Math.round(cssHeight * dpr);
    const ratioX = videoW0 / cssWidth;
    const ratioY = videoH0 / cssHeight;
 
    // Convert to physical pixels using measured per-axis ratios
    let srcX = Math.max(0, Math.round(paddedXCss * ratioX));
    let srcY = Math.max(0, Math.round(paddedYCss * ratioY));
    let srcW = Math.max(1, Math.round(paddedWCss * ratioX));
    let srcH = Math.max(1, Math.round(paddedHCss * ratioY));

    // Initial clamp using track settings (screenVideo not yet created here)
    let videoW = videoSettings.width || Math.round(window.innerWidth * dpr);
    let videoH = videoSettings.height || Math.round(window.innerHeight * dpr);
    if (Number.isFinite(videoW) && Number.isFinite(videoH) && videoW > 0 && videoH > 0) {
      srcX = Math.min(Math.max(0, srcX), Math.max(0, videoW - 1));
      srcY = Math.min(Math.max(0, srcY), Math.max(0, videoH - 1));
      srcW = Math.min(srcW, Math.max(1, videoW - srcX));
      srcH = Math.min(srcH, Math.max(1, videoH - srcY));
    }

    // Apply optional scale factor from settings (string or number)
    let scaleFactor = 1;
    if (settings && typeof settings.scaleFactor !== 'undefined') {
      const sf = typeof settings.scaleFactor === 'string' ? parseFloat(settings.scaleFactor) : settings.scaleFactor;
      if (isFinite(sf) && sf > 0) {
        scaleFactor = sf;
      }
    }

    // Guarantee at least 1280x720 output while preserving aspect ratio and never downscale
    const minW = 1280;
    const minH = 720;
    const scaleUp = Math.max(1, scaleFactor, minW / srcW, minH / srcH);
    const canvasWidth = Math.round(srcW * scaleUp);
    const canvasHeight = Math.round(srcH * scaleUp);
    console.log('CONTENT: Crop src rect (px):', { srcX, srcY, srcW, srcH });
    console.log('CONTENT: Output canvas (px):', { canvasWidth, canvasHeight, minW: 1280, minH: 720, scaleUp });

    // Create canvas sized to the cropped area
    canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    canvas.style.display = 'none';
    document.body.appendChild(canvas);

    canvasContext = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb', desynchronized: true });
    // Reduce blur when scaling/cropping; avoid blank-frame flicker by copying over existing pixels
    if (canvasContext) {
      canvasContext.imageSmoothingEnabled = false;
      // vendor flags (harmless where unsupported)
      canvasContext.webkitImageSmoothingEnabled = false;
      canvasContext.msImageSmoothingEnabled = false;
      try { canvasContext.globalCompositeOperation = 'copy'; } catch (e) { /* ignore */ }
    }

    // Create video element to draw from stream
    screenVideo = document.createElement('video');
    screenVideo.srcObject = displayStream;
    screenVideo.playsInline = true;
    screenVideo.muted = true;
    screenVideo.style.display = 'none';
    document.body.appendChild(screenVideo);

    await screenVideo.play();
    // Ensure intrinsic video dimensions are available before computing crop
    await new Promise(resolve => {
      if (screenVideo.readyState >= 2 && screenVideo.videoWidth && screenVideo.videoHeight) {
        resolve();
      } else {
        screenVideo.addEventListener('loadedmetadata', () => resolve(), { once: true });
      }
    });
    // Refine mapping/clamp now that intrinsic dimensions are known
    {
      const vW = (screenVideo && screenVideo.videoWidth) ? screenVideo.videoWidth : 0;
      const vH = (screenVideo && screenVideo.videoHeight) ? screenVideo.videoHeight : 0;
      if (Number.isFinite(vW) && Number.isFinite(vH) && vW > 0 && vH > 0) {
        // Use accurate per-axis CSS->video ratios based on intrinsic dimensions
        const cssW = (window.visualViewport?.width || window.innerWidth);
        const cssH = (window.visualViewport?.height || window.innerHeight);
        const ratioX2 = vW / cssW;
        const ratioY2 = vH / cssH;

        // Recompute source crop using per-axis ratios
        srcX = Math.max(0, Math.round(paddedXCss * ratioX2));
        srcY = Math.max(0, Math.round(paddedYCss * ratioY2));
        srcW = Math.max(1, Math.round(paddedWCss * ratioX2));
        srcH = Math.max(1, Math.round(paddedHCss * ratioY2));

        // Clamp within bounds
        srcX = Math.min(Math.max(0, srcX), Math.max(0, vW - 1));
        srcY = Math.min(Math.max(0, srcY), Math.max(0, vH - 1));
        srcW = Math.min(srcW, Math.max(1, vW - srcX));
        srcH = Math.min(srcH, Math.max(1, vH - srcY));

        // Recompute output canvas size after final clamp to ensure >=1280x720
        const minW2 = 1280;
        const minH2 = 720;
        const refinedScaleUp = Math.max(scaleFactor, minW2 / srcW, minH2 / srcH);
        const refinedCanvasWidth = Math.round(srcW * refinedScaleUp);
        const refinedCanvasHeight = Math.round(srcH * refinedScaleUp);
        if (canvas && (canvas.width !== refinedCanvasWidth || canvas.height !== refinedCanvasHeight)) {
          canvas.width = refinedCanvasWidth;
          canvas.height = refinedCanvasHeight;
        }
      } else {
        // If intrinsic dimensions aren't available, keep initial mapping/clamp
      }
    }

    // Animation loop to draw cropped focused area; prefer ImageCapture to reduce color artifacts
    if (typeof ImageCapture !== 'undefined') {
      imageCapture = new ImageCapture(videoTrack);

      const drawWithImageCapture = async () => {
        if (!canvasContext || !screenVideo) return;
        try {
          const bitmap = await imageCapture.grabFrame();
          // Avoid clearRect to prevent momentary blank frames if a draw fails
          canvasContext.drawImage(
            bitmap,
            srcX, srcY, srcW, srcH,
            0, 0, canvasWidth, canvasHeight
          );
          if (bitmap && typeof bitmap.close === 'function') {
            bitmap.close();
          }
        } catch (err) {
          // Intermittent grabFrame failures can happen; continue the loop
        }

        if (screenVideo && typeof screenVideo.requestVideoFrameCallback === 'function') {
          screenVideo.requestVideoFrameCallback(() => { drawWithImageCapture(); });
        } else {
          animationFrameId = requestAnimationFrame(() => { drawWithImageCapture(); });
        }
      };

      // Kick off the draw loop
      drawWithImageCapture();
    } else {
      // Fallback: sync to video frames using drawImage on the <video>
      function startDrawing() {
        if (screenVideo && typeof screenVideo.requestVideoFrameCallback === 'function') {
          const draw = () => {
            if (!canvasContext || !screenVideo) return;
            // Avoid clearRect to prevent momentary blank frames
            canvasContext.drawImage(
              screenVideo,
              srcX, srcY, srcW, srcH,
              0, 0, canvasWidth, canvasHeight
            );
            screenVideo.requestVideoFrameCallback(draw);
          };
          screenVideo.requestVideoFrameCallback(draw);
        } else {
          const rafDraw = () => {
            if (!canvasContext || !screenVideo) return;
            // Avoid clearRect to prevent momentary blank frames
            canvasContext.drawImage(
              screenVideo,
              srcX, srcY, srcW, srcH,
              0, 0, canvasWidth, canvasHeight
            );
            animationFrameId = requestAnimationFrame(rafDraw);
          };
          rafDraw();
        }
      }
      startDrawing();
    }

    // Create canvas stream honoring configured frame rate (limit to source FPS to avoid duplicates)
    const fps = settings?.frameRate || 30;
    const srcFps = (videoTrack.getSettings && videoTrack.getSettings().frameRate) ? videoTrack.getSettings().frameRate : fps;
    const outFps = Math.min(fps, srcFps || fps);
    canvasStream = canvas.captureStream(outFps);

    // Add audio track if available from display stream
    const audioTracks = displayStream.getAudioTracks();
    let combinedStream = canvasStream;
    if (audioTracks.length > 0) {
      const audioStream = new MediaStream(audioTracks);
      combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...audioStream.getAudioTracks()
      ]);
    }

    // Prefer VP8 for broader compatibility and fewer color artifacts; fall back to VP9 if needed
    let options;
    // Raise bitrate to reduce banding/desaturation; prefer VP8 for UI detail
    const wantVp8WithAudio = { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 20000000, audioBitsPerSecond: 128000 };
    const wantVp8NoAudio   = { mimeType: 'video/webm;codecs=vp8',      videoBitsPerSecond: 20000000 };
    const wantVp9WithAudio = { mimeType: 'video/webm;codecs=vp9,opus', videoBitsPerSecond: 14000000, audioBitsPerSecond: 128000 };
    const wantVp9NoAudio   = { mimeType: 'video/webm;codecs=vp9',      videoBitsPerSecond: 14000000 };
 
    if (audioTracks.length > 0) {
      options = MediaRecorder.isTypeSupported(wantVp8WithAudio.mimeType) ? wantVp8WithAudio
               : MediaRecorder.isTypeSupported(wantVp9WithAudio.mimeType) ? wantVp9WithAudio
               : { videoBitsPerSecond: 10000000, audioBitsPerSecond: 128000 };
    } else {
      options = MediaRecorder.isTypeSupported(wantVp8NoAudio.mimeType) ? wantVp8NoAudio
               : MediaRecorder.isTypeSupported(wantVp9NoAudio.mimeType) ? wantVp9NoAudio
               : { videoBitsPerSecond: 10000000 };
    }

    contentMediaRecorder = new MediaRecorder(combinedStream, options);
    console.log('CONTENT: MediaRecorder created with mimeType:', contentMediaRecorder.mimeType);
    contentRecordedChunks = [];

    contentMediaRecorder.ondataavailable = (event) => {
      console.log('CONTENT: ondataavailable fired, size:', event.data ? event.data.size : 'no data');
      if (event.data && event.data.size > 0) {
        contentRecordedChunks.push(event.data);
        console.log('CONTENT: Recorded chunk, size:', event.data.size, 'total chunks:', contentRecordedChunks.length);
      }
    };

    contentMediaRecorder.onstop = () => {
      console.log('CONTENT: Recording stopped, total chunks:', contentRecordedChunks.length);
      const totalSize = contentRecordedChunks.reduce((sum, chunk) => sum + (chunk.size || 0), 0);
      console.log('CONTENT: Total data size:', totalSize);

      // Save the recording directly from content script
      saveRecordingFromContent(contentRecordedChunks);

      // Clean up
      cleanupRecording();
    };

    console.log('CONTENT: Starting focused recording...');
    // Use a single continuous recording (no timeslice) to avoid chunk boundary glitches
    contentMediaRecorder.start();
    console.log('CONTENT: Recording started, state:', contentMediaRecorder.state);

    return { success: true };
  } catch (error) {
    console.error('CONTENT: Error starting recording:', error);
    cleanupRecording();
    return { success: false, message: error.message };
  }
}

function cleanupRecording() {
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  if (screenVideo) {
    screenVideo.pause();
    screenVideo.srcObject = null;
    if (screenVideo.parentNode) {
      screenVideo.parentNode.removeChild(screenVideo);
    }
    screenVideo = null;
  }

  if (canvas) {
    if (canvas.parentNode) {
      canvas.parentNode.removeChild(canvas);
    }
    canvas = null;
  }

  if (canvasStream) {
    try {
      canvasStream.getTracks().forEach(track => track.stop());
    } catch (e) {}
    canvasStream = null;
  }

  if (displayStream) {
    // Remove banner stop listeners before stopping tracks
    try {
      if (onDisplayStreamEnded) {
        try { displayStream.removeEventListener('inactive', onDisplayStreamEnded); } catch (e) {}
        try { displayStream.getVideoTracks().forEach(track => { try { track.removeEventListener('ended', onDisplayStreamEnded); } catch (e) {} }); } catch (e) {}
        try { displayStream.getAudioTracks().forEach(track => { try { track.removeEventListener('ended', onDisplayStreamEnded); } catch (e) {} }); } catch (e) {}
      }
    } catch (e) {}
    onDisplayStreamEnded = null;

    try {
      displayStream.getTracks().forEach(track => track.stop());
    } catch (e) {}
    displayStream = null;
  }

  canvasContext = null;
  contentRecordedChunks = [];
}

async function stopRecording() {
  let didStop = false;

  if (contentMediaRecorder && contentMediaRecorder.state === 'recording') {
    console.log('CONTENT: Stopping recording...');
    contentMediaRecorder.stop();
    didStop = true;
  }

  // Stop canvas tracks
  if (canvasStream) {
    try {
      canvasStream.getTracks().forEach(track => track.stop());
    } catch (e) {}
  }

  // Stop the original display stream so Chrome "sharing" banner goes away
  if (displayStream) {
    try {
      displayStream.getTracks().forEach(track => track.stop());
    } catch (e) {}
    displayStream = null;
  }

  if (didStop) {
    // Ensure popup immediately reflects non-recording state even if background broadcast is delayed
    try {
      chrome.runtime.sendMessage({ type: 'recordingStatus', isRecording: false }, () => {
        const err = chrome.runtime.lastError; if (err) console.log('recordingStatus send error:', err);
      });
      chrome.runtime.sendMessage({ type: 'timerUpdate', seconds: 0 }, () => {
        const err = chrome.runtime.lastError; if (err) console.log('timerUpdate send error:', err);
      });
      chrome.runtime.sendMessage({ type: 'forceUiReset' }, () => {
        const err = chrome.runtime.lastError; if (err) console.log('forceUiReset send error:', err);
      });
    } catch (e) {
      console.log('CONTENT: stopRecording UI reset messaging exception:', e);
    }
  }
  return didStop ? { success: true } : { success: false, message: 'No recording in progress' };
}

function saveRecordingFromContent(chunks) {
  if (!chunks || chunks.length === 0) {
    console.error('CONTENT: No recorded data available');
    try {
      chrome.runtime.sendMessage({
        type: 'downloadReady',
        success: false,
        message: 'No recorded data available'
      }, () => {
        const err = chrome.runtime.lastError;
        if (err) console.log('downloadReady error:', err);
      });
    } catch (e) {
      console.log('downloadReady exception:', e);
    }
    return;
  }

  console.log('CONTENT: Creating blob from chunks');
  const blob = new Blob(chunks, { type: 'video/webm' });
  console.log('CONTENT: Created blob of size:', blob.size);

  const url = URL.createObjectURL(blob);

  // Generate filename with timestamp
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `focused-recording-${timestamp}.webm`;

  // Create a temporary link and trigger download
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  // Clean up
  URL.revokeObjectURL(url);

  // Notify background of success
  try {
    chrome.runtime.sendMessage({
      type: 'downloadReady',
      success: true,
      message: `Recording saved as ${filename}`
    }, () => {
      const err = chrome.runtime.lastError;
      if (err) console.log('downloadReady error:', err);
    });
  } catch (e) {
    console.log('downloadReady exception:', e);
  }

  console.log('CONTENT: Recording download initiated');
}

// Initialize the content script
init();