// Background service worker for the extension

// Convert timestamp string to seconds
function timestampToSeconds(timestamp) {
  // Format: "00:00:00" (HH:MM:SS)
  const parts = timestamp.split(':');
  const hours = parseInt(parts[0]) || 0;
  const minutes = parseInt(parts[1]) || 0;
  const seconds = parseInt(parts[2]) || 0;
  return hours * 3600 + minutes * 60 + seconds;
}

// Fetch transcription via background script (CORS fallback)
async function fetchTranscriptionFromBackground(videoId) {
  try {
    const response = await fetch(`https://transcription.hottestdigital.com/transcript?v=${videoId}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      }
    });
    
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    
    const data = await response.json();
    const segments = data.segments || [];
    
    // Convert segments to expected format with start/end times
    return segments.map((segment, index) => {
      const start = timestampToSeconds(segment.timestamp);
      const nextSegment = segments[index + 1];
      const end = nextSegment ? timestampToSeconds(nextSegment.timestamp) : start + 5; // Default 5 second duration for last segment
      
      return {
        text: segment.text,
        start: start,
        end: end,
        timestamp: segment.timestamp
      };
    });
  } catch (error) {
    console.error('Background transcription error:', error);
    throw error;
  }
}

// Installation handler
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    console.log('YouTube AI Translator installed');
    
    // Set default values
    chrome.storage.sync.set({
      targetLang: 'en',
      autoTranslate: false
    });
    
    // Open welcome page
    chrome.tabs.create({
      url: 'https://www.youtube.com'
    });
  } else if (details.reason === 'update') {
    console.log('YouTube AI Translator updated');
  }
});

// Handle messages from content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'getSettings') {
    chrome.storage.sync.get(['geminiApiKey', 'targetLang', 'autoTranslate'], (data) => {
      sendResponse(data);
    });
    return true;
  }
  
  if (request.action === 'saveSettings') {
    chrome.storage.sync.set(request.settings, () => {
      sendResponse({ success: true });
    });
    return true;
  }
  
  if (request.action === 'fetchTranscription') {
    // Fallback method to fetch transcription via background script
    fetchTranscriptionFromBackground(request.videoId)
      .then(segments => sendResponse({ success: true, segments }))
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true;
  }
  
  if (request.action === 'notification') {
    // Show notification
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: request.title || 'YouTube AI Translator',
      message: request.message,
      priority: 2
    });
  }
});

// Handle tab updates to detect YouTube videos
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url && tab.url.includes('youtube.com/watch')) {
    // Check if auto-translate is enabled
    chrome.storage.sync.get(['autoTranslate', 'geminiApiKey'], (data) => {
      if (data.autoTranslate && data.geminiApiKey) {
        // Send message to content script to auto-start translation
        chrome.tabs.sendMessage(tabId, {
          action: 'autoTranslate'
        });
      }
    });
  }
});

// Handle extension icon click
chrome.action.onClicked.addListener((tab) => {
  if (tab.url && tab.url.includes('youtube.com/watch')) {
    // Extension popup will open automatically due to manifest action
  } else {
    // Open YouTube if not on a video page
    chrome.tabs.create({
      url: 'https://www.youtube.com'
    });
  }
});

console.log('YouTube AI Translator background service worker loaded');