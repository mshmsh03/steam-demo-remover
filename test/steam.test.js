const test = require('node:test');
const assert = require('node:assert/strict');
const { encodeAppIdRequest, cancelLicenseForApp, chunk, withTimeout } = require('../src/steam');

const hex = (buf) => buf.toString('hex');

// Expected bytes come from the protobuf encoding rules (field 1, varint), worked by hand:
// 150 is the example in the protobuf documentation.
test('encodes the app id as protobuf field 1', () => {
  assert.equal(hex(encodeAppIdRequest(1)), '0801');
  assert.equal(hex(encodeAppIdRequest(150)), '089601');
  assert.equal(hex(encodeAppIdRequest(300)), '08ac02');
  assert.equal(hex(encodeAppIdRequest(4294967295)), '08ffffffff0f');
});

test('refuses an app id that is not a positive whole number', () => {
  for (const bad of [0, -5, 1.5, NaN, '440', 4294967296]) {
    assert.throws(() => encodeAppIdRequest(bad), /app id/);
  }
});

test('sends the cancel call and resolves with Steam\'s result code', async () => {
  const sent = [];
  const user = {
    _send(header, body, callback) {
      sent.push({ header, body: hex(body) });
      callback(Buffer.alloc(0), { proto: { eresult: 1 } });
    },
  };
  assert.equal(await cancelLicenseForApp(user, 150), 1);
  assert.deepEqual(sent, [{
    header: { msg: 151, proto: { target_job_name: 'UserAccount.CancelLicenseForApp#1' } },
    body: '089601',
  }]);
});

test('resolves with no-reply when Steam never answers', async () => {
  const user = { _send() {} };
  assert.equal(await cancelLicenseForApp(user, 150, 20), 'no-reply');
});

test('a lookup that answers in time passes its value through', async () => {
  assert.equal(await withTimeout(Promise.resolve('data'), 1000, 'too slow'), 'data');
});

test('a lookup that never answers fails with the given message', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 20, 'Steam stopped answering'), /Steam stopped answering/);
});

test('splits a list into chunks', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
});
