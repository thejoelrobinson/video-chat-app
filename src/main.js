// Main application orchestrator
import logger from './lib/utils/logger.js';
import { peerConnection } from './lib/webrtc/connection.js';
import { streamRecorder, createRecorder, QUALITY_PRESETS } from './lib/media/recorder.js';
import { getDualStreams, stopStream, setAudioEnabled, setVideoEnabled, getScreenStream } from './lib/media/stream.js';
import { recordingState } from './lib/state/recordingState.js';
import { connectionState, CONNECTION_STATES } from './lib/state/connectionState.js';
import { initializeDB, storeSessionMetadata } from './lib/storage/indexedDB.js';
import { addChunk, getRecordingSize, formatSize } from './lib/storage/recordingCache.js';
import { MESSAGE_TYPES } from './lib/webrtc/messaging.js';
import { createChunkSender } from './lib/transfer/streamingSender.js';
import { createChunkReceiver } from './lib/transfer/streamingReceiver.js';
import { recordingStats } from './lib/storage/recordingStats.js';
import { getAllRecordings, downloadRecording, deleteRecording, playRecording, getRecordingMetadata, clearAllRecordings } from './lib/storage/recordingViewer.js';
import { chatManager } from './lib/chat/chatManager.js';

const app = {
  isHost: false,
  peerId: null,
  hostPeerId: null,         // For guests: explicitly track host peer ID for authorization
  userName: '',             // User's display name
  peerNames: new Map(),     // Map<peerId, name> for remote participants
  // Dual stream architecture:
  // - recordingStream: HIGH QUALITY (1080p, 50Mbps) for local recording & upload to host
  // - callStream: LOW QUALITY (360p, low bitrate) for real-time video call
  recordingStream: null,      // High quality stream for recording
  callStream: null,           // Low quality stream for video call
  localStream: null,          // Alias for display (uses recordingStream for preview)
  screenStream: null,         // Screen share stream
  isScreenSharing: false,
  remoteStreams: new Map(),
  // Multiple recording sessions (separate files)
  recordingSessionId: null,       // Camera recording session
  screenRecordingSessionId: null, // Screen recording session
  screenRecorder: null,           // Separate recorder for screen
  isAudioEnabled: true,
  isVideoEnabled: true,
  isSpeakerEnabled: true,
  chunkSender: null,
  chunkReceiver: null,
  chunkCounter: 0,
  screenChunkCounter: 0,
  // Upload state - persists even after call ends
  isUploadingToHost: false,
  // Guest control state (host tracks guest states, guest tracks own state)
  guestStates: new Map(),  // Map<guestId, { camera: bool, audio: bool, quality: string, name: string, devices: {} }>
  recordingQuality: 'raw',  // Current recording quality preset
  // Device management
  availableDevices: { cameras: [], mics: [], speakers: [] },
  selectedDevices: { cameraId: null, micId: null, speakerId: null },
  guestDevices: new Map(),  // Map<guestId, { cameras: [], mics: [], speakers: [] }>
  // Chat state
  chat: {
    isOpen: false,
    unreadCount: 0
  }
};

async function initializeApp() {
  try {
    logger.info('Initializing application...');
    await initializeDB();
    setupEventListeners();
    setupRecordingViewer();
    updateRecordingsBadge();

    // Check URL for room parameter (e.g., ?room=abc123)
    const urlParams = new URLSearchParams(window.location.search);
    const roomIdFromUrl = urlParams.get('room');

    if (roomIdFromUrl) {
      // Validate room ID format (PeerJS generates alphanumeric IDs with hyphens)
      const roomIdPattern = /^[a-zA-Z0-9-_]{1,50}$/;
      if (!roomIdPattern.test(roomIdFromUrl)) {
        logger.warn('Invalid room ID format in URL: ' + roomIdFromUrl);
        clearRoomFromUrl();
        showScreen('role-select');
        showNotification('Invalid room link', 'error');
      } else {
        logger.info('Room ID found in URL: ' + roomIdFromUrl);
        // Pre-fill the room ID and go directly to guest join screen
        const roomIdInput = document.getElementById('room-id-input');
        if (roomIdInput) roomIdInput.value = roomIdFromUrl;
        showScreen('guest-join');
        showNotification('Enter your name to join the call', 'info');
      }
    } else {
      showScreen('role-select');
    }

    logger.info('Application initialized');
  } catch (error) {
    logger.error('Initialization failed', error);
    showError(error.message);
  }
}

async function updateRecordingsBadge() {
  try {
    const recordings = await getAllRecordings();
    const badge = document.getElementById('recordings-badge');
    if (badge) {
      const count = recordings.size;
      if (count > 0) {
        badge.textContent = count;
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
  } catch (error) {
    logger.error('Failed to update recordings badge', error);
  }
}

function setupEventListeners() {
  document.getElementById('host-btn')?.addEventListener('click', () => selectRole(true));
  document.getElementById('guest-btn')?.addEventListener('click', () => selectRole(false));
  document.getElementById('back-to-role-btn')?.addEventListener('click', () => goBackToRoleSelect());
  document.getElementById('join-room-btn')?.addEventListener('click', () => joinRoom());
  document.getElementById('room-id-input')?.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') joinRoom();
  });
  document.getElementById('mute-audio-btn')?.addEventListener('click', () => toggleAudio());
  document.getElementById('mute-video-btn')?.addEventListener('click', () => toggleVideo());
  document.getElementById('mute-speaker-btn')?.addEventListener('click', () => toggleSpeaker());
  document.getElementById('screen-share-btn')?.addEventListener('click', () => toggleScreenShare());
  document.getElementById('record-btn')?.addEventListener('click', () => toggleRecording());
  document.getElementById('end-call-btn')?.addEventListener('click', () => handleEndCall());
  document.getElementById('error-retry-btn')?.addEventListener('click', () => resetToRoleSelect());

  // Sidebar toggle (host only)
  document.getElementById('sidebar-toggle')?.addEventListener('click', () => toggleSidebar());

  // Device menu dropdowns
  document.getElementById('mic-menu-btn')?.addEventListener('click', (e) => toggleDeviceMenu('mic', e));
  document.getElementById('camera-menu-btn')?.addEventListener('click', (e) => toggleDeviceMenu('camera', e));
  document.getElementById('speaker-menu-btn')?.addEventListener('click', (e) => toggleDeviceMenu('speaker', e));

  // Close menus when clicking outside
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.control-with-menu')) {
      closeAllDeviceMenus();
    }
  });

  // Home screen recordings button
  document.getElementById('home-recordings-btn')?.addEventListener('click', () => openRecordingsScreen(false));

  // Back to home from recordings screen
  document.getElementById('back-to-home-btn')?.addEventListener('click', () => {
    updateRecordingsBadge();
    resetToRoleSelect();
  });

  // New call button
  document.getElementById('new-call-btn')?.addEventListener('click', () => {
    updateRecordingsBadge();
    resetToRoleSelect();
  });

  // Close modal on backdrop click
  document.getElementById('playback-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'playback-modal') {
      closePlaybackModal();
    }
  });

  // Escape key to close modal
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePlaybackModal();
      closeChatPanel();
    }
  });

  // Chat panel event listeners
  document.getElementById('chat-toggle-btn')?.addEventListener('click', () => toggleChatPanel());
  document.getElementById('chat-close-btn')?.addEventListener('click', () => closeChatPanel());
  document.getElementById('chat-send-btn')?.addEventListener('click', () => sendChatMessage());
  document.getElementById('chat-input')?.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendChatMessage();
  });
  document.getElementById('chat-attach-btn')?.addEventListener('click', () => {
    document.getElementById('chat-file-input')?.click();
  });
  document.getElementById('chat-file-input')?.addEventListener('change', (e) => {
    if (e.target.files?.[0]) {
      sendChatFile(e.target.files[0]);
      e.target.value = ''; // Reset for same file selection
    }
  });
}

async function openRecordingsScreen(fromCallEnd = false) {
  // Update header based on context
  const header = document.getElementById('call-ended-header');
  const successIcon = header?.querySelector('.success-icon');
  const title = document.getElementById('recordings-title');
  const subtitle = document.getElementById('recordings-subtitle');
  const recordingInfo = document.getElementById('recording-info');

  if (fromCallEnd) {
    if (successIcon) successIcon.style.display = '';
    if (title) title.textContent = 'Call Ended';
    if (subtitle) subtitle.textContent = 'Your recording has been saved.';
    if (recordingInfo) recordingInfo.style.display = '';
  } else {
    if (successIcon) successIcon.style.display = 'none';
    if (title) title.textContent = 'Your Recordings';
    if (subtitle) subtitle.textContent = 'View and manage your saved recordings';
    if (recordingInfo) recordingInfo.style.display = 'none';
  }

  await loadRecordingsList();
  showScreen('call-ended');
}

async function handleEndCall() {
  try {
    showLoading(true);
    await stopRecording();

    // Stop the video streams (call ends visually)
    stopStream(app.callStream);
    await stopScreenShare();

    // If guest, keep data connection open for upload to complete
    if (!app.isHost && app.chunkSender && app.chunkSender.queue.length > 0) {
      logger.info('Call ended - RAW recording upload continues in background...');
      showGuestUploadProgress();
      showNotification('Call ended. Uploading full quality recording to host...', 'info');

      // Don't close peer connection yet - let upload finish
      // The upload continues in background while showing the recordings screen
      showLoading(false);
      await openRecordingsScreen(true);

      // Wait for upload to complete (runs in background)
      await app.chunkSender.waitForQueueEmpty(0);

      // Send completion message
      const hostPeerId = Array.from(peerConnection.connections.keys())[0];
      if (hostPeerId) {
        peerConnection.sendMessage(hostPeerId, MESSAGE_TYPES.UPLOAD_COMPLETE, {
          guestId: peerConnection.getPeerId(),
          totalChunks: app.chunkSender.totalChunksSent,
          totalBytes: app.chunkSender.totalBytesSent
        });
        logger.info('RAW upload complete! Sent ' + app.chunkSender.totalChunksSent + ' chunks (' + (app.chunkSender.totalBytesSent / (1024 * 1024)).toFixed(2) + ' MB)');
      }

      hideGuestUploadProgress();
      showNotification('Full quality recording uploaded!', 'success');

      // Now close peer connection
      peerConnection.closeAll();
      stopStream(app.recordingStream);
      return;
    }

    // If host, wait for all guest RAW uploads to complete
    if (app.isHost && app.chunkReceiver) {
      const progress = app.chunkReceiver.getAllProgress();
      const hasActiveUploads = Object.values(progress).some(p => !p.isComplete && p.chunksReceived > 0);

      if (hasActiveUploads) {
        logger.info('Call ended - waiting for guest RAW uploads to complete...');
        showGuestReceiveProgress();
        showNotification('Call ended. Receiving full quality recordings from guests...', 'info');

        // Show recordings screen while waiting
        showLoading(false);
        await openRecordingsScreen(true);

        // Wait for all uploads (runs in background)
        while (!app.chunkReceiver.allGuestsComplete()) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }

        hideGuestReceiveProgress();
        showNotification('All guest recordings received!', 'success');
        logger.info('All guest RAW uploads complete!');
      }
    }

    // Clean up
    stopStream(app.recordingStream);
    peerConnection.closeAll();
    hideRecordingStats();
    hideGuestUploadProgress();
    hideGuestReceiveProgress();

    // Update recording info
    const infoEl = document.getElementById('recording-info');
    if (infoEl && app.recordingSessionId) {
      infoEl.textContent = 'Session: ' + app.recordingSessionId.slice(0, 20) + '...';
    }

    showLoading(false);
    await openRecordingsScreen(true); // true = from call end
  } catch (error) {
    showLoading(false);
    showError(error.message);
  }
}

function goBackToRoleSelect() {
  // Stop both streams
  if (app.recordingStream) {
    stopStream(app.recordingStream);
    app.recordingStream = null;
  }
  if (app.callStream) {
    stopStream(app.callStream);
    app.callStream = null;
  }
  app.localStream = null;
  // Close peer connection
  peerConnection.closeAll();
  // Reset state
  app.isHost = false;
  app.peerId = null;
  // Clear room ID input field and URL
  const roomIdInput = document.getElementById('room-id-input');
  if (roomIdInput) roomIdInput.value = '';
  clearRoomFromUrl();
  // Go back to role selection
  showScreen('role-select');
}

function clearRoomFromUrl() {
  const url = new URL(window.location.href);
  if (url.searchParams.has('room')) {
    url.searchParams.delete('room');
    window.history.replaceState({}, '', url.pathname + url.search);
  }
}

function waitForDataConnection(peerId, timeout = 5000) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const checkConnection = () => {
      const conn = peerConnection.getConnection(peerId);

      // Check connection exists and is in open state
      if (conn && conn.open === true) {
        const duration = Date.now() - startTime;
        logger.info('Data connection ready for: ' + peerId.slice(0, 8) + ' (' + duration + 'ms)');
        resolve(true);
      }
      // Check if connection failed (PeerJS internal state)
      else if (conn && conn.peerConnection && conn.peerConnection.connectionState === 'failed') {
        logger.error('Data connection failed for: ' + peerId.slice(0, 8));
        resolve(false);
      }
      // Check timeout
      else if (Date.now() - startTime > timeout) {
        logger.warn('Data connection timeout for: ' + peerId.slice(0, 8) + ' (waited ' + timeout + 'ms)');
        resolve(false);
      }
      // Continue polling
      else {
        setTimeout(checkConnection, 50);
      }
    };
    checkConnection();
  });
}

