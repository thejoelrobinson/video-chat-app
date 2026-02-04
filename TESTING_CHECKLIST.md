# Testing Checklist

## Pre-Testing Setup

### System Requirements
- [ ] Node.js v16+ installed (`node --version`)
- [ ] npm v7+ installed (`npm --version`)
- [ ] Modern browser (Chrome, Firefox, or Safari)
- [ ] Camera and microphone access allowed
- [ ] Stable internet connection for testing

### Initial Setup
- [ ] Run `npm install`
- [ ] Run `npm run dev`
- [ ] Verify dev server opens at http://localhost:5173
- [ ] No console errors on initial load

---

## Phase 1: Role Selection & Setup

### Host Creation
- [ ] Click "Host" button on role selection screen
- [ ] Browser prompts for camera/microphone access
- [ ] Accept permissions
- [ ] Video conference screen loads
- [ ] Room ID displayed in title bar
- [ ] "Share Invite" button visible
- [ ] "Recording" status indicator present

### Guest Join Flow
- [ ] Click "Guest" button on role selection screen
- [ ] Input field appears for room ID
- [ ] Accept permissions when prompted
- [ ] Enter valid room ID from host
- [ ] Click "Join" button
- [ ] Connection indicator shows "Connecting..."
- [ ] After 2-5 seconds, shows "Connected"
- [ ] Video grid updates with two participants

---

## Phase 2: Video & Audio

### Local Video
- [ ] Host sees their own video (mirrored)
- [ ] Guest sees their own video (mirrored)
- [ ] Video quality is clear (no pixelation)
- [ ] Frame rate is smooth (no stuttering)

### Remote Video
- [ ] Host sees guest's video stream
- [ ] Guest sees host's video stream
- [ ] Streams are synchronized
- [ ] Remote video has normal orientation (not mirrored)

### Audio
- [ ] Both participants can hear each other
- [ ] Audio is synchronized with video
- [ ] No echo feedback

### Mute/Unmute Buttons
- [ ] Click mute audio button → button changes appearance
- [ ] Host can no longer hear guest's audio
- [ ] Click unmute → audio restored
- [ ] Same for video mute (host/guest stop seeing video)
- [ ] Participants can independently mute/unmute

---

## Phase 3: Recording

### Recording Start
- [ ] Recording starts automatically when conference begins
- [ ] "Recording" indicator appears in status bar
- [ ] Status shows file size (e.g., "Recording (2.5 MB)")
- [ ] Recording badge visible on video tile
- [ ] Recording continues despite audio/video mute

### Recording Progress
- [ ] File size increases over time
- [ ] Status updates every 1-2 seconds
- [ ] No console errors related to recording
- [ ] IndexedDB contains chunks (check DevTools → Application → IndexedDB)

### Multiple Participants
- [ ] With 3 guests total: all 3 record independently
- [ ] Each participant's recording stores in separate session
- [ ] Multiple recordings can coexist in IndexedDB

---

## Phase 4: Network Disconnection

### Simulate Network Down (Chrome)
1. Open DevTools (F12)
2. Go to Network tab
3. Click throttling dropdown → select "Offline"
4. Observe behavior

### Recording During Disconnection
- [ ] Recording continues despite "Offline" mode
- [ ] File size continues to increase
- [ ] No error message appears
- [ ] State indicator shows "Disconnected" (if implemented)

### Network Reconnection
1. DevTools → Network → back to "Online"

### Reconnection Behavior
- [ ] Video stream resumes after 3-5 seconds
- [ ] Connection indicator returns to "Connected"
- [ ] Recording has no gaps or artifacts
- [ ] Chunks saved during disconnection are preserved

### Full Disconnection Test
- [ ] Restart router or unplug ethernet
- [ ] Observe recording continues for 1-2 minutes
- [ ] Reconnect network
- [ ] Verify recording integrity post-reconnect

---

## Phase 5: Call End & Upload

### End Call Button
- [ ] Click "End Call" button
- [ ] Recording stops immediately
- [ ] All video streams close
- [ ] Screen returns to role selection

