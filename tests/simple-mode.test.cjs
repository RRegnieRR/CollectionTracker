const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
function loadSimple(seed = {}) {
  const storage = new Map(Object.entries(seed));
  const nodes = new Map();
  function node(id) {
    if (!nodes.has(id)) nodes.set(id, {
      hidden: true, attributes: {}, listeners: {},
      classList: { toggle() {} },
      elements: Object.fromEntries(['goal', 'collection'].map((name) => [name, { value: '', valueAsNumber: NaN }])),
      reset() { Object.values(this.elements).forEach((field) => { field.value = ''; field.valueAsNumber = NaN; }); },
      setAttribute(key, value) { this.attributes[key] = value; },
      addEventListener(name, handler) { this.listeners[name] = handler; }
    });
    return nodes.get(id);
  }
  const context = vm.createContext({
    document: { getElementById: node },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    setInterval() {}
  });
  vm.runInContext("const $ = (id) => document.getElementById(id);\n" +
    source.slice(source.indexOf('function amount('), source.indexOf('function readData(')) +
    "const money = (value) => '$' + amount(value).toFixed(2);\n" +
    "const dateKey = (date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;\nconst monthKey = (date) => `${date.getFullYear()}-${date.getMonth()}`;\n" +
    source.slice(source.indexOf('function observedFixed('), source.indexOf('const maxTierForSixOrFewerHours')) +
    source.slice(source.indexOf('function automaticWorkdays('), source.indexOf('function updateWorkdaysSummary(')) +
    source.slice(source.indexOf('function workdayCounts('), source.indexOf('function recommendHours(')) +
    source.slice(source.indexOf('const SIMPLE_KEY =')), context);
  function toggle() { node('simpleToggle').listeners.click(); }
  function submit(id, values) {
    Object.entries(values).forEach(([key, value]) => {
      node(id).elements[key].valueAsNumber = Number(value);
      node(id).elements[key].value = String(value);
    });
    if (id === 'simpleCollectionForm') node(id).elements.collection.value = String(values.collection);
    node(id).listeners.submit({ preventDefault() {} });
  }
  return { context, storage, node, toggle, submit, record: () => JSON.parse(vm.runInContext('JSON.stringify(simpleRecord)', context)),
    key: () => vm.runInContext('SIMPLE_KEY + "-" + simpleMonth', context) };
}

test('toggle selects the simple view and remembers the choice', () => {
  const app = loadSimple();
  assert.equal(app.node('simpleTracker').hidden, true);
  app.toggle();
  assert.equal(app.node('simpleTracker').hidden, false);
  assert.equal(app.node('detailedTracker').hidden, true);
  assert.equal(app.node('simpleToggle').attributes['aria-pressed'], 'true');
  const reloaded = loadSimple(Object.fromEntries(app.storage));
  assert.equal(reloaded.node('simpleTracker').hidden, false);
  app.toggle();
  assert.equal(app.node('detailedTracker').hidden, false);
});