function closePlaybackModal() {
  const modal = document.getElementById('playback-modal');
  const video = document.getElementById('playback-video');
  if (modal && !modal.classList.contains('hidden')) {
    modal.classList.add('hidden');
    if (video) {
      video.pause();
      video.src = '';
    }
  }
}

// ============================================================================
// Host Recording Control
// ============================================================================

function showHostControls() {
  // Show record button for host
  const recordBtn = document.getElementById('record-btn');
  if (recordBtn) recordBtn.classList.remove('hidden');

  // Show sidebar for host
  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.classList.remove('hidden');
}

function hideHostControls() {
  const recordBtn = document.getElementById('record-btn');
  if (recordBtn) recordBtn.classList.add('hidden');

  // Hide sidebar
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    sidebar.classList.add('hidden');
    // Clear guest list and uploads
    const guestList = document.getElementById('sidebar-guest-list');
    const uploadList = document.getElementById('sidebar-upload-list');
    if (guestList) guestList.innerHTML = '<div class="sidebar-empty">No guests connected</div>';
    if (uploadList) uploadList.innerHTML = '';
  }
}

function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    sidebar.classList.toggle('collapsed');
    const toggle = document.getElementById('sidebar-toggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', !sidebar.classList.contains('collapsed'));
    }
  }
}

function setupHostRecordingControls() {
  // Recording is now controlled via the record button in controls bar
}

async function toggleRecording() {
  const btn = document.getElementById('record-btn');

  if (recordingState.isRecording()) {
    // Stopping - optimistic UI update, then stop
    if (btn) btn.classList.remove('recording');
    await hostStopRecording();
    // hostStopRecording already calls updateRecordButton
  } else {
    // Starting - optimistic UI update, then start
    // startRecording() will call updateRecordButton when it actually starts
    if (btn) btn.classList.add('recording');
    await hostStartRecording();
  }
}

function updateRecordButton() {
  const btn = document.getElementById('record-btn');
  if (!btn) return;

  const isRecording = recordingState.isRecording();
  btn.classList.toggle('recording', isRecording);
  btn.setAttribute('aria-pressed', isRecording);
  btn.setAttribute('aria-label', isRecording ? 'Stop recording' : 'Start recording');

  // Toggle icon visibility
  const recordIcon = btn.querySelector('.icon-record');
  const stopIcon = btn.querySelector('.icon-record-stop');
  if (recordIcon) recordIcon.classList.toggle('hidden', isRecording);
  if (stopIcon) stopIcon.classList.toggle('hidden', !isRecording);
}

async function hostStartRecording() {
  logger.info('Host starting recording for all participants');

  // Initialize upload status items for all connected guests
  initializeSidebarUploadItems();

  const connectedPeers = peerConnection.getConnectedPeers();

  if (connectedPeers.length > 0) {
    // Multi-participant: use sync timestamp for coordinated start
    const syncTimestamp = Date.now() + 1000;

    // Broadcast START_RECORDING to all guests
    peerConnection.broadcastMessage(MESSAGE_TYPES.START_RECORDING, {
      syncTimestamp: syncTimestamp,
      sessionId: app.recordingSessionId
    });

    // Schedule host's local recording start
    const delay = syncTimestamp - Date.now();
    if (delay > 0) {
      setTimeout(() => {
        startRecording();
      }, delay);
    } else {
      startRecording();
    }

    logger.info('Recording start scheduled for timestamp: ' + syncTimestamp);
  } else {
    // Solo: start immediately, no sync needed
    startRecording();
    logger.info('Recording started immediately (no guests)');
  }
}

function initializeSidebarUploadItems() {
  const uploadList = document.getElementById('sidebar-upload-list');
  const uploadsSection = document.getElementById('sidebar-uploads-section');
  if (!uploadList) return;

  // Clear existing items
  uploadList.innerHTML = '';

  // Create upload item for each connected guest
  const connectedPeers = peerConnection.getConnectedPeers();

  if (connectedPeers.length === 0) {
    if (uploadsSection) uploadsSection.classList.add('hidden');
    return;
  }

  // Show uploads section
  if (uploadsSection) uploadsSection.classList.remove('hidden');

  for (const guestId of connectedPeers) {
    const shortId = guestId.slice(0, 6);
    const displayName = app.peerNames.get(guestId) || 'Guest ' + shortId;

    const item = document.createElement('div');
    item.id = 'sidebar-upload-' + shortId;
    item.className = 'sidebar-upload-item';
    item.innerHTML = `
      <div class="sidebar-upload-header">
        <span class="sidebar-upload-name">${displayName}</span>
        <div class="sidebar-upload-status">
          <span class="sidebar-upload-percent">—</span>
        </div>
      </div>
      <div class="sidebar-upload-progress">
        <div class="sidebar-upload-fill"></div>
      </div>
      <div class="sidebar-upload-meta">
        <span class="sidebar-upload-chunks">Waiting...</span>
        <span class="sidebar-upload-size"></span>
      </div>
    `;
    uploadList.appendChild(item);
  }
}

async function hostStopRecording() {
  logger.info('Host stopping recording for all participants');

  // Broadcast STOP_RECORDING to all guests
  peerConnection.broadcastMessage(MESSAGE_TYPES.STOP_RECORDING, {
    timestamp: Date.now()
  });

  // Stop host's local recording
  await stopRecording();
  updateRecordButton();

  // Wait for ALL guest recordings to finish uploading (no timeout - wait until complete)
  const guestCount = peerConnection.getConnectedPeers().length;
  if (guestCount > 0 && app.chunkReceiver) {
    logger.info('Waiting for ' + guestCount + ' guest(s) to finish uploading...');
    showGuestReceiveProgress();

    // Wait until all guests send UPLOAD_COMPLETE
    while (!app.chunkReceiver.allGuestsComplete()) {
      await new Promise(resolve => setTimeout(resolve, 500));
    }

    logger.info('All guest uploads complete!');
    hideGuestReceiveProgress();
    showNotification('All guest recordings received!', 'success');

    // Clear sidebar upload items after a delay to let user see completion
    setTimeout(() => {
      clearSidebarUploadItems();
    }, 3000);
  }

  logger.info('Recording stopped');
}

function clearSidebarUploadItems() {
  const uploadList = document.getElementById('sidebar-upload-list');
  const uploadsSection = document.getElementById('sidebar-uploads-section');

  if (uploadList) {
    // Fade out items
    const items = uploadList.querySelectorAll('.sidebar-upload-item');
    items.forEach((item, index) => {
      setTimeout(() => {
        item.style.opacity = '0';
        item.style.transform = 'translateY(-5px)';
        setTimeout(() => {
          item.remove();
          // Hide section if empty
          if (uploadList.children.length === 0 && uploadsSection) {
            uploadsSection.classList.add('hidden');
          }
        }, 200);
      }, index * 100);
    });
  }
}

function setupHostMessageHandlers() {
  app.chunkReceiver = createChunkReceiver();

  // Set up progress callback to update UI
  app.chunkReceiver.onProgress((guestId, chunksReceived, bytesReceived) => {
    updateHostReceiveProgress(guestId, chunksReceived, bytesReceived);
  });

  // Set up completion callback
  app.chunkReceiver.onGuestComplete((guestId) => {
    const name = app.peerNames.get(guestId) || guestId.slice(0, 6);
    logger.info(name + ' upload complete!');
    updateHostReceiveProgress(guestId, -1, -1, true); // -1 signals complete
  });

  const handlers = {
    [MESSAGE_TYPES.START_RECORDING]: onStartRecordingMessage,
    [MESSAGE_TYPES.STOP_RECORDING]: onStopRecordingMessage,
    [MESSAGE_TYPES.CHUNK_METADATA]: app.chunkReceiver.onChunkMetadata.bind(app.chunkReceiver),
    [MESSAGE_TYPES.CHUNK_FRAGMENT]: app.chunkReceiver.onChunkFragment.bind(app.chunkReceiver),
    [MESSAGE_TYPES.UPLOAD_COMPLETE]: onUploadCompleteMessage,
    [MESSAGE_TYPES.PEER_INFO]: onPeerInfoMessage,
    [MESSAGE_TYPES.DEVICE_LIST]: onDeviceListMessage,
    // Chat message handlers
    [MESSAGE_TYPES.CHAT_TEXT]: (msg, senderId) => chatManager.handleTextMessage(msg, senderId),
    [MESSAGE_TYPES.CHAT_FILE_START]: (msg, senderId) => chatManager.handleFileStart(msg, senderId),
    [MESSAGE_TYPES.CHAT_FILE_CHUNK]: (msg, senderId) => chatManager.handleFileChunk(msg, senderId),
    [MESSAGE_TYPES.CHAT_FILE_COMPLETE]: (msg, senderId) => chatManager.handleFileComplete(msg, senderId)
  };
  peerConnection.setMessageHandlers(handlers);
}

function onUploadCompleteMessage(message, senderId) {
  const { guestId, totalChunks, totalBytes } = message;

  // Debug: log both IDs to diagnose authorization issues
  logger.info('UPLOAD_COMPLETE received - senderId: ' + senderId?.slice(0, 8) + ', guestId: ' + guestId?.slice(0, 8));

  // Verify sender is claiming their own upload completion (prevent spoofing)
  if (!senderId || senderId !== guestId) {
    logger.warn('Guest ' + (senderId?.slice(0, 6) || 'unknown') +
                ' attempted to mark ' + guestId?.slice(0, 6) + ' upload as complete');
    return;
  }

  const name = app.peerNames.get(guestId) || guestId.slice(0, 6);
  logger.info(name + ' finished uploading: ' + totalChunks + ' chunks, ' + (totalBytes / (1024 * 1024)).toFixed(2) + ' MB');
  if (app.chunkReceiver) {
    app.chunkReceiver.markGuestComplete(guestId);
  }
}

function onPeerInfoMessage(message, senderId) {
  const { peerId, name } = message;

  // Verify sender is claiming their own info (prevent name spoofing)
  if (!senderId || senderId !== peerId) {
    logger.warn('Peer ' + (senderId?.slice(0, 6) || 'unknown') +
                ' attempted to spoof info for ' + (peerId?.slice(0, 6) || 'unknown'));
    return;
  }

  logger.info('Received peer info: ' + name + ' (' + peerId.slice(0, 6) + ')');

  // Store the peer's name
  app.peerNames.set(peerId, name);

  // Update guest state if host
  if (app.isHost && app.guestStates.has(peerId)) {
    const state = app.guestStates.get(peerId);
    state.name = name;
    app.guestStates.set(peerId, state);
    updateGuestControlList();
  }

  // Update video tile with name
  updateVideoTileName(peerId, name);

  // If we're the host, send our name back and sync chat history
  if (app.isHost) {
    peerConnection.sendMessage(peerId, MESSAGE_TYPES.PEER_INFO, {
      peerId: app.peerId,
      name: app.userName
    });

    // Send chat history to the new guest after a short delay
    // to ensure their handlers are ready
    setTimeout(() => {
      chatManager.sendHistoryToGuest(peerId);
    }, 500);
  }
}

function updateVideoTileName(peerId, name) {
  const tile = document.getElementById('video-tile-' + peerId);
  if (tile) {
    const nameEl = tile.querySelector('.participant-name');
    if (nameEl) {
      nameEl.textContent = name;
    }
  }
}

function setupGuestMessageHandlers() {
  app.chunkSender = createChunkSender(peerConnection);

  // Set up progress callback to update UI
  app.chunkSender.onProgress((sent, total, bytesSent) => {
    updateGuestUploadProgress(sent, total, bytesSent);
  });
  const handlers = {
    [MESSAGE_TYPES.START_RECORDING]: onStartRecordingMessage,
    [MESSAGE_TYPES.STOP_RECORDING]: onStopRecordingMessage,
    // Host control commands
    [MESSAGE_TYPES.HOST_CONTROL_CAMERA]: onHostControlCamera,
    [MESSAGE_TYPES.HOST_CONTROL_AUDIO]: onHostControlAudio,
    [MESSAGE_TYPES.HOST_CONTROL_QUALITY]: onHostControlQuality,
    [MESSAGE_TYPES.HOST_CONTROL_DEVICE]: onHostControlDevice,
    [MESSAGE_TYPES.HOST_KICK]: onHostKick,
    // Peer info
    [MESSAGE_TYPES.PEER_INFO]: onPeerInfoMessage,
    // Chat message handlers
    [MESSAGE_TYPES.CHAT_TEXT]: (msg, senderId) => chatManager.handleTextMessage(msg, senderId),
    [MESSAGE_TYPES.CHAT_FILE_START]: (msg, senderId) => chatManager.handleFileStart(msg, senderId),
    [MESSAGE_TYPES.CHAT_FILE_CHUNK]: (msg, senderId) => chatManager.handleFileChunk(msg, senderId),
    [MESSAGE_TYPES.CHAT_FILE_COMPLETE]: (msg, senderId) => chatManager.handleFileComplete(msg, senderId),
    [MESSAGE_TYPES.CHAT_FILE_ERROR]: (msg, senderId) => chatManager.handleFileError(msg, senderId),
    [MESSAGE_TYPES.CHAT_HISTORY_SYNC]: (msg, senderId) => handleChatHistorySync(msg, senderId)
  };
  peerConnection.setMessageHandlers(handlers);
}

