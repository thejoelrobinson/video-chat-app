# Testing Guide - Host-Controlled Recording & Chunk Streaming

## Quick Start

### Build & Run Locally

```bash
npm install
npm run dev      # Start Vite dev server (http://localhost:5173)
```

### Open Test Environment

- **Terminal 1:** `npm run dev` (runs dev server)
- **Browser Window 1:** http://localhost:5173 (Host)
- **Browser Window 2:** http://localhost:5173 (Guest)
- **DevTools Window:** Press F12 in either window

---

## Phase 1: Host-Controlled Synchronized Recording

### Test 1.1: Recording Does NOT Auto-Start

**Setup:**
1. Open Browser Window 1 → Click "Host"
2. Wait for connection to stabilize

**Expected Result:**
- No recording indicator appears
- Console shows: "Recording started..." ✗ (not present)
- Recording status badge hidden

**Verification:**
```
✅ No auto-start on host initialization
```

### Test 1.2: Host Has Start/Stop Buttons

**Setup:**
1. Host window (already on video-conference screen)

**Expected Result:**
- Host sees `host-panel` div with:
  - 🔴 "Start Recording" button (blue, enabled)
  - ⏹️ "Stop Recording" button (red, disabled)
  - "0/5 guests" count

**Verification:**
```
✅ Start button enabled, Stop button disabled initially
✅ Buttons visible only to host (inspect guest window - should NOT see them)
```

### Test 1.3: Guest Connection Updates Count

**Setup:**
1. Host already on video-conference screen
2. Open Browser Window 2 → Click "Guest"
3. Enter host's Peer ID from Window 1 room title
4. Click "Join Room"

**Expected Result:**
- Guest count in host panel updates: "1/5 guests"
- Both windows show video streams
- Console logs show connection events

**Verification:**
```
✅ Guest count increments correctly
✅ Data channel established (console: "✓ Data connection opened")
```

### Test 1.4: Synchronized Recording Start

**Setup:**
- Host and Guest connected (from Test 1.3)
- Open DevTools Console in both windows
- Filter for logs containing "timestamp"

**Steps:**
1. Host clicks "🔴 Start Recording" button
2. Watch console in both windows
3. Look for lines like:
   - Host: "Recording start scheduled for timestamp: 1234567890000"
   - Guest: "Received START_RECORDING message from host"
   - Guest: "Scheduling recording start in XXXms"

**Expected Result:**
- Both windows show recording indicator (red pulsing dot)
- Recording status shows chunk sizes growing
- Timestamps in logs should differ by < 100ms
- Both windows log message: "Recording started..."

**Console Check:**
```javascript
// Should see in Host console:
[Gemini] Recording start scheduled for timestamp: 1234567890000
[Gemini] Recording started...

// Should see in Guest console:
[Gemini] Received START_RECORDING message from host
[Gemini] Scheduling recording start in 998ms
[Gemini] Recording started...
```

**Verification:**
```
✅ Recording started on both host and guest simultaneously
✅ Timestamp difference < 100ms
✅ Recording indicator appears on both
✅ Start button becomes disabled, Stop button becomes enabled
```

### Test 1.5: Synchronized Recording Stop

**Setup:**
- Recording active on both host and guest (from Test 1.4)
- Recording has been running for 10-30 seconds

**Steps:**
1. Host clicks "⏹️ Stop Recording" button
2. Verify message appears in console of both windows
3. Recording indicator should disappear

**Expected Result:**
- Both windows stop recording
- No new chunks added to IndexedDB
- Start button re-enabled, Stop button disabled
- Console shows: "Recording stopped"

**Verification:**
```
✅ Both stop recording at same time
✅ No lag between host and guest stop
```

---

## Phase 2: Live Chunk Streaming

### Test 2.1: Guest Chunks Stream to Host

**Setup:**
1. Host and Guest connected
2. Open DevTools → Application → IndexedDB in BOTH windows
3. Expand IndexedDB → recordings → chunks → recordings table
4. Note the starting state (should be empty if fresh session)

**Steps:**
1. Host clicks "Start Recording"
2. Let recording run for 15-20 seconds (ensures at least 2 chunks)
3. Watch IndexedDB in BOTH windows

**Expected Result:**

**Host's IndexedDB:**
- Multiple entries appear with keys like: `guestPeerId-1234567890000:chunk:0`
- Each chunk size ~25MB (for 10-second 4K recording)
- Chunks appear IN REAL-TIME as guest streams them

**Guest's IndexedDB:**
- Same chunks with session key `hostPeerId-timestamp:chunk:0`
- Guest's own recording

