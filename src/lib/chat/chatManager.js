import logger from '../utils/logger.js';
import { MESSAGE_TYPES } from '../webrtc/messaging.js';
import { storeMessage, getMessages, storeFile, getFile } from '../storage/chatStorage.js';

const FILE_CHUNK_SIZE = 16 * 1024; // 16KB chunks

/**
 * Chat manager handles sending/receiving chat messages and files
 * Uses star topology: guest → host → broadcast to other guests
 */
class ChatManager {
  constructor() {
    this.sessionId = null;
    this.peerId = null;
    this.userName = null;
    this.isHost = false;
    this.peerConnection = null;
    this.hostPeerId = null;
    this.peerNames = new Map();
    this.messages = [];
    this.pendingFiles = new Map(); // fileId -> { chunks: [], metadata: {} }
    this.onMessageCallback = null;
    this.onFileProgressCallback = null;
  }

  /**
   * Initialize the chat manager
   * @param {Object} options - { sessionId, peerId, userName, isHost, peerConnection, hostPeerId, peerNames }
   */
  initialize(options) {
    // Use host's peer ID as shared session ID so all participants share the same chat history
    // For host: use their own peerId
    // For guest: use the hostPeerId
    this.sessionId = options.isHost ? options.peerId : options.hostPeerId;
    this.peerId = options.peerId;
    this.userName = options.userName;
    this.isHost = options.isHost;
    this.peerConnection = options.peerConnection;
    this.hostPeerId = options.hostPeerId;
    this.peerNames = options.peerNames || new Map();
    this.messages = [];
    logger.info('Chat manager initialized for session: ' + this.sessionId);
  }

  /**
   * Set callback for incoming messages
   * @param {Function} callback - Called with (message) when message received
   */
  onMessage(callback) {
    this.onMessageCallback = callback;
  }

  /**
   * Set callback for file transfer progress
   * @param {Function} callback - Called with (fileId, progress, total) during transfer
   */
  onFileProgress(callback) {
    this.onFileProgressCallback = callback;
  }

  /**
   * Load chat history from IndexedDB
   * @returns {Promise<Array>} Array of messages
   */
  async loadHistory() {
    if (!this.sessionId) return [];
    try {
      this.messages = await getMessages(this.sessionId);
      logger.info('Loaded ' + this.messages.length + ' messages from history');
      return this.messages;
    } catch (error) {
      logger.error('Failed to load chat history', error);
      return [];
    }
  }

  /**
   * Send a text message
   * @param {string} text - Message text
   */
  async sendTextMessage(text) {
    if (!text.trim()) return;

    const message = {
      id: crypto.randomUUID(),
      sessionId: this.sessionId,
      sender: this.peerId,
      senderName: this.userName,
      type: 'text',
      content: text.trim(),
      timestamp: Date.now()
    };

    // Store locally
    await this._saveAndEmit(message);

    // Send to peers
    this._sendToPeers(MESSAGE_TYPES.CHAT_TEXT, {
      payload: message
    });

    logger.info('Sent text message: ' + text.substring(0, 50) + '...');
  }

