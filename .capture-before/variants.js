'use strict';
// Throwaway.
const wrap = body => `addEventListener('DOMContentLoaded', () => { ${body} });`;

module.exports = {
  search: wrap("document.querySelectorAll('input[type=text]').forEach(el => { el.type = 'search'; });"),
  editable: wrap(`document.querySelectorAll('textarea, input[type=text]').forEach(old => {
    const el = document.createElement('div');
    for (const { name, value } of old.attributes) el.setAttribute(name, value);
    el.setAttribute('contenteditable', 'plaintext-only');
    el.style.minHeight = '24px';
    el.style.minWidth = '120px';
    Object.defineProperty(el, 'value', {
      get: () => el.textContent,
      set: text => { el.textContent = text; },
    });
    old.replaceWith(el);
  });`),
};
