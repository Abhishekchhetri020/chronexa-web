import parser from "postcss-selector-parser";

/**
 * Browsers file each rule under the class, id or tag its selector ends in, and
 * test an element only against the rules filed under its own names. A selector
 * that ends in a list, "x :is(.a, .b)", is filed under nothing, so it is tested
 * on every element of the page. Writing it as "x :is(.a), x :is(.b)" means
 * exactly the same and can be filed.
 */
const MOST = 24; // selectors one rule may become

// [ids, classes, tags], counted for the simple parts these lists are made of.
function weight(selector) {
  const w = [0, 0, 0];
  let plain = true;
  selector.walk((n) => {
    if (n.type === "id") w[0]++;
    else if (n.type === "class" || n.type === "attribute") w[1]++;
    else if (n.type === "tag") w[2]++;
    else if (n.type === "pseudo") { if (n.nodes?.length || n.value.startsWith("::")) plain = false; else w[1]++; }
  });
  return plain ? w.join() : null;
}

function split(selector) {
  const last = [];
  for (let i = selector.nodes.length - 1; i >= 0 && selector.nodes[i].type !== "combinator"; i--) last.unshift(i);
  // Already filed under a name of its own.
  if (last.some((i) => ["class", "id", "tag"].includes(selector.nodes[i].type))) return null;
  const at = last.find((i) => [":is", ":where"].includes(selector.nodes[i].value) && selector.nodes[i].nodes.length > 1);
  if (at === undefined) return null;
  const list = selector.nodes[at];
  // ":is()" counts as its heaviest part, so parts may only be separated when equal.
  if (list.value === ":is") {
    const weights = list.nodes.map(weight);
    if (weights.some((w) => w === null || w !== weights[0])) return null;
  }
  return list.nodes.map((_, keep) => {
    const copy = selector.clone();
    const c = copy.nodes[at];
    c.nodes.filter((_, i) => i !== keep).forEach((n) => n.remove());
    return copy;
  });
}

export function indexable(text) {
  if (!/:(is|where)\(/.test(text)) return text;
  return parser((root) => {
    const out = root.nodes.flatMap((s) => split(s) || [s]);
    if (out.length === root.nodes.length || out.length > MOST) return;
    root.removeAll();
    out.forEach((s) => root.append(s));
  }).processSync(text);
}

export default {
  postcssPlugin: "chrx-indexable-selectors",
  OnceExit(root) {
    root.walkRules((rule) => {
      if (rule.parent?.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
      const next = indexable(rule.selector);
      if (next !== rule.selector) rule.selector = next;
    });
  },
};
