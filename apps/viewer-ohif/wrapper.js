(() => {
  const main = document.querySelector('main');
  const status = document.querySelector('[role=status]');
  const caseId = new URL(location.href).searchParams.get('case');
  const validCase = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(caseId || '');
  let generation = 0, timer, epoch, activeRequest, revoked = false;
  const clear = () => {
    generation++;
    clearTimeout(timer);
    activeRequest?.abort();
    main.replaceChildren();
    delete window.alissViewer;
    status.hidden = false;
    status.textContent = 'Images cleared. Return to the case to reopen.';
  };
  const invalidate = () => { revoked = true; clear(); };
  const open = async () => {
    clear();
    if (revoked || !validCase || document.hidden) return;
    const current = generation;
    const started = performance.now();
    activeRequest = new AbortController();
    const read = async path => {
      const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: activeRequest.signal });
      if (!response.ok) throw new Error('access-denied');
      return response.json();
    };
    try {
      const session = await read('/auth/session');
      if (!session.authenticated || session.role !== 'radiologist' || !Number.isFinite(session.expiresInSeconds) || session.expiresInSeconds <= 0 || !session.sessionEpoch) throw new Error('access-denied');
      if (epoch && epoch !== session.sessionEpoch) throw new Error('identity-changed');
      epoch = session.sessionEpoch;
      const result = await read(`/bff/cases/${caseId}/images`);
      if (!/^[0-9]+(?:\.[0-9]+)+$/.test(result.studyUid || '') || result.studyUid.length > 64) throw new Error('invalid-study');
      const remaining = session.expiresInSeconds * 1000 - (performance.now() - started) - 1000;
      if (remaining <= 0 || current !== generation || document.hidden) return clear();
      window.alissViewer = Object.freeze({ root: `/bff/cases/${caseId}/dicom-web` });
      const frame = document.createElement('iframe');
      frame.title = 'Synthetic X-ray viewer';
      frame.referrerPolicy = 'no-referrer';
      frame.src = `/ohif/viewer?StudyInstanceUIDs=${encodeURIComponent(result.studyUid)}`;
      main.append(frame);
      status.hidden = true;
      timer = setTimeout(invalidate, remaining);
    } catch { if (current === generation) invalidate(); }
  };
  const channel = new BroadcastChannel('aliss-session');
  channel.onmessage = event => { if (event.data === 'logout-started' || event.data === 'session-changed') invalidate(); };
  addEventListener('aliss-viewer-invalidated', invalidate);
  addEventListener('pagehide', clear);
  addEventListener('pageshow', event => { if (event.persisted) void open(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); else void open(); });
  void open();
})();
