// Background service worker for Focused Screen Recorder

// State variables
let mediaRecorder = null;
let recordedChunks = [];
let isRecording = false;
let currentTabId = null;
let contentArea = null;
let settings = {};
let recordingTabId = null;

// Listen for messages from popup and content scripts
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message.type) {
    case 'startRecording':
      startRecording(message.tabId, message.settings)
        .then(result => sendResponse(result))
        .catch(error => sendResponse({ success: false, message: error.message }));
      return true; // Indicates async response
      
    case 'stopRecording':
      stopRecording()
        .then(result => sendResponse(result))
        .catch(error => sendResponse({ success: false, message: error.message }));
      return true; // Indicates async response
      
    case 'contentAreaDetected':
      contentArea = message.contentArea;
      console.log('Content area updated:', contentArea);
      sendResponse({ success: true });
      break;
      
    case 'recordingData':
      // Handle recorded data from offscreen document
      console.log('BACKGROUND: Received recordingData message');
      console.log('BACKGROUND: message.chunks exists:', !!message.chunks);
      console.log('BACKGROUND: message.done:', message.done);

      if (message.chunks && message.done) {
        console.log('BACKGROUND: Processing chunks, length:', message.chunks.length);
        console.log('BACKGROUND: Inspecting chunks:');
        for (let i = 0; i < Math.min(message.chunks.length, 3); i++) {
          const chunk = message.chunks[i];
          console.log(`BACKGROUND: Chunk ${i}:`, {
            type: typeof chunk,
            constructor: chunk.constructor ? chunk.constructor.name : 'unknown',
            size: chunk.size,
            isBlob: chunk instanceof Blob,
            keys: Object.keys(chunk)
          });
        }

        // Check if chunks actually have data
        const totalSize = message.chunks.reduce((sum, chunk) => sum + (chunk.size || 0), 0);
        console.log('BACKGROUND: Total calculated size:', totalSize);

        if (totalSize === 0) {
          console.error('BACKGROUND: Received chunks but total size is 0!');
          notifyPopupOfRecordingSaved(false, 'No video data was recorded');
        } else {
          console.log('BACKGROUND: Chunks have data, proceeding to save');
          saveRecording(message.chunks);
        }
      } else {
        console.log('BACKGROUND: Missing chunks or not done yet');
      }
      sendResponse({ success: true });
      break;

    case 'downloadReady':
      // Content script has prepared the download
      notifyPopupOfRecordingSaved(message.success, message.message);

      // Force UI/status sync after any stop that results in a download
      stopTimer();
      isRecording = false;
      notifyPopupOfRecordingStatus(false);
      notifyPopupOfTimerUpdate(0);

      // Redundant resync in case first broadcast is missed
      setTimeout(() => {
        notifyPopupOfRecordingStatus(false);
        notifyPopupOfTimerUpdate(0);
      }, 150);

      sendResponse({ success: true });
      break;
      
    case 'ping':
      sendResponse({ ready: true });
      break;

    case 'getRecordingStatus':
      sendResponse({ isRecording: isRecording, seconds: seconds });
      break;
  }
});

async function startRecording(tabId, recordingSettings) {
  if (isRecording) {
    return { success: false, message: 'Recording already in progress' };
  }
  
  try {
    currentTabId = tabId;
    recordingTabId = tabId;
    settings = recordingSettings;
    
    // Get content area from content script
    await getContentAreaFromTab(tabId);
    
    if (!contentArea) {
      throw new Error('Content area not detected. Please detect the content area first.');
    }
    
    // No need to get stream ID for getDisplayMedia - it will be handled in offscreen document
    const streamId = null;
    
    // No need for offscreen document when recording in content script
    
    // Start recording in content script instead of offscreen
    const response = await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(currentTabId, {
        type: 'startRecording',
        settings: settings
      }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(response);
        }
      });
    });
    
    if (!response || !response.success) {
      throw new Error(response?.message || 'Failed to start recording in offscreen document');
    }
    
    isRecording = true;
    
    // Start timer
    startTimer();
    
    // Notify popup
    notifyPopupOfRecordingStatus(true);
    
    return { success: true };
  } catch (error) {
    console.error('Error starting recording:', error);
    cleanup();
    return { success: false, message: error.message };
  }
}

async function stopRecording() {
  if (!isRecording) {
    return { success: false, message: 'No recording in progress' };
  }
  
  try {
    // Stop recording in content script
    await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(currentTabId, {
        type: 'stopRecording'
      }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else {
          resolve(response);
        }
      });
    });
    
    // Stop timer and mark state
    stopTimer();
    isRecording = false;
    
    // Force UI resync: broadcast recordingStatus=false and timerUpdate=0
    notifyPopupOfRecordingStatus(false);
    notifyPopupOfTimerUpdate(0);

    // Redundant resync in case the first message is missed
    setTimeout(() => {
      notifyPopupOfRecordingStatus(false);
      notifyPopupOfTimerUpdate(0);
    }, 150);
    
    return { success: true };
  } catch (error) {
    console.error('Error stopping recording:', error);
    cleanup();
    return { success: false, message: error.message };
  }
}

