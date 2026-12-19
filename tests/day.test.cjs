const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../main.js'), 'utf8');
const context = { module: {}, console, require: () => ({ Plugin: class {}, Modal: class {}, Notice: class {} }) };
vm.runInNewContext(source + '\nmodule.exports = { Store, newItem, dayCompletion, dayKcal, setAmount, totalLifted, computeTotalXP, computeCourseStats, courseXPTotal };', context);
const { Store, newItem, dayCompletion, dayKcal, setAmount, totalLifted, computeTotalXP, computeCourseStats, courseXPTotal } = context.module.exports;
const date = '2026-01-02';
async function fixture(files = new Map()) {
  const adapter = {
    exists: async path => files.has(path), mkdir: async () => {},
    read: async path => files.get(path), write: async (path, data) => files.set(path, data),
    list: async path => ({ files: [...files.keys()].filter(k => k.startsWith(path + '/')) })
  };
  const store = new Store({ vault: { adapter } });
  await store.init();
  return { store, files, day: await store.loadDay(date) };
}

test('new journals have one mood scale, no special habit classes or obsolete files', async () => {
  const { store, files, day } = await fixture();
  assert.deepEqual(Object.keys(day.state), ['mood']);
  assert.equal(newItem('habits').required, undefined);
  assert.equal(files.has('LifeTracker/workItems.json'), false);
  assert.equal(files.has('LifeTracker/roadmaps.json'), false);
  store.ref.habits[1].required = false;
  day.habitLogs[1].done = true;
  assert.equal(dayCompletion(store.ref, day).pct, 50);
  await store.saveDay(date);
  assert.equal(await computeTotalXP(store), 10);
});

test('body weight and training load persist independently of later reference edits', async () => {
  const { store, files, day } = await fixture();
  const activity = store.ref.activities[0];
  activity.kgPerRep = 12.5;
  day.bodyWeightKg = 78.4;
  setAmount(day.activityLogs[0], activity, 8);
  await store.saveDay(date);
  activity.kgPerRep = 20;
  await store.saveRef();
  const restored = await fixture(files);
  assert.equal(restored.day.bodyWeightKg, 78.4);
  assert.equal(totalLifted(restored.store.ref, restored.day), 100);
  assert.equal(dayKcal(restored.store.ref, restored.day).burned, 480);
  assert.equal(totalLifted(store.ref, { activityLogs: [{ activityId: activity.id, amount: 4 }] }), 0);
  setAmount(day.activityLogs[0], activity, -1);
  assert.equal(totalLifted(store.ref, day), 0);
});

test('old journals preserve state and earned XP without modifying archived data', async () => {
  const path = 'LifeTracker/workItems.json';
  const archive = JSON.stringify({ items: [{ kind: 'task', status: 'done', completedDate: date }] });
  const { store, files, day } = await fixture(new Map([[path, archive],
    ['LifeTracker/journal/' + date + '.json', JSON.stringify({ state: { focus: 7, mood: 6 } })]]));
  assert.equal(await computeTotalXP(store), 20);
  day.state.mood = 9;
  await store.saveDay(date);
  assert.equal(JSON.parse(files.get(store.dayPath(date))).state.focus, 7);
  assert.equal(files.get(path), archive);
});

test('course bonuses count on the completion date only and in total', () => {
  const courses = [{ pieces: [{ firstDoneAt: date }, { firstDoneAt: '2026-01-03' }] }];
  assert.equal(courseXPTotal(courses, date), 20);
  assert.equal(courseXPTotal(courses), 40);
  assert.equal(computeCourseStats(courses, date).intelligence, 2);
  assert.equal(computeCourseStats(courses).intelligence, 4);
});
