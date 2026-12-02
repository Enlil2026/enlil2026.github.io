const pc = new RTCPeerConnection({
  iceServers: [
    { urls: 'stun:://google.com' },
    { urls: 'stun:://cloudflare.com' }
  ]
});

const tabBridge = new BroadcastChannel('stealth_comms_bridge');

let localStream = null;
let audioTrack = null;
let dataChannel = null;
let generatedLink = '';

const statusEl = document.getElementById('status');
const unitLabel = document.getElementById('unit-label');
const callsignInput = document.getElementById('callsign');
const actionBtn = document.getElementById('action-btn');
const resetBtn = document.getElementById('reset-btn');
const setupPanel = document.getElementById('setup-panel');
const commsPanel = document.getElementById('comms-panel');
const pttBtn = document.getElementById('ptt-btn');
const disconnectBtn = document.getElementById('disconnect-btn');
const helperText = document.getElementById('helper-text');
const remoteAudio = document.getElementById('remote-audio');

// Parse URL Hash
const hash = window.location.hash.substring(1);
const params = new URLSearchParams(hash);
const incomingOffer = params.get('offer');
const incomingAnswer = params.get('answer');
let remoteName = params.get('name') || 'REMOTE UNIT';

// Restore saved callsign
const savedCallsign = localStorage.getItem('stealth_callsign');
if (savedCallsign) {
  callsignInput.value = savedCallsign;
  unitLabel.textContent = `UNIT // ${savedCallsign}`;
}

// Hand off answer if reply link opens in a new tab on Device 1
if (incomingAnswer) {
  tabBridge.postMessage({
    type: 'REMOTE_ANSWER',
    answer: incomingAnswer,
    name: remoteName
  });
  document.querySelector('.container').innerHTML = `
    <h1>STEALTH // COMMS</h1>
    <div class="status online">LINK HANDOFF COMPLETE</div>
    <p class="info">Connection sent to your active comms tab. Close this tab and switch back to your original tab.</p>
  `;
}

// Listen for answer arriving from another tab
tabBridge.onmessage = async (event) => {
  if (event.data && event.data.type === 'REMOTE_ANSWER') {
    try {
      remoteName = event.data.name || remoteName;
      const answerDesc = JSON.parse(atob(decodeURIComponent(event.data.answer)));
      if (pc.signalingState === 'have-local-offer') {
        await pc.setRemoteDescription(answerDesc);
      }
    } catch (err) {
      console.error('Bridge error:', err);
    }
  }
};

// Update UI for Device 2 opening an invite link
if (incomingOffer) {
  actionBtn.textContent = 'ACCEPT INVITE & REPLY';
  resetBtn.classList.remove('hidden');
  helperText.textContent = `Invite from ${remoteName}. Enter your callsign and tap Accept to send your reply link.`;
}

// Receive remote audio
pc.ontrack = (event) => {
  remoteAudio.srcObject = event.streams[0];
};

// Monitor connection state
pc.onconnectionstatechange = () => {
  if (pc.connectionState === 'connected') {
    statusEl.textContent = `ONLINE // ${remoteName}`;
    statusEl.classList.add('online');
    setupPanel.classList.add('hidden');
    commsPanel.classList.remove('hidden');
    pttBtn.disabled = false;
    helperText.textContent = 'Hold button to transmit voice.';
    history.replaceState(null, null, window.location.pathname);
  } else if (['disconnected', 'failed', 'closed'].includes(pc.connectionState)) {
    statusEl.textContent = 'OFFLINE';
    statusEl.classList.remove('online');
    pttBtn.disabled = true;
    helperText.textContent = 'Connection lost. Reset session to reconnect.';
  }
};

async function initMic() {
  if (!localStream) {
    localStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    audioTrack = localStream.getAudioTracks()[0];
    audioTrack.enabled = false;
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
  }
}

function waitForIceGathering() {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const timeout = setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', checkState);
      resolve();
    }, 3000);

    const checkState = () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timeout);
        pc.removeEventListener('icegatheringstatechange', checkState);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', checkState);
  });
}

async function shareOrCopyLink(url, shareText) {
  if (navigator.share) {
    try {
      await navigator.share({ title: 'STEALTH // COMMS', text: shareText, url });
      return;
    } catch (err) {
      // Fallback to clipboard if share sheet is canceled
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    alert('1-Click Link copied to clipboard! Send it to the other unit.');
  } catch (err) {
    prompt('Copy this link and send it to the other unit:', url);
  }
}

actionBtn.addEventListener('click', async () => {
  const myName = callsignInput.value.trim().toUpperCase() || 'UNIT-01';
  localStorage.setItem('stealth_callsign', myName);
  unitLabel.textContent = `UNIT // ${myName}`;

  if (generatedLink) {
    await shareOrCopyLink(generatedLink, `${myName} // STEALTH COMMS LINK`);
    return;
  }

  actionBtn.disabled = true;
  actionBtn.textContent = 'INITIALIZING RADIO...';

  try {
    await initMic();

    if (!incomingOffer) {
      // Device 1: Create Offer
      dataChannel = pc.createDataChannel('comms');
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering();

      const encoded = btoa(JSON.stringify(pc.localDescription));
      generatedLink = `${window.location.origin}${window.location.pathname}#offer=${encodeURIComponent(encoded)}&name=${encodeURIComponent(myName)}`;

      await shareOrCopyLink(generatedLink, `${myName} invited you to STEALTH // COMMS`);
      helperText.textContent = 'Keep this tab open! Tap the reply link your partner sends back to go online.';
      actionBtn.textContent = 'RE-SEND INVITE LINK';
      resetBtn.classList.remove('hidden');
      actionBtn.disabled = false;
    } else {
      // Device 2: Accept Offer & Create Reply
      const offerDesc = JSON.parse(atob(decodeURIComponent(incomingOffer)));
      await pc.setRemoteDescription(offerDesc);

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitForIceGathering();

      const encoded = btoa(JSON.stringify(pc.localDescription));
      generatedLink = `${window.location.origin}${window.location.pathname}#answer=${encodeURIComponent(encoded)}&name=${encodeURIComponent(myName)}`;

      await shareOrCopyLink(generatedLink, `${myName} accepted your STEALTH // COMMS invite`);
      helperText.textContent = 'Reply link sent! Waiting for partner to tap your link...';
      actionBtn.textContent = 'RE-SEND REPLY LINK';
      actionBtn.disabled = false;
    }
  } catch (err) {
    alert('Error: ' + err.message + '\n\nNote: Microphone access requires HTTPS.');
    actionBtn.disabled = false;
    actionBtn.textContent = incomingOffer ? 'ACCEPT INVITE & REPLY' : 'CREATE INVITE LINK';
  }
});

resetBtn.addEventListener('click', () => {
  window.location.href = window.location.pathname;
});

disconnectBtn.addEventListener('click', () => {
  pc.close();
  if (localStream) {
    localStream.getTracks().forEach((track) => track.stop());
  }
  window.location.href = window.location.pathname;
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
