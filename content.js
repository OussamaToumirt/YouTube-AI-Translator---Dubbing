// State management
let currentVideoId = null;
let translatedSegments = [];
let isTranslating = false;
let audioContext = null;
let currentAudioSource = null;

// Language names for display
const langNames = {
  ar: 'Arabic', zh: 'Chinese', en: 'English', fr: 'French',
  de: 'German', hi: 'Hindi', it: 'Italian', ja: 'Japanese',
  ko: 'Korean', pt: 'Portuguese', ru: 'Russian', es: 'Spanish', tr: 'Turkish'
};

// Extract video ID from URL
function getVideoId() {
  const urlParams = new URLSearchParams(window.location.search);
  return urlParams.get('v');
}

// Create UI overlay
function createOverlay() {
  const existing = document.getElementById('yt-translator-overlay');
  if (existing) existing.remove();
  
  const overlay = document.createElement('div');
  overlay.id = 'yt-translator-overlay';
  overlay.innerHTML = `
    <div class="yt-trans-header">
      <span class="yt-trans-title">🎬 AI Translator</span>
      <button class="yt-trans-close">×</button>
    </div>
    <div class="yt-trans-content">
      <div class="yt-trans-status">Ready to translate</div>
      <div class="yt-trans-progress-bar">
        <div class="yt-trans-progress-fill"></div>
      </div>
      <div class="yt-trans-controls">
        <button class="yt-trans-btn" id="toggleDubbing">🔊 Enable Dubbing</button>
      </div>
      <div class="yt-trans-subtitle"></div>
    </div>
  `;
  
  document.body.appendChild(overlay);
  
  // Event listeners
  overlay.querySelector('.yt-trans-close').addEventListener('click', () => {
    overlay.style.display = 'none';
  });
  
  overlay.querySelector('#toggleDubbing').addEventListener('click', toggleDubbing);
  
  return overlay;
}

// Convert timestamp string to seconds
function timestampToSeconds(timestamp) {
  // Format: "00:00:00" (HH:MM:SS)
  const parts = timestamp.split(':');
  const hours = parseInt(parts[0]) || 0;
  const minutes = parseInt(parts[1]) || 0;
  const seconds = parseInt(parts[2]) || 0;
  return hours * 3600 + minutes * 60 + seconds;
}

// Fetch transcription
async function fetchTranscription(videoId) {
  try {
    const response = await fetch(`https://transcription.hottestdigital.com/transcript?v=${videoId}`, {
      method: 'GET',
      mode: 'cors',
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
    console.error('Direct transcription fetch failed:', error);
    
    // Fallback: Try via background script
    if (error.name === 'TypeError' || error.message.includes('CORS') || error.message.includes('Failed to fetch')) {
      console.log('Trying background script fallback...');
      
      try {
        const response = await chrome.runtime.sendMessage({
          action: 'fetchTranscription',
          videoId: videoId
        });
        
        if (response.success) {
          const segments = response.segments;
          // Convert segments format here too
          return segments.map((segment, index) => {
            const start = timestampToSeconds(segment.timestamp);
            const nextSegment = segments[index + 1];
            const end = nextSegment ? timestampToSeconds(nextSegment.timestamp) : start + 5;
            
            return {
              text: segment.text,
              start: start,
              end: end,
              timestamp: segment.timestamp
            };
          });
        } else {
          throw new Error(response.error);
        }
      } catch (bgError) {
        console.error('Background script fallback failed:', bgError);
        throw new Error('Unable to fetch transcription: Both direct and background methods failed. The API might not allow cross-origin requests or may be unavailable.');
      }
    }
    
    throw error;
  }
}

// Translate text using Gemini
// Translate text using Gemini
async function translateWithGemini(text, targetLang, apiKey) {
  // Use the correct model name, likely 'gemini-1.5-flash-latest'
  // Ensure the URL path is exactly 'models/MODEL_NAME:generateContent'
  const modelName = 'gemini-flash-latest'; // Updated model name
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          parts: [{
            text: `Translate the following text to ${langNames[targetLang]}. Return ONLY the translation without any explanations or additional text:\n\n${text}`
          }]
        }],
        generationConfig: {
          temperature: 0.3,
          maxOutputTokens: 1000
        }
      })
    });

    if (!response.ok) {
      const errorData = await response.json();
      console.error('Gemini API error:', errorData);
      throw new Error(`Translation failed: ${errorData.error?.message || 'Unknown error'}`);
    }

    const data = await response.json();

    if (!data.candidates || !data.candidates[0] || !data.candidates[0].content) {
      throw new Error('Invalid response format from Gemini API');
    }

    return data.candidates[0].content.parts[0].text.trim();
  } catch (error) {
    console.error('Gemini translation error:', error);
    throw error;
  }
}

