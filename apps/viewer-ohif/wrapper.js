(() => {
  const main = document.querySelector('main');
  const status = document.querySelector('[role=status]');
  const caseId = new URL(location.href).searchParams.get('case');
  const validCase = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(caseId || '');
  let generation = 0, timer, epoch, deadline, activeRequest, revoked = false;
  // Wall time accounts for OS sleep; monotonic time prevents a clock rollback
  // from extending a fixed ticket. Preserve the earliest deadlines on reopening.
  const remaining = () => deadline
    ? Math.min(deadline.wall - Date.now(), deadline.monotonic - performance.now())
    : Infinity;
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
  const guardExpiry = () => {
    if (remaining() <= 0) return invalidate();
    timer = setTimeout(guardExpiry, Math.min(1000, remaining()));
  };
  const open = async () => {
    if (remaining() <= 0) return invalidate();
    clear();
    if (revoked || !validCase || document.hidden) return;
    const current = generation;
    const started = { wall: Date.now(), monotonic: performance.now() };
    const request = new AbortController();
    activeRequest = request;
    if (deadline) guardExpiry();
    const read = async path => {
      const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: request.signal });
      if (!response.ok) throw new Error('access-denied');
      return response.json();
    };
    try {
      const session = await read('/auth/session');
      if (current !== generation) return;
      if (!session.authenticated || session.role !== 'radiologist' || !Number.isFinite(session.expiresInSeconds) || session.expiresInSeconds <= 0 || !session.sessionEpoch) throw new Error('access-denied');
      if (epoch && epoch !== session.sessionEpoch) throw new Error('identity-changed');
      epoch = session.sessionEpoch;
      const lifetime = session.expiresInSeconds * 1000 - 1000;
      if (!Number.isFinite(lifetime)) throw new Error('invalid-lifetime');
      deadline = {
        wall: Math.min(deadline?.wall ?? Infinity, started.wall + lifetime),
        monotonic: Math.min(deadline?.monotonic ?? Infinity, started.monotonic + lifetime),
      };
      clearTimeout(timer);
      guardExpiry();
      if (revoked) return;
      const result = await read(`/bff/cases/${caseId}/images`);
      if (current !== generation) return;
      if (!/^[0-9]+(?:\.[0-9]+)+$/.test(result.studyUid || '') || result.studyUid.length > 64) throw new Error('invalid-study');
      if (remaining() <= 0) return invalidate();
      if (document.hidden) return clear();
      window.alissViewer = Object.freeze({ root: `/bff/cases/${caseId}/dicom-web` });
      const frame = document.createElement('iframe');
      frame.title = 'Synthetic X-ray viewer';
      frame.referrerPolicy = 'no-referrer';
      frame.src = `/ohif/viewer?StudyInstanceUIDs=${encodeURIComponent(result.studyUid)}`;
      main.append(frame);
      status.hidden = true;
    } catch { if (current === generation) invalidate(); }
  };
  const channel = new BroadcastChannel('aliss-session');
  channel.onmessage = event => { if (event.data === 'logout-started' || event.data === 'session-changed') invalidate(); };
  addEventListener('aliss-viewer-invalidated', invalidate);
  addEventListener('pagehide', clear);
  addEventListener('pageshow', () => { void open(); });
  addEventListener('focus', () => { void open(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); else void open(); });
  void open();
})();
