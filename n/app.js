const peerScript = document.createElement('script');
peerScript.src = 'https://' + ['unpkg', 'com'].join('.') + '/peerjs@1.5.5/dist/peerjs.min.js';
document.head.appendChild(peerScript);

let peer = null;
let currentCall = null;
let incomingCall = null;
let localStream = null;
let audioTrack = null;

const PREFIX = 'stealth-comms-v1-';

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
      // Fallback silent stream if device has no microphone
      const ctx = new AudioContext();
      const dst = ctx.createMediaStreamDestination();
      localStream = dst.stream;
      pttBtn.textContent = 'NO MIC (LISTEN ONLY)';
    }
  }
}

function setupCallEvents(call, remoteCallsign) {
  currentCall = call;

  call.on('stream', (remoteStream) => {
    remoteAudio.srcObject = remoteStream;
    statusEl.textContent = `CONNECTED // ${remoteCallsign}`;
    statusEl.classList.add('online');
    lobbyPanel.classList.add('hidden');
    incomingBox.classList.add('hidden');
    commsPanel.classList.remove('hidden');
    pttBtn.disabled = false;
    helperText.textContent = 'Hold button to transmit voice.';
  });

  call.on('close', () => {
    endCallUI();
  });

  call.on('error', () => {
    endCallUI();
  });
}

function endCallUI() {
  currentCall = null;
  incomingCall = null;
  commsPanel.classList.add('hidden');
  incomingBox.classList.add('hidden');
  lobbyPanel.classList.remove('hidden');
  pttBtn.disabled = true;
  inviteBtn.disabled = false;
  inviteBtn.textContent = 'SEND INVITE';
  statusEl.textContent = 'STANDBY';
  helperText.textContent = 'Ready. Enter target callsign or wait for an invite.';
}

// Step 1: Go Online
onlineBtn.addEventListener('click', async () => {
  const myName = myCallsignInput.value.trim().toUpperCase();
  if (!myName) return alert('Enter your callsign first.');

  localStorage.setItem('stealth_callsign', myName);
  onlineBtn.disabled = true;
  onlineBtn.textContent = 'CONNECTING...';

  await initMic();

  peer = new Peer(PREFIX + myName);

  peer.on('open', () => {
    unitLabel.textContent = `UNIT // ${myName}`;
    statusEl.textContent = 'STANDBY';
    statusEl.classList.add('online');
    loginPanel.classList.add('hidden');
    lobbyPanel.classList.remove('hidden');
    helperText.textContent = 'Enter a target callsign to invite, or wait for an invite.';
  });

  // Listen for incoming invite and show 1-click button on same screen
  peer.on('call', (call) => {
    incomingCall = call;
    const callerName = call.peer.replace(PREFIX, '');
    incomingText.textContent = `INVITE FROM ${callerName}`;
    incomingBox.classList.remove('hidden');
    helperText.textContent = `Tap Accept Invite to connect with ${callerName}.`;
  });

  peer.on('error', (err) => {
    alert('Connection notice: ' + err.type);
    onlineBtn.disabled = false;
    onlineBtn.textContent = 'GO ONLINE';
    inviteBtn.disabled = false;
    inviteBtn.textContent = 'SEND INVITE';
  });
});

// Step 2A: Send Invite
inviteBtn.addEventListener('click', () => {
  const targetName = targetCallsignInput.value.trim().toUpperCase();
  if (!targetName) return alert('Enter the target callsign.');

  inviteBtn.disabled = true;
  inviteBtn.textContent = `CALLING ${targetName}...`;
  helperText.textContent = `Waiting for ${targetName} to tap Accept Invite...`;

  const call = peer.call(PREFIX + targetName, localStream);
  setupCallEvents(call, targetName);
});

// Step 2B: 1-Click Accept Invite on Same Screen
acceptBtn.addEventListener('click', () => {
  if (!incomingCall) return;
  const callerName = incomingCall.peer.replace(PREFIX, '');
  incomingCall.answer(localStream);
  setupCallEvents(incomingCall, callerName);
});

// Disconnect / Logout
disconnectBtn.addEventListener('click', () => {
  if (currentCall) currentCall.close();
  endCallUI();
});

logoutBtn.addEventListener('click', () => {
  if (peer) peer.destroy();
  location.reload();
});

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
