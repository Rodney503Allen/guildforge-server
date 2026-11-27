(() => {
  'use strict';
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const overlay = el('div', 'gf-interaction-overlay'); overlay.hidden = true;
  const panel = el('section', 'gf-interaction-panel');
  panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-labelledby', 'gf-interaction-title');
  overlay.append(panel); document.body.append(overlay);
  let revision = 0, busy = false, previousFocus = null;
  function close() { if (busy || overlay.hidden) return; overlay.hidden = true; revision++; previousFocus?.focus?.(); previousFocus = null; }
  function show(data = {}) {
    if (overlay.hidden) previousFocus = document.activeElement;
    const version = ++revision; busy = false; panel.replaceChildren(); overlay.hidden = false;
    panel.append(el('div', 'gf-interaction-kicker', 'GUILDFORGE • WORLD INTERACTION'));
    const title = el('h2', 'gf-interaction-title', data.title || 'Discovery'); title.id = 'gf-interaction-title'; panel.append(title);
    if (typeof data.imageUrl === 'string' && /^\/images\/[a-zA-Z0-9_./-]+\.(webp|png|jpg|jpeg)$/.test(data.imageUrl)) {
      const img = el('img', 'gf-interaction-image'); img.src = data.imageUrl; img.alt = data.title || 'Discovery'; img.addEventListener('error', () => img.remove()); panel.append(img);
    }
    panel.append(el('p', 'gf-interaction-body', data.text || ''));
    const f = data.feedback;
    if (f) {
      const status = f.solved ? 'Puzzle completed' : f.failed ? 'Sequence disrupted' : f.locked ? 'Mechanism locked' : f.missingItem ? 'Required item missing' : f.clue ? 'Clue discovered' : 'Mechanism responds';
      const note = el('div', 'gf-interaction-feedback', status); note.setAttribute('role', 'status'); panel.append(note);
      if (Number.isFinite(f.progress) && Number.isFinite(f.total) && f.total > 0) panel.append(el('div', 'gf-interaction-progress', `${f.progress} / ${f.total} mechanisms activated`));
    }
    const actions = el('div', 'gf-interaction-actions');
    for (const action of data.actions || []) {
      if (typeof action.run !== 'function') continue;
      const button = el('button', 'gf-interaction-choice', action.label || 'Interact'); button.type = 'button';
      button.addEventListener('click', async () => {
        if (busy || version !== revision) return;
        busy = true; panel.querySelectorAll('button').forEach(b => b.disabled = true);
        try { await action.run(); } catch (err) { console.error(err); if (version === revision) panel.append(el('p', 'gf-interaction-error', 'Interaction failed. Please try again.')); }
        finally { if (version === revision) { busy = false; panel.querySelectorAll('button').forEach(b => b.disabled = false); } }
      }); actions.append(button);
    }
    panel.append(actions);
    const leave = el('button', 'gf-interaction-leave', 'Leave'); leave.type = 'button'; leave.addEventListener('click', close); panel.append(leave);
    panel.scrollTop = 0; (actions.querySelector('button') || leave).focus();
  }
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  overlay.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === 'Tab') { const buttons = [...panel.querySelectorAll('button:not(:disabled)')]; if (!buttons.length) { e.preventDefault(); return; } const first = buttons[0], last = buttons[buttons.length-1]; if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } }
  });
  window.GuildforgeInteractions = { show, close };
})();
