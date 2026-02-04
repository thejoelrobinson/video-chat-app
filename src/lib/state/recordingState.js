import logger from '../utils/logger.js';

const STATES = {
  IDLE: 'IDLE',
  RECORDING_CONNECTED: 'RECORDING_CONNECTED',
  RECORDING_DISCONNECTED: 'RECORDING_DISCONNECTED',
  STOPPED_PENDING_UPLOAD: 'STOPPED_PENDING_UPLOAD',
  UPLOADING: 'UPLOADING',
  COMPLETE: 'COMPLETE'
};

class RecordingStateMachine {
  constructor() {
    this.state = STATES.IDLE;
    this.listeners = [];
    this.sessionId = null;
  }

  subscribe(callback) {
    this.listeners.push(callback);
    return () => { this.listeners = this.listeners.filter(l => l !== callback); };
  }

  _notifyListeners(newState) {
    this.listeners.forEach(cb => { try { cb(newState, this.state); } catch (e) { logger.error('Listener error', e); } });
  }

  startRecordingConnected(sessionId) {
    this.sessionId = sessionId;
    this.state = STATES.RECORDING_CONNECTED;
    logger.info('Recording started');
    this._notifyListeners(this.state);
    return true;
  }

  recordingDisconnected() {
    this.state = STATES.RECORDING_DISCONNECTED;
    logger.warn('Recording disconnected');
    this._notifyListeners(this.state);
    return true;
  }

  recordingReconnected() {
    this.state = STATES.RECORDING_CONNECTED;
    logger.info('Recording reconnected');
    this._notifyListeners(this.state);
    return true;
  }

  stopRecording() {
    this.state = STATES.STOPPED_PENDING_UPLOAD;
    logger.info('Recording stopped');
    this._notifyListeners(this.state);
    return true;
  }

  startUploading() {
    this.state = STATES.UPLOADING;
    logger.info('Upload started');
    this._notifyListeners(this.state);
    return true;
  }

  uploadComplete() {
    this.state = STATES.COMPLETE;
    logger.info('Upload complete');
    this._notifyListeners(this.state);
    return true;
  }

  reset() {
    this.state = STATES.IDLE;
    this.sessionId = null;
  }

  getState() { return this.state; }
  getSessionId() { return this.sessionId; }
  isRecording() { return [STATES.RECORDING_CONNECTED, STATES.RECORDING_DISCONNECTED].includes(this.state); }
  isConnected() { return this.state === STATES.RECORDING_CONNECTED; }
}

export const recordingState = new RecordingStateMachine();
