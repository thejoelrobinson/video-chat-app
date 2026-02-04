# Getting Started with P2P Video Conference App

## Quick Start (5 minutes)

### 1. Install Dependencies
```bash
npm install
```

### 2. Start Development Server
```bash
npm run dev
```
Opens http://localhost:5173 in your browser

### 3. Test the App

**In your main browser window:**
1. Select "Host"
2. Allow camera/microphone access
3. Note the room ID displayed (e.g., "xyz123...")

**In another browser window (or incognito):**
1. Go to http://localhost:5173
2. Select "Guest"
3. Enter the room ID from the host
4. Allow camera/microphone access
5. Click "Join"

**Both windows should now show:**
- Video streams from both participants
- Recording started automatically
- "Recording" indicator visible

## Understanding the Architecture

### How It Works

1. **Host Creates Room**
   - Host initializes PeerJS with their peer ID = room ID
   - Shares room ID with guests

2. **Guest Joins**
   - Guest connects to host's peer ID
   - WebRTC establishes:
     - **Call**: For video stream (host → guest → host)
     - **Data Channel**: For file transfer (after call ends)

3. **Recording**
   - Both host and guests record locally (no server needed)
   - Recording split into 10-second chunks
   - Chunks stored in IndexedDB

4. **Network Disconnection**
   - Recording continues despite network drop
   - Recording state switches to RECORDING_DISCONNECTED
   - Chunks still saved to IndexedDB
   - Automatic reconnection attempted

5. **Call Ends**
   - Recording stops
   - Guests upload their recordings to host via data channel
   - Host verifies integrity (SHA-256)
   - Guest cache auto-deleted after successful upload

## Key Concepts

### The Recording State Machine

```
IDLE
  ↓
RECORDING_CONNECTED (network up)
  ├→ RECORDING_DISCONNECTED (network down)
  │   ↓
  │   RECORDING_CONNECTED (reconnected)
  │
  └→ STOPPED_PENDING_UPLOAD (call ends)
      ↓
      UPLOADING
      ↓
      COMPLETE
```

This separation means **recording continues even if connection drops**.

### The Connection Topology

```
        Host
        /  \
    Guest1  Guest2
       │       │
    (only connects to Host, not to each other)
```

This is a **star topology**. Guests only connect to Host.

### File Transfer Protocol

1. Guest sends metadata: `{ hash, size, timestamp }`
2. Host acknowledges: `ack`
3. Guest sends 16KB chunks with flow control
4. Guest signals upload-complete
5. Host verifies SHA-256 hash
6. Host confirms success or requests retry
7. Guest deletes local cache on success

## Configuration

### Important Settings

**`src/config/constants.js`**
```javascript
MAX_GUESTS = 5              // Hard limit (bandwidth constraint)
CHUNK_SIZE = 16 * 1024      // 16KB per data channel message
CHUNK_DURATION = 10000      // Recording chunk interval (10s)
```

**`src/config/recording.js`**
```javascript
// 4K video: 3840×2160 @ 30fps, 20 Mbps
// Audio: 48kHz, echo cancellation enabled
// Total: ~120-150 Mbps bitrate
```

**`src/config/webrtc.js`**
```javascript
// STUN servers: Google, OpenRelay
// TURN fallback: OpenRelay (public)
// Signaling: PeerJS cloud broker (free tier)
```

## Troubleshooting

### Issue: "Camera/microphone permission denied"
**Cause**: Browser permissions
**Solution**: Allow access in browser settings, reload page

### Issue: "Connection failed" after 15s
**Cause**: WebRTC handshake timeout
**Solution**:
- Check firewall allows UDP
- Try different network
- Check STUN/TURN servers are reachable

### Issue: "Recording not saving"
**Cause**: IndexedDB quota exceeded or permissions issue
**Solution**:
- Check browser console for errors
- Clear some storage and retry
- Use incognito mode to avoid quota issues

### Issue: "Upload failing mid-transfer"
**Cause**: Data channel closed unexpectedly
**Solution**:
- Retry is automatic (up to 3 times)
- If network is unstable, try again after reconnect
- Check browser console for specific error

### Issue: Video shows but no audio
**Cause**: Audio tracks muted
**Solution**:
- Check "mute audio" button in controls
- Check OS-level audio permissions
- Restart browser

## Development Workflow

### File Organization

```
src/
├── main.js              ← Start here: app orchestrator
├── lib/
│   ├── webrtc/          ← WebRTC connection logic
│   ├── media/           ← Recording and streams
│   ├── storage/         ← IndexedDB caching
│   ├── transfer/        ← File upload (CRITICAL)
│   ├── state/           ← State machines
│   └── utils/           ← Logging, crypto, errors
├── ui/                  ← UI controllers (to implement)
└── config/              ← Configuration
```

### Making Changes

