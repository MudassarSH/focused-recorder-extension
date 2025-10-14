// Offscreen document script for handling media capture in Manifest V3

console.log('OFFSCREEN: Script loaded');

let mediaStream = null;
let mediaRecorder = null;
let recordedChunks = [];

// Listen for messages from the background script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('OFFSCREEN: Received message:', message.type, message);

  if (message.target !== 'offscreen') {
    console.log('OFFSCREEN: Ignoring message not targeted for offscreen');
    return;
  }

  switch (message.type) {
    case 'start-recording':
      console.log('OFFSCREEN: Starting recording with:', message.streamId, message.contentArea);
      startRecording(message.streamId, message.contentArea, message.settings)
        .then(() => {
          console.log('OFFSCREEN: Recording started successfully');
          sendResponse({ success: true });
        })
        .catch(error => {
          console.error('OFFSCREEN: Failed to start recording:', error);
          sendResponse({ success: false, message: error.message });
        });
      return true; // Indicates async response

    case 'stop-recording':
      console.log('OFFSCREEN: Stopping recording');
      stopRecording();
      sendResponse({ success: true });
      break;
  }
});

async function startRecording(streamId, contentArea, settings) {
  try {
    console.log('OFFSCREEN: Starting screen recording with getDisplayMedia');

    // Use getDisplayMedia for screen recording instead of tab capture
    mediaStream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        mediaSource: 'screen'
      },
      audio: false
    });

    console.log('OFFSCREEN: Display stream created, tracks:', mediaStream.getTracks().length);
    console.log('OFFSCREEN: Video tracks:', mediaStream.getVideoTracks().length);
    console.log('OFFSCREEN: Audio tracks:', mediaStream.getAudioTracks().length);

    if (mediaStream.getVideoTracks().length === 0) {
      throw new Error('No video tracks in display stream');
    }

    const videoTrack = mediaStream.getVideoTracks()[0];
    console.log('OFFSCREEN: Video track enabled:', videoTrack.enabled);
    console.log('OFFSCREEN: Video track readyState:', videoTrack.readyState);
    console.log('OFFSCREEN: Video track settings:', videoTrack.getSettings());

    // Create MediaRecorder for the display stream
    const options = {
      mimeType: 'video/webm;codecs=vp8',
      videoBitsPerSecond: 2500000
    };

    mediaRecorder = new MediaRecorder(mediaStream, options);
    console.log('OFFSCREEN: MediaRecorder created with mimeType:', mediaRecorder.mimeType);
    recordedChunks = [];

    mediaRecorder.ondataavailable = (event) => {
      console.log('OFFSCREEN: ondataavailable fired, size:', event.data ? event.data.size : 'no data');
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
        console.log('OFFSCREEN: Recorded chunk, size:', event.data.size, 'total chunks:', recordedChunks.length);
      }
    };

    mediaRecorder.onstop = () => {
      console.log('OFFSCREEN: Recording stopped, total chunks:', recordedChunks.length);
      const totalSize = recordedChunks.reduce((sum, chunk) => sum + (chunk.size || 0), 0);
      console.log('OFFSCREEN: Total data size:', totalSize);

      // Send recorded data back to background script for saving
      console.log('OFFSCREEN: Sending recordingData message to background');
      chrome.runtime.sendMessage({
        type: 'recordingData',
        chunks: recordedChunks,
        done: true
      }).then(() => {
        console.log('OFFSCREEN: Message sent successfully');
      }).catch(error => {
        console.error('OFFSCREEN: Failed to send message:', error);
      });

      // Clean up
      recordedChunks = [];
    };

    console.log('OFFSCREEN: Starting recording...');
    mediaRecorder.start(1000);
    console.log('OFFSCREEN: Recording started, state:', mediaRecorder.state);

    console.log('OFFSCREEN: Recording started in offscreen document');
  } catch (error) {
    console.error('OFFSCREEN: Error starting recording:', error);
    throw error;
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
  }

  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }

  // Stop the animation frame
  if (typeof animationFrameId !== 'undefined' && animationFrameId) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  console.log('Recording stopped in offscreen document');
}