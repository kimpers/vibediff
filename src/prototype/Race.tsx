import { useEffect, useState } from 'preact/hooks';
import {
  ArrowUpRight, ChevronLeft, ChevronRight, CircleAlert, Code2, MessageSquarePlus,
  Pause, Play, RotateCcw
} from 'lucide-preact';
import { finding, fixture, gap, removedGuard, riskyWrite, tests, testSuggestion } from './review';
import { useReview } from './session';

// Same asset, two edits. Shape and text distinguish the versions without color.
function Thumbnail({ image }: { image: string }) {
  return <svg class={'thumb ' + image} viewBox="0 0 48 48" aria-hidden="true">
    <rect width="48" height="48" rx="9" fill={image === 'orange' ? '#39253c' : '#5c6ca2'}/>
    <path d="M0 34 10 26l10 10L34 20l14 13v15H0Z" fill="#fff" opacity=".15"/>
    <path d="M6 6l13 10h10L42 6v21L24 43 6 27Z" fill={image === 'orange' ? '#ff8235' : '#f7fbff'}/>
    <path d="m9 12 7 6-6 5Zm30 0-7 6 6 5Z" fill="#6e3f42"/>
    <path d="m6 27 13 2 5 8 5-8 13-2-18 16Z" fill={image === 'orange' ? '#ffe7c3' : '#c7d6ef'}/>
    <path d="M14 25h5v3h-5zm15 0h5v3h-5zm-9 10h8l-4 5z" fill="#222335"/>
  </svg>;
}

export function Race() {
  const [freshFirst, setOrder] = useState(true);
  const [step, setStep] = useState(5);
  const [playing, play] = useState(false);
  const oldEnd = freshFirst ? 4 : 3;
  const freshEnd = freshFirst ? 3 : 4;
  const result = fixture.results[freshFirst ? 'freshFirst' : 'oldFirst'];
  const steps = [
    ['Start A', 'The first request starts rendering the orange fox.'],
    ['Edit', 'The fox turns white. Invalidation forgets A but cannot cancel it.'],
    ['Start B', 'A new request starts a fresh render for the same key.'],
    freshFirst ? ['Finish B', 'The new render stores the white fox. A is still running.']
      : ['Finish A', 'A finishes first. The old code discards it. The patch writes orange.'],
    freshFirst ? ['Finish A', 'A finishes late. Only the original code rejects its stale write.']
      : ['Finish B', 'B overwrites the old image. Both versions now store the white fox.'],
    ['Read', freshFirst ? 'The next read returns the stale fox. The four PR tests miss this order.'
      : 'Both versions return the fresh fox. This is the order in the PR test.']
  ];
  useEffect(() => {
    if (!playing) return;
    if (step === steps.length - 1) { play(false); return; }
    const handle = window.setTimeout(() => setStep(step + 1), 1350);
    return () => clearTimeout(handle);
  }, [playing, step]);

  function seek(next: number) {
    play(false);
    setStep(next);
  }
  return <section class="race">
    <div class="race-options">
      <strong>Finish order</strong>
      <div class="segments">
        <button aria-pressed={!freshFirst} onClick={() => { setOrder(false); seek(5); }}>Old first</button>
        <button aria-pressed={freshFirst} onClick={() => { setOrder(true); seek(5); }}>Fresh first</button>
      </div>
    </div>
    <div class="timeline">
      <div class="lanes">
        {['Old', 'Fresh'].map((name, i) => <div key={name} class="lane">
          <div><Thumbnail image={i ? 'white' : 'orange'}/><span>{name} <b>{i ? 'B' : 'A'}</b></span></div>
          <div class="track">
            <span class={'bar ' + (i ? 'fresh' : 'old') + (step < i * 2 ? ' waiting' : '')}
              style={{ left: (i ? 40 : 0) + '%', width: ((i ? freshEnd - 2 : oldEnd) * 20) + '%' }}>
              {step < i * 2 ? 'Queued' : step >= (i ? freshEnd : oldEnd) ? 'Done' : 'Rendering'}
            </span>
          </div>
        </div>)}
      </div>
      <div class="ticks">
        {steps.map(([name], i) => <button key={i} onClick={() => seek(i)}
          aria-label={'Step ' + (i + 1) + ' · ' + name} aria-current={i === step ? 'step' : undefined}
          style={{ left: i * 20 + '%' }}><span/>{name}</button>)}
      </div>
    </div>
    <div class="player">
      <button class="icon-btn play" title={playing ? 'Pause' : 'Play sequence'} aria-label={playing ? 'Pause' : 'Play sequence'}
        onClick={() => { if (step === 5) setStep(0); play(!playing); }}>
        {playing ? <Pause/> : step === 5 ? <RotateCcw/> : <Play/>}
      </button>
      <button class="icon-btn" aria-label="Previous step" disabled={step === 0} onClick={() => seek(step - 1)}><ChevronLeft/></button>
      <small>{step + 1}/6</small>
      <button class="icon-btn" aria-label="Next step" disabled={step === 5} onClick={() => seek(step + 1)}><ChevronRight/></button>
      <p aria-live="polite">{steps[step][1]}</p>
    </div>
    <div class="readback">
      {(['base', 'head'] as const).map(version => {
        const image = step === 5 ? result[version] : undefined;
        return <div key={version} class={image === 'orange' ? 'stale' : ''}>
          {image ? <Thumbnail image={image}/> : <div class="thumb blank"/>}
          <span><small>{version === 'base' ? 'Before' : 'Proposed'} · next read</small>
            <strong>{!image ? 'Waiting for read' : image === 'orange' ? 'Orange · stale' : 'White · fresh'}</strong>
          </span>
        </div>;
      })}
    </div>
  </section>;
}

export function Finding() {
  const { locate, switchTo, mode, show } = useReview();
  return <section class="finding">
    <div class="eyebrow warning"><CircleAlert size={14}/> Missing regression test</div>
    <h2>{finding}</h2>
    <p>{gap} Flip the finish order, then read the same asset a third time.</p>
    <Race/>
    <div class="provenance">Observed in a deterministic replay of the sample code. The replay is separate from the four PR tests.</div>
    <p><strong>Suggested change</strong> Keep the per-asset version check around the cache write. Forgetting an in-flight job does not prevent its callback from finishing.</p>
    <div class="evidence">
      <button onClick={() => locate(removedGuard)}>Old guard <span>−19</span></button>
      <button onClick={() => locate(riskyWrite)}>Write <span>L22</span></button>
      <button onClick={() => locate({ file: 'tests', start: tests[3].start, end: tests[3].end })}>Last test <span>L42</span></button>
    </div>
    <details class="suggestion"><summary><Code2 size={16}/>Proposed regression test<ChevronRight size={15}/></summary>
      <p>Observed on the sample · Passes before the change. Fails on the patch with <code>'orange' !== 'white'</code>.</p>
      <pre>{testSuggestion}</pre>
    </details>
    <div class="modal-actions">
      {mode !== 'lab' && <button class="secondary" onClick={() => { show(null); switchTo('lab'); }}>Open Lab<ArrowUpRight/></button>}
      <button class="primary" onClick={() => locate(riskyWrite, 'ask')}><MessageSquarePlus/>Ask on lines 20–23</button>
    </div>
  </section>;
}
