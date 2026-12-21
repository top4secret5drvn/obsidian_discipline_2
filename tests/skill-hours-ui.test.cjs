const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
class Element {
  constructor(tag = 'div', options = {}) { this.tag = tag; this.text = options.text || ''; this.children = []; this.listeners = {}; this.value = ''; }
  createEl(tag, options) { const child = new Element(tag, options); this.children.push(child); return child; }
  createDiv(options) { return this.createEl('div', options); }
  addEventListener(event, fn) { this.listeners[event] = fn; }
  empty() { this.children = []; }
  addClass() {}
  setText(text) { this.text = text; }
  find(text) { return this.all().find(e => e.text === text); }
  all() { return [this, ...this.children.flatMap(c => c.all())]; }
}
function fixture() {
  const dialogs = [];
  class Modal {
    constructor(app) { this.app = app; this.contentEl = new Element(); }
    open() { dialogs.push(this); return this.onOpen(); }
    close() { dialogs.pop(); }
  }
  const notices = [], context = { module: { exports: {} }, console, require: () => ({ Plugin: class {}, Modal, Notice: class { constructor(text) { notices.push(text); } } }) };
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../main.js'), 'utf8') + '\nmodule.exports = { renderSkillHoursForm, skillHoursFor, SkillsModal, renderSkills };', context);
  let writes = 0, refreshed = 0;
  const skill = { id: 'sk', name: 'Programming', habitRefs: [{ habitId: 'h1', hoursPerCompletion: 1 }, { habitId: 'h2', weight: 0.5 }] };
  const store = { ref: { skills: [skill], goals: [], habits: [{ id: 'h1', name: 'Practice' }, { id: 'h2', name: 'Read' }] }, listDays: async () => [], saveRef: async () => writes++ };
  const el = new Element(); context.module.exports.renderSkillHoursForm(el, store, skill, async () => refreshed++);
  return { dialogs, el, store, skill, notices, helpers: context.module.exports, counts: () => ({ writes, refreshed }), inputs: el.all().filter(e => e.tag === 'input'), save: el.all().find(e => e.tag === 'button') };
}
test('inline hours are independently editable, saved and immediately used by totals', async () => {
  const f = fixture(); f.inputs[0].value = '0.5'; f.inputs[0].listeners.input();
  f.inputs[1].value = '2.25'; f.inputs[1].listeners.input();
  assert.equal(f.skill.habitRefs[0].hoursPerCompletion, 1, 'draft must not change live settings');
  await f.save.onclick();
  assert.deepEqual(f.counts(), { writes: 1, refreshed: 1 });
  assert.equal(f.skill.habitRefs[0].hoursPerCompletion, 0.5); assert.equal(f.skill.habitRefs[1].hoursPerCompletion, 2.25);
  const days = [{ habitLogs: [{ habitId: 'h1', done: true }, { habitId: 'h2', done: true }] }];
  assert.equal(f.helpers.skillHoursFor(f.store.ref, days).sk, 2.75);
});
test('negative values cannot be saved; failed persistence restores original settings', async () => {
  const f = fixture(); f.inputs[0].value = '-1'; f.inputs[0].listeners.input(); await f.save.onclick();
  assert.equal(f.counts().writes, 0); assert.equal(f.skill.habitRefs[0].hoursPerCompletion, 1);
  f.inputs[0].value = '3'; f.inputs[0].listeners.input(); f.store.saveRef = async () => { throw new Error('disk full'); };
  await f.save.onclick(); assert.equal(f.skill.habitRefs[0].hoursPerCompletion, 1);
  assert.ok(f.notices.some(text => text.includes('disk full'))); assert.equal(f.save.disabled, false);
});
test('empty field restores legacy hours and concurrent changes are protected', async () => {
  const f = fixture(); f.inputs[0].value = ''; f.inputs[0].listeners.input(); await f.save.onclick();
  assert.equal(f.skill.habitRefs[0].hoursPerCompletion, undefined);
  assert.equal(f.helpers.skillHoursFor(f.store.ref, [{ habitLogs: [{ habitId: 'h1', hours: 2 }, { habitId: 'h2', hours: 4 }] }]).sk, 4);
  await f.save.onclick(); assert.equal(f.counts().writes, 1);
  assert.ok(f.notices.some(text => text.includes('Навык изменён')));
});

