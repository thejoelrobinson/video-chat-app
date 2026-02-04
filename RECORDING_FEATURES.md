# Recording Features Guide

## Overview

This guide explains the three new features added to your video conference app:

1. ✅ **Logger Fix** - No more "undefined" in console output
2. ✅ **Real-time Recording Progress** - Visual indicator showing chunks and total size
3. ✅ **IndexedDB Viewer & Playback** - View, play, download, and delete recordings

---

## Feature 1: Logger Fix ✅

### What Changed
The logger now properly displays messages without "undefined" at the end.

**Before:**
```
[20:36:46.848] [INFO] Recording started undefined
```

**After:**
```
[Gemini] [INFO] Recording started
```

### Where It Appears
- Browser console (DevTools F12)
- All recording events, chunk transfers, sync commands, etc.

---

## Feature 2: Real-time Recording Progress ✅

### How It Works
While recording is active, a stats panel shows:
- **Chunks:** Number of 10-second chunks recorded
- **Size:** Total recording size in bytes/MB/GB
- **Duration:** Elapsed recording time in seconds

### Visual Example
```
🔴 Recording
Chunks: 3 | Size: 75 MB | Duration: 30s
```

### Implementation
The stats panel appears automatically when recording starts and updates in real-time.

**Stats Module:** `src/lib/storage/recordingStats.js`
- Tracks chunk count and total size per session
- Real-time listener system for UI updates
- Size formatting (B, KB, MB, GB)

---

## Feature 3: IndexedDB Viewer & Playback ✅

### When Available
After a call ends, click **"📼 View Recordings"** to see:
- All recorded sessions (host + guest recordings)
- Chunk count for each session
- Total size for each session
- Action buttons per recording

### What You Can Do

#### View Recording List
1. Call ends → Click **"📼 View Recordings"**
2. See all recordings with:
   - Session ID (first 16 chars)
   - Number of chunks
   - Total size in MB/GB

#### Play Recording
1. Click **"▶️ Play"** next to a recording
2. Modal opens with video player
3. See recording metadata:
   - Duration in seconds
   - Total file size
   - Number of chunks
4. Control video with standard player controls

#### Download Recording
1. Click **"⬇️ Download"** next to a recording
2. Browser downloads as `recording-[ID]-[timestamp].webm`
3. Can be played with any video player (VLC, ffmpeg, browsers)

#### Delete Recording
1. Click **"🗑️ Delete"** next to a recording
2. Confirm deletion
3. Recording removed from IndexedDB

#### Clear All Recordings
1. Click **"🗑️ Clear All Recordings"** button
2. Confirm deletion
3. Entire IndexedDB cleared

### Viewer Implementation

**Core Modules:**
- `src/lib/storage/recordingViewer.js` - Main viewer logic
  - `getAllRecordings()` - Fetch all recordings from IndexedDB
  - `getRecording(sessionId)` - Get specific recording blob
  - `playRecording(sessionId, videoElement)` - Play in video player
  - `downloadRecording(sessionId)` - Download as file
  - `deleteRecording(sessionId)` - Remove from IndexedDB
  - `getRecordingMetadata(sessionId)` - Get duration, size, etc.

- `src/lib/storage/recordingStats.js` - Statistics tracking
  - Real-time chunk/size monitoring
  - Size formatting utilities
  - Duration calculation

### UI Components

**HTML Elements Added:**
```html
<!-- Recording stats panel during recording -->
<div id="recording-stats" class="recording-stats">
  Chunks: <span id="chunk-count">0</span>
  Size: <span id="recording-size-display">0 B</span>
  Duration: <span id="recording-duration">0s</span>
</div>

<!-- Recording viewer after call ends -->
<div id="recording-viewer" class="recording-viewer">
  <!-- List of recordings appears here -->
</div>

<!-- Playback modal for viewing recordings -->
<div id="playback-modal" class="modal">
  <!-- Video player and controls -->
</div>
```

**CSS Classes:**
```css
.recording-stats        /* Stats panel styling */
.recording-viewer       /* Viewer panel styling */
.recording-item         /* Individual recording item */
.recordings-list        /* List container */
.modal                  /* Playback modal */
```

---

## Session ID Format

### Understanding SessionIDs
Recordings are stored with unique sessionIds in IndexedDB:

**Host Recording:**
```
hostPeerId-1706828506000
├─ chunk:0 (10s recording)
├─ chunk:1 (10s recording)
├─ chunk:2 (10s recording)
└─ ...
```