function onHostKick(message, senderId) {
  // Verify sender is the host
  if (!senderId || senderId !== app.hostPeerId) {
    logger.warn('Ignoring kick from non-host peer: ' + (senderId?.slice(0, 6) || 'unknown'));
    return;
  }

  logger.info('Kicked by host: ' + message.reason);
  showNotification(message.reason || 'You have been removed from the call', 'warning');

  // Clean up and go back to home
  stopStream(app.recordingStream);
  stopStream(app.callStream);
  peerConnection.closeAll();
  resetToRoleSelect();
}

async function onStartRecordingMessage(message, senderId) {
  // Verify sender is the host
  if (!senderId || senderId !== app.hostPeerId) {
    logger.warn('Ignoring START_RECORDING from non-host: ' + (senderId?.slice(0, 6) || 'unknown'));
    return;
  }

  logger.info('Received START_RECORDING message from host');
  const syncTimestamp = message.syncTimestamp;
  const delay = syncTimestamp - Date.now();

  if (delay > 0) {
    logger.info('Scheduling recording start in ' + delay + 'ms');
    setTimeout(() => {
      startRecording();
    }, delay);
  } else {
    logger.warn('Sync timestamp is in the past, starting immediately');
    startRecording();
  }
}

async function onStopRecordingMessage(message, senderId) {
  // Debug: log both IDs to diagnose authorization issues
  logger.info('STOP_RECORDING received - senderId: ' + senderId?.slice(0, 8) + ', app.hostPeerId: ' + app.hostPeerId?.slice(0, 8));

  // Verify sender is the host
  if (!senderId || senderId !== app.hostPeerId) {
    logger.warn('Ignoring STOP_RECORDING from non-host: ' + (senderId?.slice(0, 6) || 'unknown'));
    return;
  }

  logger.info('Received STOP_RECORDING message from host');
  await stopRecording();

  // Show upload progress UI
  showGuestUploadProgress();

  // Wait for all chunks to be uploaded to host (no timeout - wait until complete)
  if (app.chunkSender) {
    logger.info('Uploading remaining chunks to host...');
    await app.chunkSender.waitForQueueEmpty(0); // 0 = no timeout, wait forever

    // Send UPLOAD_COMPLETE message to host
    const hostPeerId = Array.from(peerConnection.connections.keys())[0];
    if (hostPeerId) {
      const status = app.chunkSender.getStatus();
      peerConnection.sendMessage(hostPeerId, MESSAGE_TYPES.UPLOAD_COMPLETE, {
        guestId: peerConnection.getPeerId(),
        totalChunks: app.chunkSender.totalChunksSent,
        totalBytes: app.chunkSender.totalBytesSent
      });
      logger.info('Sent UPLOAD_COMPLETE to host');
    }

    hideGuestUploadProgress();
    showNotification('Recording uploaded to host!', 'success');
  }
}

async function selectRole(isHost) {
  try {
    // Get and validate name
    const nameInput = document.getElementById('user-name-input');
    const userName = nameInput?.value.trim();

    if (!userName) {
      showNotification('Please enter your name', 'warning');
      nameInput?.focus();
      return;
    }

    app.userName = userName;

    showLoading(true);
    app.isHost = isHost;
    logger.info('Selected role: ' + (isHost ? 'Host' : 'Guest') + ' as "' + userName + '"');
    await peerConnection.initialize(isHost);
    app.peerId = peerConnection.getPeerId();

    // Get dual streams: HIGH quality for recording, LOW quality for call
    const { recordingStream, callStream } = await getDualStreams();
    app.recordingStream = recordingStream;  // 1080p for recording
    app.callStream = callStream;            // 360p for video call
    app.localStream = recordingStream;      // Show high quality in local preview

    // Use LOW quality stream for WebRTC call (fast/responsive)
    peerConnection.setLocalStream(app.callStream);
    app.recordingSessionId = app.peerId + '-' + Date.now();

    logger.info('Dual streams ready: Recording=1080p/50Mbps, Call=360p/low-bitrate');

    if (isHost) {
      showScreen('video-conference');
      initializeHost();
    } else {
      // Pre-fill guest name input if they already entered on home screen
      const guestNameInput = document.getElementById('guest-name-input');
      if (guestNameInput) guestNameInput.value = userName;
      showScreen('guest-join');
    }
    showLoading(false);
  } catch (error) {
    showLoading(false);
    logger.error('Role selection failed', error);
    showError(error.message);
  }
}

async function initializeHost() {
  logger.info('Host initialized, peer ID: ' + app.peerId);

  // Update header
  const roomTitle = document.getElementById('room-title');
  if (roomTitle) roomTitle.textContent = 'You are hosting';

  // Update browser URL with room ID (allows sharing directly from address bar)
  const shareableUrl = generateShareableUrl(app.peerId);
  window.history.replaceState({ roomId: app.peerId }, '', shareableUrl);

  // Show room share section with full code
  showRoomShare(app.peerId);

  setupHostPeerListeners();
  setupHostMessageHandlers();
  setupHostRecordingControls();
  showHostControls();
  addLocalVideo();
  updateConnectionStatus('connected');
  setInterval(updateHostUI, 1000);

  // Initialize chat manager for host
  initializeChatManager();
}

function showRoomShare(roomId) {
  const shareSection = document.getElementById('room-share');
  const codeDisplay = document.getElementById('room-code-display');
  const copyBtn = document.getElementById('copy-room-btn');
  const linkDisplay = document.getElementById('room-link-display');
  const copyLinkBtn = document.getElementById('copy-link-btn');

  // Generate shareable URL
  const shareableUrl = generateShareableUrl(roomId);

  if (shareSection) shareSection.classList.remove('hidden');
  if (codeDisplay) codeDisplay.textContent = roomId;
  if (linkDisplay) linkDisplay.textContent = shareableUrl;

  if (copyBtn) {
    copyBtn.addEventListener('click', () => copyRoomCode(roomId, copyBtn));
  }

  if (copyLinkBtn) {
    copyLinkBtn.addEventListener('click', () => copyShareableLink(shareableUrl, copyLinkBtn));
  }
}

function generateShareableUrl(roomId) {
  const baseUrl = window.location.origin + window.location.pathname;
  return baseUrl + '?room=' + encodeURIComponent(roomId);
}

async function copyShareableLink(url, btn) {
  try {
    await navigator.clipboard.writeText(url);

    // Visual feedback
    btn.classList.add('copied');
    const textEl = btn.querySelector('.copy-text');
    if (textEl) textEl.textContent = 'Copied!';

    showNotification('Invite link copied to clipboard', 'success');

    // Reset after 2 seconds
    setTimeout(() => {
      btn.classList.remove('copied');
      if (textEl) textEl.textContent = 'Copy Link';
    }, 2000);
  } catch (error) {
    logger.error('Failed to copy link', error);
    showNotification('Failed to copy link', 'error');
  }
}

async function copyRoomCode(roomId, btn) {
  try {
    await navigator.clipboard.writeText(roomId);

    // Visual feedback
    btn.classList.add('copied');
    const textEl = btn.querySelector('.copy-text');
    if (textEl) textEl.textContent = 'Copied!';

    showNotification('Room ID copied to clipboard', 'success');

    // Reset after 2 seconds
    setTimeout(() => {
      btn.classList.remove('copied');
      if (textEl) textEl.textContent = 'Copy';
    }, 2000);
  } catch (error) {
    logger.error('Failed to copy room code', error);
    showNotification('Failed to copy', 'error');
  }
}

function setupHostPeerListeners() {
  peerConnection.on('connection', (conn) => {
    if (peerConnection.isAtCapacity()) {
      conn.close();
      return;
    }
    conn.on('open', () => {
      connectionState.setState(conn.peer, CONNECTION_STATES.CONNECTED);
      // Initialize guest state with defaults
      app.guestStates.set(conn.peer, {
        camera: true,
        audio: true,
        quality: 'raw',
        name: null  // Will be set when PEER_INFO is received
      });
      updateGuestCount();
      updateGuestControlList();
    });
    conn.on('close', () => {
      connectionState.setState(conn.peer, CONNECTION_STATES.DISCONNECTED);
      app.guestStates.delete(conn.peer);
      app.peerNames.delete(conn.peer);
      updateGuestCount();
      updateGuestControlList();
    });
  });

  peerConnection.on('call', async (call) => {
    try {
      logger.info('Answering call from: ' + call.peer);
      await peerConnection.answerCall(call);
      // Stream will be added via 'streamAdded' event when received
    } catch (error) {
      logger.error('Failed to answer call', error);
    }
  });

  peerConnection.on('streamAdded', ({ peerId, stream }) => {
    addRemoteVideo(peerId, stream);
  });

  peerConnection.on('streamRemoved', ({ peerId }) => {
    removeRemoteVideo(peerId);
  });
}

function updateHostUI() {
  updateGuestCount();
  updateRecordingStatus();
}

// Track previous peers to avoid unnecessary DOM rebuilds
let previousPeerIds = [];

function forceGuestListRefresh() {
  previousPeerIds = [];
  const connectedPeers = connectionState.getConnectedPeers();
  updateSidebarGuestList(connectedPeers);
}

function updateGuestCount() {
  const connectedPeers = connectionState.getConnectedPeers();
  const count = connectedPeers.length;

  // Update sidebar badge
  const badge = document.getElementById('guest-count-badge');
  if (badge) badge.textContent = count;

  // Update collapsed count
  const collapsedCount = document.getElementById('guest-count-collapsed');
  if (collapsedCount) collapsedCount.textContent = count;

  // Only rebuild guest list if peers changed (avoids closing open dropdowns)
  const currentPeerIds = connectedPeers.slice().sort();
  const peersChanged = currentPeerIds.length !== previousPeerIds.length ||
    currentPeerIds.some((id, i) => id !== previousPeerIds[i]);

  if (peersChanged) {
    previousPeerIds = currentPeerIds;
    updateSidebarGuestList(connectedPeers);
  }
}

function updateSidebarGuestList(connectedPeers) {
  const guestList = document.getElementById('sidebar-guest-list');
  if (!guestList) return;

  if (connectedPeers.length === 0) {
    guestList.innerHTML = '<div class="sidebar-empty">No guests connected</div>';
    return;
  }

  guestList.innerHTML = '';

  for (const peerId of connectedPeers) {
    const shortId = peerId.slice(0, 6);
    const displayName = app.peerNames.get(peerId) || 'Guest ' + shortId;
    const initials = displayName.slice(0, 2).toUpperCase();
    const state = app.guestStates.get(peerId) || { camera: true, audio: true };
    const deviceInfo = app.guestDevices.get(peerId);

    // Build camera options
    let cameraOptions = '<option value="">No cameras</option>';
    if (deviceInfo?.cameras?.length > 0) {
      cameraOptions = deviceInfo.cameras.map(cam =>
        `<option value="${cam.id}" ${cam.id === deviceInfo.selectedCameraId ? 'selected' : ''}>${cam.label || 'Camera'}</option>`
      ).join('');
    }

    // Build mic options
    let micOptions = '<option value="">No mics</option>';
    if (deviceInfo?.mics?.length > 0) {
      micOptions = deviceInfo.mics.map(mic =>
        `<option value="${mic.id}" ${mic.id === deviceInfo.selectedMicId ? 'selected' : ''}>${mic.label || 'Microphone'}</option>`
      ).join('');
    }

    const item = document.createElement('div');
    item.className = 'sidebar-guest-item';
    item.id = 'sidebar-guest-' + shortId;
    item.innerHTML = `
      <div class="sidebar-guest-avatar">${initials}</div>
      <div class="sidebar-guest-info">
        <div class="sidebar-guest-name">${displayName}</div>
        <div class="sidebar-guest-status">
          <span class="status-dot"></span>
          <span>Connected</span>
        </div>
      </div>
      <div class="sidebar-guest-controls">
        <button class="sidebar-guest-btn ${state.camera ? '' : 'muted'}" data-action="camera" data-peer="${peerId}" title="${state.camera ? 'Disable camera' : 'Enable camera'}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="23 7 16 12 23 17 23 7"/>
            <rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
          </svg>
        </button>
        <button class="sidebar-guest-btn ${state.audio ? '' : 'muted'}" data-action="audio" data-peer="${peerId}" title="${state.audio ? 'Mute mic' : 'Unmute mic'}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
            <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
          </svg>
        </button>
        <button class="sidebar-guest-btn kick" data-action="kick" data-peer="${peerId}" title="Kick from call">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
            <polyline points="16 17 21 12 16 7"/>
            <line x1="21" y1="12" x2="9" y2="12"/>
          </svg>
        </button>
      </div>
      <div class="guest-device-control">
        <div class="guest-device-row">
          <span class="guest-device-label">Cam</span>
          <select class="guest-device-select" data-device="camera" data-peer="${peerId}">
            ${cameraOptions}
          </select>
        </div>
        <div class="guest-device-row">
          <span class="guest-device-label">Mic</span>
          <select class="guest-device-select" data-device="mic" data-peer="${peerId}">
            ${micOptions}
          </select>
        </div>
        <div class="guest-device-row">
          <span class="guest-device-label">Quality</span>
          <select class="guest-device-select" data-device="quality" data-peer="${peerId}">
            <option value="raw" ${state.quality === 'raw' ? 'selected' : ''}>RAW (50 Mbps)</option>
            <option value="high" ${state.quality === 'high' ? 'selected' : ''}>High (20 Mbps)</option>
            <option value="medium" ${state.quality === 'medium' ? 'selected' : ''}>Medium (8 Mbps)</option>
            <option value="low" ${state.quality === 'low' ? 'selected' : ''}>Low (2 Mbps)</option>
          </select>
        </div>
      </div>
    `;

    // Add event listeners for control buttons
    const cameraBtn = item.querySelector('[data-action="camera"]');
    const audioBtn = item.querySelector('[data-action="audio"]');
    const kickBtn = item.querySelector('[data-action="kick"]');
    cameraBtn?.addEventListener('click', () => hostControlGuestCamera(peerId));
    audioBtn?.addEventListener('click', () => hostControlGuestAudio(peerId));
    kickBtn?.addEventListener('click', () => kickGuest(peerId));

    // Add event listeners for device selectors
    const cameraSelect = item.querySelector('[data-device="camera"]');
    const micSelect = item.querySelector('[data-device="mic"]');
    const qualitySelect = item.querySelector('[data-device="quality"]');
    cameraSelect?.addEventListener('change', (e) => hostControlGuestDevice(peerId, 'camera', e.target.value));
    micSelect?.addEventListener('change', (e) => hostControlGuestDevice(peerId, 'mic', e.target.value));
    qualitySelect?.addEventListener('change', (e) => hostControlGuestQuality(peerId, e.target.value));

    guestList.appendChild(item);
  }
}

