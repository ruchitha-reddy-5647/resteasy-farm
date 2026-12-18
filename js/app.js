// RestEasy Farm - the farmer's page: shows the state and rings the alarms.

const $ = function (id) { return document.getElementById(id); };

// Alarm messages. {f} = field, {n} = next field, {m} = minutes left.
const TEXT = {
  'power-on': {
    en: 'Current has come. Start the motor for {f}.',
    hi: 'बिजली आ गई है। {f} के लिए मोटर चालू करें।',
    te: 'కరెంట్ వచ్చింది. {f} కోసం మోటార్ ఆన్ చేయండి.'
  },
  'power-off': {
    en: 'Current has gone. {f} has {m} minutes left. You can rest.',
    hi: 'बिजली चली गई। {f} के {m} मिनट बाकी हैं। आप आराम करें।',
    te: 'కరెంట్ పోయింది. {f} కి ఇంకా {m} నిమిషాలు మిగిలి ఉన్నాయి. మీరు విశ్రాంతి తీసుకోండి.'
  },
  // Used when exactly 1 minute is left (singular wording).
  'power-off-1': {
    en: 'Current has gone. {f} has 1 minute left. You can rest.',
    hi: 'बिजली चली गई। {f} का 1 मिनट बाकी है। आप आराम करें।',
    te: 'కరెంట్ పోయింది. {f} కి ఇంకా ఒక్క నిమిషం మిగిలి ఉంది. మీరు విశ్రాంతి తీసుకోండి.'
  },
  'field-done': {
    en: '{f} is done. Move the water to {n}.',
    hi: '{f} पूरा हो गया। पानी {n} में मोड़ें।',
    te: '{f} పూర్తయింది. నీళ్లను {n} కి మళ్ళించండి.'
  },
  'all-done': {
    en: 'All fields are done. Switch off the motor and rest.',
    hi: 'सभी खेत पूरे हो गए। मोटर बंद करें और आराम करें।',
    te: 'అన్ని పొలాలు పూర్తయ్యాయి. మోటార్ ఆపి విశ్రాంతి తీసుకోండి.'
  }
};
const VOICE_LANG = { hi: 'hi-IN', te: 'te-IN', en: 'en-IN' };

let state = emptyState();
let loaded = false;      // first load: don't replay old alarms
let lastLogId = 0;
let tickPending = false;
let soundOn = false;
let audioCtx = null;
let alarmLoop = null;
let wakeLock = null;
let lastListKey = '';

function esc(str) {
  return String(str).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function fmt(sec) {
  sec = Math.ceil(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return h ? h + ':' + mm : mm;
}

function mins(x) {
  return Math.round(x * 10) / 10;
}

function getLang() {
  return localStorage.getItem('resteasy-lang') || 'hi';
}

function message(entry, lang) {
  const key = entry.type === 'power-off' && entry.m === 1 ? 'power-off-1' : entry.type;
  return TEXT[key][lang]
    .replace('{f}', entry.f)
    .replace('{n}', entry.n || '')
    .replace('{m}', entry.m);
}

// ---------- changing the state ----------

async function update(action, args) {
  try {
    state = await act(action, args);
    setNetError(null);
  } catch (e) {
    setNetError(e);
  }
  checkLogs();
  render(true);
}

function setNetError(e) {
  if (e) $('netInfo').textContent = '⚠️ Cannot reach the server. Check the internet. (' + e.message + ')';
  else $('netInfo').textContent = ONLINE ? '' : '🧪 Test mode: saved only in this browser.';
}

function checkLogs() {
  if (!loaded) {
    loaded = true;
    lastLogId = state.logSeq || 0;
    return;
  }
  const fresh = state.log.filter(function (e) { return e.id > lastLogId && !e.quiet; });
  lastLogId = state.logSeq || 0;
  if (fresh.length) raiseAlarm(fresh[fresh.length - 1]);
}

// ---------- alarm: beeps + spoken message, repeated until the farmer taps OK ----------

function playBeeps() {
  if (!audioCtx) return;
  const t = audioCtx.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 880;
    o.connect(g);
    g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.3, t + i * 0.4);
    o.start(t + i * 0.4);
    o.stop(t + i * 0.4 + 0.25);
  }
}

