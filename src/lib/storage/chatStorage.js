import logger from '../utils/logger.js';
import { getDB } from './indexedDB.js';

const CHAT_MESSAGES_STORE = 'chatMessages';
const CHAT_FILES_STORE = 'chatFiles';

/**
 * Store a chat message in IndexedDB
 * @param {Object} message - { id, sessionId, sender, senderName, type, content, timestamp, fileId? }
 */
export async function storeMessage(message) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([CHAT_MESSAGES_STORE], 'readwrite');
    const store = tx.objectStore(CHAT_MESSAGES_STORE);
    const request = store.put(message);
    request.onerror = () => reject(new Error('Failed to store chat message: ' + (request.error?.message || 'Unknown error')));
    request.onsuccess = () => resolve(request.result);
  });
}

/**
 * Get all messages for a session
 * @param {string} sessionId - The session/call ID
 * @returns {Promise<Array>} Messages sorted by timestamp
 */
export async function getMessages(sessionId) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([CHAT_MESSAGES_STORE], 'readonly');
    const index = tx.objectStore(CHAT_MESSAGES_STORE).index('sessionId');
    const request = index.getAll(sessionId);
    request.onerror = () => reject(new Error('Failed to get chat messages: ' + (request.error?.message || 'Unknown error')));
    request.onsuccess = () => {
      const messages = request.result.sort((a, b) => a.timestamp - b.timestamp);
      resolve(messages);
    };
  });
}

/**
 * Store a file blob for a chat message
 * @param {string} id - File ID
 * @param {string} messageId - Associated message ID
 * @param {Blob} blob - File data
 * @param {string} fileName - Original file name
 * @param {string} fileType - MIME type
 */
export async function storeFile(id, messageId, blob, fileName, fileType) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([CHAT_FILES_STORE], 'readwrite');
    const store = tx.objectStore(CHAT_FILES_STORE);
    const request = store.put({ id, messageId, blob, fileName, fileType });
    request.onerror = () => reject(new Error('Failed to store chat file: ' + (request.error?.message || 'Unknown error')));
    request.onsuccess = () => resolve(request.result);
  });
}

/**
 * Get a file by ID
 * @param {string} id - File ID
 * @returns {Promise<Object|null>} File data or null
 */
export async function getFile(id) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([CHAT_FILES_STORE], 'readonly');
    const store = tx.objectStore(CHAT_FILES_STORE);
    const request = store.get(id);
    request.onerror = () => reject(new Error('Failed to get chat file: ' + (request.error?.message || 'Unknown error')));
    request.onsuccess = () => resolve(request.result || null);
  });
}

/**
 * Delete all messages and files for a session
 * @param {string} sessionId - The session/call ID
 */
export async function clearSession(sessionId) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([CHAT_MESSAGES_STORE, CHAT_FILES_STORE], 'readwrite');
    const msgIndex = tx.objectStore(CHAT_MESSAGES_STORE).index('sessionId');
    const msgRequest = msgIndex.getAll(sessionId);

    msgRequest.onsuccess = () => {
      const messages = msgRequest.result;
      const msgStore = tx.objectStore(CHAT_MESSAGES_STORE);
      const fileStore = tx.objectStore(CHAT_FILES_STORE);

      for (const msg of messages) {
        msgStore.delete(msg.id);
        if (msg.fileId) {
          fileStore.delete(msg.fileId);
        }
      }
      resolve();
    };
    msgRequest.onerror = () => reject(new Error('Failed to clear chat session: ' + (msgRequest.error?.message || 'Unknown error')));
  });
}

/**
 * Get all sessions that have chat messages
 * @returns {Promise<Array<string>>} List of session IDs
 */
export async function getChatSessions() {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([CHAT_MESSAGES_STORE], 'readonly');
    const store = tx.objectStore(CHAT_MESSAGES_STORE);
    const request = store.getAll();
    request.onerror = () => reject(new Error('Failed to get chat sessions: ' + (request.error?.message || 'Unknown error')));
    request.onsuccess = () => {
      const sessionIds = [...new Set(request.result.map(m => m.sessionId))];
      resolve(sessionIds);
    };
  });
}
