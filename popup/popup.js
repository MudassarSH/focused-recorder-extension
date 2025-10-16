document.addEventListener('DOMContentLoaded', function() {
  // Get DOM elements
  const startBtn = document.getElementById('startBtn');
  const stopBtn = document.getElementById('stopBtn');
  const detectBtn = document.getElementById('detectBtn');
  const manualSelectBtn = document.getElementById('manualSelectBtn');
  const statusEl = document.getElementById('status');
  const timerEl = document.getElementById('timer');
  const detectionStatusEl = document.getElementById('detectionStatus');
  
  // Settings elements
  const leftPaddingInput = document.getElementById('leftPadding');
  const rightPaddingInput = document.getElementById('rightPadding');
  const topPaddingInput = document.getElementById('topPadding');
  const bottomPaddingInput = document.getElementById('bottomPadding');
  const frameRateInput = document.getElementById('frameRate');
  const scaleFactorSelect = document.getElementById('scaleFactor');
  
  // State variables
  let isRecording = false;
  let timerInterval = null;
  let seconds = 0;
  
  // Load saved settings
  loadSettings();

  // Check current recording status from background
  checkRecordingStatus();

  // Check if content script is ready
  checkContentScriptReady();
  
  // Event listeners
  startBtn.addEventListener('click', startRecording);
  stopBtn.addEventListener('click', stopRecording);
  detectBtn.addEventListener('click', detectContentArea);
  manualSelectBtn.addEventListener('click', manuallySelectArea);
  
  // Save settings when they change
  leftPaddingInput.addEventListener('change', saveSettings);
  rightPaddingInput.addEventListener('change', saveSettings);
  topPaddingInput.addEventListener('change', saveSettings);
  bottomPaddingInput.addEventListener('change', saveSettings);
  frameRateInput.addEventListener('change', saveSettings);
  scaleFactorSelect.addEventListener('change', saveSettings);
  
  // Listen for messages from background script
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'recordingStatus') {
      updateRecordingStatus(message.isRecording);
      if (!message.isRecording) {
        stopTimer();
      }
    } else if (message.type === 'detectionResult') {
      updateDetectionStatus(message.success, message.message);
    } else if (message.type === 'timerUpdate') {
      updateTimer(message.seconds);
    } else if (message.type === 'recordingSaved') {
      // When a download completes, recording has ended; force UI reset
      updateRecordingStatus(false);
      stopTimer();
      updateDetectionStatus(message.success, message.message);
    }
  });
  
  function loadSettings() {
    chrome.storage.sync.get({
      leftPadding: 0,
      rightPadding: 0,
      topPadding: 0,
      bottomPadding: 0,
      frameRate: 15,
      scaleFactor: '0.5'
    }, function(items) {
      leftPaddingInput.value = items.leftPadding;
      rightPaddingInput.value = items.rightPadding;
      topPaddingInput.value = items.topPadding;
      bottomPaddingInput.value = items.bottomPadding;
      frameRateInput.value = items.frameRate;
      scaleFactorSelect.value = items.scaleFactor;
    });
  }
  
  function saveSettings() {
    const settings = {
      leftPadding: parseInt(leftPaddingInput.value) || 0,
      rightPadding: parseInt(rightPaddingInput.value) || 0,
      topPadding: parseInt(topPaddingInput.value) || 0,
      bottomPadding: parseInt(bottomPaddingInput.value) || 0,
      frameRate: parseInt(frameRateInput.value) || 15,
      scaleFactor: scaleFactorSelect.value
    };
    
    chrome.storage.sync.set(settings, function() {
      console.log('Settings saved');
    });
  }
  
  function checkContentScriptReady() {
    chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
      if (tabs.length === 0) return;
      
      const tabId = tabs[0].id;
      
      // Check if we can inject into this tab
      if (tabs[0].url.startsWith('chrome://') || tabs[0].url.startsWith('chrome-extension://') || tabs[0].url.startsWith('moz-extension://')) {
        updateDetectionStatus(false, 'Cannot inject content script into this page');
        return;
      }
      
      chrome.tabs.sendMessage(tabId, {type: 'ping'}, function(response) {
        if (chrome.runtime.lastError) {
          // Content script not ready, inject it
          chrome.scripting.executeScript({
            target: {tabId: tabId},
            files: ['content/content.js']
          }, () => {
            if (chrome.runtime.lastError) {
              console.error('Failed to inject content script:', chrome.runtime.lastError);
              updateDetectionStatus(false, 'Failed to initialize content script: ' + chrome.runtime.lastError.message);
            } else {
              updateDetectionStatus(true, 'Content script initialized');
            }
          });
        } else if (response && response.ready) {
          updateDetectionStatus(true, 'Content script ready');
        }
      });
    });
  }
  
  function startRecording() {
    if (isRecording) return;

    const settings = {
      leftPadding: parseInt(leftPaddingInput.value) || 0,
      rightPadding: parseInt(rightPaddingInput.value) || 0,
      topPadding: parseInt(topPaddingInput.value) || 0,
      bottomPadding: parseInt(bottomPaddingInput.value) || 0,
      frameRate: parseInt(frameRateInput.value) || 15,
      scaleFactor: parseFloat(scaleFactorSelect.value)
    };

    chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
      if (tabs.length === 0) return;

      chrome.runtime.sendMessage({
        type: 'startRecording',
        tabId: tabs[0].id,
        settings: settings
      }, function(response) {
        if (response && response.success) {
          // Immediately reflect recording status in UI; background will also broadcast for redundancy
          updateRecordingStatus(true);
          startTimer();
        } else {
          updateDetectionStatus(false, response?.message || 'Failed to start recording');
        }
      });
    });
  }
  
  function stopRecording() {
    if (!isRecording) return;

    chrome.runtime.sendMessage({type: 'stopRecording'}, function(response) {
      if (response && response.success) {
        // Immediately reset UI state in case background broadcast is delayed or missed
        updateRecordingStatus(false);
        stopTimer();
      } else {
        // Even if stop message fails, the user intent is to stop; force UI reset
        updateRecordingStatus(false);
        stopTimer();
        updateDetectionStatus(false, response?.message || 'Failed to stop recording');
      }
    });
  }
  
  function detectContentArea() {
    chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
      if (tabs.length === 0) return;
      
      const tabId = tabs[0].id;
      
      // Check if we can inject into this tab
      if (tabs[0].url.startsWith('chrome://') || tabs[0].url.startsWith('chrome-extension://') || tabs[0].url.startsWith('moz-extension://')) {
        updateDetectionStatus(false, 'Cannot detect content area on this page');
        return;
      }
      
      chrome.tabs.sendMessage(tabId, {type: 'detectContentArea'}, function(response) {
        if (chrome.runtime.lastError) {
          updateDetectionStatus(false, 'Error: ' + chrome.runtime.lastError.message);
        } else if (response && response.success) {
          updateDetectionStatus(true, 'Content area detected successfully');
        } else {
          updateDetectionStatus(false, response?.message || 'Failed to detect content area');
        }
      });
    });
  }
  
  function manuallySelectArea() {
    chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
      if (tabs.length === 0) return;
      
      const tabId = tabs[0].id;
      
      // Check if we can inject into this tab
      if (tabs[0].url.startsWith('chrome://') || tabs[0].url.startsWith('chrome-extension://') || tabs[0].url.startsWith('moz-extension://')) {
        updateDetectionStatus(false, 'Cannot select area on this page');
        return;
      }
      
      chrome.tabs.sendMessage(tabId, {type: 'startManualSelection'}, function(response) {
        if (chrome.runtime.lastError) {
          updateDetectionStatus(false, 'Error: ' + chrome.runtime.lastError.message);
        } else if (response && response.success) {
          updateDetectionStatus(true, 'Click on the content area to select it');
          window.close(); // Close popup to allow user to interact with page
        } else {
          updateDetectionStatus(false, response?.message || 'Failed to start manual selection');
        }
      });
    });
  }
  
  function updateRecordingStatus(recording) {
    isRecording = recording;
    startBtn.disabled = recording;
    stopBtn.disabled = !recording;
    statusEl.textContent = recording ? 'Recording...' : 'Ready to record';

    if (!recording) {
      stopTimer();
    }
  }

  function checkRecordingStatus() {
    chrome.runtime.sendMessage({type: 'getRecordingStatus'}, function(response) {
      if (response && typeof response.isRecording === 'boolean') {
        updateRecordingStatus(response.isRecording);
        if (response.isRecording && response.seconds) {
          updateTimer(response.seconds);
        }
      }
    });
  }
  
  function updateDetectionStatus(success, message) {
    detectionStatusEl.textContent = message;
    detectionStatusEl.className = 'detection-status ' + (success ? 'success' : 'error');
  }
  
  function startTimer() {
    seconds = 0;
    updateTimer(0);
    
    timerInterval = setInterval(() => {
      seconds++;
      updateTimer(seconds);
    }, 1000);
  }
  
  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
  }
  
  function updateTimer(secs) {
    const minutes = Math.floor(secs / 60);
    const remainingSeconds = secs % 60;
    timerEl.textContent = `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
  }
});