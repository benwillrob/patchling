import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

test('asks Claude with the key, and says plainly when it cannot', async () => {
  const seen = []; let reply = { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'VERDICT: YES' }] }, status = 200;
  const srv = http.createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d)).on('end', () => { seen.push({ url: q.url, key: q.headers['x-api-key'], body: b && JSON.parse(b) }); r.writeHead(status).end(JSON.stringify(reply)); }); });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  process.env.PATCHLING_CLAUDE = `http://127.0.0.1:${srv.address().port}`;
  const s = await import('../src/second.js'), key = 'sk-ant-test-0000000000';
  try {
    await assert.rejects(s.checkKey('hello'), /does not look like/); assert.equal(s.secondReady(), false);
    status = 401; await assert.rejects(s.checkKey(key), /did not accept/); assert.equal(s.secondReady(), false);
    status = 200; await s.checkKey(key); assert.equal(s.secondReady(), true);
    assert.equal(await s.secondOpinion('sys', 'issue and change'), 'VERDICT: YES');
    assert.equal(seen.at(-1).key, key); assert.equal(seen.at(-1).body.messages[0].content, 'issue and change'); assert.ok(!('temperature' in seen.at(-1).body));
    reply = { stop_reason: 'refusal', content: [] }; await assert.rejects(s.secondOpinion('a', 'b'), /no answer/);
    s.forgetKey(); assert.equal(s.secondReady(), false);
  } finally { srv.close(); srv.closeAllConnections(); }
});
