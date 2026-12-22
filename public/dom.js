// Small helpers to build and update the page.
export const $ = (id) => document.getElementById(id);
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

export const icon = (name) => svg('svg', { 'aria-hidden': 'true' }, svg('use', { href: `/icons.svg#${name}` }));

export function iconButton(name, label) {
  const node = el('button', 'button icon-only quiet');
  node.type = 'button';
  node.title = label;
  node.setAttribute('aria-label', label);
  node.append(icon(name));
  return node;
}

let toastTimer = null;

export function toast(message) {
  $('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 2500);
}

// Changes only what is different. Replacing the cards on every refresh would
// swallow a click at that moment and lose the keyboard focus.
export function patch(parent, next) {
  next.forEach((node, i) => {
    const old = parent.childNodes[i];
    if (!old) parent.append(node);
    else if (old.nodeName !== node.nodeName) old.replaceWith(node);
    else if (old.nodeType === Node.TEXT_NODE) {
      if (old.data !== node.data) old.data = node.data;
    } else {
      for (const { name } of [...old.attributes]) if (!node.hasAttribute(name)) old.removeAttribute(name);
      for (const { name, value } of node.attributes) {
        // The security policy of the page forbids style as a plain attribute.
        if (name === 'style') old.style.cssText = value;
        else if (old.getAttribute(name) !== value) old.setAttribute(name, value);
      }
      patch(old, [...node.childNodes]);
    }
  });
  while (parent.childNodes.length > next.length) parent.lastChild.remove();
}