function speak(text, lang) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = VOICE_LANG[lang];
  const voice = speechSynthesis.getVoices().find(function (v) {
    return v.lang.replace('_', '-').indexOf(lang) === 0;
  });
  if (voice) u.voice = voice;
  u.rate = 0.9;
  speechSynthesis.speak(u);
}

function raiseAlarm(entry) {
  const lang = getLang();
  const text = message(entry, lang);
  $('alarmText').innerHTML = esc(text) +
    (lang !== 'en' ? '<small>' + esc(message(entry, 'en')) + '</small>' : '');
  $('alarm').hidden = false;
  clearInterval(alarmLoop);
  let rings = 0;
  function ring() {
    if (soundOn) {
      playBeeps();
      setTimeout(function () { speak(text, lang); }, 1300);
    }
    if (++rings >= 10) clearInterval(alarmLoop);   // give up after about 3 minutes
  }
  ring();
  alarmLoop = setInterval(ring, 20000);
}

$('alarmOk').onclick = function () {
  $('alarm').hidden = true;
  clearInterval(alarmLoop);
  if ('speechSynthesis' in window) speechSynthesis.cancel();
};

async function keepScreenOn() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) { /* not supported: fine */ }
}
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'visible' && soundOn) keepScreenOn();
});

$('enableSound').onclick = function () {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  audioCtx.resume();
  soundOn = true;
  $('enableSound').hidden = true;
  playBeeps();
  speak({ hi: 'अलार्म चालू हैं।', te: 'అలారం ఆన్ అయింది.', en: 'Alarms are on.' }[getLang()], getLang());
  keepScreenOn();
};

// ---------- drawing the page ----------

function render(force) {
  const s = state;
  const now = serverNow();
  const pending = s.fields.some(function (f) { return !f.done; });

  // Status pills
  $('powerPill').textContent = 'Current: ' + (s.power ? 'ON ⚡' : 'OFF');
  $('powerPill').className = 'pill ' + (s.power ? 'on' : 'off');
  $('motorPill').textContent = 'Motor: ' + (s.motorRunning ? 'running' : 'stopped');
  $('motorPill').className = 'pill' + (s.motorRunning ? ' on' : '');

  if (s.detectorSeenAt) {
    const ago = Math.round((now - s.detectorSeenAt) / 1000);
    $('detectorInfo').textContent = ago > 90
      ? '⚠️ No news from the detector phone for ' + Math.round(ago / 60) + ' min. Check its charger and internet.'
      : '📱 Detector phone connected (checked ' + ago + ' s ago)';
  } else {
    $('detectorInfo').textContent = 'No detector phone yet. Use the testing tools in Settings, or open the detector page.';
  }

  // "Now watering" card
  let name = '—', timer = '--:--', bar = 0, hint = '';
  if (!s.fields.length) {
    name = 'Add your fields below';
  } else if (!pending) {
    name = 'All fields done 🎉';
    timer = '00:00';
    bar = 100;
    hint = 'Tap "Start a new night" in Settings when you water again.';
  } else if (s.waitingMove) {
    const next = s.fields[s.nextIdx];
    name = currentField(s).name + ' done ✔';
    timer = fmt(next.remainingSec);
    hint = 'Move the water to ' + next.name + ', then tap the button.';
    $('btnMoved').textContent = 'Water moved to ' + next.name;
  } else {
    const f = currentField(s);
    const rem = remainingSec(s, now);
    name = f.name;
    timer = fmt(rem);
    bar = (1 - rem / (f.minutes * 60)) * 100;
    if (!s.power) hint = 'Waiting for current. Sleep, we will wake you.';
    else if (!s.motorRunning) hint = 'Current is ON. Start the motor, then tap the button.';
    else hint = 'Watering. We will tell you when to switch fields.';
  }
  $('nowField').textContent = name;
  $('nowTimer').textContent = timer;
  $('nowBar').style.width = bar + '%';
  $('nowHint').textContent = hint;
  $('btnMotorOn').hidden = !(pending && s.power && !s.motorRunning);
  $('btnMotorOff').hidden = !s.motorRunning;
  $('btnMoved').hidden = !s.waitingMove;

  // Only rebuild the lists when something visible changed (keeps buttons clickable).
  const curRem = pending && !s.waitingMove ? Math.ceil(remainingSec(s, now) / 60) : 0;
  const key = JSON.stringify([s.fields, s.currentIdx, s.waitingMove, s.motorRunning, curRem, $('planHours').value]);
  if (!force && key === lastListKey) return;
  lastListKey = key;
  renderFields(now);
  renderPlan(now);
}