// Called when device list is received from a guest - refreshes the sidebar
function updateGuestControlList() {
  if (!app.isHost) return;
  forceGuestListRefresh();
}

async function joinRoom() {
  try {
    // Get and validate name
    const guestNameInput = document.getElementById('guest-name-input');
    const guestName = guestNameInput?.value.trim();

    if (!guestName) {
      showNotification('Please enter your name', 'warning');
      guestNameInput?.focus();
      return;
    }

    app.userName = guestName;

    const roomIdInput = document.getElementById('room-id-input');
    const roomId = roomIdInput?.value.trim();
    if (!roomId) {
      showNotification('Please enter a room ID', 'warning');
      return;
    }
    showLoading(true);

    // Initialize peer connection and streams if not already done
    // (handles case when user lands directly on guest-join via URL link)
    if (!app.peerId) {
      app.isHost = false;
      await peerConnection.initialize(false);
      app.peerId = peerConnection.getPeerId();

      const { recordingStream, callStream } = await getDualStreams();
      app.recordingStream = recordingStream;
      app.callStream = callStream;
      app.localStream = recordingStream;
      peerConnection.setLocalStream(app.callStream);
      app.recordingSessionId = app.peerId + '-' + Date.now();

      logger.info('Initialized peer connection for direct URL join');
    }

    // Set up message handlers BEFORE connecting so they're ready when connection opens
    setupGuestMessageHandlers();

    const { stream, conn } = await peerConnection.connectToPeer(roomId);
    app.remoteStreams.set(roomId, stream);
    app.hostPeerId = roomId;  // Explicitly track the host peer ID for authorization

    // Wait for data connection to be fully open before sending messages
    const connectionReady = await waitForDataConnection(roomId);

    if (!connectionReady) {
      logger.warn('Data connection timeout - name sync may be delayed');
      showNotification('Connected but name sync delayed', 'warning');
    }

    // Send our name to the host
    peerConnection.sendMessage(roomId, MESSAGE_TYPES.PEER_INFO, {
      peerId: app.peerId,
      name: app.userName
    });

    // Enumerate devices and send list to host
    await enumerateDevices();
    await sendDeviceListToHost();

    // Store host name (will be updated when we receive their PEER_INFO)
    app.peerNames.set(roomId, 'Host');

    showLoading(false);
    showScreen('video-conference');
    addLocalVideo();
    addRemoteVideo(roomId, stream);
    updateConnectionStatus('connected');
    setupGuestDisconnectHandler(roomId);

    // Initialize chat manager for guest
    initializeChatManager();

    logger.info('Successfully joined room as "' + app.userName + '"');
  } catch (error) {
    showLoading(false);
    logger.error('Failed to join room', error);
    showNotification(error.message, 'error');
    // Clear URL parameter on failed join to prevent confusion on refresh
    clearRoomFromUrl();
  }
}

function setupGuestDisconnectHandler(hostId) {
  // Listen for host disconnect
  peerConnection.on('streamRemoved', async ({ peerId }) => {
    if (peerId === hostId) {
      logger.info('Host disconnected, ending call');
      showNotification('Host ended the call', 'warning');
      await handleGuestDisconnect();
    }
  });

  // Also listen for connection close
  const conn = peerConnection.getConnection(hostId);
  if (conn) {
    conn.on('close', async () => {
      logger.info('Connection to host closed');
      await handleGuestDisconnect();
    });
  }
}

async function handleGuestDisconnect() {
  try {
    // Stop recording if active
    if (recordingState.isRecording()) {
      logger.info('Stopping guest recording due to disconnect');
      await stopRecording();
    }

    // Stop local stream
    stopStream(app.localStream);
    hideRecordingStats();

    // Update recording info
    const infoEl = document.getElementById('recording-info');
    if (infoEl && app.recordingSessionId) {
      infoEl.textContent = 'Session: ' + app.recordingSessionId.slice(0, 20) + '...';
    }

    // Show recordings screen
    await openRecordingsScreen(true);
  } catch (error) {
    logger.error('Error handling guest disconnect', error);
    resetToRoleSelect();
  }
}

function addRemoteVideo(peerId, stream) {
  logger.info('Adding remote video for: ' + peerId);

  if (!stream) {
    logger.error('No stream provided for remote video: ' + peerId);
    return;
  }

  const videoGrid = document.getElementById('video-grid');
  if (!videoGrid) {
    logger.error('Video grid not found');
    return;
  }

  // Get name from stored peer names, or use default
  const displayName = app.peerNames.get(peerId) || (app.isHost ? 'Guest' : 'Host');

  let tile = document.getElementById('video-tile-' + peerId);
  if (!tile) {
    tile = document.createElement('div');
    tile.id = 'video-tile-' + peerId;
    tile.className = 'video-tile remote';
    tile.innerHTML = `
      <video autoplay playsinline></video>
      <div class="video-info">
        <div class="participant-name">${displayName}</div>
      </div>
    `;
    videoGrid.appendChild(tile);
    logger.info('Created video tile for: ' + peerId + ' (' + displayName + ')');
  }

  const video = tile.querySelector('video');
  if (video) {
    video.srcObject = stream;
    // Respect current speaker setting
    video.muted = !app.isSpeakerEnabled;
    logger.info('Stream attached to video element for: ' + peerId + ' (tracks: ' + stream.getTracks().length + ')');
  }

  app.remoteStreams.set(peerId, stream);
  updateGridLayout();
}

function removeRemoteVideo(peerId) {
  const tile = document.getElementById('video-tile-' + peerId);
  if (tile) {
    tile.remove();
    app.remoteStreams.delete(peerId);
    updateGridLayout();
  }
}

function addLocalVideo() {
  const videoGrid = document.getElementById('video-grid');
  if (!videoGrid) {
    logger.error('Video grid not found');
    return;
  }
  if (!app.localStream) {
    logger.error('Local stream not available');
    return;
  }

  // Display user's name with "(You)" suffix
  const displayName = app.userName ? app.userName + ' (You)' : 'You';

  let tile = document.getElementById('video-tile-local');
  if (!tile) {
    tile = document.createElement('div');
    tile.id = 'video-tile-local';
    tile.className = 'video-tile local';
    tile.innerHTML = `
      <video autoplay playsinline muted></video>
      <div class="video-info">
        <div class="participant-name">${displayName}</div>
      </div>
    `;
    videoGrid.appendChild(tile);
  } else {
    // Update name if tile already exists
    const nameEl = tile.querySelector('.participant-name');
    if (nameEl) nameEl.textContent = displayName;
  }

  const video = tile.querySelector('video');
  if (video) {
    video.srcObject = app.localStream;
    logger.info('Local video stream attached');
  }
  updateGridLayout();
}

function updateGridLayout() {
  const videoGrid = document.getElementById('video-grid');
  if (!videoGrid) return;
  const count = videoGrid.children.length;
  for (let i = 1; i <= 6; i++) {
    videoGrid.classList.remove('count-' + i);
  }
  videoGrid.classList.add('count-' + Math.min(count, 6));
}

function toggleAudio() {
  app.isAudioEnabled = !app.isAudioEnabled;
  // Mute both streams (recording and call)
  setAudioEnabled(app.recordingStream, app.isAudioEnabled);
  setAudioEnabled(app.callStream, app.isAudioEnabled);
  const btn = document.getElementById('mute-audio-btn');
  if (btn) {
    btn.classList.toggle('muted', !app.isAudioEnabled);
    btn.setAttribute('aria-pressed', !app.isAudioEnabled);
    btn.setAttribute('aria-label', app.isAudioEnabled ? 'Mute microphone' : 'Unmute microphone');
    // Toggle icon visibility
    const micIcon = btn.querySelector('.icon-mic');
    const micOffIcon = btn.querySelector('.icon-mic-off');
    if (micIcon) micIcon.classList.toggle('hidden', !app.isAudioEnabled);
    if (micOffIcon) micOffIcon.classList.toggle('hidden', app.isAudioEnabled);
  }
}

function toggleVideo() {
  app.isVideoEnabled = !app.isVideoEnabled;
  // Toggle both streams (recording and call)
  setVideoEnabled(app.recordingStream, app.isVideoEnabled);
  setVideoEnabled(app.callStream, app.isVideoEnabled);
  const btn = document.getElementById('mute-video-btn');
  if (btn) {
    btn.classList.toggle('muted', !app.isVideoEnabled);
    btn.setAttribute('aria-pressed', !app.isVideoEnabled);
    btn.setAttribute('aria-label', app.isVideoEnabled ? 'Turn off camera' : 'Turn on camera');
    // Toggle icon visibility
    const videoIcon = btn.querySelector('.icon-video');
    const videoOffIcon = btn.querySelector('.icon-video-off');
    if (videoIcon) videoIcon.classList.toggle('hidden', !app.isVideoEnabled);
    if (videoOffIcon) videoOffIcon.classList.toggle('hidden', app.isVideoEnabled);
  }
}

function toggleSpeaker() {
  app.isSpeakerEnabled = !app.isSpeakerEnabled;

  // Mute/unmute all remote video elements
  const videoGrid = document.getElementById('video-grid');
  if (videoGrid) {
    const remoteVideos = videoGrid.querySelectorAll('.video-tile.remote video');
    remoteVideos.forEach(video => {
      video.muted = !app.isSpeakerEnabled;
    });
  }

  const btn = document.getElementById('mute-speaker-btn');
  if (btn) {
    btn.classList.toggle('muted', !app.isSpeakerEnabled);
    btn.setAttribute('aria-pressed', !app.isSpeakerEnabled);
    btn.setAttribute('aria-label', app.isSpeakerEnabled ? 'Mute speaker' : 'Unmute speaker');
    // Toggle icon visibility
    const speakerIcon = btn.querySelector('.icon-speaker');
    const speakerOffIcon = btn.querySelector('.icon-speaker-off');
    if (speakerIcon) speakerIcon.classList.toggle('hidden', !app.isSpeakerEnabled);
    if (speakerOffIcon) speakerOffIcon.classList.toggle('hidden', app.isSpeakerEnabled);
  }

  logger.info('Speaker ' + (app.isSpeakerEnabled ? 'unmuted' : 'muted'));
}

// Store original camera track for restoring after screen share
let originalCameraTrack = null;

