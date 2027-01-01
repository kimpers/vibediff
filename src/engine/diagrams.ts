import { renderMermaidSVG } from 'beautiful-mermaid';
import type { Walkthrough } from './review.ts';

// The model supplies references and labels, never SVG, styling or arbitrary
// Mermaid directives. Images run in an inert image context in the reader.
const plain = (s: string) =>
  s
    .replace(/[^\p{L}\p{N} ._/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48) || 'module';
export function diagrams(view: Walkthrough) {
  const result: { title: string; source: string; image: string; files: string[] }[] = [];
  for (const [title, edges] of [
    ['Architecture', view.architecture],
    ['Call trace', view.trace],
    ['Static calls', view.staticCalls],
  ] as const) {
    if (!edges.length) continue;
    const ids = Array.from(new Set(edges.flatMap(edge => [edge.from, edge.to])));
    const modules = ids.map(
      id =>
        view.modules.find(m => m.file === id) ?? {
          file: id,
          name: view.files
            .find(f => f.id === id)!
            .path.split('/')
            .pop()!,
        }
    );
    const lines =
      title !== 'Call trace'
        ? [
            'flowchart TD',
            ...modules.map(m => m.file + '["' + plain(m.name) + '"]'),
            ...edges.map(e => e.from + ' -->|' + plain(e.label) + '| ' + e.to),
          ]
        : [
            'sequenceDiagram',
            ...modules.map(m => 'participant ' + m.file + ' as ' + plain(m.name)),
            ...edges.map(e => e.from + '->>' + e.to + ': ' + plain(e.label)),
          ];
    const source = lines.join('\n    ');
    let image = '';
    try {
      const svg = renderMermaidSVG(source, {
        bg: '#ffffff',
        fg: '#182842',
        accent: '#3457ef',
        line: '#68799e',
        surface: '#f1f5ff',
        border: '#a4b6de',
        padding: 15,
        layerSpacing: 36,
        nodeSpacing: 22,
      }).replace(/@import[^\n]*/g, '');
      image = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
    } catch {
      view.warnings.push(
        'The ' + title.toLowerCase() + ' could not be rendered. Its Mermaid source is available.'
      );
    }
    result.push({ title, source, image, files: ids });
  }
  return result;
}
