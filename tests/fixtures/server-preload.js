'use strict';

// Preloaded into a real server.js child process: fakes the Whisper worker and refuses real outbound HTTPS.
const { EventEmitter } = require('node:events');
const workerThreads = require('node:worker_threads');
const https = require('node:https');

class FakeWorker extends EventEmitter {
  postMessage({ id, type }) {
    // FAKE_TRANSCRIPT_FILE lets a browser run change what is "heard" from one utterance to the next.
    const heard = process.env.FAKE_TRANSCRIPT_FILE
      ? require('node:fs').readFileSync(process.env.FAKE_TRANSCRIPT_FILE, 'utf8')
      : process.env.FAKE_TRANSCRIPT || '';
    const result = type === 'transcribe' ? { text: heard } : { embedding: [] };
    setTimeout(() => this.emit('message', { id, result }), Number(process.env.FAKE_TRANSCRIBE_MS || 0));
  }
}
workerThreads.Worker = FakeWorker;

https.request = (options, onResponse) => {
  const request = new EventEmitter();
  request.write = () => {};
  request.end = () => {
    // Lets a test see every outbound request the server attempted, answered or not.
    process.stdout.write(`outbound ${options.hostname}${options.path}\n`);
    const fakeQuote = options.hostname === 'query1.finance.yahoo.com' && process.env.FAKE_STOCK_QUOTE;
    if (options.hostname !== 'api.openai.com' && !fakeQuote) {
      setImmediate(() => request.emit('error', new Error('outbound blocked in tests')));
      return;
    }
    const response = new EventEmitter();
    response.statusCode = 200;
    setImmediate(() => {
      onResponse(response);
      response.emit('data', fakeQuote
        ? JSON.stringify({ chart: { result: [{ meta: JSON.parse(fakeQuote) }] } })
        : JSON.stringify({ choices: [{ message: { content: process.env.FAKE_REFINED } }] }));
      response.emit('end');
    });
  };
  return request;
};