async function toggleScreenShare() {
  if (app.isScreenSharing) {
    // Stop screen sharing
    await stopScreenShare();
  } else {
    // Start screen sharing
    try {
      logger.info('Starting screen share...');
      app.screenStream = await getScreenStream();

      // Handle user stopping screen share via browser UI
      app.screenStream.getVideoTracks()[0].onended = () => {
        logger.info('Screen share ended by user');
        stopScreenShare();
      };

      // Store original camera track before replacing
      if (app.callStream) {
        originalCameraTrack = app.callStream.getVideoTracks()[0];
      }

      // Replace video track in peer connections with screen share
      const screenTrack = app.screenStream.getVideoTracks()[0];
      if (screenTrack) {
        await peerConnection.replaceVideoTrack(screenTrack);
        logger.info('Screen share track sent to peers');
      }

      // Update local video preview to show screen share
      const localTile = document.getElementById('video-tile-local');
      const localVideo = localTile?.querySelector('video');
      if (localVideo) {
        localVideo.srcObject = app.screenStream;
      }
      // Disable mirroring for screen share
      if (localTile) {
        localTile.classList.add('screen-sharing');
      }

      app.isScreenSharing = true;
      updateScreenShareButton(true);

      // If recording is active, start recording the screen share too
      if (recordingState.isRecording()) {
        try {
          // Clean up any existing screen recorder first (defensive programming)
          if (app.screenRecorder && app.screenRecorder.isRecording) {
            logger.warn('Existing screen recorder found, cleaning up before starting new one');
            await app.screenRecorder.stop();
            app.screenRecorder = null;
            app.screenRecordingSessionId = null;
          }

          // Validate screen stream before starting recorder
          const screenVideoTrack = app.screenStream.getVideoTracks()[0];
          if (!screenVideoTrack || screenVideoTrack.readyState === 'ended') {
            logger.error('Screen stream track ended before recorder could start');
            throw new Error('Screen stream not available');
          }

          app.screenRecordingSessionId = app.peerId + '-screen-' + Date.now();
          app.screenRecorder = createRecorder();

          await storeSessionMetadata(app.screenRecordingSessionId, {
            source: 'local',
            label: 'Screen Share (started mid-recording)',
            recordingType: 'Screen Share',
            startTime: Date.now(),
            parentSessionId: app.recordingSessionId
          });

          logger.info('Starting screen recording for mid-session screen share');
          app.screenRecorder.start(app.screenStream, async (chunk) => {
            try {
              await addChunk(app.screenRecordingSessionId, chunk);
              recordingStats.updateChunk(app.screenRecordingSessionId, chunk.size);
              const sizeMB = (chunk.size / (1024 * 1024)).toFixed(2);
              logger.info('Screen chunk stored: ' + sizeMB + ' MB');
            } catch (error) {
              logger.error('Failed to store screen chunk', error);
            }
          });
        } catch (error) {
          logger.error('Failed to start screen recording during screen share', error);
          app.screenRecorder = null;
          app.screenRecordingSessionId = null;
          // Don't block screen sharing if recording fails
        }
      }

      const hasSystemAudio = app.screenStream.getAudioTracks().length > 0;
      const audioMsg = hasSystemAudio ? 'with system audio' : '(no system audio - enable "Share audio" in Chrome)';
      showNotification('Screen sharing started ' + audioMsg, 'success');
      logger.info('Screen share active ' + audioMsg);
    } catch (error) {
      logger.error('Failed to start screen share', error);

      // Clean up on error
      if (app.screenStream) {
        stopStream(app.screenStream);
        app.screenStream = null;
      }
      originalCameraTrack = null;
      app.isScreenSharing = false;
      updateScreenShareButton(false);

      const localTile = document.getElementById('video-tile-local');
      if (localTile) {
        localTile.classList.remove('screen-sharing');
        const localVideo = localTile.querySelector('video');
        if (localVideo) {
          // Check stream validity before restoring
          if (app.recordingStream && app.recordingStream.getVideoTracks().length > 0) {
            localVideo.srcObject = app.recordingStream;
          } else {
            localVideo.srcObject = null;  // Clear broken stream
          }
        }
      }

      showNotification('Screen share failed: ' + error.message, 'error');
    }
  }
}

async function stopScreenShare() {
  // Restore camera track in peer connections
  if (originalCameraTrack && originalCameraTrack.readyState !== 'ended') {
    await peerConnection.replaceVideoTrack(originalCameraTrack);
    logger.info('Camera track restored to peers');
  } else if (app.callStream) {
    // If original track ended, get new one from callStream
    const cameraTrack = app.callStream.getVideoTracks()[0];
    if (cameraTrack) {
      await peerConnection.replaceVideoTrack(cameraTrack);
      logger.info('Camera track restored to peers (new track)');
    }
  }
  originalCameraTrack = null;

  // Restore local video preview to camera
  const localTile = document.getElementById('video-tile-local');
  const localVideo = localTile?.querySelector('video');
  if (localVideo && app.recordingStream) {
    localVideo.srcObject = app.recordingStream;
  }
  // Re-enable mirroring for camera
  if (localTile) {
    localTile.classList.remove('screen-sharing');
  }

  // Stop screen recording if it was started during this screen share session
  if (app.screenRecorder && app.screenRecorder.isRecording) {
    logger.info('Stopping screen recording due to screen share ending');
    await app.screenRecorder.stop();
    app.screenRecorder = null;
    app.screenRecordingSessionId = null;
  }

  if (app.screenStream) {
    stopStream(app.screenStream);
    app.screenStream = null;
  }
  app.isScreenSharing = false;
  updateScreenShareButton(false);
  logger.info('Screen share stopped');
}

function updateScreenShareButton(isSharing) {
  const btn = document.getElementById('screen-share-btn');
  if (btn) {
    btn.classList.toggle('active', isSharing);
    btn.setAttribute('aria-pressed', isSharing);
    btn.setAttribute('aria-label', isSharing ? 'Stop screen share' : 'Share screen');
    // Toggle icon visibility
    const screenIcon = btn.querySelector('.icon-screen');
    const screenOffIcon = btn.querySelector('.icon-screen-off');
    if (screenIcon) screenIcon.classList.toggle('hidden', isSharing);
    if (screenOffIcon) screenOffIcon.classList.toggle('hidden', !isSharing);
  }
}

async function startRecording() {
  logger.info('Starting RAW quality recording...');
  recordingState.startRecordingConnected(app.recordingSessionId);
  app.chunkCounter = 0;
  app.screenChunkCounter = 0;
  app.isUploadingToHost = !app.isHost;  // Guest will be uploading
  showRecordingStats();
  updateRecordButton();  // Sync button state when recording actually starts

  // === RECORDING 1: Camera + Mic (HIGH QUALITY - 1080p/50Mbps) ===
  const cameraLabel = app.isHost ? 'Host Camera + Mic (RAW)' : 'Guest Camera + Mic (RAW)';
  await storeSessionMetadata(app.recordingSessionId, {
    source: 'local',
    label: cameraLabel,
    recordingType: 'Camera + Mic (RAW 50Mbps)',
    startTime: Date.now()
  });

  // Use HIGH QUALITY recordingStream (not the low-quality callStream)
  const preset = QUALITY_PRESETS[app.recordingQuality];
  logger.info('Starting camera recording: ' + cameraLabel + ' [' + preset.label + ']');
  streamRecorder.start(app.recordingStream, async (chunk) => {
    try {
      await addChunk(app.recordingSessionId, chunk);
      const size = await getRecordingSize(app.recordingSessionId);
      updateRecordingStatus(size);
      recordingStats.updateChunk(app.recordingSessionId, chunk.size);

      // If guest, stream recording to host (runs in background)
      if (!app.isHost && app.chunkSender) {
        const chunkData = {
          chunkIndex: app.chunkCounter,
          blob: chunk,
          sessionId: app.recordingSessionId
        };
        app.chunkSender.enqueue(chunkData);
        app.chunkCounter++;
        logger.info('Chunk queued for upload: ' + (chunk.size / (1024 * 1024)).toFixed(2) + ' MB [' + preset.label + ']');
      }
    } catch (error) {
      logger.error('Failed to store camera chunk', error);
    }
  }, app.recordingQuality);

  // === RECORDING 2: Screen + System Audio (if screen sharing) ===
  if (app.isScreenSharing && app.screenStream) {
    app.screenRecordingSessionId = app.peerId + '-screen-' + Date.now();
    app.screenRecorder = createRecorder();

    await storeSessionMetadata(app.screenRecordingSessionId, {
      source: 'local',
      label: 'Screen + System Audio',
      recordingType: 'Screen Share',
      startTime: Date.now()
    });

    logger.info('Starting screen recording: Screen + System Audio');
    app.screenRecorder.start(app.screenStream, async (chunk) => {
      try {
        await addChunk(app.screenRecordingSessionId, chunk);
        recordingStats.updateChunk(app.screenRecordingSessionId, chunk.size);
        const sizeMB = (chunk.size / (1024 * 1024)).toFixed(2);
        logger.info('Screen chunk stored: ' + sizeMB + ' MB');
      } catch (error) {
        logger.error('Failed to store screen chunk', error);
      }
    });
  }

  addLocalVideo();
}

async function stopRecording() {
  if (!recordingState.isRecording()) return;
  logger.info('Stopping recording...');
  recordingState.stopRecording();

  // Stop camera recording
  await streamRecorder.stop();
  logger.info('Camera recording stopped');

  // Stop screen recording if active
  if (app.screenRecorder) {
    await app.screenRecorder.stop();
    logger.info('Screen recording stopped');
    app.screenRecorder = null;
    app.screenRecordingSessionId = null;
  }
}

function updateRecordingStatus(size) {
  if (!recordingState.isRecording()) return;
  const indicator = document.getElementById('recording-status');
  if (indicator && size > 0) {
    indicator.classList.remove('hidden');
    // Preserve the dot element and update text
    const dotEl = indicator.querySelector('.dot');
    indicator.innerHTML = '';
    if (dotEl) indicator.appendChild(dotEl);
    indicator.appendChild(document.createTextNode(' Recording (' + formatSize(size) + ')'));
  }
}

// ============================================================================
// Upload/Receive Progress UI
// ============================================================================

function showGuestUploadProgress() {
  const panel = document.getElementById('upload-progress-panel');
  if (panel) {
    panel.classList.remove('hidden');
    // Reset progress
    const fill = document.getElementById('upload-progress-fill');
    const chunks = document.getElementById('upload-chunks-sent');
    const bytes = document.getElementById('upload-bytes-sent');
    if (fill) fill.style.width = '0%';
    if (chunks) chunks.textContent = '0/0 chunks';
    if (bytes) bytes.textContent = '0 MB';
  }
}

function hideGuestUploadProgress() {
  const panel = document.getElementById('upload-progress-panel');
  if (panel) panel.classList.add('hidden');
}

function updateGuestUploadProgress(sent, total, bytesSent) {
  const fill = document.getElementById('upload-progress-fill');
  const chunks = document.getElementById('upload-chunks-sent');
  const bytes = document.getElementById('upload-bytes-sent');

  const percent = total > 0 ? (sent / total) * 100 : 0;
  const mbSent = (bytesSent / (1024 * 1024)).toFixed(2);

  if (fill) fill.style.width = percent + '%';
  if (chunks) chunks.textContent = sent + '/' + total + ' chunks';
  if (bytes) bytes.textContent = mbSent + ' MB';
}

function showGuestReceiveProgress() {
  const panel = document.getElementById('receive-progress-panel');
  if (panel) {
    panel.classList.remove('hidden');
    // Clear existing guest items
    const guestsContainer = document.getElementById('receive-progress-guests');
    if (guestsContainer) guestsContainer.innerHTML = '';
  }
}

function hideGuestReceiveProgress() {
  const panel = document.getElementById('receive-progress-panel');
  if (panel) panel.classList.add('hidden');
}

function updateHostReceiveProgress(guestId, chunksReceived, bytesReceived, isComplete = false) {
  // Update floating panel (existing behavior)
  updateFloatingReceiveProgress(guestId, chunksReceived, bytesReceived, isComplete);

  // Update sidebar upload list
  updateSidebarUploadProgress(guestId, chunksReceived, bytesReceived, isComplete);
}

function updateFloatingReceiveProgress(guestId, chunksReceived, bytesReceived, isComplete = false) {
  const guestsContainer = document.getElementById('receive-progress-guests');
  if (!guestsContainer) return;

  const shortId = guestId.slice(0, 6);
  let item = document.getElementById('guest-progress-' + shortId);

  // Create item if doesn't exist
  if (!item) {
    item = document.createElement('div');
    item.id = 'guest-progress-' + shortId;
    item.className = 'guest-progress-item';
    item.innerHTML = `
      <div class="guest-progress-label">
        <span class="guest-name">Guest ${shortId}</span>
        <span class="guest-status">Receiving...</span>
      </div>
      <div class="guest-progress-bar">
        <div class="guest-progress-fill"></div>
      </div>
    `;
    guestsContainer.appendChild(item);
  }

  const statusEl = item.querySelector('.guest-status');
  const fillEl = item.querySelector('.guest-progress-fill');

  if (isComplete) {
    // Mark as complete
    if (statusEl) {
      statusEl.textContent = 'Complete!';
      statusEl.classList.add('complete');
    }
    if (fillEl) {
      fillEl.style.width = '100%';
      fillEl.classList.add('complete');
    }
  } else {
    // Update progress
    const mbReceived = (bytesReceived / (1024 * 1024)).toFixed(2);
    if (statusEl) statusEl.textContent = chunksReceived + ' chunks (' + mbReceived + ' MB)';
    // We don't know total, so show indeterminate progress
    if (fillEl && chunksReceived > 0) {
      // Animate based on chunks received (cap at 90% until complete)
      const percent = Math.min(chunksReceived * 10, 90);
      fillEl.style.width = percent + '%';
    }
  }
}