// Example usage (ensure langNames is defined)
// const langNames = { 'es': 'Spanish', 'fr': 'French', 'de': 'German' }; // Example mapping
// translateWithGemini("Hello, world!", "es", "YOUR_API_KEY")
//   .then(translation => console.log(translation))
//   .catch(err => console.error(err));
// Generate speech using Web Speech API (fallback)


function generateSpeech(text, lang) {
  return new Promise((resolve, reject) => {
    if (!('speechSynthesis' in window)) {
      reject(new Error('Speech synthesis not supported'));
      return;
    }
    
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.rate = 0.9;
    
    utterance.onend = () => resolve();
    utterance.onerror = (e) => reject(e);
    
    speechSynthesis.speak(utterance);
  });
}

// Update UI status
function updateStatus(message, progress = null) {
  const overlay = document.getElementById('yt-translator-overlay');
  if (!overlay) return;
  
  const statusEl = overlay.querySelector('.yt-trans-status');
  const progressFill = overlay.querySelector('.yt-trans-progress-fill');
  
  statusEl.textContent = message;
  
  if (progress !== null) {
    progressFill.style.width = `${progress}%`;
  }
}

// Show subtitle
function showSubtitle(text) {
  const overlay = document.getElementById('yt-translator-overlay');
  if (!overlay) return;
  
  const subtitleEl = overlay.querySelector('.yt-trans-subtitle');
  subtitleEl.textContent = text;
  subtitleEl.style.display = 'block';
  
  setTimeout(() => {
    subtitleEl.style.display = 'none';
  }, 5000);
}

// Main translation process
async function startTranslation(apiKey, targetLang) {
  if (isTranslating) {
    return { success: false, error: 'Translation already in progress' };
  }
  
  const videoId = getVideoId();
  if (!videoId) {
    return { success: false, error: 'No video ID found' };
  }
  
  if (currentVideoId === videoId && translatedSegments.length > 0) {
    return { success: true, message: 'Video already translated' };
  }
  
  isTranslating = true;
  currentVideoId = videoId;
  translatedSegments = [];
  
  const overlay = createOverlay();
  overlay.style.display = 'block';
  
  try {
    updateStatus('Fetching transcription...', 10);
    const segments = await fetchTranscription(videoId);
    
    if (!segments || segments.length === 0) {
      throw new Error('No transcription available for this video');
    }
    
    updateStatus(`Translating ${segments.length} segments...`, 20);
    
    // Translate in batches
    const batchSize = 5;
    for (let i = 0; i < segments.length; i += batchSize) {
      const batch = segments.slice(i, i + batchSize);
      const progress = 20 + (i / segments.length) * 70;
      
      updateStatus(`Translating segments ${i + 1}-${Math.min(i + batchSize, segments.length)}...`, progress);
      
      const translations = await Promise.all(
        batch.map(async (segment) => {
          const translated = await translateWithGemini(segment.text, targetLang, apiKey);
          return {
            ...segment,
            originalText: segment.text,
            translatedText: translated
          };
        })
      );
      
      translatedSegments.push(...translations);
      
      // Small delay to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    updateStatus(`✓ Translation complete! ${translatedSegments.length} segments ready`, 100);
    
    // Start subtitle sync
    syncSubtitles();
    
    return { success: true };
    
  } catch (error) {
    updateStatus(`Error: ${error.message}`, 0);
    return { success: false, error: error.message };
  } finally {
    isTranslating = false;
  }
}

// Sync subtitles with video
function syncSubtitles() {
  const video = document.querySelector('video');
  if (!video) return;
  
  let lastSegmentIndex = -1;
  
  const checkSubtitle = () => {
    const currentTime = video.currentTime;
    
    for (let i = 0; i < translatedSegments.length; i++) {
      const segment = translatedSegments[i];
      if (currentTime >= segment.start && currentTime <= segment.end) {
        if (i !== lastSegmentIndex) {
          showSubtitle(segment.translatedText);
          lastSegmentIndex = i;
        }
        break;
      }
    }
  };
  
  video.addEventListener('timeupdate', checkSubtitle);
}

// Toggle dubbing (placeholder for advanced audio synthesis)
function toggleDubbing() {
  const btn = document.getElementById('toggleDubbing');
  if (btn.textContent.includes('Enable')) {
    btn.textContent = '🔇 Disable Dubbing';
    updateStatus('Dubbing enabled (Text-to-Speech)', null);
    // In a production version, you would integrate with a TTS API here
  } else {
    btn.textContent = '🔊 Enable Dubbing';
    updateStatus('Dubbing disabled', null);
  }
}

// Listen for messages from popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'startTranslation') {
    startTranslation(request.apiKey, request.targetLang)
      .then(sendResponse)
      .catch(error => sendResponse({ success: false, error: error.message }));
    return true; // Keep channel open for async response
  }
});

// Initialize when page loads
if (getVideoId()) {
  console.log('YouTube AI Translator loaded');
}