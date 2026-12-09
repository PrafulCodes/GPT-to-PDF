import assert from 'node:assert/strict';
import test from 'node:test';
import { db } from '@repo/db';
import { trackExportEvent, trackTelemetry } from './index';

test('legacy export events write the event without synthetic visitor or session records', async () => {
  const originalVisitor = db.visitor;
  const originalSession = db.session;
  const originalExportEvent = db.exportEvent;
  const originalQueryRaw = db.$queryRaw;
  const calls = { visitor: 0, session: 0, exportEvent: 0, queryRaw: 0 };
  let eventData: Record<string, unknown> | undefined;

  assert.equal(Reflect.set(db, 'visitor', {
    findUnique: async () => { calls.visitor += 1; return null; },
    upsert: async () => { calls.visitor += 1; return null; },
    update: async () => { calls.visitor += 1; return null; }
  }), true);
  assert.equal(Reflect.set(db, 'session', {
    findUnique: async () => { calls.session += 1; return null; },
    create: async () => { calls.session += 1; return null; },
    update: async () => { calls.session += 1; return null; }
  }), true);
  assert.equal(Reflect.set(db, 'exportEvent', {
    create: async ({ data }: { data: Record<string, unknown> }) => {
      calls.exportEvent += 1;
      eventData = data;
      return data;
    }
  }), true);
  assert.equal(Reflect.set(db, '$queryRaw', async () => {
    calls.queryRaw += 1;
    return [];
  }), true);

  try {
    await trackExportEvent({ success: true, generationDuration: 1.2 });

    assert.deepEqual(calls, { visitor: 0, session: 0, exportEvent: 1, queryRaw: 0 });
    assert.equal(eventData?.anonymousVisitorId, null);
    assert.equal(eventData?.sessionId, null);
    assert.equal(eventData?.exportNumberInSession, null);
    assert.equal(eventData?.lifetimeExportNumber, null);
    assert.equal(eventData?.returningSession, null);
  } finally {
    Reflect.set(db, 'visitor', originalVisitor);
    Reflect.set(db, 'session', originalSession);
    Reflect.set(db, 'exportEvent', originalExportEvent);
    Reflect.set(db, '$queryRaw', originalQueryRaw);
  }
});

test('pageview telemetry continues to update visitor and session aggregates', async () => {
  const originalVisitor = db.visitor;
  const originalSession = db.session;
  const calls: string[] = [];

  try {
    Reflect.set(db, 'visitor', {
      findUnique: async () => { calls.push('visitor.findUnique'); return null; },
      upsert: async () => { calls.push('visitor.upsert'); return null; },
      update: async () => { calls.push('visitor.update'); return null; }
    });
    Reflect.set(db, 'session', {
      findUnique: async () => { calls.push('session.findUnique'); return null; },
      create: async () => { calls.push('session.create'); return null; },
      update: async () => { calls.push('session.update'); return null; }
    });

    await trackTelemetry({
      eventType: 'pageview',
      anonymousVisitorId: 'visitor-test',
      sessionId: 'session-test',
      currentPage: '/'
    });

    assert.deepEqual(calls, [
      'visitor.findUnique',
      'session.findUnique',
      'visitor.upsert',
      'session.create',
      'visitor.update'
    ]);
  } finally {
    Reflect.set(db, 'visitor', originalVisitor);
    Reflect.set(db, 'session', originalSession);
  }
});
