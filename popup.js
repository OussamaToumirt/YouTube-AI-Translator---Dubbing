// Load saved settings
chrome.storage.sync.get(['geminiApiKey', 'targetLang'], (data) => {
  if (data.geminiApiKey) {
    document.getElementById('apiKey').value = data.geminiApiKey;
  }
  if (data.targetLang) {
    document.getElementById('targetLang').value = data.targetLang;
  }
});

// Save API key
document.getElementById('saveKey').addEventListener('click', () => {
  const apiKey = document.getElementById('apiKey').value.trim();
  
  if (!apiKey) {
    showStatus('Please enter an API key', 'error');
    return;
  }
  
  chrome.storage.sync.set({ geminiApiKey: apiKey }, () => {
    showStatus('API key saved successfully!', 'success');
  });
});

// Start translation
document.getElementById('startTranslation').addEventListener('click', async () => {
  const apiKey = document.getElementById('apiKey').value.trim();
  const targetLang = document.getElementById('targetLang').value;
  
  if (!apiKey) {
    showStatus('Please enter and save your API key first', 'error');
    return;
  }
  
  // Save target language
  chrome.storage.sync.set({ targetLang });
  
  // Get current tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  
  if (!tab.url.includes('youtube.com/watch')) {
    showStatus('Please open a YouTube video first', 'error');
    return;
  }
  
  // Send message to content script
  showStatus('Starting translation...', 'info');
  
  chrome.tabs.sendMessage(tab.id, {
    action: 'startTranslation',
    apiKey,
    targetLang
  }, (response) => {
    if (chrome.runtime.lastError) {
      showStatus('Error: Please refresh the YouTube page', 'error');
      return;
    }
    
    if (response && response.success) {
      showStatus('Translation started! Check the video page', 'success');
    } else {
      showStatus(response?.error || 'Failed to start translation', 'error');
    }
  });
});

// Save target language on change
document.getElementById('targetLang').addEventListener('change', (e) => {
  chrome.storage.sync.set({ targetLang: e.target.value });
});

function showStatus(message, type) {
  const statusEl = document.getElementById('status');
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
  
  if (type === 'success') {
    setTimeout(() => {
      statusEl.style.display = 'none';
    }, 3000);
  }
}