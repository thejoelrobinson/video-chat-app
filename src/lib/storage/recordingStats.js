import logger from '../utils/logger.js';

/**
 * Tracks recording statistics in real-time
 * Monitors chunk count and total size per session
 */
class RecordingStats {
  constructor() {
    this.stats = new Map(); // sessionId -> { chunks, totalSize, timestamp }
    this.listeners = [];
  }

  /**
   * Update stats when a chunk is added
   * @param {string} sessionId - Recording session ID
   * @param {number} chunkSize - Size of chunk in bytes
   */
  updateChunk(sessionId, chunkSize) {
    if (!this.stats.has(sessionId)) {
      this.stats.set(sessionId, {
        chunks: 0,
        totalSize: 0,
        startTime: Date.now(),
        lastUpdate: Date.now()
      });
    }

    const stat = this.stats.get(sessionId);
    stat.chunks++;
    stat.totalSize += chunkSize;
    stat.lastUpdate = Date.now();

    this._notifyListeners();
  }

  /**
   * Get stats for a session
   * @param {string} sessionId - Recording session ID
   * @returns {Object} Stats object
   */
  getStats(sessionId) {
    return this.stats.get(sessionId) || {
      chunks: 0,
      totalSize: 0,
      startTime: Date.now(),
      lastUpdate: Date.now()
    };
  }

  /**
   * Get all stats
   * @returns {Map} All stats
   */
  getAllStats() {
    return this.stats;
  }

  /**
   * Format size for display
   * @param {number} bytes - Size in bytes
   * @returns {string} Formatted size
   */
  formatSize(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return Math.round((bytes / Math.pow(k, i)) * 10) / 10 + ' ' + sizes[i];
  }

  /**
   * Register listener for stats updates
   * @param {Function} callback - Called with stats on update
   * @returns {Function} Unsubscribe function
   */
  onUpdate(callback) {
    this.listeners.push(callback);
    return () => {
      const idx = this.listeners.indexOf(callback);
      if (idx > -1) this.listeners.splice(idx, 1);
    };
  }

  _notifyListeners() {
    this.listeners.forEach(cb => {
      try {
        cb(this.stats);
      } catch (error) {
        logger.error('Stats listener error', error);
      }
    });
  }

  /**
   * Clear stats for a session
   * @param {string} sessionId - Recording session ID
   */
  clear(sessionId) {
    this.stats.delete(sessionId);
    this._notifyListeners();
  }

  /**
   * Get duration of recording
   * @param {string} sessionId - Recording session ID
   * @returns {number} Duration in seconds
   */
  getDuration(sessionId) {
    const stat = this.stats.get(sessionId);
    if (!stat) return 0;
    return Math.round((stat.lastUpdate - stat.startTime) / 1000);
  }
}

export const recordingStats = new RecordingStats();
