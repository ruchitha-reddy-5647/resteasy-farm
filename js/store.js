// RestEasy Farm - where the state is kept.
// For now it lives in this browser (localStorage), so the farmer page and the
// detector page work as two tabs on one computer. Later this file talks to AWS.

const STORE_KEY = 'resteasy-farm-v1';

function emptyState() {
  return {
    power: false,
    powerChangedAt: null,
    detectorSeenAt: null,
    motorRunning: false,
    runStartedAt: null,
    currentIdx: 0,
    nextIdx: 0,
    waitingMove: false,
    fields: [],
    log: [],
    logSeq: 0
  };
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    return Object.assign(emptyState(), saved || {});
  } catch (e) {
    return emptyState();
  }
}

function saveState(s) {
  localStorage.setItem(STORE_KEY, JSON.stringify(s));
}

// Run cb whenever another tab (e.g. the detector) changes the state.
function onStateChange(cb) {
  window.addEventListener('storage', function (e) {
    if (e.key === STORE_KEY) cb(loadState());
  });
}
