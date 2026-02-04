import logger from '../utils/logger.js';
import { RecordingError } from '../utils/errors.js';

// HIGH QUALITY - For local recording (full resolution, no processing)
const RECORDING_VIDEO_CONSTRAINTS = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30 },
  resizeMode: 'none'  // Prevent browser from cropping/resizing
};

// LOW QUALITY - For live video call (optimized for real-time)
const CALL_VIDEO_CONSTRAINTS = {
  width: { ideal: 640 },
  height: { ideal: 360 },
  frameRate: { ideal: 24 }
};

const AUDIO_CONSTRAINTS = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

/**
 * Get HIGH QUALITY stream for local recording (1080p, full quality)
 * @returns {Promise<MediaStream>}
 */
export async function getRecordingStream() {
  try {
    logger.info('Requesting HIGH QUALITY stream for recording...');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: RECORDING_VIDEO_CONSTRAINTS,
      audio: AUDIO_CONSTRAINTS
    });

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      const settings = videoTrack.getSettings();
      logger.info('Recording stream: ' + settings.width + 'x' + settings.height + ' @ ' + (settings.frameRate || 30) + 'fps (FULL QUALITY)');
    }

    return stream;
  } catch (error) {
    logger.error('Failed to get recording stream', error);
    throw new RecordingError(error.name === 'NotAllowedError' ? 'Permission denied' : error.message);
  }
}

/**
 * Get LOW QUALITY stream for video call (360p, optimized for real-time)
 * @returns {Promise<MediaStream>}
 */
export async function getCallStream() {
  try {
    logger.info('Requesting LOW QUALITY stream for video call...');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: CALL_VIDEO_CONSTRAINTS,
      audio: AUDIO_CONSTRAINTS
    });

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      const settings = videoTrack.getSettings();
      logger.info('Call stream: ' + settings.width + 'x' + settings.height + ' @ ' + (settings.frameRate || 24) + 'fps (LOW BITRATE)');
    }

    return stream;
  } catch (error) {
    logger.error('Failed to get call stream', error);
    throw new RecordingError(error.name === 'NotAllowedError' ? 'Permission denied' : error.message);
  }
}

/**
 * Get both streams - recording (high quality) and call (low quality)
 * Uses a single camera permission request then clones/constrains
 * @returns {Promise<{recordingStream: MediaStream, callStream: MediaStream}>}
 */
export async function getDualStreams() {
  try {
    logger.info('Requesting dual streams (recording + call)...');

    // Get high quality stream first
    const recordingStream = await navigator.mediaDevices.getUserMedia({
      video: RECORDING_VIDEO_CONSTRAINTS,
      audio: AUDIO_CONSTRAINTS
    });

    const videoTrack = recordingStream.getVideoTracks()[0];
    const audioTrack = recordingStream.getAudioTracks()[0];

    if (videoTrack) {
      const settings = videoTrack.getSettings();
      logger.info('Recording stream: ' + settings.width + 'x' + settings.height + ' (FULL QUALITY)');
    }

    // Create a separate low-quality stream for the call
    // Clone the audio track (same audio for both)
    // Get a new low-res video track
    const callVideoStream = await navigator.mediaDevices.getUserMedia({
      video: CALL_VIDEO_CONSTRAINTS,
      audio: false
    });

    const callStream = new MediaStream([
      callVideoStream.getVideoTracks()[0],
      audioTrack.clone()
    ]);

    const callVideoTrack = callStream.getVideoTracks()[0];
    if (callVideoTrack) {
      const settings = callVideoTrack.getSettings();
      logger.info('Call stream: ' + settings.width + 'x' + settings.height + ' (LOW BITRATE)');
    }

    return { recordingStream, callStream };
  } catch (error) {
    logger.error('Failed to get dual streams', error);
    throw new RecordingError(error.name === 'NotAllowedError' ? 'Permission denied' : error.message);
  }
}

// Legacy function for backwards compatibility
export async function getLocalStream() {
  return getRecordingStream();
}

export function stopStream(stream) {
  if (!stream) return;
  stream.getTracks().forEach(track => { try { track.stop(); } catch (e) {} });
  logger.info('Stream stopped');
}

export function getVideoTracks(stream) { return stream ? stream.getVideoTracks() : []; }
export function getAudioTracks(stream) { return stream ? stream.getAudioTracks() : []; }

export function setAudioEnabled(stream, enabled) {
  getAudioTracks(stream).forEach(track => { track.enabled = enabled; });
}

