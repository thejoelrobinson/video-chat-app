import logger from '../utils/logger.js';
import { RecordingError } from '../utils/errors.js';

// Quality presets for recording (host can control)
export const QUALITY_PRESETS = {
  raw: {
    label: 'RAW (50 Mbps)',
    videoBitrate: 50000000,   // 50 Mbps - near lossless
    audioBitrate: 320000      // 320 Kbps
  },
  high: {
    label: 'High (20 Mbps)',
    videoBitrate: 20000000,   // 20 Mbps
    audioBitrate: 256000      // 256 Kbps
  },
  medium: {
    label: 'Medium (8 Mbps)',
    videoBitrate: 8000000,    // 8 Mbps
    audioBitrate: 128000      // 128 Kbps
  },
  low: {
    label: 'Low (2 Mbps)',
    videoBitrate: 2000000,    // 2 Mbps
    audioBitrate: 96000       // 96 Kbps
  }
};

// Default to RAW quality
const RAW_VIDEO_BITRATE = QUALITY_PRESETS.raw.videoBitrate;
const RAW_AUDIO_BITRATE = QUALITY_PRESETS.raw.audioBitrate;

class StreamRecorder {
  constructor() {
    this.recorder = null;
    this.chunks = [];
    this.isRecording = false;
    this.currentQuality = 'raw';
    this.stream = null;
    this.onChunkCallback = null;
  }

  /**
   * Start recording with specified quality preset
   * @param {MediaStream} stream - Stream to record
   * @param {Function} onChunk - Callback for each chunk
   * @param {string} quality - Quality preset: 'raw', 'high', 'medium', 'low'
   */
  start(stream, onChunk, quality = 'raw') {
    try {
      if (this.isRecording) return;

      this.stream = stream;
      this.onChunkCallback = onChunk;
      this.currentQuality = quality;

      const preset = QUALITY_PRESETS[quality] || QUALITY_PRESETS.raw;

      // Prefer VP9 for better quality at same bitrate
      const mimeTypes = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      let mimeType = 'video/webm';
      for (const type of mimeTypes) {
        if (MediaRecorder.isTypeSupported(type)) { mimeType = type; break; }
      }

      const config = {
        mimeType,
        videoBitsPerSecond: preset.videoBitrate,
        audioBitsPerSecond: preset.audioBitrate
      };
      this.recorder = new MediaRecorder(stream, config);
      this.chunks = [];

      this.recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          this.chunks.push(event.data);
          this.onChunkCallback?.(event.data);
        }
      };

      // Chunk every 5 seconds for smoother upload streaming
      this.recorder.start(5000);
      this.isRecording = true;

      // Log actual recording quality
      const videoTrack = stream.getVideoTracks()[0];
      const videoBitrateMbps = (preset.videoBitrate / 1000000).toFixed(0);
      const audioBitrateKbps = (preset.audioBitrate / 1000).toFixed(0);
      if (videoTrack) {
        const settings = videoTrack.getSettings();
        logger.info('Recording started [' + preset.label + '] - ' + settings.width + 'x' + settings.height + ' @ ' + (settings.frameRate || 30) + 'fps, Video: ' + videoBitrateMbps + 'Mbps, Audio: ' + audioBitrateKbps + 'Kbps');
      } else {
        logger.info('Recording started [' + preset.label + '] - Video: ' + videoBitrateMbps + 'Mbps, Audio: ' + audioBitrateKbps + 'Kbps');
      }
    } catch (error) {
      logger.error('Recording failed', error);
      throw new RecordingError(error.message);
    }
  }

  /**
   * Change recording quality (restarts recorder with new settings)
   * @param {string} quality - Quality preset: 'raw', 'high', 'medium', 'low'
   */
  async changeQuality(quality) {
    if (!this.isRecording || !this.stream) {
      logger.warn('Cannot change quality - not recording');
      return;
    }

    if (quality === this.currentQuality) {
      logger.info('Quality already set to ' + quality);
      return;
    }

    logger.info('Changing recording quality from ' + this.currentQuality + ' to ' + quality);

    // Stop current recorder (keeps chunks)
    await this.stop();

    // Restart with new quality
    this.start(this.stream, this.onChunkCallback, quality);
  }

  getQuality() {
    return this.currentQuality;
  }

  async stop() {
    if (!this.isRecording || !this.recorder) return new Blob([]);
    return new Promise((resolve) => {
      this.recorder.onstop = () => {
        this.isRecording = false;
        const blob = new Blob(this.chunks, { type: 'video/webm' });
        logger.info('Recording stopped');
        resolve(blob);
      };
      this.recorder.stop();
    });
  }

  getIsRecording() { return this.isRecording; }
  getState() { return this.recorder?.state || 'inactive'; }
}

export const streamRecorder = new StreamRecorder();
export function createRecorder() { return new StreamRecorder(); }
export function isRecorderSupported() { return !!window.MediaRecorder; }
