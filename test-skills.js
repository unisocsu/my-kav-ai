'use strict';
const assert = require('node:assert/strict');
const { createSkillRegistry } = require('./skills/registry');

(async () => {
  const registry = createSkillRegistry();
  let called = 0;
  registry.register({
    id: 'mail_skill',
    description: 'Test mail capability',
    enabled: context => context.mailEnabled === true,
    tools: [
      { name: 'mail_read', parameters: { required: ['message_id'] } }
    ],
    execute: async (_context, name, args) => {
      called++;
      return { name, id: args.message_id };
    }
  });

  assert.deepEqual(registry.names({ mailEnabled: false }), new Set());
  assert.deepEqual([...registry.names({ mailEnabled: true })], ['mail_read']);
  assert.deepEqual(await registry.dispatch('mail_read', {}, { mailEnabled: true }),
    { error: 'invalid_arguments', tool: 'mail_read', missing: 'message_id' });
  assert.deepEqual(await registry.dispatch('mail_read', { message_id: 'm1' }, { mailEnabled: true }),
    { name: 'mail_read', id: 'm1' });
  assert.deepEqual(await registry.dispatch('mail_read', { message_id: 'm1' }, { mailEnabled: false }),
    { error: 'tool_unavailable', tool: 'mail_read' });
  assert.equal(called, 1);

  assert.throws(() => registry.register({
    id: 'other_skill', enabled: () => true,
    tools: [{ name: 'mail_read' }], execute: () => null
  }), /duplicate tool/);
  assert.throws(() => registry.register({
    id: 'bad_skill', enabled: () => true,
    tools: [{ name: 'bad_tool' }], execute: () => { throw new Error('failure'); }
  }), /./);

  const failing = createSkillRegistry();
  failing.register({
    id: 'broken_skill', enabled: () => true,
    tools: [{ name: 'broken_tool' }],
    execute: () => { throw new Error('private diagnostic'); }
  });
  const errors = [];
  assert.deepEqual(await failing.dispatch('broken_tool', {}, {
    onSkillError: (skill, error) => errors.push([skill, error.message])
  }), { error: 'skill_failed', tool: 'broken_tool' });
  assert.deepEqual(errors, [['broken_skill', 'private diagnostic']]);
  console.log('Skill registry tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