  /**
   * Send a file
   * @param {File} file - File to send
   * @throws {Error} If file is too large or type not allowed
   */
  async sendFile(file) {
    // Validate file size (max 100MB)
    const MAX_FILE_SIZE = 100 * 1024 * 1024;
    if (file.size > MAX_FILE_SIZE) {
      throw new Error('File too large. Maximum size is 100MB.');
    }

    // Validate file type
    const ALLOWED_TYPE_PREFIXES = ['image/', 'video/', 'audio/', 'text/'];
    const ALLOWED_EXTENSIONS = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.zip', '.json'];
    const fileExt = '.' + file.name.split('.').pop().toLowerCase();
    const typeAllowed = ALLOWED_TYPE_PREFIXES.some(prefix => file.type.startsWith(prefix)) ||
                        ALLOWED_EXTENSIONS.includes(fileExt);

    if (!typeAllowed) {
      throw new Error('File type not allowed. Supported: images, videos, audio, documents, and archives.');
    }

    const fileId = crypto.randomUUID();
    const messageId = crypto.randomUUID();

    // Create message with file metadata
    const message = {
      id: messageId,
      sessionId: this.sessionId,
      sender: this.peerId,
      senderName: this.userName,
      type: 'file',
      content: file.name,
      timestamp: Date.now(),
      fileId: fileId,
      fileName: file.name,
      fileSize: file.size,
      fileType: file.type
    };

    // Store the message first (without blob)
    await this._saveAndEmit(message);

    // Send file start metadata
    this._sendToPeers(MESSAGE_TYPES.CHAT_FILE_START, {
      payload: {
        id: fileId,
        messageId: messageId,
        sender: this.peerId,
        senderName: this.userName,
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type,
        timestamp: message.timestamp
      }
    });

    // Read and send file in chunks
    const reader = new FileReader();
    const totalChunks = Math.ceil(file.size / FILE_CHUNK_SIZE);
    let chunkIndex = 0;

    const readNextChunk = (offset) => {
      const slice = file.slice(offset, offset + FILE_CHUNK_SIZE);
      reader.readAsArrayBuffer(slice);
    };

    reader.onload = async (e) => {
      const chunk = e.target.result;
      const base64Chunk = this._arrayBufferToBase64(chunk);

      this._sendToPeers(MESSAGE_TYPES.CHAT_FILE_CHUNK, {
        payload: {
          fileId: fileId,
          chunkIndex: chunkIndex,
          data: base64Chunk
        }
      });

      chunkIndex++;

      if (this.onFileProgressCallback) {
        this.onFileProgressCallback(fileId, chunkIndex, totalChunks);
      }

      if (chunkIndex < totalChunks) {
        readNextChunk(chunkIndex * FILE_CHUNK_SIZE);
      } else {
        // All chunks sent, send completion
        this._sendToPeers(MESSAGE_TYPES.CHAT_FILE_COMPLETE, {
          payload: {
            fileId: fileId,
            totalChunks: totalChunks
          }
        });

        // Store the file blob locally
        await storeFile(fileId, messageId, file, file.name, file.type);
        logger.info('File sent: ' + file.name + ' (' + totalChunks + ' chunks)');
      }
    };

    readNextChunk(0);
  }

  /**
   * Handle incoming CHAT_TEXT message
   * @param {Object} message - Message from peer
   * @param {string} senderId - Peer ID of sender
   */
  async handleTextMessage(message, senderId) {
    const { payload } = message;

    // Validate sender (prevent spoofing)
    if (payload.sender !== senderId) {
      logger.warn('Message sender mismatch, ignoring');
      return;
    }

    // If we're host, broadcast to other guests
    if (this.isHost) {
      this._broadcastExcept(senderId, MESSAGE_TYPES.CHAT_TEXT, { payload });
    }

    // Store and emit
    const msg = {
      ...payload,
      sessionId: this.sessionId
    };
    await this._saveAndEmit(msg);
    logger.info('Received text from ' + payload.senderName);
  }

  /**
   * Handle incoming CHAT_FILE_START message
   * @param {Object} message - Message from peer
   * @param {string} senderId - Peer ID of sender
   */
  async handleFileStart(message, senderId) {
    const { payload } = message;
    const isResend = payload.isResend === true;

    // Security validation for sender authorization
    if (isResend) {
      // For resends (history sync), senderId must be the host
      if (senderId !== this.hostPeerId) {
        logger.warn('File resend from non-host ' + senderId?.slice(0, 6) + ', ignoring');
        return;
      }
    } else {
      // For new files, sender must match senderId (prevent spoofing)
      if (payload.sender !== senderId) {
        logger.warn('File start sender mismatch, ignoring');
        return;
      }
    }

    // If we're host, broadcast to other guests (but not for resends, which are targeted)
    if (this.isHost && !isResend) {
      this._broadcastExcept(senderId, MESSAGE_TYPES.CHAT_FILE_START, { payload });
    }

    // Initialize pending file with timeout for abandoned transfers
    const TRANSFER_TIMEOUT = 5 * 60 * 1000; // 5 minutes
    const fileId = payload.id;

    this.pendingFiles.set(fileId, {
      metadata: payload,
      chunks: [],
      totalChunks: Math.ceil(payload.fileSize / FILE_CHUNK_SIZE),
      isResend: isResend,
      timeout: setTimeout(() => {
        logger.warn('File transfer timeout: ' + fileId);
        this.pendingFiles.delete(fileId);
      }, TRANSFER_TIMEOUT)
    });

    // For resends, message already exists from history sync - just update progress
    if (isResend) {
      const existingMsg = this.messages.find(m => m.fileId === fileId);
      if (existingMsg) {
        existingMsg.isReceiving = true;
        if (this.onMessageCallback) {
          this.onMessageCallback(existingMsg, true);
        }
      }
      logger.info('Receiving historical file: ' + payload.fileName);
      return;
    }

    // Create message entry for new files
    const msg = {
      id: payload.messageId,
      sessionId: this.sessionId,
      sender: payload.sender,
      senderName: payload.senderName,
      type: 'file',
      content: payload.fileName,
      timestamp: payload.timestamp,
      fileId: payload.id,
      fileName: payload.fileName,
      fileSize: payload.fileSize,
      fileType: payload.fileType,
      isReceiving: true
    };

    await this._saveAndEmit(msg);
    logger.info('Receiving file: ' + payload.fileName + ' from ' + payload.senderName);
  }

