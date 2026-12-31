import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ArrowUp, Check, ChevronDown, ChevronRight, MessageCircle, MessagesSquare, Reply, RotateCcw, X } from 'lucide-preact';
import { rangeLabel, type Change, type Selection } from './review';
import { invokingThread, useReview, type Discussion } from './session';
import { Patch } from '../Patch';
export { Stats } from '../Patch';

function Composer({ range, thread, close }: {
  range: Selection; thread?: Discussion; close: () => void;
}) {
  const { drafts, draft, send } = useReview();
  const [reply, setReply] = useState('');
  const text = thread ? reply : drafts[range.file]?.text ?? '';
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = input.current!;
    el.focus({ preventScroll: true });
    el.closest('.composer')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [range.end]);
  function submit() {
    if (!text.trim()) return;
    send(range, text, thread);
    close();
  }
  // A sandboxed review can run local actions but cannot submit HTML forms.
  return <div class="composer" role="group" aria-label={thread ? 'Follow-up' : 'New discussion'}>
    <div class="compose-top">
      <MessageCircle size={15}/><strong>{rangeLabel(range)}</strong>
      <span class="sim">Simulated</span>
      <button type="button" class="icon-btn" aria-label="Cancel comment" onClick={close}><X/></button>
    </div>
    <div class="recipient">
      <MessagesSquare size={15}/>
      <span>{thread ? 'Reply to' : 'To'} <strong>{invokingThread.name}</strong></span>
      <span class="origin-label">Started this review</span>
    </div>
    <textarea ref={input} rows={2} value={text} aria-label={thread ? 'Reply' : 'Line comment'}
      placeholder={thread ? 'Ask a follow-up…' : 'Ask the thread why this changed…'}
      onInput={e => thread ? setReply(e.currentTarget.value) : draft(range.file, range, e.currentTarget.value)}
      onKeyDown={e => {
        if (e.key === 'Escape') close();
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
      }}/>
    <div class="compose-actions">
      <span>Private · Ctrl / ⌘ + Enter</span>
      <button type="button" class="plain-btn" onClick={close}>Cancel</button>
      <button type="button" class="primary" disabled={!text.trim()} onClick={submit}>{thread ? 'Send reply' : 'Send comment'}<ArrowUp/></button>
    </div>
  </div>;
}

function Conversation({ thread }: { thread: Discussion }) {
  const { resolve, target } = useReview();
  const [replying, setReplying] = useState(false);
  const [visible, setVisible] = useState(!thread.resolved);
  useLayoutEffect(() => { if (target.thread === thread.id) setVisible(true); }, [target]);
  return <div class={'discussion' + (thread.resolved ? ' resolved' : '')} data-discussion={thread.id}>
    <div class="discussion-top">
      <button class="plain-btn" onClick={() => setVisible(!visible)} aria-expanded={visible}>
        {visible ? <ChevronDown/> : <ChevronRight/>}{rangeLabel(thread.range)} · {thread.resolved ? 'Resolved' : 'Discussion'}
      </button>
      <button class="plain-btn" onClick={() => {
        resolve(thread.id);
        setVisible(thread.resolved);
        setReplying(false);
      }}>{thread.resolved ? <RotateCcw/> : <Check/>}{thread.resolved ? 'Reopen' : 'Resolve'}</button>
    </div>
    {visible && <>
      <details class="thread-context">
        <summary>Earlier in this T3 thread · Simulated</summary><p>{invokingThread.task}</p>
      </details>
      {thread.exchanges.map(({ question, answer }, i) => <div key={i} class="exchange">
        <div class="comment"><b class="avatar">Y</b><div><strong>You</strong><p>{question}</p></div></div>
        <div class="comment"><b class="avatar bot"><MessagesSquare size={15}/></b><div><strong>{invokingThread.name}</strong>
          <span class="sim">Simulated</span><p>{answer}</p></div></div>
      </div>)}
      {replying ? <Composer range={thread.range} thread={thread} close={() => setReplying(false)}/> :
        !thread.resolved && <button class="plain-btn reply" onClick={() => setReplying(true)}><Reply/>Reply</button>}
    </>}
  </div>;
}

export function Diff({ item }: { item: Change }) {
  const { target, draft, drafts, discussions, show } = useReview();
  const comments = discussions.filter(d => d.range.file === item.id);
  return <Patch item={item} current={drafts[item.id]} target={target} draft={draft} notes={comments.length}
    attachment={end => comments.filter(c => c.range.end === end).map(c => <Conversation key={c.id} thread={c}/>)}
    composer={(range,close) => <Composer range={range} close={close}/>}
    risks={index => item.id === 'cache' && item.rows[index].new === 22
      ? [{ label: 'View the race condition', open: () => show('finding') }] : undefined}/>;
}
