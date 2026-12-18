// RestEasy Farm - the detector page.
// Charging = current is ON. Not charging = current is OFF.

const $ = function (id) { return document.getElementById(id); };
let battery = null;

async function keepScreenOn() {
  try {
    if ('wakeLock' in navigator) await navigator.wakeLock.request('screen');
  } catch (e) { /* not supported: fine */ }
}

document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible' && battery) keepScreenOn();
});

function report() {
  const s = loadState();
  const now = Date.now();
  s.detectorSeenAt = now;            // "I am still alive"
  applyPower(s, battery.charging, now);
  saveState(s);
  show();
}

function show() {
  const on = battery.charging;
  $('detState').textContent = on ? '⚡ Current ON' : '⛔ Current OFF';
  $('detState').className = 'huge ' + (on ? 'on' : 'off');
  $('detInfo').textContent = 'Battery ' + Math.round(battery.level * 100) + '% · last report ' +
    new Date().toLocaleTimeString();
}

$('detStart').onclick = async function () {
  if (!navigator.getBattery) {
    $('detState').textContent = 'This browser cannot read charging. Please use Chrome or Edge.';
    return;
  }
  battery = await navigator.getBattery();
  battery.addEventListener('chargingchange', report);
  report();
  setInterval(report, 15000);        // check in every 15 seconds
  keepScreenOn();
  $('detStart').hidden = true;
};
