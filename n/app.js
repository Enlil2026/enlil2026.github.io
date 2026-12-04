let peer = null;
let currentCall = null;
let incomingCall = null;
let localStream = null;
let audioTrack = null;
let activeMode = 'ptt'; // 'ptt' or 'call'


const PREFIX = 'stealth-comms-v1-';

const statusEl = document.getElementById('status');
const unitLabel = document.getElementById('unit-label');
const loginPanel = document.getElementById('login-panel');
const lobbyPanel = document.getElementById('lobby-panel');
const commsPanel = document.getElementById('comms-panel');

const myCallsignInput = document.getElementById('my-callsign');
const onlineBtn = document.getElementById('online-btn');
const targetCallsignInput = document.getElementById('target-callsign');
const commsModeSelect = document.getElementById('comms-mode');
const inviteBtn = document.getElementById('invite-btn');
const logoutBtn = document.getElementById('logout-btn');

const incomingBox = document.getElementById('incoming-box');
const incomingText = document.getElementById('incoming-text');
const acceptBtn = document.getElementById('accept-btn');
const declineBtn = document.getElementById('decline-btn');

const pttBtn = document.getElementById('ptt-btn');
const muteBtn = document.getElementById('mute-btn');
const disconnectBtn = document.getElementById('disconnect-btn');
const helperText = document.getElementById('helper-text');
const remoteAudio = document.getElementById('remote-audio');

const savedName = localStorage.getItem('stealth_callsign');
if (savedName) myCallsignInput.value = savedName;

const ringtoneAudio = new Audio('ringtone.mp3');
ringtoneAudio.loop = true;

function startRingtone() {
  stopRingtone();
  ringtoneAudio.currentTime = 0;
  ringtoneAudio.play().catch((err) => {
    console.warn('Browser blocked ringtone autoplay until screen tap:', err);
  });
}

function stopRingtone() {
  ringtoneAudio.pause();
  ringtoneAudio.currentTime = 0;
}

let wakeLock = null;
let keepAliveAudioCtx = null;

async function enableKeepAlive() {
  // 1. Keep screen from timing out when app is open
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
    }
  } catch (e) {}

  // 2. Play an inaudible sub-bass/silent Web Audio loop so Android doesn't suspend WebSockets on screen lock
  try {
    if (!keepAliveAudioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      keepAliveAudioCtx = new AudioCtx();
      const osc = keepAliveAudioCtx.createOscillator();
      const gain = keepAliveAudioCtx.createGain();
      gain.gain.value = 0.0001; // Virtually silent (0.01% volume)
      osc.connect(gain);
      gain.connect(keepAliveAudioCtx.destination);
      osc.start();
    }
    if (keepAliveAudioCtx.state === 'suspended') {
      await keepAliveAudioCtx.resume();
    }
  } catch (e) {}
}

// Re-acquire Wake Lock and reconnect PeerJS immediately if user unlocks phone
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    enableKeepAlive();
    if (peer && peer.disconnected && !peer.destroyed) {
      peer.reconnect();
    }
  }
});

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

function setupCallEvents(call, remoteCallsign, modeForThisCall = 'ptt') {
  currentCall = call;
  activeMode = modeForThisCall; // Lock mode strictly for this call
  localStorage.setItem('stealth_active_partner', remoteCallsign);
  localStorage.setItem('stealth_active_mode', activeMode);

  call.on('stream', (remoteStream) => {
    stopRingtone();
    remoteAudio.srcObject = remoteStream;
    remoteAudio.play().catch(() => {
      helperText.textContent = 'Tap anywhere on screen to enable incoming audio.';
    });

    statusEl.textContent = `CONNECTED // ${remoteCallsign}`;
    statusEl.classList.add('online');
    lobbyPanel.classList.add('hidden');
    incomingBox.classList.add('hidden');
    commsPanel.classList.remove('hidden');

    if (modeForThisCall === 'call') {
      if (audioTrack) audioTrack.enabled = true;
      pttBtn.classList.add('hidden');
      if (muteBtn) {
        muteBtn.classList.remove('hidden');
        muteBtn.textContent = 'MIC: LIVE (TAP TO MUTE)';
      }
      helperText.textContent = 'Live two-way call active.';
    } else {
      if (audioTrack) audioTrack.enabled = false;
      if (muteBtn) muteBtn.classList.add('hidden');
      pttBtn.classList.remove('hidden');
      pttBtn.disabled = false;
      pttBtn.textContent = 'HOLD TO TALK';
      helperText.textContent = 'Hold button to transmit voice.';
    }
  });

  call.on('close', () => endCallUI(true));
  call.on('error', () => endCallUI(true));
}

