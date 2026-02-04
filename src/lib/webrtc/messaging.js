import logger from '../utils/logger.js';

// Message types for data channel communication
const MESSAGE_TYPES = {
  START_RECORDING: 'start-recording',
  STOP_RECORDING: 'stop-recording',
  CHUNK_METADATA: 'chunk-metadata',
  CHUNK_FRAGMENT: 'chunk-fragment',
  UPLOAD_PROGRESS: 'upload-progress',
  UPLOAD_COMPLETE: 'upload-complete',
  // Host control commands
  HOST_CONTROL_CAMERA: 'host-control-camera',
  HOST_CONTROL_AUDIO: 'host-control-audio',
  HOST_CONTROL_QUALITY: 'host-control-quality',
  HOST_CONTROL_DEVICE: 'host-control-device',
  HOST_KICK: 'host-kick',
  // Device info exchange
  DEVICE_LIST: 'device-list',
  // Peer info exchange
  PEER_INFO: 'peer-info',
  // Guest status updates
  GUEST_STATUS_UPDATE: 'guest-status-update',
  // Chat messages
  CHAT_TEXT: 'chat-text',
  CHAT_FILE_START: 'chat-file-start',
  CHAT_FILE_CHUNK: 'chat-file-chunk',
  CHAT_FILE_COMPLETE: 'chat-file-complete',
  CHAT_FILE_ERROR: 'chat-file-error',
  CHAT_HISTORY_SYNC: 'chat-history-sync'
};

/**
 * Setup message handlers on a data connection
 * @param {DataConnection} conn - PeerJS data connection
 * @param {Object} handlers - Map of message type to handler function
 */
// Set to true for verbose message logging (disable in production)
const DEBUG_MESSAGING = false;

function setupMessageHandlers(conn, handlers) {
  conn.on('data', (data) => {
    try {
      const message = data;
      const type = message.type;

      // Debug: log all incoming messages (except high-frequency chunk fragments)
      if (DEBUG_MESSAGING && type && type !== 'chunk-fragment') {
        logger.info('Message received: ' + type + ' from ' + conn.peer?.slice(0, 8));
      }

      if (type && handlers[type]) {
        handlers[type](message, conn.peer);
      } else {
        logger.warn('Unknown message type: ' + type);
      }
    } catch (error) {
      logger.error('Message handler error', error);
    }
  });
}

/**
 * Send a structured message on a data connection
 * @param {DataConnection} conn - PeerJS data connection
 * @param {string} type - Message type
 * @param {Object} payload - Message payload
 */
function sendMessage(conn, type, payload = {}) {
  try {
    if (conn.open) {
      const message = { type, ...payload };
      conn.send(message);
      logger.info('Message sent: ' + type);
    } else {
      logger.warn('Cannot send message, connection not open: ' + type);
    }
  } catch (error) {
    logger.error('Failed to send message', error);
  }
}

/**
 * Broadcast a message to all connected peers (host only)
 * @param {Map} connections - Map of peerId -> DataConnection
 * @param {string} type - Message type
 * @param {Object} payload - Message payload
 */
function broadcastMessage(connections, type, payload = {}) {
  let sent = 0;
  connections.forEach((conn) => {
    try {
      if (conn.open) {
        const message = { type, ...payload };
        conn.send(message);
        sent++;
      }
    } catch (error) {
      logger.error('Broadcast send failed for ' + conn.peer, error);
    }
  });
  logger.info('Broadcast message sent to ' + sent + ' peers: ' + type);
}

export {
  MESSAGE_TYPES,
  setupMessageHandlers,
  sendMessage,
  broadcastMessage
};