async function getContentAreaFromTab(tabId) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, { type: 'getContentArea' }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else if (response && response.success) {
        contentArea = response.contentArea;
        resolve();
      } else {
        reject(new Error(response?.message || 'Failed to get content area'));
      }
    });
  });
}

let timerInterval = null;
let seconds = 0;

function startTimer() {
  seconds = 0;

  timerInterval = setInterval(() => {
    seconds++;
    notifyPopupOfTimerUpdate(seconds);
  }, 1000);
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  seconds = 0;
}

function saveRecording(chunks) {
  if (!chunks || chunks.length === 0) {
    console.error('No recorded data available');
    notifyPopupOfRecordingSaved(false, 'No recorded data available');
    return;
  }

  // Send chunks to content script for downloading (since service workers can't use URL.createObjectURL)
  chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
    if (tabs.length === 0) return;

    chrome.tabs.sendMessage(tabs[0].id, {
      type: 'downloadRecording',
      chunks: chunks
    }, function(response) {
      if (chrome.runtime.lastError) {
        console.error('Error sending download request:', chrome.runtime.lastError);
        notifyPopupOfRecordingSaved(false, 'Failed to initiate download');
      }
    });
  });
}

function cleanup() {
  // Stop timer
  stopTimer();
  
  // Reset state
  recordedChunks = [];
  contentArea = null;
  currentTabId = null;
  recordingTabId = null;
}
function notifyPopupOfRecordingStatus(recording) {
  try {
    // Primary broadcast to popup
    chrome.runtime.sendMessage({ type: 'recordingStatus', isRecording: recording })
      .catch(error => console.log('Failed to notify popup:', error));

    // Redundant broadcast to active tab (content script), in case popup misses the runtime message
    chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
      if (tabs && tabs.length) {
        try {
          chrome.tabs.sendMessage(tabs[0].id, { type: 'recordingStatus', isRecording: recording }, () => {
            const err = chrome.runtime.lastError;
            if (err) console.log('Tabs message (recordingStatus) error:', err);
          });
        } catch (e) {
          console.log('Tabs sendMessage exception (recordingStatus):', e);
        }
      }
    });

    // Force UI reset signal for popup when transitioning to not recording
    if (!recording) {
      chrome.runtime.sendMessage({ type: 'forceUiReset' })
        .catch(error => console.log('Failed to force UI reset:', error));
    }
  } catch (e) {
    console.log('notifyPopupOfRecordingStatus exception:', e);
  }
}

function notifyPopupOfTimerUpdate(seconds) {
  try {
    // Primary broadcast to popup
    chrome.runtime.sendMessage({ type: 'timerUpdate', seconds: seconds })
      .catch(error => console.log('Failed to update timer:', error));

    // Redundant broadcast to active tab
    chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
      if (tabs && tabs.length) {
        try {
          chrome.tabs.sendMessage(tabs[0].id, { type: 'timerUpdate', seconds: seconds }, () => {
            const err = chrome.runtime.lastError;
            if (err) console.log('Tabs message (timerUpdate) error:', err);
          });
        } catch (e) {
          console.log('Tabs sendMessage exception (timerUpdate):', e);
        }
      }
    });

    // If timer resets to 0, also force a UI reset in popup
    if (seconds === 0) {
      chrome.runtime.sendMessage({ type: 'forceUiReset' })
        .catch(error => console.log('Failed to force UI reset on timer reset:', error));
    }
  } catch (e) {
    console.log('notifyPopupOfTimerUpdate exception:', e);
  }
}

function notifyPopupOfRecordingSaved(success, message) {
  try {
    // Notify popup about save result
    chrome.runtime.sendMessage({ type: 'recordingSaved', success: success, message: message })
      .catch(error => console.log('Failed to notify popup of save result:', error));

    // Redundant notify to active tab
    chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
      if (tabs && tabs.length) {
        try {
          chrome.tabs.sendMessage(tabs[0].id, { type: 'recordingSaved', success: success, message: message }, () => {
            const err = chrome.runtime.lastError;
            if (err) console.log('Tabs message (recordingSaved) error:', err);
          });
        } catch (e) {
          console.log('Tabs sendMessage exception (recordingSaved):', e);
        }
      }
    });

    // Ensure popup UI reflects non-recording after save
    notifyPopupOfRecordingStatus(false);
    notifyPopupOfTimerUpdate(0);
  } catch (e) {
    console.log('notifyPopupOfRecordingSaved exception:', e);
  }
}

// Create an offscreen document to handle media capture
async function createOffscreenDocument() {
  // Check if offscreen document already exists
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL('offscreen.html')]
  });

  if (existingContexts.length > 0) {
    return;
  }

  // Create offscreen document
  await chrome.offscreen.createDocument({
    url: chrome.runtime.getURL('offscreen.html'),
    reasons: ['USER_MEDIA'],
    justification: 'Capturing tab video for focused recording'
  });
}

// Handle extension unload
chrome.runtime.onSuspend.addListener(() => {
  if (isRecording) {
    stopRecording().catch(console.error);
  }
});