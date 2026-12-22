import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseByteRange } from '../server/httpRange';

test('media playback supports initial, suffix and open-ended range requests', () => {
  assert.deepEqual(parseByteRange('bytes=0-9',100),{start:0,end:9});
  assert.deepEqual(parseByteRange('bytes=40-',100),{start:40,end:99});
  assert.deepEqual(parseByteRange('bytes=-10',100),{start:90,end:99});
  assert.deepEqual(parseByteRange('bytes=90-500',100),{start:90,end:99});
});

test('media playback rejects invalid and unsafe ranges', () => {
  for (const range of ['bytes=','bytes=100-','bytes=3-1','bytes=-0','bytes=1-2,3-4','bytes=1-2junk','bytes=9999999999999999-']) assert.equal(parseByteRange(range,100),null);
  assert.equal(parseByteRange('bytes=0-',0),null);
});
