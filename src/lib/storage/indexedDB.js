import logger from '../utils/logger.js';

let db = null;
const DB_NAME = 'VideoChatRecordings';
const DB_VERSION = 3;  // Increment for chat schema
const STORE_NAME = 'recordingChunks';
const METADATA_STORE = 'recordingMetadata';
const CHAT_MESSAGES_STORE = 'chatMessages';
const CHAT_FILES_STORE = 'chatFiles';

export async function initializeDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = (event) => {
      logger.error('IndexedDB open error', request.error);
      reject(new Error('Database error: ' + (request.error?.message || 'Unknown error')));
    };
    request.onsuccess = () => {
      db = request.result;
      logger.info('IndexedDB opened successfully, version ' + db.version);
      resolve(db);
    };
    request.onblocked = () => {
      logger.warn('IndexedDB upgrade blocked - close other tabs using this app');
      reject(new Error('Database upgrade blocked. Please close other tabs using this app and refresh.'));
    };
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        const store = database.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        store.createIndex('sessionId', 'sessionId');
        store.createIndex('timestamp', 'timestamp');
        logger.info('IndexedDB chunks store created');
      }
      if (!database.objectStoreNames.contains(METADATA_STORE)) {
        const metaStore = database.createObjectStore(METADATA_STORE, { keyPath: 'sessionId' });
        metaStore.createIndex('source', 'source');
        metaStore.createIndex('startTime', 'startTime');
        logger.info('IndexedDB metadata store created');
      }
      // Chat stores
      if (!database.objectStoreNames.contains(CHAT_MESSAGES_STORE)) {
        const chatStore = database.createObjectStore(CHAT_MESSAGES_STORE, { keyPath: 'id' });
        chatStore.createIndex('sessionId', 'sessionId');
        chatStore.createIndex('timestamp', 'timestamp');
        logger.info('IndexedDB chat messages store created');
      }
      if (!database.objectStoreNames.contains(CHAT_FILES_STORE)) {
        const filesStore = database.createObjectStore(CHAT_FILES_STORE, { keyPath: 'id' });
        filesStore.createIndex('messageId', 'messageId');
        logger.info('IndexedDB chat files store created');
      }
    };
  });
}

export async function getDB() {
  if (!db) await initializeDB();
  return db;
}

export async function storeChunk(sessionId, chunk, timestamp) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME], 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.add({ sessionId, chunk, timestamp, size: chunk.size });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export async function getChunks(sessionId) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME], 'readonly');
    const index = tx.objectStore(STORE_NAME).index('sessionId');
    const request = index.getAll(sessionId);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const entries = request.result.sort((a, b) => a.timestamp - b.timestamp);
      resolve(entries.map(e => e.chunk));
    };
  });
}

export async function getSessionSize(sessionId) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME], 'readonly');
    const index = tx.objectStore(STORE_NAME).index('sessionId');
    const request = index.getAll(sessionId);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const total = request.result.reduce((sum, e) => sum + e.size, 0);
      resolve(total);
    };
  });
}

export async function deleteSession(sessionId) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([STORE_NAME, METADATA_STORE], 'readwrite');
    const index = tx.objectStore(STORE_NAME).index('sessionId');
    const request = index.getAll(sessionId);
    request.onsuccess = () => {
      request.result.forEach(entry => {
        tx.objectStore(STORE_NAME).delete(entry.id);
      });
      // Also delete metadata
      tx.objectStore(METADATA_STORE).delete(sessionId);
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

/**
 * Store metadata about a recording session
 * @param {string} sessionId - Recording session ID
 * @param {Object} metadata - { source: 'local'|'remote', label: string, startTime: number }
 */
export async function storeSessionMetadata(sessionId, metadata) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([METADATA_STORE], 'readwrite');
    const store = tx.objectStore(METADATA_STORE);
    const data = {
      sessionId,
      source: metadata.source || 'local',
      label: metadata.label || 'Recording',
      startTime: metadata.startTime || Date.now(),
      ...metadata
    };
    const request = store.put(data);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve();
  });
}

/**
 * Get metadata for a recording session
 * @param {string} sessionId - Recording session ID
 * @returns {Promise<Object|null>} Metadata or null
 */
export async function getSessionMetadata(sessionId) {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([METADATA_STORE], 'readonly');
    const store = tx.objectStore(METADATA_STORE);
    const request = store.get(sessionId);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result || null);
  });
}

/**
 * Get all session metadata
 * @returns {Promise<Map>} Map of sessionId -> metadata
 */
export async function getAllSessionMetadata() {
  const database = await getDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction([METADATA_STORE], 'readonly');
    const store = tx.objectStore(METADATA_STORE);
    const request = store.getAll();
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const map = new Map();
      for (const item of request.result) {
        map.set(item.sessionId, item);
      }
      resolve(map);
    };
  });
}
