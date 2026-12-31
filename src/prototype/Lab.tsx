import { useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, ArrowUpRight, CircleAlert, CircleCheck, FlaskConical, PanelTop } from 'lucide-preact';
import { change, changes, finding, gap, riskyWrite, tests } from './review';
import { useReview } from './session';
import { ChangeDetail, Status } from './Change';
import { Race } from './Race';

const observations = [
  ['Request fox twice', 'One render starts', 'Both readers receive orange'],
  ['Request fox and owl', 'Owl finishes first', 'Each reader gets its own image'],
  ['First render rejects', 'Read fox again', 'A new job succeeds'],
  ['Edit during render A', 'A finishes before B', 'B returns white']
];

export function Lab() {
  const { file, locate, show, visit } = useReview();
  const [scenario, setScenario] = useState(-1);
  function pick(index: number) {
    setScenario(index);
    document.querySelector('.bench')!.scrollTop = 0;
  }
  const test = tests[scenario];
  return <main class="lab">
    <aside class="case-list">
      <div class="case-header"><FlaskConical size={20}/><strong>Scenarios</strong></div>
      <button class="case gap-case" aria-pressed={!test} onClick={() => pick(-1)}>
        <CircleAlert/><span><small>Missing test</small><strong>Old render finishes last</strong>
          <span>Reverse the finish order and check the next read.</span></span>
      </button>
      <h3>In the patch · 4 passed</h3>
      {tests.map((t, i) => <button key={t.name} class="case" aria-pressed={scenario === i} onClick={() => pick(i)}>
        <CircleCheck/><span><strong>{t.name}</strong><span>{t.reason}</span></span>
      </button>)}
      <button class="plain-btn" onClick={() => visit('renderer')}>Inspect test utility<ArrowUpRight/></button>
    </aside>
    <section class="bench" data-page>
      <div class="bench-body">
        <div class="lab-heading">
          <div class="eyebrow"><FlaskConical size={15}/>Scenario lab</div>
          <select aria-label="Choose scenario" value={scenario} onChange={e => pick(Number(e.currentTarget.value))}>
            <option value="-1">Missing · Old render finishes last</option>
            {tests.map((t, i) => <option key={i} value={i}>{t.name}</option>)}
          </select>
        </div>
        {!test ? <>
          <h1>{finding}</h1>
          <p>{gap}</p>
          <Race/>
          <div class="lab-links">
            <button class="plain-btn" onClick={() => locate(riskyWrite)}>Inspect write <ArrowDown/></button>
            <button class="secondary" onClick={() => show('finding')}>Missing test <ArrowUpRight/></button>
          </div>
        </> : <>
          <div class="case-result"><CircleCheck size={15}/>Observed · Passed in the sample</div>
          <h1>{test.name}</h1><p>{test.reason}</p>
          <ol class="observations">{observations[scenario].map((text, i) => <li key={i}><span>0{i + 1}</span>{text}</li>)}</ol>
          <div class="assertions">
            <div class="eyebrow">Assertions</div>
            <pre>{change('tests').rows.slice(test.start, test.end).filter(row => row.text.includes('assert.')).map(r => r.text.trim()).join('\n')}</pre>
          </div>
          <div class="lab-links">
            <button class="secondary" onClick={() => pick(-1)}><PanelTop/>Replay missing case</button>
            <button class="primary" onClick={() => locate({ file: 'tests', start: test.start, end: test.end })}>Open test <ArrowDown/></button>
          </div>
        </>}
        <div class="bench-tabs">{changes.map(item =>
          <button key={item.id} aria-current={file === item.id ? 'true' : undefined} onClick={() => visit(item.id)}>
            <Status id={item.id}/>{item.filename}
          </button>)}</div>
        <ChangeDetail key={file} id={file}/>
        <button class="plain-btn back-lab" onClick={e => { e.currentTarget.closest('.bench')!.scrollTop = 0; }}><ArrowUp/>Back to scenario</button>
      </div>
    </section>
  </main>;
}
