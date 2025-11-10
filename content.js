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

// Sleep function for delays
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Translate all segments in one batch request
async function translateAllSegments(segments, targetLang, apiKey) {
  // Use the correct model name
  const modelName = 'gemini-1.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;

  // For very large videos, split into chunks to avoid token limits
  const MAX_SEGMENTS_PER_CHUNK = 40; // Reduced to avoid response truncation
  
  if (segments.length <= MAX_SEGMENTS_PER_CHUNK) {
    // Process small videos in one chunk
    return await translateChunk(segments, targetLang, url, 0, 1);
  } else {
    // Process large videos in chunks
    const chunks = [];
    for (let i = 0; i < segments.length; i += MAX_SEGMENTS_PER_CHUNK) {
      chunks.push(segments.slice(i, i + MAX_SEGMENTS_PER_CHUNK));
    }

    console.log(`Processing ${segments.length} segments in ${chunks.length} chunks`);
    
    let allTranslatedSegments = [];
    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      const chunk = chunks[chunkIndex];
      const translatedChunk = await translateChunk(chunk, targetLang, url, chunkIndex + 1, chunks.length);
      allTranslatedSegments.push(...translatedChunk);
      
      // Small delay between chunks
      if (chunkIndex < chunks.length - 1) {
        await sleep(1000);
      }
    }
    return allTranslatedSegments;
  }
}

// Translate a single chunk of segments
async function translateChunk(segments, targetLang, url, chunkNum = 1, totalChunks = 1) {
  // Update status with chunk progress
  if (totalChunks > 1) {
    updateStatus(`Translating chunk ${chunkNum}/${totalChunks} (${segments.length} segments)...`, 30 + (chunkNum / totalChunks) * 60);
  }

  // Create JSON structure for this chunk - use global index for proper mapping
  const segmentsJson = segments.map((segment, localIndex) => ({
    id: segments[localIndex].originalIndex || localIndex, // Use original index if available
    text: segment.text,
    timestamp: segment.timestamp
  }));

  const prompt = `Translate the following JSON array of video segments to ${langNames[targetLang]}. 
Return a JSON array with the exact same structure, keeping the "id" and "timestamp" fields unchanged, but translate only the "text" field.
Important: Return ONLY the JSON array, no markdown formatting, no explanations.

Input JSON:
${JSON.stringify(segmentsJson)}

Translated JSON:`;

  const maxRetries = 3;
  let retryCount = 0;

  while (retryCount < maxRetries) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: prompt
            }]
          }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 8000 // Increased for larger responses
          }
        })
      });

      if (!response.ok) {
        const errorData = await response.json();
        console.error('Gemini API error:', errorData);
        
        // Handle quota exceeded error
        if (errorData.error?.message?.includes('Quota exceeded')) {
          const retryAfterMatch = errorData.error.message.match(/Please retry in ([\d.]+)s/);
          const retryAfter = retryAfterMatch ? parseFloat(retryAfterMatch[1]) * 1000 + 1000 : 15000;
          
          if (retryCount < maxRetries - 1) {
            console.log(`Quota exceeded. Waiting ${retryAfter}ms before retry (attempt ${retryCount + 1}/${maxRetries})`);
            updateStatus(`Rate limited. Waiting ${Math.ceil(retryAfter / 1000)} seconds...`, null);
            await sleep(retryAfter);
            retryCount++;
            continue;
          }
        }
        
        throw new Error(`Translation failed: ${errorData.error?.message || 'Unknown error'}`);
      }

      const data = await response.json();

      if (!data.candidates || !data.candidates[0] || !data.candidates[0].content) {
        throw new Error('Invalid response format from Gemini API');
      }

      const responseText = data.candidates[0].content.parts[0].text.trim();
      
      // Clean up the response - remove any markdown formatting and extra text
      let jsonText = responseText;
      
      // Remove markdown code blocks
      if (jsonText.includes('```json')) {
        jsonText = jsonText.split('```json')[1].split('```')[0].trim();
      } else if (jsonText.includes('```')) {
        jsonText = jsonText.split('```')[1].split('```')[0].trim();
      }
      
      // Find the JSON array boundaries more reliably
      const firstBracket = jsonText.indexOf('[');
      const lastBracket = jsonText.lastIndexOf(']');
      
      if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
        jsonText = jsonText.substring(firstBracket, lastBracket + 1);
      }
      
      // Remove any remaining non-JSON text
      jsonText = jsonText.replace(/^[^[]*/, '').replace(/[^\]]*$/, '');

      try {
        const translatedSegments = JSON.parse(jsonText);
        
        // Validate that we got an array
        if (!Array.isArray(translatedSegments)) {
          throw new Error('Response is not an array');
        }

        // Merge with original segment data
        return segments.map((originalSegment, index) => {
          const translated = translatedSegments.find(t => t.id === index) || translatedSegments[index];
          return {
            ...originalSegment,
            originalText: originalSegment.text,
            translatedText: translated?.text || originalSegment.text // Fallback to original
          };
        });

      } catch (parseError) {
        console.error('Failed to parse translation JSON:', parseError);
        console.error('Raw response:', responseText);
        console.error('Cleaned JSON:', jsonText);
        console.error('Raw response:', responseText);
        
        if (retryCount < maxRetries - 1) {
          console.log(`JSON parse failed, retrying... (attempt ${retryCount + 1}/${maxRetries})`);
          await sleep(2000);
          retryCount++;
          continue;
        }
        
        // Final fallback: return original texts
        return segments.map(segment => ({
          ...segment,
          originalText: segment.text,
          translatedText: segment.text
        }));
      }
      
    } catch (error) {
      if (retryCount === maxRetries - 1) {
        console.error('Translation error after all retries:', error);
        // Return segments with original text as fallback
        return segments.map(segment => ({
          ...segment,
          originalText: segment.text,
          translatedText: segment.text
        }));
      }
      
      // For network errors, wait and retry
      if (error.name === 'TypeError' || error.message.includes('fetch')) {
        console.log(`Network error, retrying in 2 seconds (attempt ${retryCount + 1}/${maxRetries})`);
        await sleep(2000);
        retryCount++;
        continue;
      }
      
      throw error;
    }
  }
}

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
// Show subtitle with dynamic timing
let subtitleTimeout = null;

