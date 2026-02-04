import logger from '../utils/logger.js';
import { getDB, getAllSessionMetadata } from './indexedDB.js';

const STORE_NAME = 'recordingChunks';

/**
 * Get all recordings grouped by sessionId
 * @returns {Promise<Map>} Map of sessionId -> { chunks, totalSize, label, source }
 */
export async function getAllRecordings() {
  try {
    const db = await getDB();
    const metadataMap = await getAllSessionMetadata();

    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const allEntries = request.result;
        const recordings = new Map();

        for (const entry of allEntries) {
          const sessionId = entry.sessionId;
          if (!recordings.has(sessionId)) {
            const meta = metadataMap.get(sessionId) || {};
            recordings.set(sessionId, {
              chunks: 0,
              totalSize: 0,
              firstTimestamp: null,
              lastTimestamp: null,
              label: meta.label || 'Recording',
              source: meta.source || 'unknown'
            });
          }

          const recording = recordings.get(sessionId);
          recording.chunks++;
          recording.totalSize += entry.size || 0;

          if (!recording.firstTimestamp || entry.timestamp < recording.firstTimestamp) {
            recording.firstTimestamp = entry.timestamp;
          }
          if (!recording.lastTimestamp || entry.timestamp > recording.lastTimestamp) {
            recording.lastTimestamp = entry.timestamp;
          }
        }

        logger.info('Found ' + recordings.size + ' recordings');
        resolve(recordings);
      };
    });
  } catch (error) {
    logger.error('Failed to get recordings', error);
    return new Map();
  }
}

/**
 * Get a specific recording by sessionId
 * @param {string} sessionId - Recording session ID
 * @returns {Promise<Blob>} Complete recording blob
 */
export async function getRecording(sessionId) {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readonly');
      const index = tx.objectStore(STORE_NAME).index('sessionId');
      const request = index.getAll(sessionId);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const entries = request.result;

        if (entries.length === 0) {
          reject(new Error('No chunks found for session: ' + sessionId));
          return;
        }

        // Sort by timestamp
        entries.sort((a, b) => a.timestamp - b.timestamp);

        // Concatenate all chunks
        const chunks = entries.map(e => e.chunk);
        const blob = new Blob(chunks, { type: 'video/webm' });

        logger.info('Retrieved recording ' + sessionId + ': ' + blob.size + ' bytes');
        resolve(blob);
      };
    });
  } catch (error) {
    logger.error('Failed to get recording', error);
    throw error;
  }
}

/**
 * Delete a recording by sessionId
 * @param {string} sessionId - Recording session ID
 * @returns {Promise<void>}
 */
export async function deleteRecording(sessionId) {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('sessionId');
      const request = index.getAll(sessionId);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const entries = request.result;
        let deleted = 0;

        for (const entry of entries) {
          store.delete(entry.id);
          deleted++;
        }

        tx.oncomplete = () => {
          logger.info('Deleted recording ' + sessionId + ' (' + deleted + ' chunks)');
          resolve();
        };
      };
    });
  } catch (error) {
    logger.error('Failed to delete recording', error);
    throw error;
  }
}

/**
 * Clear all recordings from IndexedDB
 * @returns {Promise<void>}
 */
export async function clearAllRecordings() {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const request = store.clear();

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        logger.info('Cleared all recordings');
        resolve();
      };
    });
  } catch (error) {
    logger.error('Failed to clear recordings', error);
    throw error;
  }
}

/**
 * Export recording as downloadable file
 * @param {string} sessionId - Recording session ID
 * @returns {Promise<string>} Filename of downloaded file
 */
export async function downloadRecording(sessionId) {
  try {
    const blob = await getRecording(sessionId);

    // Create download link
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'recording-' + sessionId.slice(0, 8) + '-' + Date.now() + '.webm';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    logger.info('Downloaded recording: ' + link.download);
    return link.download;
  } catch (error) {
    logger.error('Failed to download recording', error);
    throw error;
  }
}

/**
 * Play recording in a video element
 * @param {string} sessionId - Recording session ID
 * @param {HTMLVideoElement} videoElement - Video element to play in
 * @returns {Promise<void>}
 */
export async function playRecording(sessionId, videoElement) {
  try {
    if (!videoElement || !(videoElement instanceof HTMLVideoElement)) {
      throw new Error('Invalid video element');
    }

    const blob = await getRecording(sessionId);
    const url = URL.createObjectURL(blob);
    videoElement.src = url;
    videoElement.play();

    logger.info('Playing recording: ' + sessionId);
  } catch (error) {
    logger.error('Failed to play recording', error);
    throw error;
  }
}

/**
 * Get recording metadata
 * @param {string} sessionId - Recording session ID
 * @returns {Promise<Object>} Metadata object
 */
export async function getRecordingMetadata(sessionId) {
  try {
    const db = await getDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME], 'readonly');
      const index = tx.objectStore(STORE_NAME).index('sessionId');
      const request = index.getAll(sessionId);

      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const entries = request.result;

        if (entries.length === 0) {
          resolve({ sessionId, chunkCount: 0, totalSize: 0, duration: 0 });
          return;
        }

        let totalSize = 0;
        let firstTimestamp = null;
        let lastTimestamp = null;
        let mimeType = 'video/webm';

        for (const entry of entries) {
          totalSize += entry.size || 0;
          if (!firstTimestamp || entry.timestamp < firstTimestamp) {
            firstTimestamp = entry.timestamp;
          }
          if (!lastTimestamp || entry.timestamp > lastTimestamp) {
            lastTimestamp = entry.timestamp;
          }
        }

        resolve({
          sessionId,
          chunkCount: entries.length,
          totalSize,
          duration: lastTimestamp && firstTimestamp ? Math.round((lastTimestamp - firstTimestamp) / 1000) : 0,
          mimeType,
          startTime: firstTimestamp,
          endTime: lastTimestamp
        });
      };
    });
  } catch (error) {
    logger.error('Failed to get metadata', error);
    throw error;
  }
}