test('create from empty list, link habit, cancel then confirm deletion', async () => {
  const { store, dialogs, helpers } = fixture();
  store.ref.skills = [];
  let disk;
  store.saveRef = async () => { disk = JSON.parse(JSON.stringify(store.ref)); };
  const modal = new helpers.SkillsModal({}, store);
  await modal.open();
  const list = modal.contentEl;
  list.find('+ Добавить навык').onclick();
  const form = dialogs.at(-1).contentEl;
  const name = form.all().find(e => e.tag === 'input');
  name.value = '  Гитара  ';
  name.listeners.input();
  form.find('+ связь с привычкой').onclick();
  const save = form.find('Сохранить ✓');
  await Promise.all([save.onclick(), save.onclick()]);
  assert.equal(disk.skills.length, 1);
  assert.equal(disk.skills[0].name, 'Гитара');
  assert.equal(disk.skills[0].habitRefs[0].habitId, 'h1');
  store.ref = disk;
  await modal.onOpen();
  assert.ok(list.find('Гитара'));
  list.find('Удалить навык').onclick();
  dialogs.at(-1).contentEl.find('Отмена').onclick();
  assert.equal(store.ref.skills.length, 1);
  list.find('Удалить навык').onclick();
  await dialogs.at(-1).contentEl.find('Удалить').onclick();
  assert.deepEqual(disk.skills, []);
  assert.equal(disk.habits.length, 2);
  assert.ok(list.find('Навыков пока нет.'));
});

test('failed writes restore skills and allow retry', async () => {
  const { store, skill, dialogs, helpers, notices } = fixture();
  store.saveRef = async () => { throw new Error('disk full'); };
  const modal = new helpers.SkillsModal({}, store);
  await modal.open();
  modal.contentEl.find('Удалить навык').onclick();
  const confirm = dialogs.at(-1).contentEl.find('Удалить');
  await confirm.onclick();
  assert.equal(confirm.disabled, false);
  assert.equal(store.ref.skills[0], skill);
  dialogs.at(-1).contentEl.find('Отмена').onclick();
  modal.contentEl.find('+ Добавить навык').onclick();
  const editor = dialogs.at(-1);
  editor.item.name = 'Test';
  const save = editor.contentEl.find('Сохранить ✓');
  await save.onclick();
  assert.equal(store.ref.skills.length, 1);
  assert.equal(save.disabled, false);
  assert.equal(notices.filter(n => n.includes('disk full')).length, 2);
});

test('dashboard includes sixth skill and protects active goals', async () => {
  const { store, skill, dialogs, helpers, el } = fixture();
  store.ref.goals.push({ name: 'Study', targetType: 'skill', targetId: skill.id, status: 'active' });
  for (let i = 1; i <= 5; i++) store.ref.skills.push({ id: String(i), name: 'Skill ' + i });
  await helpers.renderSkills(el, { store }, false);
  assert.ok(el.find('Skill 5'));
  el.find('Удалить навык').onclick();
  const dialog = dialogs.at(-1).contentEl;
  assert.ok(dialog.all().some(e => e.text.includes('Study')));
  assert.equal(dialog.find('Удалить'), undefined);
});

test('journal read errors do not prevent skill management', async () => {
  const { store, helpers, el } = fixture();
  store.listDays = async () => { throw new Error('journal offline'); };
  await helpers.renderSkills(el, { store });
  assert.ok(el.find('Часы недоступны'));
  assert.ok(el.find('+ Добавить навык'));
  assert.ok(el.find('Удалить навык'));
});
