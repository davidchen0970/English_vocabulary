import { COPY } from './copy.js';
import { requireElement } from './dom.js';

export function createSidebar(scope = document) {
  const sidebar = requireElement(scope, 'sidebar');
  const toggle = requireElement(scope, 'sidebar-toggle');
  const backdrop = requireElement(scope, 'sidebar-backdrop');

  let open = false;

  function setOpen(next) {
    open = next;
    sidebar.dataset.open = String(open);
    sidebar.inert = !open;
    sidebar.setAttribute('aria-hidden', String(!open));
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? COPY.sidebar.close : COPY.sidebar.open);
  }

  function show() {
    setOpen(true);
    sidebar.focus();
  }

  function close() {
    setOpen(false);
    toggle.focus();
  }

  toggle.addEventListener('click', () => {
    if (open) close();
    else show();
  });
  backdrop.addEventListener('click', close);
  scope.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !open) return;
    if (scope.querySelector?.('dialog[open]')) return;
    event.preventDefault();
    close();
  });

  setOpen(false);

  return {
    open: show,
    close,
    get isOpen() {
      return open;
    },
  };
}
