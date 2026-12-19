'use client';

import { useEffect, useRef, useState } from 'react';
import type { ClientDocumentProcessor } from '../../lib/client-processing-manager';

export default function ClientProcessingPage() {
  const [shareUrl, setShareUrl] = useState('');
  const [status, setStatus] = useState('Idle');
  const [busy, setBusy] = useState(false);
  const processorRef = useRef<ClientDocumentProcessor | null>(null);
  const retrievalControllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    retrievalControllerRef.current?.abort();
    processorRef.current?.terminate();
  }, []);

  const prepare = async () => {
    if (busy) return;
    setBusy(true);
    setStatus('Retrieving...');
    const controller = new AbortController();
    retrievalControllerRef.current = controller;
    try {
      const [{ retrieveCanonicalDocumentForClient }, { ClientDocumentProcessor }] = await Promise.all([
        import('../../lib/client-conversation-retrieval'),
        import('../../lib/client-processing-manager')
      ]);
      const retrieved = await retrieveCanonicalDocumentForClient(shareUrl, controller.signal);
      if (!retrieved.ok) {
        setStatus(retrieved.message);
        return;
      }

      if (new URLSearchParams(window.location.search).get('mode') === 'main-thread') {
        const core = await import('../../lib/client-document-processing');
        const startedAt = performance.now();
        const prepared = core.prepareCanonicalDocument(retrieved.document, Date.now());
        const elapsedMs = performance.now() - startedAt;
        if (!prepared.ok) {
          setStatus(prepared.message);
          return;
        }
        setStatus(
          `Main-thread prepared: ${prepared.document.characteristics.messages} messages, `
          + `${prepared.document.characteristics.mathExpressions} math expressions, `
          + `${elapsedMs.toFixed(2)} ms`
        );
        return;
      }

      setStatus('Preparing in Worker...');
      const processor = processorRef.current ?? new ClientDocumentProcessor((progress) => {
        setStatus(`${progress.phase}: ${progress.processedUnits}/${progress.totalUnits}`);
      });
      processorRef.current = processor;
      const result = await processor.process(retrieved.document, 10_000);
      if (!result.ok) {
        setStatus(result.message);
        return;
      }
      setStatus(
        `Prepared: ${result.document.characteristics.messages} messages, `
        + `${result.document.characteristics.mathExpressions} math expressions, `
        + `${result.document.characteristics.codeBlocks} code blocks, `
        + `${result.document.processing.elapsedMs} ms Worker preparation, `
        + `${result.endToEndMs.toFixed(2)} ms end-to-end, `
        + `${result.workerInitializationMs === undefined ? 'reused' : `${result.workerInitializationMs.toFixed(2)} ms cold Worker init`}, `
        + `${result.postMessageDurationMs.toFixed(2)} ms request clone, `
        + `${result.transferBytes} transfer bytes`
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Client processing failed.');
    } finally {
      if (retrievalControllerRef.current === controller) retrievalControllerRef.current = null;
      setBusy(false);
    }
  };

  return (
    <main style={{ maxWidth: 760, margin: '40px auto', padding: '0 20px', fontFamily: 'system-ui, sans-serif' }}>
      <h1>Experimental client processing</h1>
      <p>This opt-in page retrieves and prepares a canonical document in a Web Worker. It does not generate a PDF.</p>
      <label htmlFor="shareUrl">Public ChatGPT share URL</label>
      <input
        id="shareUrl"
        value={shareUrl}
        onChange={(event) => setShareUrl(event.target.value)}
        placeholder="https://chatgpt.com/share/..."
        style={{ display: 'block', width: '100%', margin: '12px 0', padding: '10px' }}
      />
      <button type="button" onClick={() => void prepare()} disabled={busy} style={{ padding: '10px 16px' }}>
        {busy ? 'Preparing…' : 'Prepare locally'}
      </button>
      <button
        type="button"
        onClick={() => {
          retrievalControllerRef.current?.abort();
          processorRef.current?.terminate();
          processorRef.current = null;
          setBusy(false);
          setStatus('Cancelled');
        }}
        style={{ padding: '10px 16px', marginLeft: 8 }}
      >
        Cancel
      </button>
      <p id="client-processing-status" role="status" aria-live="polite">{status}</p>
    </main>
  );
}