function showSubtitle(text) {
  const overlay = document.getElementById('yt-translator-overlay');
  if (!overlay) return;
  
  const subtitleEl = overlay.querySelector('.yt-trans-subtitle');
  subtitleEl.textContent = text;
  subtitleEl.style.display = 'block';
  
  // Clear any existing timeout
  if (subtitleTimeout) {
    clearTimeout(subtitleTimeout);
  }
  
  // Hide subtitle after reading time (minimum 3 seconds, maximum 8 seconds)
  const readingTime = Math.max(3000, Math.min(text.length * 50, 8000));
  subtitleTimeout = setTimeout(() => {
    subtitleEl.style.display = 'none';
  }, readingTime);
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
    
    updateStatus(`Translating ${segments.length} segments using smart batch processing...`, 30);
    
    // Add original indices to segments for proper mapping in chunks
    const segmentsWithIndices = segments.map((segment, index) => ({
      ...segment,
      originalIndex: index
    }));
    
    // Use the new smart batch translation method
    translatedSegments = await translateAllSegments(segmentsWithIndices, targetLang, apiKey);
    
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
  if (!video) {
    console.warn('Video element not found, retrying in 2 seconds...');
    setTimeout(syncSubtitles, 2000);
    return;
  }
  
  let lastSegmentIndex = -1;
  
  const checkSubtitle = () => {
    try {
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
    } catch (error) {
      console.error('Error in subtitle sync:', error);
    }
  };
  
  video.addEventListener('timeupdate', checkSubtitle);
  console.log('Subtitle synchronization started');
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