**Guest Recording (on Host's Device):**
```
guestPeerId-1706828506000
├─ chunk:0 (10s recording from guest)
├─ chunk:1 (10s recording from guest)
├─ chunk:2 (10s recording from guest)
└─ ...
```

### Why Separate IDs?
- Each participant's recording is independent
- Host can access all guest recordings
- Guests can only access their own
- Enable individual playback/export

---

## Usage Workflow

### During a Call
1. **Host clicks "🔴 Start Recording"**
   - All participants start recording
   - Stats panel shows real-time progress:
     ```
     Chunks: 1 | Size: 25 MB | Duration: 10s
     Chunks: 2 | Size: 50 MB | Duration: 20s
     Chunks: 3 | Size: 75 MB | Duration: 30s
     ```

2. **Recording continues automatically**
   - Guest chunks stream to host in real-time
   - IndexedDB updated every 10 seconds
   - Can monitor progress in stats panel

3. **Host clicks "⏹️ Stop Recording"**
   - All participants stop recording
   - Stats panel hidden
   - Call-ended screen appears

### After a Call
1. **Click "📼 View Recordings"**
   - List of all recordings appears
   - Shows: SessionID | Chunks | Size

2. **Select a Recording:**
   - **Play:** Watch it in modal
   - **Download:** Save as .webm file
   - **Delete:** Remove from IndexedDB

3. **Download & Share:**
   - Open downloaded .webm file in:
     - VLC Media Player
     - ffmpeg
     - Any web browser
     - Video editing software

---

## Technical Details

### Real-time Stats Tracking

**How It Works:**
1. When chunk added to IndexedDB:
   ```javascript
   recordingStats.updateChunk(sessionId, chunkSize);
   ```

2. Stats panel listens for updates:
   ```javascript
   recordingStats.onUpdate((stats) => {
     // Update UI with new counts
   });
   ```

3. Display updates every chunk (~10 seconds)

### Recording Reassembly

**Behind the Scenes:**
- Each 10-second chunk stored as Blob in IndexedDB
- When playing/downloading, chunks reassembled in order:
  ```javascript
  // Fetch all chunks for sessionId
  // Concatenate ArrayBuffers
  // Create single Blob
  // Create object URL
  // Play or download
  ```

### Storage Locations

**In Browser:**
- IndexedDB: `recordings` database → `chunks` object store
- Session keys: `sessionId:chunk:N`
- Can access via DevTools → Application → IndexedDB

**Downloaded Files:**
- Location: Browser's Downloads folder
- Format: `recording-[sessionID]-[timestamp].webm`
- Can be moved/shared like any file

---

## Troubleshooting

### Logs Show "undefined"
**Status:** ✅ FIXED
- Update: Pull latest changes
- Logger now properly formats messages
- Should see `[Gemini] [INFO] message` format

### Stats Panel Not Showing
**Solution:**
1. Check if recording is actually active
2. Check DevTools Console for errors
3. Verify `recording-stats` element exists in HTML

### Can't See Recordings in Viewer
**Check:**
1. Recording actually completed (check DevTools → IndexedDB → chunks)
2. Click "View Recordings" button
3. Check if recordings exist with correct sessionId format

### Playback Video Not Playing
**Try:**
1. Check browser console for errors
2. Verify recording actually exists in IndexedDB
3. Try a different browser (Chrome, Firefox)
4. Download recording and play locally in VLC

### Download Button Doesn't Work
**Fix:**
1. Ensure pop-ups aren't blocked
2. Check browser console for errors
3. Verify recording size isn't too large
4. Try downloading a smaller recording first

---

## Files Modified/Created

### New Files
- `src/lib/storage/recordingStats.js` - Real-time stats tracking
- `src/lib/storage/recordingViewer.js` - Viewer and playback functions
- `RECORDING_FEATURES.md` - This guide

### Modified Files
- `src/main.js` - Integrated viewer and stats tracking
- `src/lib/utils/logger.js` - Fixed logger output
- `index.html` - Added viewer UI elements
- `styles/components.css` - Added viewer styling

---

## Next Steps

### Testing
1. Start a call (Host + Guest)
2. Watch recording stats update in real-time
3. Click "Stop Recording" after 30+ seconds
4. View the recordings list
5. Try playing, downloading, deleting

### Customization
- Modify chunk duration (currently 10s) in recorder.js
- Customize stats display format in main.js
- Change CSS styling in components.css
- Adjust modal size/appearance

### Future Enhancements
- Add recording metadata (date, duration, participants)
- Implement recording merging (combine multiple sessions)
- Add audio-only recordings
- Implement cloud backup
- Add recording trimming/editing UI

---

## Summary

You now have:

✅ **Clean Console Logs** - No more "undefined" messages
✅ **Real-time Progress** - Watch recording grow in real-time
✅ **Recording Viewer** - See all saved recordings
✅ **Playback Support** - Watch recordings in browser
✅ **Download Function** - Save recordings as files
✅ **Delete Recordings** - Manage storage space
✅ **Per-Participant Access** - Host sees all, guests see own

All recordings are stored in browser's IndexedDB and can be accessed anytime after a call ends.
