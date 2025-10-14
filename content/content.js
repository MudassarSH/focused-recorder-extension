// Content script for Focused Screen Recorder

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
    chrome.runtime.sendMessage({
      type: 'contentAreaDetected',
      contentArea: contentArea
    }).catch(error => console.log('Failed to notify background:', error));
  }
  
  isManualSelection = false;
}

// Handle hover during manual selection
function handleManualSelectionHover(event) {
  const element = document.elementFromPoint(event.clientX, event.clientY);
  if (element && element.id !== 'focused-recorder-overlay') {
    // Visual feedback for hover
    // This could be enhanced with a highlight effect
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
  chrome.runtime.sendMessage({
    type: 'contentAreaDetected',
    contentArea: contentArea
  }).catch(error => console.log('Failed to notify background of update:', error));
}

// Download recording function
function downloadRecording(chunks) {
  console.log('Content script received chunks:', chunks.length);
  console.log('Total data size in content:', chunks.reduce((sum, chunk) => sum + (chunk.size || 0), 0));

  if (!chunks || chunks.length === 0) {
    chrome.runtime.sendMessage({
      type: 'downloadReady',
      success: false,
      message: 'No recorded data available'
    });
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
  chrome.runtime.sendMessage({
    type: 'downloadReady',
    success: true,
    message: `Recording saved as ${filename}`
  });
}

// Recording variables
let contentMediaRecorder = null;
let contentRecordedChunks = [];

// Recording functions in content script
async function startRecording(settings) {
  try {
    console.log('CONTENT: Starting screen recording');

    // Use getDisplayMedia for screen recording
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        mediaSource: 'screen'
      },
      audio: false
    });

    console.log('CONTENT: Display stream created, tracks:', stream.getTracks().length);

    if (stream.getVideoTracks().length === 0) {
      throw new Error('No video tracks in display stream');
    }

    const options = {
      mimeType: 'video/webm;codecs=vp8',
      videoBitsPerSecond: 2500000
    };

    contentMediaRecorder = new MediaRecorder(stream, options);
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
      contentRecordedChunks = [];
    };

    console.log('CONTENT: Starting recording...');
    contentMediaRecorder.start(1000);
    console.log('CONTENT: Recording started, state:', contentMediaRecorder.state);

    return { success: true };
  } catch (error) {
    console.error('CONTENT: Error starting recording:', error);
    return { success: false, message: error.message };
  }
}

function stopRecording() {
  if (contentMediaRecorder && contentMediaRecorder.state === 'recording') {
    console.log('CONTENT: Stopping recording...');
    contentMediaRecorder.stop();
    return { success: true };
  } else {
    return { success: false, message: 'No recording in progress' };
  }
}

function saveRecordingFromContent(chunks) {
  if (!chunks || chunks.length === 0) {
    console.error('CONTENT: No recorded data available');
    chrome.runtime.sendMessage({
      type: 'downloadReady',
      success: false,
      message: 'No recorded data available'
    });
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
  chrome.runtime.sendMessage({
    type: 'downloadReady',
    success: true,
    message: `Recording saved as ${filename}`
  });

  console.log('CONTENT: Recording download initiated');
}

// Initialize the content script
init();