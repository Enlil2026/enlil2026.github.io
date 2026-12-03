const peerScript = document.createElement('script');
peerScript.src = 'https://' + ['unpkg', 'com'].join('.') + '/peerjs@1.5.5/dist/peerjs.min.js';
document.head.appendChild(peerScript);

let peer = null;
let currentCall = null;
let incomingCall = null;
let localStream = null;
let audioTrack = null;

const PREFIX = 'stealth-comms-v1-';
// Replace with your backend endpoint & VAPID public key for closed-tab wakeups
const PUSH_SERVER_URL = 'https://example.com'; 
const VAPID_PUBLIC_KEY = 'YOUR_PUBLIC_VAPID_KEY_HERE';

const statusEl = document.getElementById('status');
const unitLabel = document.getElementById('unit-label');
const loginPanel = document.getElementById('login-panel');
const lobbyPanel = document.getElementById('lobby-panel');
const commsPanel = document.getElementById('comms-panel');

const myCallsignInput = document.getElementById('my-callsign');
const onlineBtn = document.getElementById('online-btn');
const targetCallsignInput = document.getElementById('target-callsign');
const inviteBtn = document.getElementById('invite-btn');
const logoutBtn = document.getElementById('logout-btn');

const incomingBox = document.getElementById('incoming-box');
const incomingText = document.getElementById('incoming-text');
const acceptBtn = document.getElementById('accept-btn');

const pttBtn = document.getElementById('ptt-btn');
const disconnectBtn = document.getElementById('disconnect-btn');
const helperText = document.getElementById('helper-text');
const remoteAudio = document.getElementById('remote-audio');

// Restore saved callsign
const savedName = localStorage.getItem('stealth_callsign');
if (savedName) myCallsignInput.value = savedName;

// Helper to convert VAPID key for PushManager
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

// Register Service Worker & Subscribe to Web Push
async function setupWebPush(callsign) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return;

    let sub = await reg.pushManager.getSubscription();
    if (!sub && VAPID_PUBLIC_KEY !== 'YOUR_PUBLIC_VAPID_KEY_HERE') {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      });
    }

    if (sub && PUSH_SERVER_URL !== 'https://example.com') {
      await fetch(`${PUSH_SERVER_URL}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callsign, subscription: sub })
      });
    }
  } catch (err) {
    console.warn('Web Push setup skipped or failed:', err);
  }
}

async function initMic() {
  if (!localStream) {
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      audioTrack = localStream.getAudioTracks()[0];
      audioTrack.enabled = false;
    } catch (err) {
      const ctx = new AudioContext();
      const dst = ctx.createMediaStreamDestination();
      localStream = dst.stream;
      pttBtn.textContent = 'NO MIC (LISTEN ONLY)';
    }
  }
}

function setupCallEvents(call, remoteCallsign) {
  currentCall = call;
  // Save active partner so a page refresh automatically reconnects
  localStorage.setItem('stealth_active_partner', remoteCallsign);

  call.on('stream', (remoteStream) => {
    remoteAudio.srcObject = remoteStream;
    remoteAudio.play().catch(() => {
      helperText.textContent = 'Tap anywhere on screen to enable incoming audio.';
    });
    statusEl.textContent = `CONNECTED // ${remoteCallsign}`;
    statusEl.classList.add('online');
    lobbyPanel.classList.add('hidden');
    incomingBox.classList.add('hidden');
    commsPanel.classList.remove('hidden');
    pttBtn.disabled = false;
    helperText.textContent = 'Hold button to transmit voice.';
  });

  call.on('close', () => endCallUI(true));
  call.on('error', () => endCallUI(true));
}

function endCallUI(clearPartner = true) {
  currentCall = null;
  incomingCall = null;
  if (clearPartner) {
    localStorage.removeItem('stealth_active_partner');
  }
  commsPanel.classList.add('hidden');
  incomingBox.classList.add('hidden');
  lobbyPanel.classList.remove('hidden');
  pttBtn.disabled = true;
  inviteBtn.disabled = false;
  inviteBtn.textContent = 'SEND INVITE';
  statusEl.textContent = 'STANDBY';
  helperText.textContent = 'Ready. Enter target callsign or wait for an invite.';
}

function initiateCall(targetName) {
  inviteBtn.disabled = true;
  inviteBtn.textContent = `CALLING ${targetName}...`;
  helperText.textContent = `Connecting to ${targetName}...`;

  // Send a background Web Push ping in case their tab is closed
  if (PUSH_SERVER_URL !== 'https://example.com') {
    fetch(`${PUSH_SERVER_URL}/ping`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: localStorage.getItem('stealth_callsign'),
        to: targetName
      })
    }).catch(() => {});
  }

  const call = peer.call(PREFIX + targetName, localStream);
  setupCallEvents(call, targetName);
}