### Guest Upload (Post-Call)
- [ ] Recording blob prepared for upload
- [ ] Host receives metadata (hash, size)
- [ ] Host receives 16KB chunks
- [ ] Upload progress shown in UI
- [ ] Upload completes within reasonable time
- [ ] Host verifies hash matches

### Cache Cleanup
- [ ] Guest's IndexedDB cache auto-deleted after successful upload
- [ ] No error messages during cleanup
- [ ] Storage space freed

### Multiple Guests Upload
- [ ] Test with 2-3 guests ending call simultaneously
- [ ] Each guest uploads independently
- [ ] Host receives all recordings
- [ ] No conflicts or data loss

---

## Phase 6: Capacity & Limits

### Max Guests Limit
- [ ] Create host, 4 guests join successfully
- [ ] Attempt to add 6th guest
- [ ] 6th guest receives "Room full" or connection rejected message
- [ ] Connection attempt fails gracefully
- [ ] No errors in console

### Guest Removal
- [ ] With 5 guests connected, one guest ends call
- [ ] Host shows 4 guests remaining
- [ ] 6th guest can now join
- [ ] Capacity management working correctly

---

## Phase 7: Data Integrity

### Hash Verification
- [ ] Recording uploaded successfully
- [ ] Host verifies SHA-256 hash
- [ ] Hash matches expected value
- [ ] No "integrity verification failed" errors

### Large File Upload (Optional)
- [ ] Record for 5+ minutes (100MB+)
- [ ] Verify upload completes without timeouts
- [ ] Verify hash still matches
- [ ] No data corruption

### Retry Logic
- [ ] Simulate upload failure (kill browser tab mid-upload)
- [ ] Guest automatically retries
- [ ] Upload eventually succeeds
- [ ] Exponential backoff evident in timing

---

## Phase 8: UI & Responsiveness

### Video Grid Layout
- [ ] 1 participant: Large single video
- [ ] 2 participants: Side-by-side layout
- [ ] 3 participants: 2x2 grid (one larger)
- [ ] 4 participants: 2x2 grid (all equal)
- [ ] 5 participants: 2x3 grid (one spans)
- [ ] 6 participants: 3x2 grid (all equal)

### Status Indicators
- [ ] Connection status shows correct state
- [ ] Recording indicator pulses when recording
- [ ] Upload progress shows percentage
- [ ] All indicators update in real-time

### Buttons & Controls
- [ ] All buttons are clickable and responsive
- [ ] Hover effects visible
- [ ] Buttons show pressed state
- [ ] Share invite button works correctly

### Mobile Responsiveness (Optional)
- [ ] Test on tablet (iPad)
- [ ] Grid layout adapts to screen size
- [ ] Controls remain accessible
- [ ] Video tiles scale appropriately

---

## Phase 9: Browser Compatibility

### Chrome/Chromium
- [ ] Loads without errors
- [ ] VP9 codec support (4K, best compression)
- [ ] All features work as expected
- [ ] Recording quality highest

### Firefox
- [ ] Loads without errors
- [ ] Falls back to VP8 codec
- [ ] All features work as expected
- [ ] File size slightly larger (less compression)

### Safari
- [ ] Loads without errors
- [ ] Falls back to H.264 codec
- [ ] All features work as expected
- [ ] File size noticeably larger
- [ ] May have performance differences

---

## Phase 10: Edge Cases & Error Handling

### Permission Denied
- [ ] User denies camera access
- [ ] User denies microphone access
- [ ] Graceful error message displayed
- [ ] Can retry permission
- [ ] No crashes or console errors

### No Network Connectivity
- [ ] Load app with network offline
- [ ] Error message: "Connection failed"
- [ ] Can retry when network comes back
- [ ] Graceful recovery

### Invalid Room ID
- [ ] Guest enters non-existent room ID
- [ ] Connection fails after timeout (15s)
- [ ] Error message appears
- [ ] Can enter different room ID
- [ ] Retry succeeds with valid ID