function updateSidebarUploadProgress(guestId, chunksReceived, bytesReceived, isComplete = false) {
  const uploadList = document.getElementById('sidebar-upload-list');
  const uploadsSection = document.getElementById('sidebar-uploads-section');
  if (!uploadList) return;

  // Show uploads section when there's activity
  if (uploadsSection && chunksReceived > 0) {
    uploadsSection.classList.remove('hidden');
  }

  const shortId = guestId.slice(0, 6);
  const displayName = app.peerNames.get(guestId) || 'Guest ' + shortId;
  let item = document.getElementById('sidebar-upload-' + shortId);

  // Create item if doesn't exist
  if (!item) {
    item = document.createElement('div');
    item.id = 'sidebar-upload-' + shortId;
    item.className = 'sidebar-upload-item';
    item.innerHTML = `
      <div class="sidebar-upload-header">
        <span class="sidebar-upload-name">${displayName}</span>
        <div class="sidebar-upload-status">
          <span class="sidebar-upload-percent">0%</span>
        </div>
      </div>
      <div class="sidebar-upload-progress">
        <div class="sidebar-upload-fill"></div>
      </div>
      <div class="sidebar-upload-meta">
        <span class="sidebar-upload-chunks">0 chunks</span>
        <span class="sidebar-upload-size">0 MB</span>
      </div>
    `;
    uploadList.appendChild(item);
  }

  const percentEl = item.querySelector('.sidebar-upload-percent');
  const fillEl = item.querySelector('.sidebar-upload-fill');
  const sizeEl = item.querySelector('.sidebar-upload-size');
  const chunksEl = item.querySelector('.sidebar-upload-chunks');
  const statusEl = item.querySelector('.sidebar-upload-status');

  if (isComplete) {
    // Mark as complete with green check
    item.classList.add('complete');
    if (fillEl) fillEl.style.width = '100%';
    if (percentEl) percentEl.remove();
    if (statusEl && !statusEl.querySelector('.sidebar-upload-check')) {
      statusEl.innerHTML = `
        <svg class="sidebar-upload-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"/>
        </svg>
      `;
    }
    if (chunksEl) chunksEl.textContent = 'Complete';
    if (sizeEl) sizeEl.textContent = (bytesReceived / (1024 * 1024)).toFixed(1) + ' MB';
  } else {
    // Update progress
    const mbReceived = (bytesReceived / (1024 * 1024)).toFixed(1);
    // Estimate percentage (cap at 95% until complete since we don't know total)
    const percent = Math.min(chunksReceived * 5, 95);

    if (percentEl) percentEl.textContent = percent + '%';
    if (fillEl) fillEl.style.width = percent + '%';
    if (chunksEl) chunksEl.textContent = chunksReceived + ' chunks';
    if (sizeEl) sizeEl.textContent = mbReceived + ' MB';
  }
}

// ============================================================================
// Guest Control (Host Only) - Now integrated into Sidebar
// ============================================================================

function hostControlGuestCamera(guestId) {
  const state = app.guestStates.get(guestId);
  if (!state) return;

  state.camera = !state.camera;
  app.guestStates.set(guestId, state);

  // Send control message to guest
  peerConnection.sendMessage(guestId, MESSAGE_TYPES.HOST_CONTROL_CAMERA, {
    enabled: state.camera
  });

  logger.info('Host toggled camera for guest ' + guestId.slice(0, 6) + ': ' + (state.camera ? 'ON' : 'OFF'));

  // Update sidebar button
  const shortId = guestId.slice(0, 6);
  const btn = document.querySelector('#sidebar-guest-' + shortId + ' [data-action="camera"]');
  if (btn) {
    btn.classList.toggle('muted', !state.camera);
    btn.title = state.camera ? 'Disable camera' : 'Enable camera';
  }
}

function hostControlGuestAudio(guestId) {
  const state = app.guestStates.get(guestId);
  if (!state) return;

  state.audio = !state.audio;
  app.guestStates.set(guestId, state);

  // Send control message to guest
  peerConnection.sendMessage(guestId, MESSAGE_TYPES.HOST_CONTROL_AUDIO, {
    enabled: state.audio
  });

  logger.info('Host toggled audio for guest ' + guestId.slice(0, 6) + ': ' + (state.audio ? 'ON' : 'OFF'));

  // Update sidebar button
  const shortId = guestId.slice(0, 6);
  const btn = document.querySelector('#sidebar-guest-' + shortId + ' [data-action="audio"]');
  if (btn) {
    btn.classList.toggle('muted', !state.audio);
    btn.title = state.audio ? 'Mute mic' : 'Unmute mic';
  }
}

function kickGuest(guestId) {
  const name = app.peerNames.get(guestId) || guestId.slice(0, 6);

  if (!confirm('Kick ' + name + ' from the call?')) {
    return;
  }

  // Send kick message to guest
  peerConnection.sendMessage(guestId, MESSAGE_TYPES.HOST_KICK, {
    reason: 'You have been removed from the call by the host.'
  });

  // Close the connection after a short delay to allow message delivery
  setTimeout(() => {
    peerConnection.disconnectPeer(guestId);
    removeRemoteVideo(guestId);
    app.guestStates.delete(guestId);
    app.peerNames.delete(guestId);
    app.guestDevices.delete(guestId);
    forceGuestListRefresh();
    logger.info('Kicked guest: ' + name);
    showNotification('Removed ' + name + ' from call', 'info');
  }, 300);
}

function hostControlGuestQuality(guestId, quality) {
  const state = app.guestStates.get(guestId);
  if (!state) return;

  state.quality = quality;
  app.guestStates.set(guestId, state);

  // Send control message to guest
  peerConnection.sendMessage(guestId, MESSAGE_TYPES.HOST_CONTROL_QUALITY, {
    quality: quality
  });

  const preset = QUALITY_PRESETS[quality];
  logger.info('Host changed quality for guest ' + guestId.slice(0, 6) + ': ' + preset.label);
  showNotification('Guest ' + guestId.slice(0, 6) + ' quality: ' + preset.label, 'info');
}

// Guest-side handlers for host controls
function onHostControlCamera(message, senderId) {
  // Verify sender is the host
  if (!senderId || senderId !== app.hostPeerId) {
    logger.warn('Ignoring camera control from non-host: ' + (senderId?.slice(0, 6) || 'unknown'));
    return;
  }

  const enabled = message.enabled;
  logger.info('Host ' + (enabled ? 'enabled' : 'disabled') + ' my camera');

  app.isVideoEnabled = enabled;
  setVideoEnabled(app.recordingStream, enabled);
  setVideoEnabled(app.callStream, enabled);

  // Update local UI
  const btn = document.getElementById('mute-video-btn');
  if (btn) {
    btn.classList.toggle('muted', !enabled);
    btn.setAttribute('aria-pressed', !enabled);
    const videoIcon = btn.querySelector('.icon-video');
    const videoOffIcon = btn.querySelector('.icon-video-off');
    if (videoIcon) videoIcon.classList.toggle('hidden', !enabled);
    if (videoOffIcon) videoOffIcon.classList.toggle('hidden', enabled);
  }

  showNotification('Host ' + (enabled ? 'enabled' : 'disabled') + ' your camera', 'info');
}

function onHostControlAudio(message, senderId) {
  // Verify sender is the host
  if (!senderId || senderId !== app.hostPeerId) {
    logger.warn('Ignoring audio control from non-host: ' + (senderId?.slice(0, 6) || 'unknown'));
    return;
  }

  const enabled = message.enabled;
  logger.info('Host ' + (enabled ? 'enabled' : 'disabled') + ' my microphone');

  app.isAudioEnabled = enabled;
  setAudioEnabled(app.recordingStream, enabled);
  setAudioEnabled(app.callStream, enabled);

  // Update local UI
  const btn = document.getElementById('mute-audio-btn');
  if (btn) {
    btn.classList.toggle('muted', !enabled);
    btn.setAttribute('aria-pressed', !enabled);
    const micIcon = btn.querySelector('.icon-mic');
    const micOffIcon = btn.querySelector('.icon-mic-off');
    if (micIcon) micIcon.classList.toggle('hidden', !enabled);
    if (micOffIcon) micOffIcon.classList.toggle('hidden', enabled);
  }

  showNotification('Host ' + (enabled ? 'enabled' : 'disabled') + ' your microphone', 'info');
}

async function onHostControlQuality(message, senderId) {
  // Verify sender is the host
  if (!senderId || senderId !== app.hostPeerId) {
    logger.warn('Ignoring quality control from non-host: ' + (senderId?.slice(0, 6) || 'unknown'));
    return;
  }

  const quality = message.quality;
  const preset = QUALITY_PRESETS[quality];

  if (!preset) {
    logger.warn('Unknown quality preset: ' + quality);
    return;
  }

  logger.info('Host changed my recording quality to: ' + preset.label);
  app.recordingQuality = quality;

  // Change recording quality if currently recording
  if (recordingState.isRecording()) {
    await streamRecorder.changeQuality(quality);
  }

  showNotification('Recording quality changed to ' + preset.label, 'info');
}

// ============================================================================
// Device Dropdown Menus
// ============================================================================

let activeDeviceMenu = null;

function toggleDeviceMenu(type, event) {
  event.stopPropagation();
  const menuId = type + '-menu';
  const btnId = type + '-menu-btn';
  const menu = document.getElementById(menuId);
  const btn = document.getElementById(btnId);

  if (!menu || !btn) return;

  const isOpen = !menu.classList.contains('hidden');

  // Close all menus first
  closeAllDeviceMenus();

  if (!isOpen) {
    // Populate and open this menu
    populateDeviceMenu(type);
    menu.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
    activeDeviceMenu = type;
  }
}

function closeAllDeviceMenus() {
  ['mic', 'camera', 'speaker'].forEach(type => {
    const menu = document.getElementById(type + '-menu');
    const btn = document.getElementById(type + '-menu-btn');
    if (menu) menu.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  });
  activeDeviceMenu = null;
}

async function populateDeviceMenu(type) {
  const listId = type + '-menu-list';
  const list = document.getElementById(listId);
  if (!list) return;

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    let filteredDevices = [];
    let currentDeviceId = null;

    if (type === 'mic') {
      filteredDevices = devices.filter(d => d.kind === 'audioinput');
      currentDeviceId = app.selectedDevices.micId ||
        app.localStream?.getAudioTracks()[0]?.getSettings()?.deviceId;
    } else if (type === 'camera') {
      filteredDevices = devices.filter(d => d.kind === 'videoinput');
      currentDeviceId = app.selectedDevices.cameraId ||
        app.localStream?.getVideoTracks()[0]?.getSettings()?.deviceId;
    } else if (type === 'speaker') {
      filteredDevices = devices.filter(d => d.kind === 'audiooutput');
      currentDeviceId = app.selectedDevices.speakerId || 'default';
    }

    if (filteredDevices.length === 0) {
      list.innerHTML = '<div class="device-menu-empty">No devices found</div>';
      return;
    }

    list.innerHTML = '';
    filteredDevices.forEach((device, index) => {
      const isSelected = device.deviceId === currentDeviceId;
      const label = device.label || `${type.charAt(0).toUpperCase() + type.slice(1)} ${index + 1}`;

      const item = document.createElement('button');
      item.className = 'device-menu-item' + (isSelected ? ' selected' : '');
      item.innerHTML = `<span class="device-menu-item-label">${label}</span>`;
      item.addEventListener('click', () => selectDevice(type, device.deviceId));
      list.appendChild(item);
    });
  } catch (error) {
    logger.error('Failed to enumerate devices:', error);
    list.innerHTML = '<div class="device-menu-empty">Failed to load devices</div>';
  }
}

async function selectDevice(type, deviceId) {
  closeAllDeviceMenus();

  try {
    if (type === 'mic') {
      await switchMicrophone(deviceId);
    } else if (type === 'camera') {
      await switchCamera(deviceId);
    } else if (type === 'speaker') {
      await switchSpeaker(deviceId);
    }
    showNotification(`${type.charAt(0).toUpperCase() + type.slice(1)} switched`, 'success');
  } catch (error) {
    logger.error(`Failed to switch ${type}:`, error);
    showNotification(`Failed to switch ${type}`, 'error');
  }
}

async function enumerateDevices() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();

    app.availableDevices.cameras = devices.filter(d => d.kind === 'videoinput');
    app.availableDevices.mics = devices.filter(d => d.kind === 'audioinput');
    app.availableDevices.speakers = devices.filter(d => d.kind === 'audiooutput');

    logger.info('Found devices: ' + app.availableDevices.cameras.length + ' cameras, ' +
      app.availableDevices.mics.length + ' mics, ' + app.availableDevices.speakers.length + ' speakers');

    return app.availableDevices;
  } catch (error) {
    logger.error('Failed to enumerate devices', error);
    return { cameras: [], mics: [], speakers: [] };
  }
}

async function switchCamera(deviceId) {
  if (!deviceId) return;

  try {
    logger.info('Switching camera to: ' + deviceId);
    app.selectedDevices.cameraId = deviceId;

    // Get new video stream with selected camera
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false
    });

    const newVideoTrack = newStream.getVideoTracks()[0];

    // Replace video track in recording stream
    if (app.recordingStream) {
      const oldTrack = app.recordingStream.getVideoTracks()[0];
      app.recordingStream.removeTrack(oldTrack);
      app.recordingStream.addTrack(newVideoTrack.clone());
      oldTrack.stop();
    }

    // Replace video track in call stream (get lower quality)
    if (app.callStream) {
      const lowResStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 360 } },
        audio: false
      });
      const oldTrack = app.callStream.getVideoTracks()[0];
      app.callStream.removeTrack(oldTrack);
      app.callStream.addTrack(lowResStream.getVideoTracks()[0]);
      oldTrack.stop();

      // Update WebRTC connection with new track
      await peerConnection.replaceVideoTrack(app.callStream.getVideoTracks()[0]);
    }

    // Update local video display
    const localVideo = document.querySelector('#video-tile-local video');
    if (localVideo && app.recordingStream) {
      localVideo.srcObject = app.recordingStream;
    }

    showNotification('Camera switched', 'success');
    logger.info('Camera switched successfully');
  } catch (error) {
    logger.error('Failed to switch camera', error);
    showNotification('Failed to switch camera: ' + error.message, 'error');
  }
}