  /**
   * Handle incoming CHAT_FILE_CHUNK message
   * @param {Object} message - Message from peer
   * @param {string} senderId - Peer ID of sender
   */
  handleFileChunk(message, senderId) {
    const { payload } = message;
    const pending = this.pendingFiles.get(payload.fileId);

    if (!pending) {
      logger.warn('Received chunk for unknown file: ' + payload.fileId);
      return;
    }

    // If we're host, broadcast to other guests (but not for resends, which are targeted)
    if (this.isHost && !pending.isResend) {
      this._broadcastExcept(senderId, MESSAGE_TYPES.CHAT_FILE_CHUNK, { payload });
    }

    // Store chunk
    pending.chunks[payload.chunkIndex] = this._base64ToArrayBuffer(payload.data);

    if (this.onFileProgressCallback) {
      const received = pending.chunks.filter(c => c).length;
      this.onFileProgressCallback(payload.fileId, received, pending.totalChunks);
    }
  }

  /**
   * Handle incoming CHAT_FILE_COMPLETE message
   * @param {Object} message - Message from peer
   * @param {string} senderId - Peer ID of sender
   */
  async handleFileComplete(message, senderId) {
    const { payload } = message;
    const pending = this.pendingFiles.get(payload.fileId);

    if (!pending) {
      logger.warn('Received complete for unknown file: ' + payload.fileId);
      return;
    }

    // Clear the timeout
    if (pending.timeout) {
      clearTimeout(pending.timeout);
    }

    // If we're host, broadcast to other guests (but not for resends, which are targeted)
    if (this.isHost && !pending.isResend) {
      this._broadcastExcept(senderId, MESSAGE_TYPES.CHAT_FILE_COMPLETE, { payload });
    }

    // Validate all chunks are present
    const missingChunks = [];
    for (let i = 0; i < pending.totalChunks; i++) {
      if (!pending.chunks[i]) {
        missingChunks.push(i);
      }
    }

    if (missingChunks.length > 0) {
      logger.error('File incomplete, missing ' + missingChunks.length + ' chunks: ' + pending.metadata.fileName);
      this.pendingFiles.delete(payload.fileId);

      // Update message to show error
      const msg = this.messages.find(m => m.fileId === payload.fileId);
      if (msg) {
        msg.isReceiving = false;
        msg.isError = true;
        await storeMessage(msg);
        if (this.onMessageCallback) {
          this.onMessageCallback(msg, true);
        }
      }
      return;
    }

    // Assemble file blob
    const blob = new Blob(pending.chunks, { type: pending.metadata.fileType });
    await storeFile(
      payload.fileId,
      pending.metadata.messageId,
      blob,
      pending.metadata.fileName,
      pending.metadata.fileType
    );

    // Update message to mark as complete
    const msg = this.messages.find(m => m.fileId === payload.fileId);
    if (msg) {
      msg.isReceiving = false;
      await storeMessage(msg);
      if (this.onMessageCallback) {
        this.onMessageCallback(msg, true); // true = update existing
      }
    }

    this.pendingFiles.delete(payload.fileId);
    logger.info('File received: ' + pending.metadata.fileName);
  }