**Console Output (Guest):**
```
[Gemini] Chunk queued for streaming: index 0
[Gemini] Chunk metadata sent for chunk 0
[Gemini] Fragment 100/1563 sent for chunk 0
[Gemini] Fragment 200/1563 sent for chunk 0
...
[Gemini] All 1563 fragments sent for chunk 0
```

**Verification:**
```
✅ Chunks appear in host's IndexedDB with guest sessionId
✅ Host receives chunks in real-time during recording
✅ SessionId format is: guestPeerId-timestamp
```

### Test 2.2: Flow Control (Network Throttling)

**Setup:**
1. Host and Guest connected but NOT recording yet
2. Open DevTools → Network tab in GUEST window
3. Click the throttle dropdown (normally "No throttling")
4. Select "Fast 3G" or custom throttle (1 Mbps)

**Steps:**
1. Host clicks "Start Recording"
2. Watch Guest console for buffer warnings
3. Monitor `bufferedAmount` messages

**Expected Result:**

**Console Output (Guest):**
```
[Gemini] Buffer full (8192000 bytes), waiting before sending fragment
[Gemini] Buffer full (8192000 bytes), waiting before sending fragment
[Gemini] Fragment 50/1563 sent for chunk 0
[Gemini] Fragment 100/1563 sent for chunk 0
...
```

**Behavior:**
- Chunks still stream (slowly)
- No packet loss or crashes
- Host still receives all fragments (just slower)
- Recording continues uninterrupted

**Verification:**
```
✅ Flow control activates when bufferedAmount > 8MB
✅ App waits before sending next fragment
✅ Streaming completes despite slow network
✅ No crashes or buffer overflow
```

### Test 2.3: Queue and Retry

**Setup:**
1. Host and Guest connected, recording active
2. Guest has at least 1 chunk queued for streaming
3. Guest DevTools → Network tab

**Steps:**
1. Simulate network failure by:
   - Right-click guest window → Inspect → Console
   - Type: `peerConnection.connections.forEach(c => c.close())`
   - This closes data channel
2. Wait 2-3 seconds
3. Network recovers automatically (PeerJS reconnects)
4. Watch for retry messages

**Expected Result:**

**Before Disconnect:**
```
[Gemini] Chunk queued for streaming: index 0
[Gemini] All 1563 fragments sent for chunk 0
```

**During Disconnect:**
```
[Gemini] Chunk send failed: Connection to host is not open, will retry
```

**After Reconnect:**
```
[Gemini] Connection established, attempting to send queued chunks...
[Gemini] All 1563 fragments sent for chunk 0
[Gemini] Chunk sent successfully: index 0
```

**Verification:**
```
✅ Failed chunks queue locally
✅ Retry happens automatically after 5s
✅ No manual intervention needed
✅ Queue empties after reconnection
```

### Test 2.4: Multiple Guests

**Setup:**
1. Host connected (Window 1)
2. Open 3 additional browser windows/tabs
3. In each new window:
   - Go to http://localhost:5173
   - Click "Guest"
   - Enter host's Peer ID
   - Click "Join Room"

**Expected Result:**
- All 3 guests successfully join
- Host shows "3/5 guests" in control panel
- Host video grid shows 4 tiles (1 host + 3 guests)

**Steps:**
1. Host clicks "Start Recording"
2. Wait 10 seconds
3. Host clicks "Stop Recording"

**Expected Result:**

**Host's IndexedDB:**
- 3 separate sessions, one per guest
- Each with 1-2 chunks depending on timing
- SessionIds: `guest1PeerId-timestamp`, `guest2PeerId-timestamp`, etc.

**Console Logs (Host):**
```
[Gemini] Broadcast sent to 3 peers: start-recording
[Gemini] Chunk metadata received from guest1...
[Gemini] Chunk metadata received from guest2...
[Gemini] Chunk metadata received from guest3...
[Gemini] All fragments received for chunk 0 from guest1
[Gemini] All fragments received for chunk 0 from guest2
[Gemini] All fragments received for chunk 0 from guest3
```

**Verification:**
```
✅ Multiple guests can join (up to 5)
✅ Each guest's chunks stream independently
✅ No interference between guest streams
✅ All guests record synchronized with host
```

---

## Storage Verification

### IndexedDB Session IDs

**Format for Host Recording:**
```
hostPeerId-timestamp:chunk:0
hostPeerId-timestamp:chunk:1
hostPeerId-timestamp:chunk:2
```

**Format for Guest Recording (stored on Host):**
```
guestPeerId-timestamp:chunk:0
guestPeerId-timestamp:chunk:1
guestPeerId-timestamp:chunk:2
```

