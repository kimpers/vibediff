import { Box, Braces, Cable, Check, ChevronLeft, ChevronRight, Database, FlaskConical, TestTubeDiagonal } from 'lucide-preact';
import { useState } from 'preact/hooks';
import { change, riskyWrite, type FileId } from './review';
import { useReview } from './session';
import { ChangeDetail, RiskLink } from './Change';

const nodes = [
  { id: 'tests', x: 16, y: 14, icon: FlaskConical, name: 'Thumbnail tests', label: '4 scenarios' },
  { id: 'renderer', x: 306, y: 14, icon: TestTubeDiagonal, name: 'Test renderer', label: 'Controlled jobs' },
  { id: 'service', x: 16, y: 142, icon: Braces, name: 'createService', label: 'Composition' },
  { id: 'events', x: 306, y: 142, icon: Cable, name: 'onAssetChange', label: 'Event adapter' },
  { id: 'cache', x: 16, y: 279, icon: Database, name: 'ThumbnailCache', label: 'Image lifetime' },
  { id: 'flight', x: 306, y: 279, icon: Box, name: 'SingleFlight', label: 'Pending work' }
] as const;
const routes: Record<string, FileId[]> = {
  'Cache miss': ['service', 'cache', 'flight'],
  'Asset edit': ['service', 'events', 'cache', 'flight'],
  'Test setup': ['tests', 'renderer', 'service']
};
const edges: [FileId, FileId, string, string, number, number][] = [
  ['tests', 'renderer', 'M230 46H303', 'uses', 267, 36],
  ['tests', 'service', 'M123 78V139', 'calls', 149, 113],
  ['renderer', 'service', 'M413 78V99Q413 111 401 111H200Q188 111 188 123V139', 'inject render', 303, 103],
  ['service', 'events', 'M230 174H303', 'bind', 267, 164],
  ['service', 'cache', 'M89 206V276', 'get', 68, 246],
  ['events', 'cache', 'M413 206V228Q413 240 401 240H184Q172 240 172 252V276', 'invalidate', 293, 232],
  ['cache', 'flight', 'M230 311H303', 'run', 267, 301]
];

export function MapView() {
  const { file, visit, viewed, locate } = useReview();
  const [path, setPath] = useState('Cache miss');
  const route = routes[path];
  const index = route.indexOf(file);
  const item = change(file);
  const [zoom, setZoom] = useState(1);
  function follow(delta: number) {
    visit(route[index === -1 ? 0 : (index + delta + route.length) % route.length]);
  }
  return <main class="atlas" data-page>
    <h1 class="sr-only">Architecture map of the thumbnail service</h1>
    <section class="canvas">
      <div class="map-control">
        <div class="eyebrow">Follow a path</div>
        <div class="segments">{Object.keys(routes).map(name =>
          <button key={name} aria-pressed={path === name} onClick={() => { setPath(name); visit(routes[name][0]); }}>{name}</button>)}</div>
      </div>
      <div class="map-scroll">
        <svg class="network" viewBox="0 0 536 441" style={{ width: zoom * 100 + '%' }}
          aria-label="Select a changed module" role="group">
          <defs>
            {['normal', 'hot'].map(key => <marker key={key} id={'end-' + key} markerWidth="7" markerHeight="7" refX="5" refY="3" orient="auto">
              <path d="M0 0L6 3 0 6Z" fill={key === 'hot' ? 'var(--brand)' : 'var(--edge)'}/>
            </marker>)}
          </defs>
          {edges.map(([from, to, d, label, x, y]) => {
            const on = route.some((id, i) => id === from && route[i + 1] === to);
            return <g key={from + to} class={'edge' + (on ? ' hot' : '')}>
              <path d={d} marker-end={'url(#end-' + (on ? 'hot' : 'normal') + ')'}/>
              <text x={x} y={y} text-anchor="middle">{label === 'run' && path === 'Asset edit' ? 'forget' : label}</text>
            </g>;
          })}
          {nodes.map(({ id, x, y, icon: Icon, name, label }) =>
            <g key={id} class={'node-control' + (route.includes(id) ? ' on-route' : '')}
              role="button" tabIndex={0} aria-label={'Inspect ' + name} aria-pressed={id === file}
              transform={'translate(' + x + ' ' + y + ')'} onClick={() => visit(id)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); visit(id); } }}>
              <rect class="tile" width="214" height="64" rx="10"/>
              <rect class="tile-icon" x="12" y="16" width="32" height="32" rx="7"/>
              <Icon x={19} y={23} size={18}/>
              <text x="55" y="28">{name}</text>
              <text x="55" y="46" class="node-desc">{label}</text>
              {viewed.includes(id) && <Check x={192} y={8} size={15}/>}
            </g>)}
          <path class="risk-edge" d="M123 343v30q0 12 12 12h79"/>
          <g class="map-risk" role="button" tabIndex={0} aria-label="Inspect unguarded write"
            onClick={() => locate(riskyWrite)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') locate(riskyWrite); }}>
            <rect x="207" y="366" width="251" height="40" rx="8"/>
            <text x="226" y="391">! &nbsp; Unguarded write · L22 ↗</text>
          </g>
        </svg>
      </div>
      <div class="map-bottom">
        <button class="secondary" onClick={() => setZoom(zoom === 1 ? 1.3 : 1)}>{zoom === 1 ? 'Zoom in' : 'Fit map'}</button>
        <div class="pager">
          <button class="icon-btn" aria-label="Previous node" onClick={() => follow(-1)}><ChevronLeft/></button>
          <span>{index < 0 ? 'Resume path' : 'Step ' + (index + 1) + ' / ' + route.length}</span>
          <button class="icon-btn" aria-label="Next node" onClick={() => follow(1)}><ChevronRight/></button>
        </div>
        <RiskLink compact/>
      </div>
    </section>
    <section class="map-detail" data-page key={file}>
      <div class="contract">
        <div><h2>{item.name}</h2>{item.depth && <span class={'depth ' + item.depth}>{item.depth} module</span>}</div>
        <code>{item.api}</code><p>{item.boundary}</p>
      </div>
      <ChangeDetail id={file}/>
    </section>
  </main>;
}
