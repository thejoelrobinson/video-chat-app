import logger from '../utils/logger.js';
import { storeChunk, getChunks, getSessionSize, deleteSession } from './indexedDB.js';

export async function addChunk(sessionId, chunk) {
  const timestamp = Date.now();
  await storeChunk(sessionId, chunk, timestamp);
}

export async function getCombinedRecording(sessionId) {
  const chunks = await getChunks(sessionId);
  return new Blob(chunks.length > 0 ? chunks : [], { type: 'video/webm' });
}

export async function getRecordingSize(sessionId) {
  return getSessionSize(sessionId);
}

export async function clearSession(sessionId) {
  logger.info('Clearing session: ' + sessionId);
  await deleteSession(sessionId);
}

export function formatSize(bytes) {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return value.toFixed(2) + ' ' + units[unitIndex];
}

/**
 * Download recording as a file
 * @param {string} sessionId - The recording session ID
 * @param {string} filename - Name for the downloaded file
 */
export async function downloadRecording(sessionId, filename) {
  try {
    const blob = await getCombinedRecording(sessionId);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'recording-' + sessionId + '.webm';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    logger.info('Recording downloaded: ' + filename);
  } catch (error) {
    logger.error('Download failed', error);
    throw error;
  }
}

/**
 * Save recording blob to IndexedDB with metadata
 * @param {string} sessionId - The recording session ID
 * @param {Blob} blob - The combined recording blob
 * @param {object} metadata - Metadata about the recording
 */
export async function saveRecordingBlob(sessionId, blob, metadata = {}) {
  try {
    // Store the complete blob in localStorage as backup (if size allows)
    const size = blob.size;
    if (size < 50 * 1024 * 1024) { // Only if < 50MB
      const reader = new FileReader();
      return new Promise((resolve, reject) => {
        reader.onload = () => {
          try {
            const base64 = reader.result;
            const key = 'recording_' + sessionId;
            localStorage.setItem(key, JSON.stringify({
              sessionId,
              blob: base64,
              size,
              timestamp: Date.now(),
              ...metadata
            }));
            logger.info('Recording saved to localStorage');
            resolve();
          } catch (e) {
            // Storage quota exceeded, that's ok - data is in IndexedDB
            logger.warn('Could not save to localStorage: ' + e.message);
            resolve();
          }
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    }
  } catch (error) {
    logger.error('Save blob failed', error);
    // Not critical, recording is still in IndexedDB
  }
}

/**
 * Get all stored recordings
 * @returns {Promise<Array>} List of session IDs with sizes
 */
export async function listRecordings() {
  try {
    const recordings = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('recording_')) {
        const data = JSON.parse(localStorage.getItem(key));
        recordings.push({
          sessionId: data.sessionId,
          size: data.size,
          timestamp: data.timestamp,
          formatted: formatSize(data.size)
        });
      }
    }
    return recordings;
  } catch (error) {
    logger.error('List recordings failed', error);
    return [];
  }
}

/**
 * Export recording for backup
 * @param {string} sessionId - The recording session ID
 */
export async function exportRecording(sessionId) {
  try {
    const blob = await getCombinedRecording(sessionId);
    const url = URL.createObjectURL(blob);
    
    // Create download link
    const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
    const filename = 'recording_' + timestamp + '_' + sessionId.slice(0, 8) + '.webm';
    
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    logger.info('Recording exported: ' + filename);
    return filename;
  } catch (error) {
    logger.error('Export failed', error);
    throw error;
  }
}
