export class VideoChatError extends Error {
  constructor(message, code = 'UNKNOWN_ERROR') {
    super(message);
    this.name = 'VideoChatError';
    this.code = code;
  }
}

export class ConnectionError extends VideoChatError {
  constructor(message) { super(message, 'CONNECTION_ERROR'); this.name = 'ConnectionError'; }
}

export class RecordingError extends VideoChatError {
  constructor(message) { super(message, 'RECORDING_ERROR'); this.name = 'RecordingError'; }
}

export class StorageError extends VideoChatError {
  constructor(message) { super(message, 'STORAGE_ERROR'); this.name = 'StorageError'; }
}

export class TransferError extends VideoChatError {
  constructor(message) { super(message, 'TRANSFER_ERROR'); this.name = 'TransferError'; }
}
