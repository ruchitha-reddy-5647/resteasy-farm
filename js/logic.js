// RestEasy Farm - the core rules.
// Plain functions that change one "state" object. No screen code here,
// so the same rules can later run inside AWS Lambda unchanged.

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

function currentField(s) {
  return s.fields[s.currentIdx] || null;
}

// Seconds left for the field being watered right now.
function remainingSec(s, now) {
  const f = currentField(s);
  if (!f) return 0;
  let r = f.remainingSec;
  if (s.motorRunning && !s.waitingMove && s.runStartedAt != null) {
    r -= (now - s.runStartedAt) / 1000;
  }
  return Math.max(0, r);
}

// The field the farmer should water next (the next one if waiting to move water).
function targetField(s) {
  if (s.waitingMove) return s.fields[s.nextIdx] || null;
  const f = currentField(s);
  return f && !f.done ? f : null;
}

function addLog(s, type, data, now) {
  s.logSeq = (s.logSeq || 0) + 1;
  s.log.push(Object.assign({ id: s.logSeq, type: type, at: now }, data));
  if (s.log.length > 30) s.log.splice(0, s.log.length - 30);
}

// Save the watering done so far into the field, so a power cut never loses it.
function saveProgress(s, now) {
  const f = currentField(s);
  if (f && s.motorRunning && !s.waitingMove && s.runStartedAt != null) {
    f.remainingSec = remainingSec(s, now);
    s.runStartedAt = now;
  }
}

// When not watering, point at the first field that is not finished.
function normalize(s) {
  if (s.motorRunning || s.waitingMove) return;
  const i = s.fields.findIndex(function (f) { return !f.done; });
  s.currentIdx = i === -1 ? 0 : i;
}

// The detector (or the test buttons) says the current came or went.
function applyPower(s, on, now) {
  if (s.power === on) return false;
  if (!on) {
    saveProgress(s, now);
    s.motorRunning = false;
    s.runStartedAt = null;
  }
  s.power = on;
  s.powerChangedAt = now;
  const t = targetField(s);
  const minsLeft = t ? Math.ceil((t === currentField(s) ? remainingSec(s, now) : t.remainingSec) / 60) : 0;
  // If every field is finished, note it quietly: no need to wake the farmer.
  addLog(s, on ? 'power-on' : 'power-off', { f: t ? t.name : '', m: minsLeft, quiet: !t }, now);
  return true;
}

function startMotor(s, now) {
  if (!s.power || s.motorRunning || !targetField(s)) return false;
  s.motorRunning = true;
  s.runStartedAt = s.waitingMove ? null : now;
  return true;
}

function stopMotor(s, now) {
  if (!s.motorRunning) return false;
  saveProgress(s, now);
  s.motorRunning = false;
  s.runStartedAt = null;
  return true;
}

// Called every second: has the current field finished?
function tick(s, now) {
  if (!s.motorRunning || s.waitingMove) return false;
  const f = currentField(s);
  if (!f || remainingSec(s, now) > 0) return false;
  f.remainingSec = 0;
  f.done = true;
  s.runStartedAt = null;
  const next = s.fields.findIndex(function (x, i) { return i > s.currentIdx && !x.done; });
  if (next === -1) {
    s.motorRunning = false;
    addLog(s, 'all-done', { f: f.name }, now);
  } else {
    s.waitingMove = true;
    s.nextIdx = next;
    addLog(s, 'field-done', { f: f.name, n: s.fields[next].name }, now);
  }
  return true;
}

// The farmer has turned the water into the next field.
function movedWater(s, now) {
  if (!s.waitingMove) return false;
  s.currentIdx = s.nextIdx;
  s.waitingMove = false;
  s.runStartedAt = s.motorRunning ? now : null;
  return true;
}

function addField(s, name, minutes) {
  s.fields.push({
    id: Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    name: name,
    minutes: minutes,
    remainingSec: minutes * 60,
    done: false
  });
  normalize(s);
}

function removeField(s, id) {
  if (s.motorRunning || s.waitingMove) return;
  s.fields = s.fields.filter(function (f) { return f.id !== id; });
  normalize(s);
}

// Fill every field's time back up for a new night.
function resetNight(s) {
  s.fields.forEach(function (f) { f.remainingSec = f.minutes * 60; f.done = false; });
  s.currentIdx = 0;
  s.waitingMove = false;
  s.motorRunning = false;
  s.runStartedAt = null;
}

// Every change the pages can ask for. Used by the browser in test mode
// and by AWS Lambda when online, so both follow exactly the same rules.
const ACTIONS = {
  power: function (s, now, a) { s.detectorSeenAt = now; applyPower(s, !!a.on, now); },
  testPower: function (s, now, a) { applyPower(s, !!a.on, now); },
  startMotor: function (s, now) { startMotor(s, now); },
  stopMotor: function (s, now) { stopMotor(s, now); },
  movedWater: function (s, now) { movedWater(s, now); },
  tick: function () { /* runAction already ticks */ },
  resetNight: function (s) { resetNight(s); },
  addField: function (s, now, a) {
    const name = String(a.name || '').trim().slice(0, 30);
    const minutes = Number(a.minutes);
    if (name && minutes > 0 && minutes <= 1440 && s.fields.length < 30) addField(s, name, minutes);
  },
  removeField: function (s, now, a) { removeField(s, String(a.id)); }
};

// Bring the timers up to date, then apply one action. Returns false if unknown.
function runAction(s, name, args, now) {
  const fn = ACTIONS[name];
  if (!fn) return false;
  tick(s, now);
  fn(s, now, args || {});
  return true;
}
