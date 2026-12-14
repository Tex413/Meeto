'use strict';

// Only the HTTP transport and inference worker are faked. Routes, SQL, provider
// request construction and browser functions in these tests are the product's.
require('./server-preload');
const { EventEmitter } = require('node:events');
const https = require('node:https');
https.request = (options, onResponse) => {
  const req = new EventEmitter();
  let payload = '';
  req.write = chunk => { payload += chunk; };
  req.setTimeout = () => req;
  req.destroy = error => { if (error) req.emit('error', error); };
  req.end = chunk => {
    if (chunk) payload += chunk;
    setImmediate(() => {
      const anthropic = options.hostname === 'api.anthropic.com';
      if (!anthropic && options.hostname !== 'api.openai.com') {
        req.emit('error', new Error('External network disabled in flow tests'));
        return;
      }
      const key = anthropic ? options.headers['x-api-key'] : options.headers.Authorization?.replace('Bearer ', '');
      const expected = anthropic ? 'sk-ant-flow-valid' : 'sk-flow-valid';
      const response = new EventEmitter();
      // '-flow-down' keys model a provider outage; '-flow-garbage' keys a provider that answers with something unusable.
      const down = /-flow-down$/.test(key || '');
      const garbage = /-flow-garbage$/.test(key || '');
      const accepted = key === expected || down || garbage;
      response.statusCode = down ? 500 : accepted ? 200 : 401;
      onResponse(response);
      if (down) {
        response.emit('data', JSON.stringify({ error: { type: 'api_error', message: 'The provider is overloaded' } }));
      } else if (!accepted) {
        response.emit('data', JSON.stringify({ error: { type: 'authentication_error', message: 'Invalid API key' } }));
      } else {
        const body = JSON.parse(payload);
        // Tests read this to prove exactly what was sent to the provider.
        if (process.env.FLOW_PROVIDER_LOG) require('node:fs').appendFileSync(process.env.FLOW_PROVIDER_LOG, payload + '\n');
        const system = body.system || body.messages?.find(m => m.role === 'system')?.content || '';
        const asked = system.includes('past meetings') ? body.messages[body.messages.length - 1].content : '';
        // Project memory: the mock cites the first earlier meeting it was given, the way the prompt asks the model to.
        const earlier = (system.match(/\[M1\] "([^"]*)"/) || [])[1];
        const text = earlier && system.includes('direct question')
          ? 'The earlier meeting "' + earlier + '" settled this [M1].'
          : earlier && system.includes('surfacing insight cards')
          ? '[{"tag":"general","title":"From last time","body":"This came up in an earlier meeting.","sources":["M1"]}]'
          : asked
          ? 'Per the saved meetings: ' + (asked.match(/\[1\] Meeting "([^"]*)"/) || [])[1] + ' covers it [1].'
          : system.includes('follow-up email')
          ? (garbage ? 'Sure, here is an email.' : JSON.stringify({ subject: 'Follow-up: ' + ((body.messages.filter(m => m.role === 'user')[0].content.match(/^(?:Meeting|Project): (.*)$/m) || [])[1] || 'our meeting'), intro: 'Thank you all for your time. Here is what we agreed.', closing: 'Reply to me if anything is wrong or missing.' }))
          : system.includes('honest recap')
          ? (garbage ? 'Here is your recap, but not as JSON.' : JSON.stringify({
            summary: 'The team reviewed the release plan and assigned follow-ups.',
            decisions: ['Alex will send the release notes by Friday.'],
            open_questions: ['When will the customer review take place?'],
          }))
          : system.includes('Extract action items')
          ? (process.env.FLOW_PROVIDER_EXTRACT || '["Send the release notes by Friday","Schedule the customer review"]')
          : system.includes('surfacing insight cards')
            ? '[{"tag":"action","title":"Release notes","body":"Send the release notes by Friday."}]'
          : system.includes('direct question')
            ? (system.includes('Alex will send the release notes by Friday.')
              ? 'We agreed to send the release notes by Friday.'
              : 'I do not have the meeting discussion needed to answer that.')
            : 'OK';
        response.emit('data', JSON.stringify(anthropic
          ? { content: [{ type: 'text', text }] }
          : { choices: [{ message: { content: text } }], model: body.model }));
      }
      response.emit('end');
    });
  };
  return req;
};
