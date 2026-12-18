// RestEasy Farm - where the state is kept.
// Online: talks to AWS Lambda (address in js/config.js).
// Test mode (no address): keeps everything in this browser.

const CONFIG = window.RESTEASY_CONFIG || {};
const API_URL = (CONFIG.apiUrl || '').trim();
const ONLINE = API_URL !== '';
// Each farm has its own code. Open the page with ?farm=yourcode to choose another.
const FARM_ID = new URLSearchParams(location.search).get('farm') || CONFIG.farmId || 'my-farm';
const STORE_KEY = 'resteasy-farm-v1';

let clockOffset = 0;   // AWS time minus this phone's time

function serverNow() {
  return Date.now() + clockOffset;
}

function loadLocal() {
  try {
    return Object.assign(emptyState(), JSON.parse(localStorage.getItem(STORE_KEY)) || {});
  } catch (e) {
    return emptyState();
  }
}

function saveLocal(s) {
  localStorage.setItem(STORE_KEY, JSON.stringify(s));
}

async function callApi(body) {
  const url = API_URL.replace(/\/$/, '') + '/?farm=' + encodeURIComponent(FARM_ID);
  const options = body
    ? { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) }
    : { cache: 'no-store' };
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Server error ' + res.status);
  clockOffset = data.now - Date.now();
  return data.state;
}

// Read the latest state.
async function getState() {
  if (ONLINE) return callApi(null);
  const s = loadLocal();
  if (tick(s, Date.now())) saveLocal(s);
  return s;
}

// Ask for a change, e.g. act('startMotor') or act('addField', {name, minutes}).
async function act(name, args) {
  if (ONLINE) return callApi(Object.assign({ action: name }, args || {}));
  const s = loadLocal();
  runAction(s, name, args, Date.now());
  saveLocal(s);
  return s;
}

// Call cb with fresh state whenever it may have changed.
function watch(cb, onError) {
  if (ONLINE) {
    setInterval(function () { getState().then(cb, onError); }, 4000);
  } else {
    window.addEventListener('storage', function (e) {
      if (e.key === STORE_KEY) cb(loadLocal());
    });
  }
}
