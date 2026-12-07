'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { checkNewsletterContent, checkNewsletterLayout, NEWSLETTER_CHECK_WIDTHS } from '@/lib/newsletterChecks';
import { renderNewsletterPreview } from '@/lib/newsletterPreviewEditing';

const MAX_VISIBLE = 40;
const LAYOUT_TIMEOUT_MS = 7000;

export default function NewsletterChecks({ html, onIssueClick }) {
  const id = useId();
  const [content, setContent] = useState(null);
  const [layout, setLayout] = useState(null);
  const [mode, setMode] = useState(null);
  const [run, setRun] = useState(null);
  const runCounter = useRef(0);
  const measured = useRef(null);
  const model = useMemo(() => run ? renderNewsletterPreview(run.html, `${id}-check-${run.id}`, false) : null, [run, id]);
  const freshContent = content?.source === html ? content : null;
  const freshLayout = layout?.source === html ? layout : null;
  const activeRun = run?.html === html ? run : null;

  useEffect(() => {
    if (!run) return undefined;
    const timer = setTimeout(() => {
      if (measured.current?.id !== run.id) return;
      setLayout({
        source: run.html,
        issues: [...Object.values(measured.current.results).flat(), {
          code: 'layout-timeout', message: 'The layout check did not finish at both widths.',
          start: null, line: null, severity: 'error',
        }],
      });
      measured.current = null;
      setRun(null);
    }, LAYOUT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [run]);

  function runContent() {
    setContent({ source: html, ...checkNewsletterContent(html) });
    setMode('content');
  }

  function runLayout() {
    const next = { html, id: ++runCounter.current };
    measured.current = { id: next.id, results: {} };
    setLayout(null);
    setRun(next);
    setMode('layout');
  }

  function measure(frame, width, snapshot, preview) {
    if (measured.current?.id !== snapshot.id) return;
    let issues;
    try {
      issues = checkNewsletterLayout(snapshot.html, frame.contentDocument, preview, width);
    } catch {
      issues = [{ code: 'layout-unavailable', message: `Could not measure the ${width}px preview.`, start: null, line: null, severity: 'error' }];
    }
    measured.current.results[width] = issues;
    if (!NEWSLETTER_CHECK_WIDTHS.every((value) => Object.hasOwn(measured.current.results, value))) return;
    setLayout({ source: snapshot.html, issues: NEWSLETTER_CHECK_WIDTHS.flatMap((value) => measured.current.results[value]) });
    measured.current = null;
    setRun(null);
  }

  const shown = mode === 'layout' ? freshLayout : freshContent;
  return (
    <section aria-label="Newsletter checks" className="space-y-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" aria-expanded={mode === 'content'} aria-controls={`${id}-results`} onClick={runContent}>Check links &amp; images</Button>
        <Button type="button" size="sm" variant="outline" aria-expanded={mode === 'layout'} aria-controls={`${id}-results`} disabled={!html.trim() || Boolean(activeRun)} onClick={runLayout}>Check responsive layout</Button>
        {mode && <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>Hide checks</Button>}
      </div>
      {mode && (
        <div id={`${id}-results`} className="max-h-52 overflow-auto rounded border bg-white p-2 text-xs text-slate-700" aria-live="polite">
          {mode === 'layout' && activeRun && <p>Checking desktop and mobile widths…</p>}
          {!shown && !(mode === 'layout' && activeRun) && <p>Run the check again after changing the newsletter.</p>}
          {shown && (
            <>
              <p className="font-semibold">
                {shown.issues.length > 0
                  ? `${shown.issues.length} ${shown.issues.length === 1 ? 'item' : 'items'} to review`
                  : mode === 'layout' ? 'No horizontal overflow at 375px or 800px.' : 'No source issues found.'}
              </p>
              {mode === 'content' && (
                <p className="mt-1">Checked link and image references, missing alt text and common placeholders. Live availability was not checked. External links: {shown.counts.externalLinks}. Hosted images: {shown.counts.hostedImages}.</p>
              )}
              {mode === 'layout' && (
                <p className="mt-1">Measured 375px and 800px in this browser with remote assets off. This does not simulate email inboxes.</p>
              )}
              {shown.issues.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-4">
                  {shown.issues.slice(0, MAX_VISIBLE).map((issue, index) => (
                    <li key={`${issue.code}-${issue.start}-${index}`}>
                      <span className={issue.severity === 'error' ? 'font-semibold text-red-800' : ''}>{issue.message}</span>
                      {issue.line && (onIssueClick && issue.previewLocatable !== false ? (
                        <button type="button" className="ml-1 text-blue-700 underline" onClick={() => onIssueClick(issue)}>Line {issue.line}</button>
                      ) : <span className="ml-1 text-slate-500">Line {issue.line}</span>)}
                    </li>
                  ))}
                </ul>
              )}
              {shown.issues.length > MAX_VISIBLE && <p className="mt-2">Showing the first {MAX_VISIBLE} items.</p>}
            </>
          )}
        </div>
      )}
      {run && model && NEWSLETTER_CHECK_WIDTHS.map((width) => (
        <iframe
          key={`${run.id}-${width}`}
          title={`Newsletter layout check at ${width}px`}
          aria-hidden="true"
          tabIndex={-1}
          sandbox="allow-same-origin"
          srcDoc={model.html}
          style={{ position: 'fixed', left: '-2000px', top: 0, width, height: 900, border: 0, pointerEvents: 'none' }}
          onLoad={(event) => measure(event.currentTarget, width, run, model)}
        />
      ))}
    </section>
  );
}