### WebRTC Not Supported (Old Browsers)
- [ ] Browser without WebRTC support loads app
- [ ] Appropriate error message shown
- [ ] No crashes or broken UI
- [ ] Clear guidance to upgrade browser

---

## Phase 11: Performance Testing

### CPU Usage
- [ ] 4K recording: CPU usage 20-40%
- [ ] Multiple participants: Scales with count
- [ ] VP9 encoding uses more CPU than VP8
- [ ] Monitor via Task Manager or Activity Monitor

### Memory Usage
- [ ] Initial load: 50-100MB
- [ ] After 5 min recording: 100-200MB
- [ ] After 30 min recording: 300-500MB
- [ ] No memory leaks (stays stable)

### Storage (IndexedDB)
- [ ] 1 hour 4K recording: ~500MB
- [ ] Multiple sessions: Each stored separately
- [ ] IndexedDB quota not exceeded (browser default: 50MB+)
- [ ] Cleanup after upload frees storage

### Network Bandwidth
- [ ] Incoming (host receiving): 5-10 Mbps
- [ ] Outgoing (guest sending): 5-10 Mbps
- [ ] Upload speed varies by network
- [ ] Congestion doesn't crash app (flow control working)

---

## Phase 12: Documentation & Code Quality

### README.md
- [ ] Loads and renders correctly
- [ ] All links work
- [ ] Code examples are accurate
- [ ] API reference is complete

### IMPLEMENTATION_SUMMARY.md
- [ ] Technical details are correct
- [ ] Architecture diagrams are clear
- [ ] Implementation challenges explained well

### Code Comments
- [ ] Critical functions have documentation
- [ ] Complex algorithms explained
- [ ] No obvious bugs in code review
- [ ] Consistent code style throughout

---

## Test Results Template

Use this template to record results:

```
Test Session: ________________
Date: ________________________
Browser: ______________________
Device: _______________________

RESULTS:
✅ Phase 1 - Role Selection
✅ Phase 2 - Video & Audio
✅ Phase 3 - Recording
✅ Phase 4 - Network Disconnection
✅ Phase 5 - Upload
❌ Phase 6 - Capacity (Issue: ___________________)
✅ Phase 7 - Data Integrity
✅ Phase 8 - UI & Responsiveness
⚠️  Phase 9 - Browser Compatibility (Safari: H.264 only)
✅ Phase 10 - Error Handling
✅ Phase 11 - Performance
✅ Phase 12 - Documentation

ISSUES FOUND:
1. [Issue #1]
2. [Issue #2]

NOTES:
[Any observations or recommendations]
```

---

## Known Limitations

These are not bugs, but expected limitations:

- [ ] Max 5 guests (bandwidth constraint for star topology)
- [ ] 4K recording requires modern CPU
- [ ] Safari uses H.264 (larger file size)
- [ ] IndexedDB quota varies by browser (50MB+)
- [ ] NAT/firewall may require TURN relay
- [ ] Some networks block P2P connections

---

## Deployment Testing

### Build Verification
- [ ] Run `npm run build`
- [ ] `dist/` folder created
- [ ] `dist/index.html` is valid HTML
- [ ] `dist/` contains all CSS/JS

### Static Server Test
```bash
npx http-server dist/
```
- [ ] Opens successfully on http://localhost:8080
- [ ] Full flow works (host/guest)
- [ ] No missing assets (404 errors)

### GitHub Pages Test
- [ ] Push to repo
- [ ] Enable GitHub Pages
- [ ] Access via `https://username.github.io/repo`
- [ ] Full flow works over HTTPS
- [ ] Recording and upload work

---

## Final Sign-Off

**Testing Completed**: ________________
**Tester Name**: ____________________
**Browser & Version**: ______________
**OS & Version**: __________________

**Overall Status**:
- [ ] ✅ READY FOR PRODUCTION
- [ ] ⚠️  READY WITH KNOWN ISSUES
- [ ] ❌ NOT READY (Critical issues found)

**Comments**:
_________________________________
_________________________________

---

Generated: February 2025