test('calendar days are automatic and replace previous manual day counts without losing totals', () => {
  const app = loadSimple();
  app.toggle();
  app.submit('simpleGoalForm', { goal: 10000 });
  const now = new Date();
  const daysLeft = app.context.workdayCounts(now, now).remainingDays;
  assert.equal(app.node('simpleDaily').textContent, '$' + (Math.ceil(10000 / daysLeft * 100) / 100).toFixed(2) + ' / day');
  assert.equal(app.record().goal, 10000);
  for (const [year, month, expected] of [[2026, 11, 31], [2027, 1, 28], [2028, 1, 29], [2027, 3, 30]]) {
    const record = app.context.normaliseSimpleRecord({ goal: 1000, days: 20, collected: 250 }, new Date(year, month, 1));
    assert.equal(record.days, expected);
    assert.equal(record.collected, 250);
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(!html.slice(html.indexOf('id="simpleTracker"'), html.indexOf('id="detailedTracker"')).includes('name="days"'));
});

test('daily target uses remaining automatic workdays, excluding holidays and weekends', () => {
  const { context, node } = loadSimple();
  const now = new Date(2026, 11, 2);
  vm.runInContext('simpleMonth = "2026-12"; simpleRecord = { goal: 9424, days: 31, collected: 0, entries: {} };', context);
  context.renderSimpleTotals(now);
  assert.equal(node('simpleDaily').textContent, '$471.20 / day');
  assert.equal(node('simpleWorkdaysLabel').textContent, '20 workdays left this month');
  vm.runInContext('simpleRecord.collected = 200', context);
  context.renderSimpleTotals(now);
  assert.equal(node('simpleDaily').textContent, '$461.20 / day');
});

test('collection additions preserve cents and daily records across reloads and mode switches', () => {
  const detailedKey = 'collection-tracker-web-v1';
  const app = loadSimple({ [detailedKey]: '{"today":811}' });
  app.toggle();
  app.submit('simpleGoalForm', { goal: 1000 });
  app.submit('simpleCollectionForm', { collection: 100.10 });
  app.submit('simpleCollectionForm', { collection: 20.20 });
  assert.equal(app.record().collected, 120.30);
  assert.equal(Object.values(app.record().entries)[0], 120.30);
  assert.equal(app.node('simpleRemaining').textContent, '$879.70');
  assert.equal(app.node('simplePercent').textContent, '12%');
  assert.equal(app.node('simpleMonthMeter').value, 12.03);
  assert.match(app.node('simpleTodayGuide').textContent, /Daily target reached/);
  assert.equal(app.storage.get(detailedKey), '{"today":811}');
  app.toggle(); app.toggle();
  const reloaded = loadSimple(Object.fromEntries(app.storage));
  assert.equal(reloaded.record().collected, 120.30);
  reloaded.submit('simpleCollectionForm', { collection: 1000 });
  assert.equal(reloaded.node('simpleRemaining').textContent, '$0.00');
  assert.equal(reloaded.node('simpleMonthMeter').value, 100);
  assert.match(reloaded.node('simpleTodayGuide').textContent, /Monthly goal reached/);
});

test('each month starts fresh while prior monthly records remain stored', () => {
  const app = loadSimple();
  app.toggle();
  app.submit('simpleGoalForm', { goal: 1000 });
  app.submit('simpleCollectionForm', { collection: 200 });
  const priorKey = app.key();
  app.context.refreshSimpleMonth(new Date(2099, 1, 1));
  assert.equal(app.record().collected, 0);
  assert.equal(app.record().days, 28);
  assert.equal(JSON.parse(app.storage.get(priorKey)).collected, 200);
});

test('simple collection input applies signed corrections without allowing negative totals', () => {
  const app = loadSimple();
  app.toggle();
  app.submit('simpleGoalForm', { goal: 1000 });
  app.submit('simpleCollectionForm', { collection: '100' });
  app.submit('simpleCollectionForm', { collection: '-35.25' });
  assert.equal(app.record().collected, 64.75);
  assert.equal(Object.values(app.record().entries)[0], 64.75);
  assert.equal(app.node('simpleCollectionForm').elements.collection.value, '');
  app.submit('simpleCollectionForm', { collection: '-100' });
  assert.equal(app.record().collected, 64.75);
  assert.match(app.node('simpleStatus').textContent, /cannot reduce/);
});

test('failed storage and stale tabs do not discard typed collections or overwrite saved totals', () => {
  const app = loadSimple();
  app.toggle();
  app.context.localStorage.setItem = () => { throw new Error('Full'); };
  app.submit('simpleCollectionForm', { collection: 25 });
  assert.equal(app.record().collected, 0);
  assert.equal(app.node('simpleCollectionForm').elements.collection.valueAsNumber, 25);
  assert.match(app.node('simpleStatus').textContent, /Could not save/);
  const newer = '{"collected":500}';
  app.storage.set(app.key(), newer);
  app.submit('simpleCollectionForm', { collection: 25 });
  assert.equal(app.storage.get(app.key()), newer);
  assert.match(app.node('simpleStatus').textContent, /another tab/);
});
