import logger from '../utils/logger.js';

const CONNECTION_STATES = {
  DISCONNECTED: 'disconnected',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  FAILED: 'failed'
};

export { CONNECTION_STATES };

class ConnectionStateManager {
  constructor() {
    this.peers = new Map();
    this.listeners = new Map();
  }

  setState(peerId, state) {
    this.peers.set(peerId, { state, lastUpdate: Date.now() });
    const callbacks = this.listeners.get(peerId) || [];
    callbacks.forEach(cb => { try { cb(state); } catch (e) { logger.error('Listener error', e); } });
  }

  subscribe(peerId, callback) {
    if (!this.listeners.has(peerId)) this.listeners.set(peerId, []);
    this.listeners.get(peerId).push(callback);
    return () => {
      const cbs = this.listeners.get(peerId);
      const idx = cbs.indexOf(callback);
      if (idx > -1) cbs.splice(idx, 1);
    };
  }

  getState(peerId) { return this.peers.get(peerId)?.state || null; }
  isConnected(peerId) { return this.getState(peerId) === CONNECTION_STATES.CONNECTED; }
  getConnectedPeers() {
    return Array.from(this.peers.entries())
      .filter(([, entry]) => entry.state === CONNECTION_STATES.CONNECTED)
      .map(([peerId]) => peerId);
  }
  getAllPeers() { return Array.from(this.peers.keys()); }
  removePeer(peerId) { this.peers.delete(peerId); this.listeners.delete(peerId); }
  clear() { this.peers.clear(); this.listeners.clear(); }
}

export const connectionState = new ConnectionStateManager();
