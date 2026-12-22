'use strict';

/**
 * Small runtime for model-callable skills.
 *
 * A skill owns its tool declarations and handlers. The host supplies runtime
 * dependencies through context; skills must not import server.js.
 */
function createSkillRegistry() {
  const skills = new Map();
  const tools = new Map();

  function register(skill) {
    if (!skill || !/^[a-z][a-z0-9_-]{1,63}$/.test(skill.id || '')) {
      throw new TypeError('skill.id must be a stable lowercase identifier');
    }
    if (skills.has(skill.id)) throw new Error('duplicate skill: ' + skill.id);
    if (typeof skill.enabled !== 'function') throw new TypeError(skill.id + ': enabled(context) is required');
    if (!Array.isArray(skill.tools) || !skill.tools.length) throw new TypeError(skill.id + ': tools must be a non-empty array');

    const names = [];
    for (const declaration of skill.tools) {
      const name = declaration && declaration.name;
      if (!/^[a-z][a-z0-9_]{1,63}$/.test(name || '')) throw new TypeError(skill.id + ': invalid tool name');
      if (tools.has(name) || names.includes(name)) throw new Error('duplicate tool: ' + name);
      if (typeof skill.execute !== 'function') throw new TypeError(skill.id + ': execute(context, name, args) is required');
      names.push(name);
    }

    const entry = Object.freeze({
      id: skill.id,
      description: String(skill.description || ''),
      enabled: skill.enabled,
      tools: Object.freeze(skill.tools.slice()),
      execute: skill.execute
    });
    skills.set(entry.id, entry);
    for (const name of names) tools.set(name, entry);
    return entry;
  }

  function isEnabled(skill, context) {
    try { return skill.enabled(context) === true; }
    catch (error) {
      if (context && typeof context.onSkillError === 'function') context.onSkillError(skill.id, error);
      return false;
    }
  }

  function declarations(context) {
    const result = [];
    for (const skill of skills.values()) {
      if (isEnabled(skill, context)) result.push(...skill.tools);
    }
    return result;
  }

  function names(context) {
    return new Set(declarations(context).map(tool => tool.name));
  }

  async function dispatch(name, args, context) {
    const skill = tools.get(name);
    if (!skill || !isEnabled(skill, context)) {
      return { error: 'tool_unavailable', tool: name };
    }
    const declaration = skill.tools.find(tool => tool.name === name);
    const required = declaration.parameters && Array.isArray(declaration.parameters.required)
      ? declaration.parameters.required : [];
    for (const field of required) {
      if (!args || args[field] === undefined || args[field] === null || args[field] === '') {
        return { error: 'invalid_arguments', tool: name, missing: field };
      }
    }
    try {
      return await skill.execute(context, name, args || {});
    } catch (error) {
      if (context && typeof context.onSkillError === 'function') {
        context.onSkillError(skill.id, error);
      }
      return { error: 'skill_failed', tool: name };
    }
  }

  return Object.freeze({ register, declarations, names, dispatch });
}

module.exports = { createSkillRegistry };