async function switchMicrophone(deviceId) {
  if (!deviceId) return;

  try {
    logger.info('Switching microphone to: ' + deviceId);
    app.selectedDevices.micId = deviceId;

    // Get new audio stream with selected microphone
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true }
    });

    const newAudioTrack = newStream.getAudioTracks()[0];

    // Replace audio track in recording stream
    if (app.recordingStream) {
      const oldTrack = app.recordingStream.getAudioTracks()[0];
      app.recordingStream.removeTrack(oldTrack);
      app.recordingStream.addTrack(newAudioTrack.clone());
      oldTrack.stop();
    }

    // Replace audio track in call stream
    if (app.callStream) {
      const oldTrack = app.callStream.getAudioTracks()[0];
      app.callStream.removeTrack(oldTrack);
      app.callStream.addTrack(newAudioTrack.clone());
      oldTrack.stop();

      // Update WebRTC connection with new track
      await peerConnection.replaceAudioTrack(app.callStream.getAudioTracks()[0]);
    }

    showNotification('Microphone switched', 'success');
    logger.info('Microphone switched successfully');
  } catch (error) {
    logger.error('Failed to switch microphone', error);
    showNotification('Failed to switch microphone: ' + error.message, 'error');
  }
}

async function switchSpeaker(deviceId) {
  if (!deviceId) return;

  try {
    logger.info('Switching speaker to: ' + deviceId);
    app.selectedDevices.speakerId = deviceId;

    // Set speaker on all remote video elements
    const remoteVideos = document.querySelectorAll('.video-tile.remote video');
    for (const video of remoteVideos) {
      if (video.setSinkId) {
        await video.setSinkId(deviceId);
      }
    }

    showNotification('Speaker switched', 'success');
    logger.info('Speaker switched successfully');
  } catch (error) {
    logger.error('Failed to switch speaker', error);
    showNotification('Failed to switch speaker: ' + error.message, 'error');
  }
}

// Host controls guest device
async function hostControlGuestDevice(guestId, deviceType, deviceId) {
  peerConnection.sendMessage(guestId, MESSAGE_TYPES.HOST_CONTROL_DEVICE, {
    deviceType: deviceType,  // 'camera' or 'mic'
    deviceId: deviceId
  });

  // Update stored selected device for this guest
  const guestDeviceInfo = app.guestDevices.get(guestId);
  if (guestDeviceInfo) {
    if (deviceType === 'camera') {
      guestDeviceInfo.selectedCameraId = deviceId;
    } else if (deviceType === 'mic') {
      guestDeviceInfo.selectedMicId = deviceId;
    }
    app.guestDevices.set(guestId, guestDeviceInfo);
  }

  const name = app.peerNames.get(guestId) || guestId.slice(0, 6);
  logger.info('Host changed ' + name + ' ' + deviceType + ' to: ' + deviceId);
  showNotification('Changed ' + name + ' ' + deviceType, 'success');
}

// Guest receives device change command from host
async function onHostControlDevice(message, senderId) {
  // Verify sender is the host
  if (!senderId || senderId !== app.hostPeerId) {
    logger.warn('Ignoring device control from non-host: ' + (senderId?.slice(0, 6) || 'unknown'));
    return;
  }

  const { deviceType, deviceId } = message;
  logger.info('Host requested ' + deviceType + ' change to: ' + deviceId);

  if (deviceType === 'camera') {
    await switchCamera(deviceId);
  } else if (deviceType === 'mic') {
    await switchMicrophone(deviceId);
  }

  showNotification('Host changed your ' + deviceType, 'info');
}

// Guest sends device list to host
async function sendDeviceListToHost(retryCount = 0) {
  const hostPeerId = Array.from(peerConnection.connections.keys())[0];

  // Wait for data connection to be established (race condition fix)
  if (!hostPeerId && retryCount < 10) {
    await new Promise(resolve => setTimeout(resolve, 200));
    return sendDeviceListToHost(retryCount + 1);
  }

  if (hostPeerId && !app.isHost) {
    const conn = peerConnection.getConnection(hostPeerId);

    // Wait for connection to be open
    if (conn && !conn.open && retryCount < 10) {
      await new Promise(resolve => setTimeout(resolve, 200));
      return sendDeviceListToHost(retryCount + 1);
    }

    // Get currently selected device IDs from active tracks
    let selectedCameraId = app.selectedDevices.cameraId;
    let selectedMicId = app.selectedDevices.micId;

    // If no selected device stored, try to get from active stream
    if (!selectedCameraId && app.callStream) {
      const videoTrack = app.callStream.getVideoTracks()[0];
      if (videoTrack) {
        const settings = videoTrack.getSettings();
        selectedCameraId = settings.deviceId;
      }
    }
    if (!selectedMicId && app.callStream) {
      const audioTrack = app.callStream.getAudioTracks()[0];
      if (audioTrack) {
        const settings = audioTrack.getSettings();
        selectedMicId = settings.deviceId;
      }
    }

    peerConnection.sendMessage(hostPeerId, MESSAGE_TYPES.DEVICE_LIST, {
      peerId: app.peerId,
      cameras: app.availableDevices.cameras.map(d => ({ id: d.deviceId, label: d.label })),
      mics: app.availableDevices.mics.map(d => ({ id: d.deviceId, label: d.label })),
      selectedCameraId: selectedCameraId,
      selectedMicId: selectedMicId
    });
    logger.info('Sent device list to host: ' + app.availableDevices.cameras.length + ' cameras, ' + app.availableDevices.mics.length + ' mics');
  }
}

// Host receives guest's device list
function onDeviceListMessage(message, senderId) {
  const { peerId, cameras, mics, selectedCameraId, selectedMicId } = message;

  // Verify sender is claiming their own device list (prevent spoofing)
  if (!senderId || senderId !== peerId) {
    logger.warn('Guest ' + (senderId?.slice(0, 6) || 'unknown') +
                ' attempted to spoof device list for ' + (peerId?.slice(0, 6) || 'unknown'));
    return;
  }

  app.guestDevices.set(peerId, {
    cameras,
    mics,
    selectedCameraId: selectedCameraId || (cameras.length > 0 ? cameras[0].id : null),
    selectedMicId: selectedMicId || (mics.length > 0 ? mics[0].id : null)
  });
  logger.info('Received device list from ' + peerId.slice(0, 6) + ': ' + cameras.length + ' cameras, ' + mics.length + ' mics');
  updateGuestControlList();
}

// ============================================================================
// Recording Stats & Viewer
// ============================================================================

function showRecordingStats() {
  const statsPanel = document.getElementById('recording-stats');
  if (statsPanel) statsPanel.classList.remove('hidden');

  // Update stats in real-time
  recordingStats.onUpdate((stats) => {
    const stat = stats.get(app.recordingSessionId);
    if (!stat) return;

    const chunkCountEl = document.getElementById('chunk-count');
    const sizEl = document.getElementById('recording-size-display');
    const durationEl = document.getElementById('recording-duration');

    if (chunkCountEl) chunkCountEl.textContent = stat.chunks;
    if (sizEl) sizEl.textContent = recordingStats.formatSize(stat.totalSize);
    if (durationEl) durationEl.textContent = Math.round((stat.lastUpdate - stat.startTime) / 1000) + 's';
  });
}

function hideRecordingStats() {
  const statsPanel = document.getElementById('recording-stats');
  if (statsPanel) statsPanel.classList.add('hidden');
}

async function setupRecordingViewer() {
  const viewBtn = document.getElementById('view-recordings-btn');
  const clearBtn = document.getElementById('clear-all-btn');
  const viewer = document.getElementById('recording-viewer');
  const modal = document.getElementById('playback-modal');
  const closeModalBtn = document.getElementById('close-modal-btn');
  const playbackCloseBtn = document.getElementById('playback-close-btn');

  if (viewBtn) {
    viewBtn.addEventListener('click', async () => {
      await loadRecordingsList();
      if (viewer) viewer.classList.remove('hidden');
    });
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      if (confirm('Delete all recordings? This cannot be undone.')) {
        await clearAllRecordings();
        await loadRecordingsList();
      }
    });
  }

  if (closeModalBtn) {
    closeModalBtn.addEventListener('click', () => {
      if (modal) modal.classList.add('hidden');
      const video = document.getElementById('playback-video');
      if (video) {
        video.pause();
        video.src = '';
      }
    });
  }

  if (playbackCloseBtn) {
    playbackCloseBtn.addEventListener('click', () => {
      if (modal) modal.classList.add('hidden');
      const video = document.getElementById('playback-video');
      if (video) {
        video.pause();
        video.src = '';
      }
    });
  }
}

async function loadRecordingsList() {
  const recordings = await getAllRecordings();
  const listEl = document.getElementById('recordings-list');

  if (!listEl) return;

  if (recordings.size === 0) {
    listEl.innerHTML = `
      <div class="recordings-empty">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/>
          <line x1="7" y1="2" x2="7" y2="22"/>
          <line x1="17" y1="2" x2="17" y2="22"/>
          <line x1="2" y1="12" x2="22" y2="12"/>
        </svg>
        <p>No recordings yet</p>
      </div>
    `;
    return;
  }

  listEl.innerHTML = '';

  for (const [sessionId, data] of recordings) {
    const item = document.createElement('div');
    item.className = 'recording-item';
    if (data.source === 'remote') {
      item.classList.add('recording-remote');
    }

    const infoDiv = document.createElement('div');
    infoDiv.className = 'recording-item-info';

    const titleEl = document.createElement('div');
    titleEl.className = 'recording-item-title';
    titleEl.textContent = data.label || (sessionId.length > 16 ? sessionId.slice(0, 16) + '...' : sessionId);
    titleEl.title = sessionId;

    const metaEl = document.createElement('div');
    metaEl.className = 'recording-item-meta';
    const sourceTag = data.source === 'remote' ? '<span class="source-tag remote">Received</span>' : '<span class="source-tag local">Local</span>';
    metaEl.innerHTML = sourceTag + '<span>' + data.chunks + ' chunks</span><span>' + recordingStats.formatSize(data.totalSize) + '</span>';

    infoDiv.appendChild(titleEl);
    infoDiv.appendChild(metaEl);

    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'recording-item-actions';

    const playBtn = document.createElement('button');
    playBtn.className = 'btn btn-primary btn-small';
    playBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" class="btn-icon" style="width:0.9em;height:0.9em"><polygon points="5 3 19 12 5 21 5 3"/></svg>Play';
    playBtn.setAttribute('aria-label', 'Play recording');
    playBtn.addEventListener('click', () => openPlaybackModal(sessionId));

    const dlBtn = document.createElement('button');
    dlBtn.className = 'btn btn-secondary btn-small';
    dlBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="btn-icon" style="width:0.9em;height:0.9em"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Download';
    dlBtn.setAttribute('aria-label', 'Download recording');
    dlBtn.addEventListener('click', () => downloadRecording(sessionId).catch(e => showNotification('Download failed: ' + e.message, 'error')));

    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-danger btn-small';
    delBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="btn-icon" style="width:0.9em;height:0.9em"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>Delete';
    delBtn.setAttribute('aria-label', 'Delete recording');
    delBtn.addEventListener('click', async () => {
      if (confirm('Delete this recording?')) {
        await deleteRecording(sessionId);
        await loadRecordingsList();
      }
    });

    actionsDiv.appendChild(playBtn);
    actionsDiv.appendChild(dlBtn);
    actionsDiv.appendChild(delBtn);

    item.appendChild(infoDiv);
    item.appendChild(actionsDiv);
    listEl.appendChild(item);
  }
}

async function openPlaybackModal(sessionId) {
  const modal = document.getElementById('playback-modal');
  const video = document.getElementById('playback-video');
  const info = document.getElementById('playback-info');
  const dlBtn = document.getElementById('playback-download-btn');
  const delBtn = document.getElementById('playback-delete-btn');

  if (!modal || !video) return;

  try {
    // Play the recording
    await playRecording(sessionId, video);

    // Get metadata
    const metadata = await getRecordingMetadata(sessionId);
    if (info) {
      info.innerHTML = '<strong>Duration:</strong> ' + metadata.duration + 's | <strong>Size:</strong> ' + recordingStats.formatSize(metadata.totalSize) + ' | <strong>Chunks:</strong> ' + metadata.chunkCount;
    }

    // Setup buttons
    if (dlBtn) {
      dlBtn.onclick = () => downloadRecording(sessionId).catch(e => alert('Download failed: ' + e.message));
    }

    if (delBtn) {
      delBtn.onclick = async () => {
        if (confirm('Delete this recording?')) {
          await deleteRecording(sessionId);
          modal.classList.add('hidden');
          video.pause();
          video.src = '';
          await loadRecordingsList();
        }
      };
    }

    // Show modal
    modal.classList.remove('hidden');
  } catch (error) {
    alert('Failed to play recording: ' + error.message);
    logger.error('Playback error', error);
  }
}

async function endCall() {
  try {
    showLoading(true);
    await stopRecording();
    stopStream(app.localStream);
    peerConnection.closeAll();
    showLoading(false);
    resetToRoleSelect();
  } catch (error) {
    showLoading(false);
    showError(error.message);
  }
}

function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
  const screen = document.getElementById(screenId);
  if (screen) screen.classList.remove('hidden');
}

function showLoading(show) {
  const spinner = document.getElementById('loading-spinner');
  if (spinner) spinner.classList.toggle('hidden', !show);
}

function showError(message) {
  const el = document.getElementById('error-message');
  if (el) el.textContent = message;
  showScreen('error-screen');
}

