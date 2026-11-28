// Stands in for markdown-it's `entities` map (110 KB of the addon). markdown-it only asks
// whether `&name;` is a named entity and what it decodes to, and the browser knows the same
// HTML5 table, so a detached textarea answers both. The addon runs only on the web.
// CommonJS, because markdown-it `require`s the JSON map it replaces.
let decoder = null;
const cache = new Map();

function decode(name) {
  if (!/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(name)) return null;
  let value = cache.get(name);
  if (value !== undefined) return value;
  decoder ??= document.createElement("textarea");
  const source = `&${name};`;
  decoder.innerHTML = source;
  value = decoder.value === source ? null : decoder.value;
  cache.set(name, value);
  return value;
}

module.exports = new Proxy(
  {},
  {
    get: (_target, key) => (typeof key === "string" ? (decode(key) ?? undefined) : undefined),
    has: (_target, key) => typeof key === "string" && decode(key) !== null,
    getOwnPropertyDescriptor: (_target, key) => {
      const value = typeof key === "string" ? decode(key) : null;
      return value === null
        ? undefined
        : { value, writable: false, enumerable: true, configurable: true };
    },
  },
);
