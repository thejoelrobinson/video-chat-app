import logger from '../utils/logger.js';
import { reassembleFragments } from './chunker.js';
import { addChunk } from '../storage/recordingCache.js';
import { storeSessionMetadata, getSessionMetadata } from '../storage/indexedDB.js';

/**
 * Manages reassembly of streamed recording chunks on the host
 * Collects fragments per guest and reassembles them into complete chunks
 */
class ChunkReassembler {
  constructor() {
    // Structure: Map<guestId, Map<chunkIndex, { metadata, fragments[], receivedCount }>>
    this.reassemblyBuffers = new Map();
    // Track received chunks per guest: Map<guestId, { chunksReceived, bytesReceived, isComplete }>
    this.guestProgress = new Map();
    this.onProgressCallback = null;
    this.onCompleteCallback = null;
  }

  /**
   * Set callback for progress updates
   * @param {Function} callback - (guestId, chunksReceived, bytesReceived) => void
   */
  onProgress(callback) {
    this.onProgressCallback = callback;
  }

  /**
   * Set callback for when a guest's upload is complete
   * @param {Function} callback - (guestId) => void
   */
  onGuestComplete(callback) {
    this.onCompleteCallback = callback;
  }

  /**
   * Mark a guest's upload as complete
   */
  markGuestComplete(guestId) {
    const progress = this.guestProgress.get(guestId);
    if (progress) {
      progress.isComplete = true;
      if (this.onCompleteCallback) {
        this.onCompleteCallback(guestId);
      }
    }
  }

  /**
   * Check if all guests have completed their uploads
   */
  allGuestsComplete() {
    for (const [guestId, progress] of this.guestProgress) {
      if (!progress.isComplete) return false;
    }
    return this.guestProgress.size > 0;
  }

  /**
   * Get progress for all guests
   */
  getAllProgress() {
    const result = {};
    this.guestProgress.forEach((progress, guestId) => {
      result[guestId] = { ...progress };
    });
    return result;
  }

  /**
   * Handle incoming chunk metadata
   * @param {Object} message - Chunk metadata message
   * @param {string} senderId - Actual sender peer ID
   */
  async onChunkMetadata(message, senderId) {
    const { guestId, chunkIndex, totalSize, totalFragments, sessionId, mimeType } = message;

    // Verify sender is claiming their own chunks (prevent spoofing)
    if (!senderId || senderId !== guestId) {
      logger.warn('Guest ' + (senderId?.slice(0, 6) || 'unknown') +
                  ' attempted to spoof chunk metadata for ' + (guestId?.slice(0, 6) || 'unknown'));
      return;
    }

    if (!this.reassemblyBuffers.has(guestId)) {
      this.reassemblyBuffers.set(guestId, new Map());
      // Initialize progress tracking for this guest
      this.guestProgress.set(guestId, {
        chunksReceived: 0,
        bytesReceived: 0,
        isComplete: false,
        sessionId: sessionId
      });

      // Store metadata for this guest's recording (first time we see this guest)
      const existingMeta = await getSessionMetadata(sessionId);
      if (!existingMeta) {
        await storeSessionMetadata(sessionId, {
          source: 'remote',
          label: 'Guest ' + guestId.slice(0, 6),
          guestId: guestId,
          startTime: Date.now()
        });
        logger.info('Created metadata for guest recording: ' + sessionId.slice(0, 16) + '...');
      }
    }

    const guestBuffers = this.reassemblyBuffers.get(guestId);
    guestBuffers.set(chunkIndex, {
      metadata: {
        guestId,
        chunkIndex,
        totalSize,
        totalFragments,
        sessionId,  // Use consistent session ID from guest
        mimeType
      },
      fragments: new Array(totalFragments),
      receivedCount: 0
    });

    logger.info('Chunk metadata received from ' + guestId.slice(0, 8) + '...: chunk ' + chunkIndex + ', ' + totalFragments + ' fragments expected');
  }

