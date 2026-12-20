// Tiny dependency-free XML parser, enough for Roblox .rbxlx/.rbxmx files. Keeps source
// offsets so unknown elements can be preserved byte-for-byte on re-export.

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
  start: number;
  end: number;
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITY[e] ?? m;
  });
}

export function escapeXml(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '&') out += '&amp;';
    else if (ch === '<') out += '&lt;';
    else if (ch === '>') out += '&gt;';
    else if (ch === '"') out += '&quot;';
    else if (c < 32 && c !== 9 && c !== 10) out += `&#${c};`;
    else out += ch;
  }
  return out;
}

export function parseXml(src: string): XmlNode {
  let i = 0;
  const n = src.length;
  const root: XmlNode = { tag: '#root', attrs: {}, children: [], text: '', start: 0, end: n };
  const stack: XmlNode[] = [root];

  while (i < n) {
    const lt = src.indexOf('<', i);
    const top = stack[stack.length - 1];
    if (lt < 0) {
      top.text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) top.text += decodeEntities(src.slice(i, lt));
    i = lt;
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      i = e < 0 ? n : e + 3;
    } else if (src.startsWith('<![CDATA[', i)) {
      const e = src.indexOf(']]>', i + 9);
      top.text += src.slice(i + 9, e < 0 ? n : e);
      i = e < 0 ? n : e + 3;
    } else if (src.startsWith('<?', i) || src.startsWith('<!', i)) {
      const e = src.indexOf('>', i);
      i = e < 0 ? n : e + 1;
    } else if (src[i + 1] === '/') {
      const e = src.indexOf('>', i);
      const tag = src.slice(i + 2, e).trim();
      i = e < 0 ? n : e + 1;
      // Pop to the matching tag (tolerates small malformations).
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === tag) {
          while (stack.length > k) stack.pop()!.end = i;
          break;
        }
      }
    } else {
      const start = i;
      i++;
      let tag = '';
      while (i < n && !/[\s/>]/.test(src[i])) tag += src[i++];
      const attrs: Record<string, string> = {};
      for (;;) {
        while (i < n && /\s/.test(src[i])) i++;
        if (src[i] === '>' || src[i] === '/' || i >= n) break;
        let name = '';
        while (i < n && !/[\s=/>]/.test(src[i])) name += src[i++];
        while (i < n && /\s/.test(src[i])) i++;
        if (src[i] === '=') {
          i++;
          while (i < n && /\s/.test(src[i])) i++;
          const q = src[i];
          if (q === '"' || q === "'") {
            const e = src.indexOf(q, i + 1);
            attrs[name] = decodeEntities(src.slice(i + 1, e));
            i = e + 1;
          } else {
            let v = '';
            while (i < n && !/[\s>]/.test(src[i])) v += src[i++];
            attrs[name] = decodeEntities(v);
          }
        } else attrs[name] = '';
      }
      const selfClose = src[i] === '/';
      const gt = src.indexOf('>', i);
      i = gt < 0 ? n : gt + 1;
      const node: XmlNode = { tag, attrs, children: [], text: '', start, end: i };
      top.children.push(node);
      if (!selfClose) stack.push(node);
    }
  }
  while (stack.length > 1) stack.pop()!.end = n;
  return root;
}

export function child(node: XmlNode, tag: string): XmlNode | undefined {
  return node.children.find((c) => c.tag === tag);
}

export function childText(node: XmlNode, tag: string): string {
  return child(node, tag)?.text.trim() ?? '';
}
