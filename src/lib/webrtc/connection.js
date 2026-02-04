import Peer from 'peerjs';
import logger from '../utils/logger.js';
import { connectionState, CONNECTION_STATES } from '../state/connectionState.js';
import { ConnectionError } from '../utils/errors.js';
import { setupMessageHandlers } from './messaging.js';

const MAX_GUESTS = 5;
const WEBRTC_CONFIG = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' }
  ]
};

class PeerConnection {
  constructor() {
    this.peer = null;
    this.peerId = null;
    this.connections = new Map();      // Data connections
    this.mediaCalls = new Map();       // Media connections (for track replacement)
    this.remoteStreams = new Map();
    this.localStream = null;
    this.isHost = false;
    this.listeners = { error: [], call: [], connection: [], streamAdded: [], streamRemoved: [] };
    this.messageHandlers = {};
  }

  setMessageHandlers(handlers) {
    this.messageHandlers = handlers;
  }

  async initialize(isHost) {
    try {
      this.isHost = isHost;
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new ConnectionError('Peer initialization timeout'));
        }, 15000);

        // Use default PeerJS free broker (more reliable)
        this.peer = new Peer({
          config: WEBRTC_CONFIG,
          debug: 3
        });

        this.peer.on('open', (id) => {
          clearTimeout(timeout);
          this.peerId = id;
          logger.info('✓ Peer initialized with ID: ' + id);
          console.log('%c✓ Room ID: ' + id, 'color: green; font-size: 14px; font-weight: bold;');
          console.log('%cShare this ID with guests to join', 'color: blue; font-size: 12px;');
          this._setupListeners();
          resolve(id);
        });

        this.peer.on('error', (error) => {
          logger.error('PeerJS Error:', error.message);
          console.error('%c❌ PeerJS Error:', 'color: red; font-weight: bold;', error.type, error.message);
          
          let message = 'PeerJS error: ' + error.type;
          if (error.type === 'peer-unavailable') {
            message = 'Guest peer not found - check Room ID is correct and Host is online';
          } else if (error.type === 'network') {
            message = 'Network error - check internet connection';
          } else if (error.type === 'server-error') {
            message = 'Signaling server error - try refreshing page';
          }
          
          clearTimeout(timeout);
          reject(new ConnectionError(message));
        });

        this.peer.on('disconnected', () => {
          logger.warn('⚠ Peer disconnected from signaling server');
        });
      });
    } catch (error) {
      logger.error('Peer init failed', error);
      throw error;
    }
  }

  _setupListeners() {
    this.peer.on('call', (call) => {
      logger.info('📞 Incoming call from ' + call.peer);
      console.log('%c📞 Incoming call from: ' + call.peer, 'color: blue; font-size: 12px;');
      this._emit('call', call);
    });

    this.peer.on('connection', (conn) => {
      logger.info('📡 Data connection from ' + conn.peer);
      console.log('%c📡 Data connection from: ' + conn.peer, 'color: blue; font-size: 12px;');
      connectionState.setState(conn.peer, CONNECTION_STATES.CONNECTING);
      this._setupConnListeners(conn);
      this.connections.set(conn.peer, conn);
      this._emit('connection', conn);
    });
  }

  _setupConnListeners(conn) {
    conn.on('open', () => {
      connectionState.setState(conn.peer, CONNECTION_STATES.CONNECTED);
      logger.info('✓ Data connection opened: ' + conn.peer);
      console.log('%c✓ Data channel connected', 'color: green; font-size: 11px;');
    });
    conn.on('close', () => {
      connectionState.setState(conn.peer, CONNECTION_STATES.DISCONNECTED);
      logger.info('✗ Data connection closed: ' + conn.peer);
    });
    conn.on('error', (err) => {
      logger.error('Data connection error: ' + err.message);
    });

    // Setup message handlers if they exist
    if (Object.keys(this.messageHandlers).length > 0) {
      setupMessageHandlers(conn, this.messageHandlers);
    }
  }

  async connectToPeer(remotePeerId) {
    try {
      logger.info('🔗 Connecting to peer: ' + remotePeerId);
      console.log('%c🔗 Connecting to: ' + remotePeerId, 'color: purple; font-size: 12px;');

      if (this.connections.has(remotePeerId)) {
        return { stream: this.remoteStreams.get(remotePeerId), conn: this.connections.get(remotePeerId) };
      }

      if (!this.localStream) {
        throw new ConnectionError('No local stream - camera/mic not initialized');
      }

      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          console.error('%c❌ Connection timeout after 20 seconds', 'color: red; font-weight: bold;');
          reject(new ConnectionError('Connection timeout - peer may be offline or wrong room ID'));
        }, 20000);

        try {
          // Initiate call with local stream
          const call = this.peer.call(remotePeerId, this.localStream);
          logger.info('📞 Call initiated to ' + remotePeerId);
          console.log('%c📞 Call initiated', 'color: blue; font-size: 11px;');

          // Initiate data connection
          const conn = this.peer.connect(remotePeerId, { reliable: true, ordered: true });
          logger.info('📡 Data connection initiated to ' + remotePeerId);
          console.log('%c📡 Data connection initiated', 'color: blue; font-size: 11px;');

          // Store connection immediately so polling can find it before 'open' event
          this.connections.set(remotePeerId, conn);

          // Set up listeners (guest side)
          conn.on('open', () => {
            connectionState.setState(remotePeerId, CONNECTION_STATES.CONNECTED);
            logger.info('✓ Guest data connection opened to host: ' + remotePeerId);
            console.log('%c✓ Guest data channel connected to host', 'color: green; font-size: 11px;');

            // Set up message handlers for the guest connection
            if (Object.keys(this.messageHandlers).length > 0) {
              setupMessageHandlers(conn, this.messageHandlers);
            }
          });

          conn.on('close', () => {
            connectionState.setState(remotePeerId, CONNECTION_STATES.DISCONNECTED);
            this.connections.delete(remotePeerId);
            logger.info('✗ Guest data connection closed: ' + remotePeerId);
          });

          call.on('stream', (remoteStream) => {
            clearTimeout(timeout);
            logger.info('✓ Received video stream from ' + remotePeerId);
            console.log('%c✓ Video stream received!', 'color: green; font-size: 12px; font-weight: bold;');
            this.remoteStreams.set(remotePeerId, remoteStream);
            this.mediaCalls.set(remotePeerId, call);  // Store media connection for track replacement
            this._emit('streamAdded', { peerId: remotePeerId, stream: remoteStream });
            resolve({ stream: remoteStream, conn });
          });

          call.on('error', (error) => {
            logger.error('Call error: ' + error.message);
            console.error('%c❌ Call error:', 'color: red;', error.message);
            clearTimeout(timeout);
            reject(new ConnectionError('Call failed: ' + error.message));
          });

          call.on('close', () => {
            this.remoteStreams.delete(remotePeerId);
            this._emit('streamRemoved', { peerId: remotePeerId });
          });

          conn.on('error', (error) => {
            logger.error('Data channel error: ' + error.message);
            console.error('Data channel error:', error);
          });
        } catch (error) {
          clearTimeout(timeout);
          logger.error('Connection setup error: ' + error.message);
          reject(new ConnectionError('Failed to setup connection: ' + error.message));
        }
      });
    } catch (error) {
      logger.error('Connect failed', error);
      console.error('%c❌ Connection failed:', 'color: red;', error.message);
      throw error;
    }
  }

  async answerCall(call) {
    try {
      if (!this.localStream) throw new ConnectionError('No local stream');
      
      logger.info('✓ Answering call from ' + call.peer);
      console.log('%c✓ Answering call...', 'color: green; font-size: 11px;');
      call.answer(this.localStream);

      return new Promise((resolve) => {
        const timeout = setTimeout(() => {
          logger.warn('Stream timeout on answer');
          resolve();
        }, 10000);

        call.on('stream', (stream) => {
          clearTimeout(timeout);
          this.remoteStreams.set(call.peer, stream);
          this.mediaCalls.set(call.peer, call);  // Store media connection for track replacement
          logger.info('✓ Stream received from ' + call.peer);
          console.log('%c✓ Stream received!', 'color: green; font-size: 12px; font-weight: bold;');
          this._emit('streamAdded', { peerId: call.peer, stream });
          resolve();
        });

        call.on('error', (error) => {
          clearTimeout(timeout);
          logger.error('Answer error: ' + error.message);
        });
      });
    } catch (error) {
      logger.error('Answer failed', error);
      throw error;
    }
  }

  setLocalStream(stream) {
    this.localStream = stream;
    logger.info('✓ Local stream set (' + stream.getTracks().length + ' tracks)');
  }

  disconnectPeer(peerId) {
    const conn = this.connections.get(peerId);
    if (conn) {
      conn.close();
      this.connections.delete(peerId);
    }
    const mediaCall = this.mediaCalls.get(peerId);
    if (mediaCall) {
      try { mediaCall.close(); } catch (e) {}
      this.mediaCalls.delete(peerId);
    }
    this.remoteStreams.delete(peerId);
    this._emit('peerRemoved', { peerId });
  }

  closeAll() {
    this.connections.forEach(conn => { try { conn.close(); } catch (e) {} });
    this.connections.clear();
    this.mediaCalls.forEach(call => { try { call.close(); } catch (e) {} });
    this.mediaCalls.clear();
    this.remoteStreams.clear();
    if (this.localStream) {
      this.localStream.getTracks().forEach(t => t.stop());
      this.localStream = null;
    }
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
    logger.info('All connections closed');
  }

  sendMessage(peerId, type, payload = {}) {
    const conn = this.connections.get(peerId);
    if (conn && conn.open) {
      const message = { type, ...payload };
      conn.send(message);
      logger.info('Message sent to ' + peerId + ': ' + type);
    } else {
      logger.warn('Cannot send message, connection not open: ' + peerId);
    }
  }

  broadcastMessage(type, payload = {}) {
    let sent = 0;
    this.connections.forEach((conn) => {
      try {
        if (conn.open) {
          const message = { type, ...payload };
          conn.send(message);
          sent++;
        }
      } catch (error) {
        logger.error('Broadcast send failed', error);
      }
    });
    logger.info('Broadcast sent to ' + sent + ' peers: ' + type);
  }

  getConnectedPeers() { return connectionState.getConnectedPeers(); }
  getRemoteStream(peerId) { return this.remoteStreams.get(peerId) || null; }
  getConnection(peerId) { return this.connections.get(peerId) || null; }
  getPeerId() { return this.peerId; }
  isAtCapacity() { return this.connections.size >= MAX_GUESTS; }

  // Replace video track in all active calls
  async replaceVideoTrack(newTrack) {
    try {
      // Update local stream
      if (this.localStream) {
        const oldTrack = this.localStream.getVideoTracks()[0];
        if (oldTrack) {
          this.localStream.removeTrack(oldTrack);
        }
        this.localStream.addTrack(newTrack);
      }

      // Replace track in all active peer connections
      let replacedCount = 0;
      for (const [peerId, mediaCall] of this.mediaCalls) {
        try {
          // Access the underlying RTCPeerConnection via PeerJS internals
          // Try both property names (varies by PeerJS version)
          const pc = mediaCall.peerConnection || mediaCall._pc;
          if (pc) {
            const senders = pc.getSenders();
            const videoSender = senders.find(s => s.track && s.track.kind === 'video');
            if (videoSender) {
              if (newTrack.readyState !== 'live') {
                logger.warn('Skipping ended video track for peer: ' + peerId);
                continue;
              }
              await videoSender.replaceTrack(newTrack.clone());  // Clone to avoid track reuse issues
              replacedCount++;
              logger.info('Video track replaced for peer: ' + peerId);
            } else {
              // Try finding sender without track (track might be null after stopping)
              const emptySender = senders.find(s => !s.track || s.track.kind === 'video');
              if (emptySender) {
                if (newTrack.readyState !== 'live') {
                  logger.warn('Skipping ended video track for peer: ' + peerId);
                  continue;
                }
                await emptySender.replaceTrack(newTrack.clone());
                replacedCount++;
                logger.info('Video track replaced (was empty) for peer: ' + peerId);
              }
            }
          } else {
            logger.warn('No peer connection found for: ' + peerId);
          }
        } catch (err) {
          logger.warn('Failed to replace video track for peer ' + peerId + ': ' + err.message);
        }
      }

      logger.info('Video track replaced in ' + replacedCount + ' peer connection(s)');
      return true;
    } catch (error) {
      logger.error('Failed to replace video track', error);
      return false;
    }
  }

  // Replace audio track in all active calls
  async replaceAudioTrack(newTrack) {
    try {
      // Update local stream
      if (this.localStream) {
        const oldTrack = this.localStream.getAudioTracks()[0];
        if (oldTrack) {
          this.localStream.removeTrack(oldTrack);
        }
        this.localStream.addTrack(newTrack);
      }

      // Replace track in all active peer connections
      let replacedCount = 0;
      for (const [peerId, mediaCall] of this.mediaCalls) {
        try {
          // Access the underlying RTCPeerConnection via PeerJS internals
          // Try both property names (varies by PeerJS version)
          const pc = mediaCall.peerConnection || mediaCall._pc;
          if (pc) {
            const senders = pc.getSenders();
            const audioSender = senders.find(s => s.track && s.track.kind === 'audio');
            if (audioSender) {
              if (newTrack.readyState !== 'live') {
                logger.warn('Skipping ended audio track for peer: ' + peerId);
                continue;
              }
              await audioSender.replaceTrack(newTrack.clone());  // Clone to avoid track reuse issues
              replacedCount++;
              logger.info('Audio track replaced for peer: ' + peerId);
            } else {
              // Try finding sender without track
              const emptySender = senders.find(s => !s.track || s.track.kind === 'audio');
              if (emptySender) {
                if (newTrack.readyState !== 'live') {
                  logger.warn('Skipping ended audio track for peer: ' + peerId);
                  continue;
                }
                await emptySender.replaceTrack(newTrack.clone());
                replacedCount++;
                logger.info('Audio track replaced (was empty) for peer: ' + peerId);
              }
            }
          } else {
            logger.warn('No peer connection found for: ' + peerId);
          }
        } catch (err) {
          logger.warn('Failed to replace audio track for peer ' + peerId + ': ' + err.message);
        }
      }

      logger.info('Audio track replaced in ' + replacedCount + ' peer connection(s)');
      return true;
    } catch (error) {
      logger.error('Failed to replace audio track', error);
      return false;
    }
  }

  on(event, callback) {
    if (this.listeners[event]) {
      this.listeners[event].push(callback);
      return () => {
        const idx = this.listeners[event].indexOf(callback);
        if (idx > -1) this.listeners[event].splice(idx, 1);
      };
    }
    return () => {};
  }

  _emit(event, data) {
    if (this.listeners[event]) {
      this.listeners[event].forEach(cb => { try { cb(data); } catch (e) { logger.error('Listener error', e); } });
    }
  }
}

export const peerConnection = new PeerConnection();