  /**
   * Handle incoming chunk fragment
   * @param {Object} message - Chunk fragment message
   * @param {string} senderId - Actual sender peer ID
   */
  async onChunkFragment(message, senderId) {
    const { guestId, chunkIndex, fragmentIndex, totalFragments, data, isLastFragment } = message;

    // Verify sender is claiming their own chunks (prevent spoofing)
    if (!senderId || senderId !== guestId) {
      logger.warn('Guest ' + (senderId?.slice(0, 6) || 'unknown') +
                  ' attempted to spoof chunk fragment for ' + (guestId?.slice(0, 6) || 'unknown'));
      return;
    }

    const guestBuffers = this.reassemblyBuffers.get(guestId);
    if (!guestBuffers) {
      logger.warn('Received fragment for unknown guest: ' + guestId);
      return;
    }

    const chunkBuffer = guestBuffers.get(chunkIndex);
    if (!chunkBuffer) {
      logger.warn('Received fragment for unknown chunk: guest ' + guestId.slice(0, 8) + '..., chunk ' + chunkIndex);
      return;
    }

    // Store the fragment
    chunkBuffer.fragments[fragmentIndex] = data;
    chunkBuffer.receivedCount++;

    if (fragmentIndex % 100 === 0 || isLastFragment) {
      logger.info('Received fragment ' + (fragmentIndex + 1) + '/' + totalFragments + ' for chunk ' + chunkIndex + ' from ' + guestId.slice(0, 8) + '...');
    }

    // Check if all fragments are received
    if (chunkBuffer.receivedCount === totalFragments) {
      logger.info('All fragments received for chunk ' + chunkIndex + ' from ' + guestId.slice(0, 8) + '..., reassembling...');
      await this.reassembleAndStore(guestId, chunkIndex, chunkBuffer.fragments, chunkBuffer.metadata);
      guestBuffers.delete(chunkIndex);
    }
  }

  /**
   * Reassemble fragments into a complete chunk and store in IndexedDB
   * @param {string} guestId - Guest peer ID
   * @param {number} chunkIndex - Chunk index
   * @param {ArrayBuffer[]} fragments - Array of fragments
   * @param {Object} metadata - Chunk metadata
   */
  async reassembleAndStore(guestId, chunkIndex, fragments, metadata) {
    try {
      // Reassemble fragments into single ArrayBuffer
      const reassembled = reassembleFragments(fragments);

      // Create blob with correct mime type
      const blob = new Blob([reassembled], { type: metadata.mimeType });

      // Use the session ID from the guest (consistent across all chunks)
      const sessionId = metadata.sessionId;

      // Store in IndexedDB
      await addChunk(sessionId, blob);

      // Update progress tracking
      const progress = this.guestProgress.get(guestId);
      if (progress) {
        progress.chunksReceived++;
        progress.bytesReceived += blob.size;

        if (this.onProgressCallback) {
          this.onProgressCallback(guestId, progress.chunksReceived, progress.bytesReceived);
        }
      }

      const sizeMB = (blob.size / (1024 * 1024)).toFixed(2);
      const totalMB = progress ? (progress.bytesReceived / (1024 * 1024)).toFixed(2) : sizeMB;
      logger.info('Chunk ' + chunkIndex + ' from guest ' + guestId.slice(0, 6) + ' received (' + totalMB + ' MB total)');
    } catch (error) {
      logger.error('Failed to reassemble and store chunk', error);
    }
  }

  /**
   * Get status of all pending reassemblies
   */
  getStatus() {
    const status = {};
    this.reassemblyBuffers.forEach((guestBuffers, guestId) => {
      status[guestId] = {
        pendingChunks: guestBuffers.size,
        chunkDetails: Array.from(guestBuffers.entries()).map(([chunkIndex, buffer]) => ({
          chunkIndex,
          fragmentsReceived: buffer.receivedCount,
          totalFragments: buffer.metadata.totalFragments
        }))
      };
    });
    return status;
  }
}

export function createChunkReceiver() {
  return new ChunkReassembler();
}
