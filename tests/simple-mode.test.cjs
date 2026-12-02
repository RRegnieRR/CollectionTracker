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
      elements: Object.fromEntries(['goal', 'days', 'collection'].map((name) => [name, { value: '', valueAsNumber: NaN }])),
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
    "const money = (value) => '$' + amount(value).toFixed(2);\n" + source.slice(source.indexOf('const SIMPLE_KEY =')), context);
  function toggle() { node('simpleToggle').listeners.click(); }
  function submit(id, values) {
    Object.entries(values).forEach(([key, value]) => { node(id).elements[key].valueAsNumber = value; });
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

test('goal divided by days sets the daily target without commission or currency conversion', () => {
  const app = loadSimple();
  app.toggle();
  app.submit('simpleGoalForm', { goal: 10000, days: 20 });
  assert.equal(app.node('simpleDaily').textContent, '$500.00 / day');
  assert.equal(app.record().goal, 10000);
  app.submit('simpleGoalForm', { goal: 10000, days: 0 });
  assert.equal(app.record().days, 20);
});

test('collection additions preserve cents and daily records across reloads and mode switches', () => {
  const detailedKey = 'collection-tracker-web-v1';
  const app = loadSimple({ [detailedKey]: '{"today":811}' });
  app.toggle();
  app.submit('simpleGoalForm', { goal: 1000, days: 20 });
  app.submit('simpleCollectionForm', { collection: 100.10 });
  app.submit('simpleCollectionForm', { collection: 20.20 });
  assert.equal(app.record().collected, 120.30);
  assert.equal(Object.values(app.record().entries)[0], 120.30);
  assert.match(app.node('simpleProgress').textContent, /\$879.70 left/);
  assert.equal(app.storage.get(detailedKey), '{"today":811}');
  app.toggle(); app.toggle();
  const reloaded = loadSimple(Object.fromEntries(app.storage));
  assert.equal(reloaded.record().collected, 120.30);
  reloaded.submit('simpleCollectionForm', { collection: 1000 });
  assert.match(reloaded.node('simpleProgress').textContent, /\$0.00 left/);
});

test('each month starts fresh while prior monthly records remain stored', () => {
  const app = loadSimple();
  app.toggle();
  app.submit('simpleGoalForm', { goal: 1000, days: 20 });
  app.submit('simpleCollectionForm', { collection: 200 });
  const priorKey = app.key();
  app.context.refreshSimpleMonth(new Date(2099, 1, 1));
  assert.equal(app.record().collected, 0);
  assert.equal(app.record().days, 28);
  assert.equal(JSON.parse(app.storage.get(priorKey)).collected, 200);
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
