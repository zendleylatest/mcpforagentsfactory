// All server text is rendered with textContent, never as HTML.
export const $ = (selector) => document.querySelector(selector);

export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter(Boolean));
  return node;
}

export const badge = (status) => el('span', { className: `badge ${status}`, textContent: status });
