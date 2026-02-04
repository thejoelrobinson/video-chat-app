import logger from '../utils/logger.js';
import { fragmentBlob, calculateTotalFragments, FRAGMENT_SIZE } from './chunker.js';
import { MESSAGE_TYPES } from '../webrtc/messaging.js';

const MAX_BUFFERED_AMOUNT = 8 * 1024 * 1024; // 8MB threshold for flow control
const RETRY_DELAY = 5000; // 5 seconds before retry

/**
 * Manages queuing and streaming of recording chunks to the host
 * Implements flow control and retry logic
 */
class ChunkSendQueue {
  constructor(peerConnection) {
    this.peerConnection = peerConnection;
    this.queue = [];
    this.sending = false;
    this.failedChunks = [];
    this.totalChunksQueued = 0;
    this.totalChunksSent = 0;
    this.totalBytesSent = 0;
    this.onProgressCallback = null;
  }

  /**
   * Set callback for progress updates
   * @param {Function} callback - (sent, queued, bytesSent) => void
   */
  onProgress(callback) {
    this.onProgressCallback = callback;
  }

  /**
   * Enqueue a chunk for sending to the host
   * @param {Object} chunkData - { chunkIndex, blob, sessionId }
   */
  enqueue(chunkData) {
    this.queue.push(chunkData);
    this.totalChunksQueued++;
    const sizeMB = (chunkData.blob.size / (1024 * 1024)).toFixed(2);
    logger.info('Chunk queued for upload: index ' + chunkData.chunkIndex + ', size ' + sizeMB + ' MB (' + this.totalChunksSent + '/' + this.totalChunksQueued + ' sent)');
    this.processSendQueue();
  }

  /**
   * Process the send queue asynchronously (non-blocking)
   */
  async processSendQueue() {
    if (this.sending || this.queue.length === 0) return;
    this.sending = true;

    while (this.queue.length > 0) {
      const chunkData = this.queue[0];
      try {
        await this.sendChunkToHost(chunkData);
        this.queue.shift(); // Remove from queue on success
        this.totalChunksSent++;
        this.totalBytesSent += chunkData.blob.size;

        // Report progress
        if (this.onProgressCallback) {
          this.onProgressCallback(this.totalChunksSent, this.totalChunksQueued, this.totalBytesSent);
        }

        logger.info('Chunk sent: ' + this.totalChunksSent + '/' + this.totalChunksQueued + ' (' + (this.totalBytesSent / (1024 * 1024)).toFixed(2) + ' MB total)');
      } catch (error) {
        logger.warn('Chunk send failed: ' + error.message + ', will retry');
        // Keep chunk in queue and retry after delay
        await new Promise(resolve => setTimeout(resolve, RETRY_DELAY));
      }
    }

    this.sending = false;
  }

  /**
   * Send a single chunk to the host, fragmenting it and applying flow control
   * @param {Object} chunkData - { chunkIndex, blob, sessionId }
   */
  async sendChunkToHost(chunkData) {
    if (!this.peerConnection.isHost) {
      // Only guests send chunks
      const hostPeerId = Array.from(this.peerConnection.connections.keys())[0];
      if (!hostPeerId) {
        throw new Error('No host connection available');
      }

      const blob = chunkData.blob;
      const totalFragments = calculateTotalFragments(blob.size, FRAGMENT_SIZE);

      // Send metadata first
      this.peerConnection.sendMessage(hostPeerId, MESSAGE_TYPES.CHUNK_METADATA, {
        guestId: this.peerConnection.peerId,
        chunkIndex: chunkData.chunkIndex,
        totalSize: blob.size,
        totalFragments: totalFragments,
        sessionId: chunkData.sessionId,  // Use consistent session ID
        mimeType: blob.type
      });

      logger.info('Chunk metadata sent for chunk ' + chunkData.chunkIndex);

      // Send fragments with flow control
      let fragmentIndex = 0;
      for await (const fragment of fragmentBlob(blob, FRAGMENT_SIZE)) {
        const isLastFragment = fragmentIndex === totalFragments - 1;

        await this.sendFragmentWithFlowControl(
          hostPeerId,
          chunkData.chunkIndex,
          fragmentIndex,
          totalFragments,
          fragment,
          isLastFragment
        );

        fragmentIndex++;
      }

      logger.info('All ' + totalFragments + ' fragments sent for chunk ' + chunkData.chunkIndex);
    }
  }

  /**
   * Send a single fragment with flow control (waits if buffer is full)
   * @param {string} hostPeerId - Peer ID of the host
   * @param {number} chunkIndex - Index of the chunk being sent
   * @param {number} fragmentIndex - Index of this fragment
   * @param {number} totalFragments - Total fragments in this chunk
   * @param {ArrayBuffer} fragment - The fragment data
   * @param {boolean} isLastFragment - Whether this is the last fragment
   */
  async sendFragmentWithFlowControl(hostPeerId, chunkIndex, fragmentIndex, totalFragments, fragment, isLastFragment) {
    const conn = this.peerConnection.getConnection(hostPeerId);

    if (!conn || !conn.open) {
      throw new Error('Connection to host is not open');
    }

    // Wait if buffer is too full (flow control)
    while (conn.bufferedAmount > MAX_BUFFERED_AMOUNT) {
      logger.warn('Buffer full (' + conn.bufferedAmount + ' bytes), waiting before sending fragment');
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    // Send the fragment
    const message = {
      type: MESSAGE_TYPES.CHUNK_FRAGMENT,
      guestId: this.peerConnection.peerId,
      chunkIndex: chunkIndex,
      fragmentIndex: fragmentIndex,
      totalFragments: totalFragments,
      data: fragment, // ArrayBuffer
      isLastFragment: isLastFragment
    };

    conn.send(message);

    if (fragmentIndex % 100 === 0 || isLastFragment) {
      logger.info('Fragment ' + (fragmentIndex + 1) + '/' + totalFragments + ' sent for chunk ' + chunkIndex);
    }
  }

  /**
   * Retry any failed chunks in the queue
   */
  async retryFailedChunks() {
    if (this.failedChunks.length > 0) {
      logger.info('Retrying ' + this.failedChunks.length + ' failed chunks');
      this.queue.unshift(...this.failedChunks);
      this.failedChunks = [];
      await this.processSendQueue();
    }
  }

  /**
   * Get queue status
   */
  getStatus() {
    return {
      queueLength: this.queue.length,
      failedChunks: this.failedChunks.length,
      isSending: this.sending
    };
  }

  /**
   * Wait for all queued chunks to be sent
   * @param {number} timeout - Maximum time to wait in ms (0 = no timeout, wait forever)
   * @returns {Promise<boolean>} True if all chunks sent, false if timed out
   */
  async waitForQueueEmpty(timeout = 0) {
    const startTime = Date.now();
    logger.info('Waiting for ' + this.queue.length + ' chunks to be sent...');

    while (this.queue.length > 0 || this.sending) {
      if (timeout > 0 && Date.now() - startTime > timeout) {
        logger.warn('Timeout waiting for chunks to send. ' + this.queue.length + ' chunks remaining.');
        return false;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    logger.info('All ' + this.totalChunksSent + ' chunks sent successfully (' + (this.totalBytesSent / (1024 * 1024)).toFixed(2) + ' MB)');
    return true;
  }
}

export function createChunkSender(peerConnection) {
  return new ChunkSendQueue(peerConnection);
}