export function setVideoEnabled(stream, enabled) {
  getVideoTracks(stream).forEach(track => { track.enabled = enabled; });
}

/**
 * Get screen share stream with system audio
 * @returns {Promise<MediaStream>} Screen share stream
 */
export async function getScreenStream() {
  try {
    logger.info('Requesting screen share with system audio...');
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        cursor: 'always',
        displaySurface: 'monitor'
      },
      audio: true  // Include system audio if available
    });

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      const settings = videoTrack.getSettings();
      logger.info('Screen share: ' + settings.width + 'x' + settings.height);
    }

    const audioTracks = stream.getAudioTracks();
    logger.info('Screen share acquired (system audio tracks: ' + audioTracks.length + ')');
    return stream;
  } catch (error) {
    logger.error('Screen share failed', error);
    if (error.name === 'NotAllowedError') {
      throw new RecordingError('Screen share permission denied');
    }
    throw new RecordingError(error.message);
  }
}

/**
 * Create a combined stream for recording: screen + camera (PiP) + mic + system audio
 * @param {MediaStream} screenStream - Screen share stream
 * @param {MediaStream} cameraStream - Camera stream with mic audio
 * @returns {Object} { combinedStream, canvas, stopComposite }
 */
export function createCombinedStream(screenStream, cameraStream) {
  logger.info('Creating combined screen + camera stream...');

  // Create canvas for compositing
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');

  // Get screen dimensions
  const screenTrack = screenStream.getVideoTracks()[0];
  const screenSettings = screenTrack.getSettings();
  canvas.width = screenSettings.width || 1920;
  canvas.height = screenSettings.height || 1080;

  // Create video elements for drawing
  const screenVideo = document.createElement('video');
  screenVideo.srcObject = screenStream;
  screenVideo.muted = true;
  screenVideo.play();

  const cameraVideo = document.createElement('video');
  cameraVideo.srcObject = cameraStream;
  cameraVideo.muted = true;
  cameraVideo.play();

  // PiP dimensions (camera in corner)
  const pipWidth = Math.round(canvas.width * 0.25);  // 25% of screen width
  const pipHeight = Math.round(pipWidth * 9 / 16);   // Maintain 16:9
  const pipMargin = 20;
  const pipX = canvas.width - pipWidth - pipMargin;
  const pipY = canvas.height - pipHeight - pipMargin;

  // Animation loop to composite frames
  let animationId;
  function drawFrame() {
    // Draw screen (full canvas)
    ctx.drawImage(screenVideo, 0, 0, canvas.width, canvas.height);

    // Draw camera (picture-in-picture in bottom-right)
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(pipX, pipY, pipWidth, pipHeight, 12);
    ctx.clip();
    ctx.drawImage(cameraVideo, pipX, pipY, pipWidth, pipHeight);
    ctx.restore();

    // Draw PiP border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(pipX, pipY, pipWidth, pipHeight, 12);
    ctx.stroke();

    animationId = requestAnimationFrame(drawFrame);
  }
  drawFrame();

  // Create stream from canvas
  const canvasStream = canvas.captureStream(30);  // 30 FPS

  // Combine audio tracks (mic + system audio)
  const audioContext = new AudioContext();
  const destination = audioContext.createMediaStreamDestination();

  // Add mic audio from camera stream
  const micTracks = cameraStream.getAudioTracks();
  if (micTracks.length > 0) {
    const micSource = audioContext.createMediaStreamSource(new MediaStream(micTracks));
    micSource.connect(destination);
    logger.info('Mic audio added to combined stream');
  }

  // Add system audio from screen share
  const systemTracks = screenStream.getAudioTracks();
  if (systemTracks.length > 0) {
    const systemSource = audioContext.createMediaStreamSource(new MediaStream(systemTracks));
    systemSource.connect(destination);
    logger.info('System audio added to combined stream');
  }

  // Create final combined stream
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...destination.stream.getAudioTracks()
  ]);

  logger.info('Combined stream created: ' + canvas.width + 'x' + canvas.height + ' with ' + combinedStream.getAudioTracks().length + ' audio tracks');

  // Stop function to clean up
  function stopComposite() {
    cancelAnimationFrame(animationId);
    screenVideo.pause();
    cameraVideo.pause();
    audioContext.close();
    logger.info('Combined stream stopped');
  }

  return { combinedStream, canvas, stopComposite };
}