function resetToRoleSelect() {
  app.isHost = false;
  app.peerId = null;
  app.userName = '';
  app.peerNames.clear();
  app.recordingStream = null;
  app.callStream = null;
  app.localStream = null;
  app.remoteStreams.clear();
  app.guestStates.clear();
  app.recordingSessionId = null;
  app.isUploadingToHost = false;
  app.isAudioEnabled = true;
  app.isVideoEnabled = true;
  app.isSpeakerEnabled = true;

  // Reset chat state
  app.chat.isOpen = false;
  app.chat.unreadCount = 0;
  closeChatPanel();
  resetChatUI();
  chatManager.cleanup();

  // Hide host-only UI elements
  hideHostControls();

  // Reset record button state
  const recordBtn = document.getElementById('record-btn');
  if (recordBtn) {
    recordBtn.classList.remove('recording');
    recordBtn.setAttribute('aria-pressed', 'false');
  }

  showScreen('role-select');
}

function showNotification(message, type = 'info') {
  const div = document.createElement('div');
  div.className = 'notification ' + type;
  div.setAttribute('role', 'alert');
  div.setAttribute('aria-live', 'polite');
  div.textContent = message;
  document.body.appendChild(div);

  // Auto-dismiss after 4 seconds with fade out
  setTimeout(() => {
    div.style.opacity = '0';
    div.style.transform = 'translateY(10px)';
    setTimeout(() => div.remove(), 300);
  }, 4000);
}

function updateConnectionStatus(status) {
  const indicator = document.getElementById('connection-status');
  if (indicator) {
    indicator.className = 'status-indicator ' + (status === 'connected' ? 'connected' : 'connecting');
    // Update text while preserving the dot
    const dotEl = indicator.querySelector('.dot');
    indicator.innerHTML = '';
    if (dotEl) indicator.appendChild(dotEl);
    indicator.appendChild(document.createTextNode(' ' + (status === 'connected' ? 'Connected' : 'Connecting...')));
  }
}

// ============================================================================
// Chat Panel Functions
// ============================================================================

// Track blob URLs to prevent memory leaks
const chatBlobUrls = new Set();

function initializeChatManager() {
  chatManager.initialize({
    sessionId: app.recordingSessionId || app.peerId + '-chat-' + Date.now(),
    peerId: app.peerId,
    userName: app.userName,
    isHost: app.isHost,
    peerConnection: peerConnection,
    hostPeerId: app.hostPeerId,
    peerNames: app.peerNames
  });

  // Set up message callback to update UI
  chatManager.onMessage((message, isUpdate) => {
    if (isUpdate) {
      updateChatMessageInUI(message);
    } else {
      addChatMessageToUI(message);
    }

    // Increment unread count if chat panel is closed and message is from others
    if (!app.chat.isOpen && message.sender !== app.peerId) {
      app.chat.unreadCount++;
      updateChatUnreadBadge();
    }
  });

  // Set up file progress callback
  chatManager.onFileProgress((fileId, received, total) => {
    updateFileProgressInUI(fileId, received, total);
  });

  // Load chat history
  loadChatHistory();

  logger.info('Chat manager initialized');
}

async function loadChatHistory() {
  const messages = await chatManager.loadHistory();
  const container = document.getElementById('chat-messages');
  if (!container) return;

  if (messages.length > 0) {
    // Clear empty state
    container.innerHTML = '';
    // Add all historical messages
    for (const msg of messages) {
      addChatMessageToUI(msg, false);
    }
    scrollChatToBottom();
  }
}

function toggleChatPanel() {
  const panel = document.getElementById('chat-panel');
  const btn = document.getElementById('chat-toggle-btn');

  if (app.chat.isOpen) {
    closeChatPanel();
  } else {
    if (panel) panel.classList.remove('hidden');
    if (btn) btn.classList.add('active');
    app.chat.isOpen = true;
    app.chat.unreadCount = 0;
    updateChatUnreadBadge();
    scrollChatToBottom();
    document.getElementById('chat-input')?.focus();
  }
}

function closeChatPanel() {
  const panel = document.getElementById('chat-panel');
  const btn = document.getElementById('chat-toggle-btn');

  if (panel) panel.classList.add('hidden');
  if (btn) btn.classList.remove('active');
  app.chat.isOpen = false;

  // Close any open lightbox
  const lightbox = document.querySelector('.chat-lightbox');
  if (lightbox) lightbox.click(); // Triggers cleanup via click handler
}

function updateChatUnreadBadge() {
  const badge = document.getElementById('chat-unread-badge');
  if (badge) {
    if (app.chat.unreadCount > 0) {
      badge.textContent = app.chat.unreadCount > 99 ? '99+' : app.chat.unreadCount;
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }
}

async function sendChatMessage() {
  const input = document.getElementById('chat-input');
  const text = input?.value?.trim();

  if (!text) return;

  const originalText = text;
  input.value = '';

  try {
    await chatManager.sendTextMessage(text);
  } catch (error) {
    logger.error('Failed to send message', error);
    showNotification('Failed to send message: ' + error.message, 'error');
    input.value = originalText; // Restore message on failure
  }
}

async function sendChatFile(file) {
  if (!file) return;

  try {
    await chatManager.sendFile(file);
    showNotification('Sending ' + file.name + '...', 'info');
  } catch (error) {
    logger.error('Failed to send file', error);
    showNotification(error.message || 'Failed to send file', 'error');
  }
}

function addChatMessageToUI(message, scroll = true) {
  const container = document.getElementById('chat-messages');
  if (!container) return;

  // Remove empty state if present
  const emptyState = container.querySelector('.chat-empty');
  if (emptyState) emptyState.remove();

  const isSent = message.sender === app.peerId;
  const div = document.createElement('div');
  div.className = 'chat-message ' + (isSent ? 'sent' : 'received');
  div.dataset.messageId = message.id;

  const senderName = isSent ? 'You' : (message.senderName || 'Unknown');
  const time = formatChatTime(message.timestamp);

  if (message.type === 'text') {
    div.innerHTML = `
      <span class="chat-sender">${escapeHtml(senderName)}</span>
      <div class="chat-bubble">
        <span class="chat-text">${escapeHtml(message.content)}</span>
      </div>
      <span class="chat-time">${time}</span>
    `;
  } else if (message.type === 'file') {
    const isImage = message.fileType?.startsWith('image/');
    const fileSize = formatFileSize(message.fileSize);

    const safeFileId = escapeHtml(message.fileId);
    let fileContent = '';

    // Handle error state first
    if (message.isError) {
      fileContent = `
        <div class="chat-file-info chat-file-error">
          <div class="chat-file-icon chat-file-error-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="12" r="10"/>
              <line x1="15" y1="9" x2="9" y2="15"/>
              <line x1="9" y1="9" x2="15" y2="15"/>
            </svg>
          </div>
          <div class="chat-file-details">
            <div class="chat-file-name">${escapeHtml(message.fileName)}</div>
            <div class="chat-file-size chat-file-error-text">${escapeHtml(message.errorMessage || 'Transfer failed')}</div>
          </div>
        </div>
      `;
    } else if (isImage && !message.isReceiving) {
      fileContent = `
        <div class="chat-file-preview" data-file-id="${safeFileId}">
          <img src="" alt="${escapeHtml(message.fileName)}" data-file-id="${safeFileId}">
        </div>
      `;
      // Load image after adding to DOM
      setTimeout(() => loadFilePreview(message.fileId), 0);
    } else {
      fileContent = `
        <div class="chat-file-info" data-file-id="${safeFileId}">
          <div class="chat-file-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
            </svg>
          </div>
          <div class="chat-file-details">
            <div class="chat-file-name">${escapeHtml(message.fileName)}</div>
            <div class="chat-file-size">${fileSize}</div>
          </div>
        </div>
      `;
    }

    let progressBar = '';
    if (message.isReceiving) {
      progressBar = `
        <div class="chat-file-progress" data-file-id="${safeFileId}">
          <div class="chat-file-progress-bar" style="width: 0%"></div>
        </div>
      `;
    }

    div.innerHTML = `
      <span class="chat-sender">${escapeHtml(senderName)}</span>
      <div class="chat-bubble">
        <div class="chat-file">
          ${fileContent}
          ${progressBar}
        </div>
      </div>
      <span class="chat-time">${time}</span>
    `;

    // Add click handler for file download (not while receiving)
    setTimeout(() => {
      const fileEl = div.querySelector('[data-file-id]');
      if (fileEl && !message.isReceiving) {
        fileEl.addEventListener('click', () => downloadChatFile(message));
      }
    }, 0);
  }

  container.appendChild(div);

  if (scroll) {
    scrollChatToBottom();
  }
}

function updateChatMessageInUI(message) {
  const container = document.getElementById('chat-messages');
  const existingEl = container?.querySelector(`[data-message-id="${message.id}"]`);

  if (existingEl) {
    // Remove and re-add to update content
    existingEl.remove();
    addChatMessageToUI(message, false);
  }
}

function updateFileProgressInUI(fileId, received, total) {
  const safeId = CSS.escape(fileId);
  const progressBar = document.querySelector(`.chat-file-progress[data-file-id="${safeId}"] .chat-file-progress-bar`);
  if (progressBar) {
    const percent = Math.round((received / total) * 100);
    progressBar.style.width = percent + '%';
  }
}

async function loadFilePreview(fileId) {
  const safeId = CSS.escape(fileId);
  const img = document.querySelector(`img[data-file-id="${safeId}"]`);
  if (!img) return;

  try {
    const blob = await chatManager.getFileBlob(fileId);
    if (blob && blob.type?.startsWith('image/')) {
      const url = URL.createObjectURL(blob);
      chatBlobUrls.add(url);
      img.src = url;

      // Revoke URL after image loads to free memory
      img.onload = () => {
        // Keep URL briefly for potential lightbox use, then revoke
        setTimeout(() => {
          URL.revokeObjectURL(url);
          chatBlobUrls.delete(url);
        }, 1000);
      };

      // Store blob reference for lightbox (avoid creating new URL)
      img.addEventListener('click', () => showImageLightbox(blob));
    }
  } catch (error) {
    logger.error('Failed to load file preview', error);
  }
}

async function downloadChatFile(message) {
  const blob = await chatManager.getFileBlob(message.fileId);
  if (!blob) {
    showNotification('File not available', 'error');
    return;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = message.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function showImageLightbox(blob) {
  const existing = document.querySelector('.chat-lightbox');
  if (existing) existing.remove();

  const url = URL.createObjectURL(blob);
  chatBlobUrls.add(url);

  const lightbox = document.createElement('div');
  lightbox.className = 'chat-lightbox';

  const img = document.createElement('img');
  img.src = url;
  img.alt = 'Preview';
  lightbox.appendChild(img);

  lightbox.addEventListener('click', () => {
    lightbox.remove();
    URL.revokeObjectURL(url);
    chatBlobUrls.delete(url);
  });

  document.body.appendChild(lightbox);
}

async function handleChatHistorySync(message, senderId) {
  // Clear UI first, then let chatManager handle adding messages
  const container = document.getElementById('chat-messages');
  if (container) {
    container.innerHTML = '';
  }

  await chatManager.handleHistorySync(message, senderId);

  // Scroll to bottom after history is loaded
  scrollChatToBottom();

  const count = message.payload?.messages?.length || 0;
  if (count > 0) {
    logger.info('Chat history synced: ' + count + ' messages');
  }
}

function scrollChatToBottom() {
  const container = document.getElementById('chat-messages');
  if (container) {
    container.scrollTop = container.scrollHeight;
  }
}

function formatChatTime(timestamp) {
  const date = new Date(timestamp);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();

  if (isToday) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } else {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' +
           date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
}

function formatFileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function resetChatUI() {
  // Clean up all blob URLs to prevent memory leaks
  chatBlobUrls.forEach(url => URL.revokeObjectURL(url));
  chatBlobUrls.clear();

  // Close any open lightbox
  const lightbox = document.querySelector('.chat-lightbox');
  if (lightbox) lightbox.remove();

  const container = document.getElementById('chat-messages');
  if (container) {
    container.innerHTML = `
      <div class="chat-empty">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
        </svg>
        <p>No messages yet</p>
        <span>Start the conversation!</span>
      </div>
    `;
  }
  updateChatUnreadBadge();
}

document.addEventListener('DOMContentLoaded', initializeApp);

// ============================================================================
// Recording Download
// ============================================================================

async function downloadCurrentRecording() {
  try {
    showLoading(true);
    const filename = await downloadRecording(app.recordingSessionId);
    showNotification('Recording downloaded: ' + filename);
    showLoading(false);
  } catch (error) {
    showLoading(false);
    showError('Failed to download: ' + error.message);
  }
}

// Set up download button after call ends
function setupCallEndedScreen() {
  hideRecordingStats();

  const downloadBtn = document.getElementById('download-recording-btn');
  if (downloadBtn) {
    downloadBtn.style.display = 'block';
    downloadBtn.addEventListener('click', downloadCurrentRecording);
  }

  const infoEl = document.getElementById('recording-info');
  if (infoEl) {
    infoEl.textContent = 'Session ID: ' + app.recordingSessionId.slice(0, 16) + '... (stored in IndexedDB)';
  }

  const newCallBtn = document.getElementById('new-call-btn');
  if (newCallBtn) {
    newCallBtn.addEventListener('click', () => resetToRoleSelect());
  }

  // Setup recording viewer
  setupRecordingViewer();
}

// Update endCall to show recording info
const originalEndCall = endCall;
window.endCall = async function() {
  try {
    showLoading(true);
    await stopRecording();
    stopStream(app.localStream);
    peerConnection.closeAll();
    showLoading(false);
    setupCallEndedScreen();
    showScreen('call-ended');
  } catch (error) {
    showLoading(false);
    showError(error.message);
  }
};