function renderFields(now) {
  const s = state;
  const editable = !s.motorRunning && !s.waitingMove;
  $('fieldList').innerHTML = s.fields.map(function (f, i) {
    const isCur = i === s.currentIdx && !f.done && !s.waitingMove;
    const left = isCur ? remainingSec(s, now) : f.remainingSec;
    let st;
    if (f.done) st = 'done ✔';
    else if (isCur) st = 'now · ' + Math.ceil(left / 60) + ' min left';
    else if (left < f.minutes * 60) st = Math.ceil(left / 60) + ' min left';
    else st = f.minutes + ' min';
    return '<li class="' + (f.done ? 'done' : isCur ? 'current' : '') + '">' +
      '<span class="name">' + esc(f.name) + '</span>' +
      '<span class="state">' + st + '</span>' +
      (editable ? '<button class="ghost" data-remove="' + f.id + '" aria-label="Remove">✕</button>' : '') +
      '</li>';
  }).join('');
  ['fieldName', 'fieldMin', 'btnAdd'].forEach(function (id) { $(id).disabled = !editable; });
  $('lockNote').textContent = editable ? '' : 'Stop the motor to change fields.';
}

function renderPlan(now) {
  const s = state;
  let left = (parseFloat($('planHours').value) || 0) * 60;
  const items = [];
  s.fields.forEach(function (f, i) {
    if (f.done) return;
    const need = (i === s.currentIdx && !s.waitingMove ? remainingSec(s, now) : f.remainingSec) / 60;
    if (left >= need) {
      left -= need;
      items.push('✅ ' + esc(f.name) + ': will finish (' + mins(need) + ' min)');
    } else if (left > 0) {
      items.push('🟡 ' + esc(f.name) + ': only ' + mins(left) + ' of ' + mins(need) + ' min');
      left = 0;
    } else {
      items.push('⏭ ' + esc(f.name) + ': next night');
    }
  });
  $('planList').innerHTML = items.length
    ? items.map(function (t) { return '<li>' + t + '</li>'; }).join('')
    : '<li class="small">Nothing left to water.</li>';
}

// ---------- buttons ----------

$('btnMotorOn').onclick = function () { update('startMotor'); };
$('btnMotorOff').onclick = function () { update('stopMotor'); };
$('btnMoved').onclick = function () { update('movedWater'); };
$('simOn').onclick = function () { update('testPower', { on: true }); };
$('simOff').onclick = function () { update('testPower', { on: false }); };

$('btnReset').onclick = function () {
  if (confirm('Fill all field times back up for a new night?')) update('resetNight');
};

$('addForm').onsubmit = function (e) {
  e.preventDefault();
  const name = $('fieldName').value.trim();
  const minutes = parseFloat($('fieldMin').value);
  if (!name || !(minutes > 0)) return;
  update('addField', { name: name, minutes: minutes });
  $('fieldName').value = '';
  $('fieldName').focus();
};

$('fieldList').onclick = function (e) {
  const id = e.target.getAttribute('data-remove');
  if (id) update('removeField', { id: id });
};

$('planHours').oninput = function () { render(true); };

$('lang').value = getLang();
$('lang').onchange = function () { localStorage.setItem('resteasy-lang', $('lang').value); };

// ---------- start ----------

function onFreshState(s) {
  state = s;
  setNetError(null);
  checkLogs();
  render(false);
}

watch(onFreshState, setNetError);

// Every second: redraw the timer, and tell the server when a field's time is up.
setInterval(function () {
  const s = state;
  if (s.motorRunning && !s.waitingMove && currentField(s) &&
      remainingSec(s, serverNow()) <= 0 && !tickPending) {
    tickPending = true;
    update('tick').finally(function () { tickPending = false; });
  }
  render(false);
}, 1000);

setNetError(null);
getState().then(function (s) { onFreshState(s); render(true); }, setNetError);