function endCallUI(clearPartner = true) {
  stopRingtone();
  currentCall = null;
  incomingCall = null;
  if (audioTrack) audioTrack.enabled = false;

  if (clearPartner) {
    localStorage.removeItem('stealth_active_partner');
    localStorage.removeItem('stealth_active_mode');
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

function initiateCall(targetName, forcedMode = null) {
  const chosenMode = forcedMode || (commsModeSelect ? commsModeSelect.value : 'ptt');
  activeMode = chosenMode;
  inviteBtn.disabled = true;
  inviteBtn.textContent = `CALLING ${targetName}...`;
  helperText.textContent = `Connecting to ${targetName}...`;

  const call = peer.call(PREFIX + targetName, localStream, {
    metadata: { mode: chosenMode }
  });
  setupCallEvents(call, targetName, chosenMode);
}

async function goOnline(myName) {
  localStorage.setItem('stealth_callsign', myName);
  localStorage.setItem('stealth_is_online', 'true');

  onlineBtn.disabled = true;
  onlineBtn.textContent = 'CONNECTING...';

  await initMic();

  if (peer && !peer.destroyed) peer.destroy();
  peer = new Peer(PREFIX + myName);

  peer.on('open', () => {
    unitLabel.textContent = `UNIT // ${myName}`;
    statusEl.textContent = 'STANDBY';
    statusEl.classList.add('online');
    loginPanel.classList.add('hidden');
    lobbyPanel.classList.remove('hidden');
    enableKeepAlive();
    
    // Only auto-reconnect ONCE right after a page refresh (and clear it immediately so it never loops)
    const savedPartner = localStorage.getItem('stealth_active_partner');
    const savedMode = localStorage.getItem('stealth_active_mode') || 'ptt';
    if (savedPartner && !currentCall) {
      localStorage.removeItem('stealth_active_partner');
      helperText.textContent = `Reconnecting to ${savedPartner}...`;
      initiateCall(savedPartner, savedMode);
    } else {
      helperText.textContent = 'Enter a target callsign to invite, or wait for an invite.';
    }
  });

  peer.on('call', (call) => {
    const callerName = call.peer.replace(PREFIX, '');
    const incomingMode = (call.metadata && call.metadata.mode) ? call.metadata.mode : 'ptt';

    // If we are ALREADY in an active call with this person, silently replace the stream without beeping!
    if (currentCall && currentCall.peer === call.peer) {
      currentCall.close();
      call.answer(localStream);
      setupCallEvents(call, callerName, incomingMode);
      return;
    }

    const savedPartner = localStorage.getItem('stealth_active_partner');
    if (savedPartner === callerName && !currentCall) {
      localStorage.removeItem('stealth_active_partner');
      call.answer(localStream);
      setupCallEvents(call, callerName, incomingMode);
      return;
    }

    incomingCall = call;
    incomingCall._stealthMode = incomingMode;
    const label = incomingMode === 'call' ? 'INCOMING CALL' : 'PTT HAIL';
    incomingText.textContent = `${label} FROM ${callerName}`;
    incomingBox.classList.remove('hidden');
    helperText.textContent = `Tap Accept Invite to connect with ${callerName}.`;
    startRingtone();
  });


  peer.on('disconnected', () => {
    statusEl.textContent = 'RECONNECTING...';
    if (!peer.destroyed) peer.reconnect();
  });

  peer.on('error', (err) => {
    if (err.type === 'unavailable-id') {
      helperText.textContent = 'Reclaiming callsign after refresh...';
      setTimeout(() => goOnline(myName), 3000);
      return;
    }
    if (err.type === 'network') {
      statusEl.textContent = 'RECONNECTING...';
      setTimeout(() => {
        if (peer && !peer.destroyed) peer.reconnect();
      }, 2000);
      return;
    }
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

onlineBtn.addEventListener('click', () => {
  const myName = myCallsignInput.value.trim().toUpperCase();
  if (!myName) return alert('Enter your callsign first.');
  goOnline(myName);
});

inviteBtn.addEventListener('click', () => {
  const targetName = targetCallsignInput.value.trim().toUpperCase();
  if (!targetName) return alert('Enter the target callsign.');
  initiateCall(targetName);
});

acceptBtn.addEventListener('click', () => {
  if (!incomingCall) return;
  stopRingtone();
  const callerName = incomingCall.peer.replace(PREFIX, '');
  const modeToUse = incomingCall._stealthMode || 'ptt';
  incomingCall.answer(localStream);
  setupCallEvents(incomingCall, callerName, modeToUse);
});

if (declineBtn) {
  declineBtn.addEventListener('click', () => {
    stopRingtone();
    if (incomingCall) incomingCall.close();
    incomingCall = null;
    incomingBox.classList.add('hidden');
    helperText.textContent = 'Invite declined.';
  });
}

if (muteBtn) {
  muteBtn.addEventListener('click', () => {
    if (!audioTrack) return;
    audioTrack.enabled = !audioTrack.enabled;
    muteBtn.textContent = audioTrack.enabled ? 'MIC: LIVE (TAP TO MUTE)' : 'MIC: MUTED (TAP TO UNMUTE)';
  });
}

disconnectBtn.addEventListener('click', () => {
  localStorage.removeItem('stealth_active_partner');
  localStorage.removeItem('stealth_active_mode');
  if (currentCall) currentCall.close();
  endCallUI(true);
});

logoutBtn.addEventListener('click', () => {
  localStorage.removeItem('stealth_is_online');
  localStorage.removeItem('stealth_active_partner');
  localStorage.removeItem('stealth_active_mode');
  if (peer) peer.destroy();
  location.reload();
});

window.addEventListener('beforeunload', (e) => {
  if (currentCall) {
    e.preventDefault();
    e.returnValue = '';
  }
});

document.addEventListener('click', () => {
  if (remoteAudio.srcObject && remoteAudio.paused) {
    remoteAudio.play().catch(() => {});
  }
});

window.addEventListener('DOMContentLoaded', () => {
  const wasOnline = localStorage.getItem('stealth_is_online') === 'true';
  if (savedName && wasOnline) {
    goOnline(savedName);
  }
});

const startTalk = (e) => {
  e.preventDefault();
  // Unlock incoming audio on mobile browsers during a direct touch gesture
  if (remoteAudio.srcObject && remoteAudio.paused) {
    remoteAudio.play().catch(() => {});
  }
  if (activeMode === 'ptt' && audioTrack && !pttBtn.disabled) {
    audioTrack.enabled = true;
    pttBtn.classList.add('active');
    pttBtn.textContent = 'TRANSMITTING...';
  }
};


const stopTalk = (e) => {
  e.preventDefault();
  if (activeMode === 'ptt' && audioTrack) {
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