// Core Go-Online logic (reused for manual click & auto-reconnect)
async function goOnline(myName) {
  localStorage.setItem('stealth_callsign', myName);
  localStorage.setItem('stealth_is_online', 'true');

  onlineBtn.disabled = true;
  onlineBtn.textContent = 'CONNECTING...';

  await initMic();
  setupWebPush(myName);

  // Destroy stale peer instance if reconnecting
  if (peer && !peer.destroyed) peer.destroy();

  peer = new Peer(PREFIX + myName);

  peer.on('open', () => {
    unitLabel.textContent = `UNIT // ${myName}`;
    statusEl.textContent = 'STANDBY';
    statusEl.classList.add('online');
    loginPanel.classList.add('hidden');
    lobbyPanel.classList.remove('hidden');

    // Check if opened via push notification (?autoAccept=CALLSIGN) or refreshed mid-call
    const urlParams = new URLSearchParams(window.location.search);
    const autoAcceptTarget = urlParams.get('autoAccept');
    const savedPartner = localStorage.getItem('stealth_active_partner');

    if (autoAcceptTarget) {
      // Clean URL and dial back caller immediately
      window.history.replaceState({}, document.title, window.location.pathname);
      initiateCall(autoAcceptTarget.toUpperCase());
    } else if (savedPartner) {
      helperText.textContent = `Reconnecting to ${savedPartner}...`;
      initiateCall(savedPartner);
    } else {
      helperText.textContent = 'Enter a target callsign to invite, or wait for an invite.';
    }
  });

  // Listen for incoming invite
  peer.on('call', (call) => {
    const callerName = call.peer.replace(PREFIX, '');
    const savedPartner = localStorage.getItem('stealth_active_partner');

    // Auto-answer if this is our active partner reconnecting after a refresh
    if (savedPartner === callerName && !currentCall) {
      call.answer(localStream);
      setupCallEvents(call, callerName);
      return;
    }

    incomingCall = call;
    incomingText.textContent = `INVITE FROM ${callerName}`;
    incomingBox.classList.remove('hidden');
    helperText.textContent = `Tap Accept Invite to connect with ${callerName}.`;
  });

  // Auto-recover if PeerJS signaling server drops momentarily
  peer.on('disconnected', () => {
    statusEl.textContent = 'RECONNECTING...';
    if (!peer.destroyed) peer.reconnect();
  });

  peer.on('error', (err) => {
    // Ignore 'peer-unavailable' during auto-reconnect loops so user isn't spammed with alerts
    if (err.type === 'peer-unavailable') {
      helperText.textContent = 'Target unit offline or still reconnecting...';
      inviteBtn.disabled = false;
      inviteBtn.textContent = 'SEND INVITE';
      return;
    }
    alert('Connection notice: ' + err.type);
    onlineBtn.disabled = false;
    onlineBtn.textContent = 'GO ONLINE';
    inviteBtn.disabled = false;
    inviteBtn.textContent = 'SEND INVITE';
  });
}

// Step 1: Manual Go Online
onlineBtn.addEventListener('click', () => {
  const myName = myCallsignInput.value.trim().toUpperCase();
  if (!myName) return alert('Enter your callsign first.');
  goOnline(myName);
});

// Step 2A: Send Invite
inviteBtn.addEventListener('click', () => {
  const targetName = targetCallsignInput.value.trim().toUpperCase();
  if (!targetName) return alert('Enter the target callsign.');
  initiateCall(targetName);
});

// Step 2B: 1-Click Accept Invite
acceptBtn.addEventListener('click', () => {
  if (!incomingCall) return;
  const callerName = incomingCall.peer.replace(PREFIX, '');
  incomingCall.answer(localStream);
  setupCallEvents(incomingCall, callerName);
});

// Disconnect / Logout
disconnectBtn.addEventListener('click', () => {
  localStorage.removeItem('stealth_active_partner');
  if (currentCall) currentCall.close();
  endCallUI(true);
});

logoutBtn.addEventListener('click', () => {
  localStorage.removeItem('stealth_is_online');
  localStorage.removeItem('stealth_active_partner');
  if (peer) peer.destroy();
  location.reload();
});

// Warn user before accidentally closing or refreshing during an active call
window.addEventListener('beforeunload', (e) => {
  if (currentCall) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// Unlock audio autoplay on mobile/refresh with any screen tap
document.addEventListener('click', () => {
  if (remoteAudio.srcObject && remoteAudio.paused) {
    remoteAudio.play().catch(() => {});
  }
});

// Auto-login on page load if user was previously online
window.addEventListener('DOMContentLoaded', () => {
  const wasOnline = localStorage.getItem('stealth_is_online') === 'true';
  if (savedName && wasOnline) {
    goOnline(savedName);
  }


// Push-to-Talk Controls
const startTalk = (e) => {
  e.preventDefault();
  if (audioTrack && !pttBtn.disabled) {
    audioTrack.enabled = true;
    pttBtn.classList.add('active');
    pttBtn.textContent = 'TRANSMITTING...';
  }
};

const stopTalk = (e) => {
  e.preventDefault();
  if (audioTrack) {
    audioTrack.enabled = false;
    pttBtn.classList.remove('active');
    pttBtn.textContent = 'HOLD TO TALK';
  }
};

pttBtn.addEventListener('mousedown', startTalk);
pttBtn.addEventListener('mouseup', stopTalk);
pttBtn.addEventListener('mouseleave', stopTalk);
pttBtn.addEventListener('touchstart', startTalk, { passive: false });
pttBtn.addEventListener('touchend', stopTalk, { passive: false });
pttBtn.addEventListener('touchcancel', stopTalk, { passive: false });