1. **Edit files in `src/`**
2. **Vite automatically reloads browser** (hot module reloading)
3. **Check console for errors**

### Example: Change Recording Bitrate

**File**: `src/config/recording.js`
```javascript
export const RECORDER_CONFIG = {
  videoBitsPerSecond: 10000000,  // Change from 20Mbps to 10Mbps
};
```

Page auto-reloads, new bitrate applied on next recording.

### Example: Change Max Guests

**File**: `src/config/constants.js`
```javascript
export const MAX_GUESTS = 3;  // Change from 5 to 3
```

Host now rejects 4th guest.

## Testing Checklist

### Local Testing (Same Device)

- [ ] Host creates room
- [ ] Guest joins via room ID
- [ ] Both see each other's video
- [ ] Mute/unmute audio works
- [ ] Mute/unmute video works
- [ ] Recording starts automatically
- [ ] Recording status shows file size
- [ ] End call → recording stops
- [ ] Guest upload begins automatically
- [ ] Host shows upload progress

### Network Testing

- [ ] Disconnect WiFi → video freezes but recording continues
- [ ] Reconnect WiFi → connection re-establishes
- [ ] Verify recording has no gaps
- [ ] Complete upload after reconnect

### Multi-Participant Testing

- [ ] Host with 2 guests → both visible
- [ ] Host with 3 guests → all visible
- [ ] Host with 5 guests → all visible and recorded
- [ ] Try 6th guest → rejected ("room full")

### Browser Compatibility

- [ ] Chrome: Full support (VP9)
- [ ] Firefox: Full support (VP8)
- [ ] Safari: Works (H.264, larger files)

## Performance Tips

### For Smoother Performance

1. **Close other tabs** - Recording is CPU intensive
2. **Use Ethernet if possible** - WiFi can be unstable
3. **Check CPU usage** - VP9 4K encoding requires modern CPU
4. **Monitor storage** - IndexedDB quota varies by browser

### Expected Performance

- **Connection time**: 2-5 seconds
- **Recording chunk write**: 50-100ms
- **Upload speed**: 5-50 Mbps (network dependent)
- **Hash verification**: 100MB → 500-1000ms

## Deployment

### Build for Production

```bash
npm run build
```

Creates optimized files in `dist/` folder:
- `dist/index.html` - Main entry point
- `dist/*.js` - Bundled JavaScript
- `dist/*.css` - Combined CSS

### Deploy to GitHub Pages

1. Build: `npm run build`
2. Push `dist/` folder to GitHub
3. Enable GitHub Pages for your repo
4. Access via `https://username.github.io/repo`

### Deploy to Netlify

1. Build: `npm run build`
2. Drag `dist/` folder to Netlify
3. Auto-gets HTTPS and custom domain
4. Done!

## API Usage Examples

### Start Recording

```javascript
import { streamRecorder } from './lib/media/recorder.js';

streamRecorder.start(stream, (chunk) => {
  console.log(`Chunk received: ${chunk.size} bytes`);
});
```

### Stop Recording

```javascript
const blob = await streamRecorder.stop();
console.log(`Recording complete: ${blob.size} bytes`);
```

### Upload Recording

```javascript
import { uploadWithRetry } from './lib/transfer/uploader.js';
import { generateIntegrityMetadata } from './lib/transfer/integrity.js';

const metadata = await generateIntegrityMetadata(blob);
await uploadWithRetry(dataChannel, blob, metadata, (progress) => {
  console.log(`Uploaded: ${progress} bytes`);
});
```

### Get Connection Status

```javascript
import { connectionState } from './lib/state/connectionState.js';

const peers = connectionState.getConnectedPeers();
console.log(`Connected peers: ${peers.join(', ')}`);
```

## Next Steps

1. ✅ **Install and run**: `npm install && npm run dev`
2. ✅ **Test locally**: Open 2 browser windows
3. ✅ **Review code**: Start with `src/main.js`
4. ✅ **Make changes**: Edit config values or add features
5. ✅ **Deploy**: `npm run build` and deploy to hosting

## Resources

- **[README.md](./README.md)** - Full user guide and API reference
- **[IMPLEMENTATION_SUMMARY.md](./IMPLEMENTATION_SUMMARY.md)** - Technical deep dive
- **[FILE_STRUCTURE.md](./FILE_STRUCTURE.md)** - Project organization
- **[WebRTC Specs](https://www.w3.org/TR/webrtc/)** - Official docs
- **[PeerJS Docs](https://peerjs.com/docs.html)** - PeerJS API reference
- **[MDN WebRTC](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API)** - MDN guide

## Questions?

Check the **Troubleshooting** section in README.md for common issues.

If stuck, inspect the browser console:
- `F12` or `Cmd+Option+I` (Mac)
- Look for error messages with `[INFO]`, `[WARN]`, `[ERROR]` prefixes

---

Happy coding! 🚀
