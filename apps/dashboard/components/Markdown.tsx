import { Fragment } from 'react';

/** Tiny Markdown renderer for postmortems: headings, bullet lists, bold, inline code, paragraphs. */
function inline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) =>
    p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p.startsWith('`') ? <code key={i}>{p.slice(1, -1)}</code> : <Fragment key={i}>{p}</Fragment>,
  );
}

export function Markdown({ source }: { source: string }) {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of source.split('\n')) {
    const t = line.trim();
    if (/^[-*] /.test(t)) {
      list.push(t.slice(2));
      continue;
    }
    flush();
    if (!t) continue;
    const h = t.match(/^(#{1,3}) (.*)/);
    if (h) blocks.push(h[1].length === 1 ? <h1 key={blocks.length}>{inline(h[2])}</h1> : <h2 key={blocks.length}>{inline(h[2])}</h2>);
    else blocks.push(<p key={blocks.length}>{inline(t)}</p>);
  }
  flush();
  return <div className="md">{blocks}</div>;
}