  /**
   * Get a file blob by ID
   * @param {string} fileId - File ID
   * @returns {Promise<Blob|null>} File blob or null
   */
  async getFileBlob(fileId) {
    const file = await getFile(fileId);
    return file ? file.blob : null;
  }

  /**
   * Get all messages in current session
   * @returns {Array} Messages array
   */
  getMessages() {
    return this.messages;
  }

  /**
   * Send chat history to a newly joined guest (host only)
   * @param {string} guestId - Peer ID of the new guest
   */
  async sendHistoryToGuest(guestId) {
    if (!this.isHost) {
      logger.warn('Only host can send chat history');
      return;
    }

    if (this.messages.length === 0) {
      logger.info('No chat history to send to ' + guestId.slice(0, 6));
      return;
    }

    // Collect file messages that need to be re-sent
    const fileMessages = this.messages.filter(msg => msg.type === 'file' && msg.fileId);

    // Send history with files marked as "pending" (will be sent after)
    const historyMessages = this.messages.map(msg => {
      if (msg.type === 'file') {
        return {
          ...msg,
          isReceiving: true  // Mark as receiving since we'll send the file data next
        };
      }
      return msg;
    });

    this.peerConnection.sendMessage(guestId, MESSAGE_TYPES.CHAT_HISTORY_SYNC, {
      payload: {
        messages: historyMessages,
        sessionId: this.sessionId
      }
    });

    logger.info('Sent ' + historyMessages.length + ' messages to ' + guestId.slice(0, 6));

    // Now send the actual file data for each file message
    if (fileMessages.length > 0) {
      logger.info('Sending ' + fileMessages.length + ' files to ' + guestId.slice(0, 6));

      // Delay before starting file transfers to allow history sync to complete
      await new Promise(resolve => setTimeout(resolve, 500));

      for (let i = 0; i < fileMessages.length; i++) {
        await this._sendFileToGuest(guestId, fileMessages[i]);

        // Delay between files to avoid overwhelming the connection
        if (i < fileMessages.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
    }
  }

  /**
   * Send a file to a specific guest (for history sync)
   * Security: Only host can resend files, and only from current session
   * @param {string} guestId - Peer ID of the guest
   * @param {Object} fileMsg - File message with fileId, fileName, fileSize, fileType
   */
  async _sendFileToGuest(guestId, fileMsg) {
    // Security: Verify host authorization
    if (!this.isHost) {
      logger.error('Attempted file resend by non-host');
      return;
    }

    // Security: Verify file belongs to this session
    if (fileMsg.sessionId && fileMsg.sessionId !== this.sessionId) {
      logger.error('Attempted to resend file from different session');
      return;
    }

    try {
      const fileData = await getFile(fileMsg.fileId);
      if (!fileData || !fileData.blob) {
        logger.warn('File not found for re-send: ' + fileMsg.fileId);
        return;
      }

      const blob = fileData.blob;

      // Send file start metadata to the specific guest
      this.peerConnection.sendMessage(guestId, MESSAGE_TYPES.CHAT_FILE_START, {
        payload: {
          id: fileMsg.fileId,
          messageId: fileMsg.id,
          sender: fileMsg.sender,
          senderName: fileMsg.senderName,
          fileName: fileMsg.fileName,
          fileSize: fileMsg.fileSize,
          fileType: fileMsg.fileType,
          timestamp: fileMsg.timestamp,
          isResend: true  // Flag to indicate this is a history resend
        }
      });

      // Read and send file in chunks
      const totalChunks = Math.ceil(blob.size / FILE_CHUNK_SIZE);

      for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
        const start = chunkIndex * FILE_CHUNK_SIZE;
        const end = Math.min(start + FILE_CHUNK_SIZE, blob.size);
        const chunkBlob = blob.slice(start, end);

        // Convert chunk to base64
        const arrayBuffer = await chunkBlob.arrayBuffer();
        const base64Chunk = this._arrayBufferToBase64(arrayBuffer);

        this.peerConnection.sendMessage(guestId, MESSAGE_TYPES.CHAT_FILE_CHUNK, {
          payload: {
            fileId: fileMsg.fileId,
            chunkIndex: chunkIndex,
            data: base64Chunk
          }
        });

        // Delay between chunks to avoid overwhelming the connection
        if (chunkIndex < totalChunks - 1) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      }

      // Send completion
      this.peerConnection.sendMessage(guestId, MESSAGE_TYPES.CHAT_FILE_COMPLETE, {
        payload: {
          fileId: fileMsg.fileId,
          totalChunks: totalChunks
        }
      });

      logger.info('Re-sent file to guest: ' + fileMsg.fileName);
    } catch (error) {
      logger.error('Failed to re-send file: ' + fileMsg.fileName, error);

      // Notify guest of failure so they can update UI
      this.peerConnection.sendMessage(guestId, MESSAGE_TYPES.CHAT_FILE_ERROR, {
        payload: {
          fileId: fileMsg.fileId,
          fileName: fileMsg.fileName,
          error: 'Transfer failed'
        }
      });
    }
  }

  /**
   * Handle incoming CHAT_FILE_ERROR message
   * @param {Object} message - Message from peer
   * @param {string} senderId - Peer ID of sender
   */
  handleFileError(message, senderId) {
    const { payload } = message;

    // Clean up pending file if exists
    const pending = this.pendingFiles.get(payload.fileId);
    if (pending) {
      if (pending.timeout) {
        clearTimeout(pending.timeout);
      }
      this.pendingFiles.delete(payload.fileId);
    }

    // Update message to show error state
    const msg = this.messages.find(m => m.fileId === payload.fileId);
    if (msg) {
      msg.isReceiving = false;
      msg.isError = true;
      msg.errorMessage = payload.error || 'Transfer failed';
      storeMessage(msg);
      if (this.onMessageCallback) {
        this.onMessageCallback(msg, true);
      }
    }

    logger.warn('File transfer error: ' + payload.fileName + ' - ' + payload.error);
  }

  /**
   * Handle incoming CHAT_HISTORY_SYNC message (guest only)
   * @param {Object} message - Message from host
   * @param {string} senderId - Peer ID of sender (should be host)
   */
  async handleHistorySync(message, senderId) {
    // Only accept history from host
    if (senderId !== this.hostPeerId) {
      logger.warn('Received history sync from non-host, ignoring');
      return;
    }

    const { messages: historyMessages } = message.payload;

    if (!historyMessages || historyMessages.length === 0) {
      logger.info('Received empty chat history');
      return;
    }

    logger.info('Received ' + historyMessages.length + ' historical messages');

    // Add historical messages, avoiding duplicates
    const existingIds = new Set(this.messages.map(m => m.id));

    for (const msg of historyMessages) {
      if (!existingIds.has(msg.id)) {
        // Update session ID to match ours and store
        const localMsg = {
          ...msg,
          sessionId: this.sessionId
        };
        this.messages.push(localMsg);
        await storeMessage(localMsg);

        // Emit to UI
        if (this.onMessageCallback) {
          this.onMessageCallback(localMsg, false);
        }
      }
    }

    // Sort messages by timestamp after adding history
    this.messages.sort((a, b) => a.timestamp - b.timestamp);
  }

  /**
   * Update peer names map (when peers connect)
   * @param {Map} names - Map of peerId -> name
   */
  updatePeerNames(names) {
    this.peerNames = names;
  }

  /**
   * Clean up pending file transfers (call on disconnect)
   */
  cleanup() {
    // Clear all pending file transfer timeouts
    this.pendingFiles.forEach(pending => {
      if (pending.timeout) {
        clearTimeout(pending.timeout);
      }
    });
    this.pendingFiles.clear();
    logger.info('Chat manager cleanup completed');
  }

  // Private methods

  async _saveAndEmit(message) {
    this.messages.push(message);
    await storeMessage(message);
    if (this.onMessageCallback) {
      this.onMessageCallback(message, false);
    }
  }

  _sendToPeers(type, message) {
    if (this.isHost) {
      // Host broadcasts to all guests
      this.peerConnection.broadcastMessage(type, message);
    } else {
      // Guest sends to host only (host will relay)
      this.peerConnection.sendMessage(this.hostPeerId, type, message);
    }
  }

  _broadcastExcept(excludePeerId, type, message) {
    this.peerConnection.connections.forEach((conn, peerId) => {
      if (peerId !== excludePeerId && conn.open) {
        conn.send({ type, ...message });
      }
    });
  }

  _arrayBufferToBase64(buffer) {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  _base64ToArrayBuffer(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }
}

export const chatManager = new ChatManager();