**How to Check:**
1. Open DevTools → Application
2. Expand IndexedDB → recordings → chunks
3. Click "recordings" table
4. Look at keys in the list
5. Each key shows `sessionId:chunk:N` format

**Verification Script (in DevTools Console):**
```javascript
// Open any browser console:
import { getDB } from '/src/lib/storage/indexedDB.js';
const db = await getDB();
const keys = await db.getAllKeys('recordings', 'chunks');
console.log('All recording chunks:', keys);
// Should show entries like: "peerId-timestamp:chunk:0"
```

---

## Debugging Tips

### Check Connection State

```javascript
// In browser console:
peerConnection.getConnectedPeers()
// Returns array of connected guest peer IDs (on host)

peerConnection.connections.size
// Shows number of active data channels

peerConnection.connections.forEach(conn => {
  console.log(conn.peer, 'bufferedAmount:', conn.bufferedAmount);
});
// Shows buffer size for each connection
```

### Monitor Chunk Sender Queue

```javascript
// In guest console:
app.chunkSender.getStatus()
// Returns: { queueLength, failedChunks, isSending }
```

### Monitor Chunk Receiver

```javascript
// In host console:
app.chunkReceiver.getStatus()
// Returns object with pending chunks per guest
```

### Force Connection Close (for retry testing)

```javascript
// In guest console - close all connections
peerConnection.connections.forEach(conn => conn.close());

// Manually trigger reconnect
// PeerJS will auto-reconnect after ~3-5 seconds
```

---

## Common Issues & Solutions

### Issue: Recording doesn't start when clicking button

**Causes:**
- Microphone/camera not granted
- Connection not established yet
- Recording already in progress

**Solution:**
1. Check browser permissions (camera/mic icons in URL bar)
2. Wait for "✓ Data connection opened" in console
3. Click "Stop Recording" first if already recording

### Issue: Guest chunks not appearing in host's IndexedDB

**Causes:**
- Guest not actually sending chunks
- Data channel not properly established
- Chunks failed to reassemble

**Solution:**
1. Check guest console for "Chunk metadata sent" messages
2. Check host console for "Chunk metadata received" messages
3. Check if fragments are arriving in correct order
4. Verify `conn.bufferedAmount` isn't stuck at max

### Issue: Flow control causing very slow streaming

**Expected behavior:**
- On slow networks, streaming is slow but completes
- This is intentional to prevent packet loss

**Solution:**
- Remove network throttle if testing normally
- For throughput testing, use DevTools throttle "Slow 4G"

---

## Performance Expectations

### Timing

- **Recording Start Latency:** < 100ms between participants
- **Chunk Streaming:** 10-15 seconds per 25MB chunk at normal network
- **Slow Network (1 Mbps):** 3-5 minutes per 25MB chunk
- **Fragment Send Rate:** ~1600 fragments per ~20-25 seconds at normal speed

### Network Usage

- **Recording Bitrate:** 20 Mbps video + 128 kbps audio
- **Storage Per Hour:** ~2.5 GB per participant in 4K
- **Data Channel Throughput:** ~1-2 Mbps average (after flow control)

### Memory Usage

- **Peak Buffered Amount:** ~8 MB (by design)
- **Fragment Array Memory:** ~1-2 MB per reassembling chunk
- **IndexedDB Storage:** ~25 MB per 10-second chunk

---

## Success Criteria Checklist

- [ ] **Phase 1A:** No auto-start of recording
- [ ] **Phase 1B:** Host has Start/Stop buttons (guests don't)
- [ ] **Phase 1C:** All participants start within 100ms
- [ ] **Phase 1D:** Stop immediately synchronous across all
- [ ] **Phase 1E:** Guest count displays correctly

- [ ] **Phase 2A:** Guest chunks stream to host in real-time
- [ ] **Phase 2B:** Host reassembles fragments correctly
- [ ] **Phase 2C:** Host's IndexedDB contains per-guest sessions
- [ ] **Phase 2D:** Flow control prevents buffer overflow
- [ ] **Phase 2E:** Queue and retry work on disconnect
- [ ] **Phase 2F:** Streaming continues during active recording

- [ ] **Build:** Project builds without errors (npm run build)
- [ ] **No Console Errors:** No red errors in DevTools console
- [ ] **Logging:** All operations logged with [Gemini] prefix

---

## Next Steps

After passing all tests, consider:

1. **Phase 3:** Implement graceful disconnection/reconnection handling
2. **Phase 4:** Add SHA-256 integrity verification for guest recordings
3. **Phase 5:** Polish UI with streaming progress indicators
4. **Performance:** Profile and optimize hot paths
5. **Testing:** Add unit/integration tests in `tests/` directory
