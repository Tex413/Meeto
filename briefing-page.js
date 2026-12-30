'use strict';
/* global createSpokenAudio, BriefingClient */

// The briefing screen: devices, buttons and server calls. Speech is turned into text by the same
// /transcribe (Whisper) the meeting screen uses, and spoken by the same local Piper voice.
(function briefingPage() {
  const PIPER_VOICE = 'en_US-norman-medium'; // the meeting screen's voice (index.html)
  const $ = id => document.getElementById(id);
  const today = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  let overview = null;
  let session = null; // { id, kind, spoken }
  let mic = null; // { stream, context, consentId, sessionId }
  let micRequest = 0; // bumped whenever the microphone must stay off
  let turn = null; // the utterance being transcribed: { parts, chain }

  function showError(message) {
    $('error').textContent = message || '';
    $('error').hidden = !message;
  }

  async function callServer(path, body) {
    const response = await fetch(path, body === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || data.error || 'The server refused the request.');
    return data;
  }

  // Buttons and speech both come through here, so a failure is always shown.
  const guard = action => (...args) => {
    showError('');
    return Promise.resolve(action(...args)).catch(error => showError(error.message));
  };

  // ── voice and avatar ──────────────────────────────────────────
  let piperSession = null;
  async function synthesize(text) {
    const piper = await import('/vendor/piper/piper-tts-web.js');
    if (!piperSession) {
      piperSession = piper.TtsSession.create({ voiceId: PIPER_VOICE, wasmPaths: {
        onnxWasm: location.origin + '/vendor/onnxruntime-web/',
        piperWasm: piper.WASM_BASE + '.wasm',
        piperData: piper.WASM_BASE + '.data',
      } }).catch(error => { piperSession = null; throw error; });
    }
    return (await piperSession).predict(text);
  }

  const envelopes = new Map(); // clip URL -> mouth levels
  let lipContext = null;
  let pendingEnvelope = null;

  // Lip sync from the clip's own loudness. Without it (decoding failed) the mouth still moves.
  async function withEnvelope(text) {
    const wav = await synthesize(text);
    try {
      lipContext ||= new AudioContext();
      const audio = await lipContext.decodeAudioData(await wav.arrayBuffer());
      pendingEnvelope = BriefingClient.lipEnvelope(audio.getChannelData(0), audio.sampleRate);
    } catch (error) {
      console.warn('Lip sync unavailable for this clip:', error.message);
      pendingEnvelope = null;
    }
    return wav;
  }

  let avatar = BriefingClient.createAvatar({ figure: $('avatar'), mouth: $('mouth'), label: $('state') });
  const setState = name => avatar.setState(name || (mic ? 'listening' : 'ready'));

  // The installed Avatomic character stands where the drawing was. Only its animation is used: its own
  // speech bubble and ask box are hidden (briefing.html), so it never calls a model.
  let characterRequested = false;
  async function loadCharacter() {
    const { createAvatomic } = await import('/vendor/avatomic/avatomic.js');
    const figure = $('avatar');
    const character = await createAvatomic({
      wasmUrl: '/vendor/avatomic/avatomic.wasm', packUrl: '/vendor/avatomic/robot.avpack', proxyUrl: '', height: 160,
      onEvent: event => { if (event.kind === 'state_changed') figure.dataset.character = event.state; },
    });
    character.attend();
    const canvas = document.querySelector('.av-canvas');
    let placed = '';
    // The character is positioned on the window, so it follows the drawing's box as the page moves.
    (function follow() {
      const box = figure.getBoundingClientRect();
      const x = Math.round(box.x + (box.width - canvas.offsetWidth) / 2), y = Math.round(box.y);
      if (placed !== `${x},${y}`) { placed = `${x},${y}`; character.place(x, y); }
      requestAnimationFrame(follow);
    })();
    figure.style.visibility = 'hidden';
    avatar = BriefingClient.createCharacterAvatar({ character, label: $('state') });
    setState(speaker.busy() ? 'speaking' : undefined);
  }

  let playingAudio = null;
  let frame = 0;
  function animate() {
    cancelAnimationFrame(frame); // one loop, however many sentences start
    if (!playingAudio || playingAudio.paused || playingAudio.ended) { avatar.stop(); return; }
    const envelope = envelopes.get(playingAudio.src);
    const level = envelope ? BriefingClient.mouthAt(envelope, playingAudio.currentTime)
      : Math.abs(Math.sin(playingAudio.currentTime * 12));
    avatar.setMouthLevel(level);
    frame = requestAnimationFrame(animate);
  }

  const audio = createSpokenAudio({
    synthesize: withEnvelope,
    createAudio: url => {
      playingAudio = new Audio(url);
      if (pendingEnvelope) envelopes.set(playingAudio.src, pendingEnvelope);
      return playingAudio;
    },
    createUrl: wav => URL.createObjectURL(wav),
    revokeUrl: url => { envelopes.delete(url); URL.revokeObjectURL(url); },
    storage: localStorage,
    onPlaying: () => { setState('speaking'); animate(); },
    onIdle: () => { avatar.stop(); setState(); },
    log: message => {
      console.log(message);
      if (message.startsWith('Piper TTS failed')) showError('The voice could not be played. The words are shown on screen.');
    },
  });
  const speaker = BriefingClient.createSpeaker({ audio });

  function say(lines) {
    if (session) session.spoken = lines.join(' ');
    speaker.say(lines).catch(error => showError('The voice could not be played: ' + error.message));
  }

  function renderMute() {
    const muted = audio.isMuted();
    $('mute').classList.toggle('on', muted);
    $('mute').setAttribute('aria-pressed', String(muted));
    $('mute').querySelector('span').textContent = muted ? 'Unmute voice' : 'Mute voice';
  }

  // ── conversation ──────────────────────────────────────────────
  function addLine(role, text) {
    const item = document.createElement('li');
    item.className = role;
    item.textContent = text;
    $('log').appendChild(item);
    $('log').scrollTop = $('log').scrollHeight;
  }

  function renderMetrics(facts) {
    const metrics = [
      ['Meetings', facts.meetings.length], ['Open items', facts.open.length], ['Overdue', facts.overdue.length],
      ['Decisions', facts.recapsMissing ? 'n/a' : facts.decisions.length],
    ];
    $('metrics').replaceChildren(...metrics.map(([label, value]) => {
      const box = document.createElement('div');
      box.className = 'metric';
      const figure = document.createElement('b');
      figure.textContent = value;
      box.append(figure, label);
      return box;
    }), ...facts.gaps.map(gap => {
      const note = document.createElement('p');
      note.className = 'alert';
      note.style.gridColumn = '1 / -1';
      note.textContent = gap;
      return note;
    }));
  }

  const stamp = iso => { $('asOf').textContent = 'As of ' + new Date(iso).toLocaleString(); };

  async function send(body) {
    if (!session) return;
    const id = session.id;
    speaker.stop();
    const result = await callServer('/briefing/turn', { sessionId: id, today: today(), ...body });
    if (session?.id !== id) return; // ended while the answer was on its way
    if (body.text) addLine('user', body.text);
    else addLine('user', body.accept ? 'Save' : 'Discard');
    stamp(result.asOf);
    $('confirmRow').hidden = !result.pending;
    session.pending = result.pending?.id || null;
    showNext(result.recap.nextAt);
    if (result.reply) {
      addLine('assistant', result.reply);
      // Someone who has started talking again is not spoken over; the answer stays on screen.
      if (!turn) say([result.reply]);
    }
    await refresh();
  }

  async function start() {
    speaker.stop();
    micOff(true);
    const kind = $('kind').value;
    const result = await callServer('/briefing/start', {
      kind, projectId: $('project').value || null, today: today(), tzOffset: new Date().getTimezoneOffset(),
    });
    session = { id: result.sessionId, kind, spoken: '' };
    $('liveTitle').textContent = kind === 'weekly' ? 'Weekly briefing' : 'Daily briefing';
    $('log').replaceChildren();
    $('live').hidden = false;
    $('recap').hidden = true;
    $('confirmRow').hidden = true;
    $('mic').disabled = false;
    renderMetrics(result.facts);
    stamp(result.facts.asOf);
    result.lines.forEach(line => addLine('assistant', line));
    say(result.lines);
    await refresh();
  }

  async function end() {
    if (!session) return;
    micOff(true);
    speaker.stop();
    const result = await callServer('/briefing/end', { sessionId: session.id });
    session = null;
    $('live').hidden = true;
    $('mic').disabled = true;
    $('recap').hidden = false;
    $('recapText').textContent = result.text + (result.kept ? '' : ' History is off, so nothing was kept.');
    speaker.say([result.text]).catch(error => showError(error.message));
    await refresh();
  }

  // ── microphone ────────────────────────────────────────────────
  function renderMic() {
    $('mic').classList.toggle('on', !!mic);
    $('mic').querySelector('span').textContent = mic ? 'Mic on · turn off' : 'Turn mic on';
    if (!speaker.busy()) setState();
  }

  function micOff(withdraw) {
    micRequest += 1;
    $('consent').hidden = true;
    $('heard').textContent = '';
    turn = null;
    if (!mic) return;
    const { stream, context, sessionId } = mic;
    mic = null;
    stream.getTracks().forEach(track => track.stop());
    context.close().catch(error => console.warn(error.message));
    renderMic();
    if (withdraw) guard(callServer)('/briefing/consent/withdraw', { sessionId });
  }

  function askConsent() {
    if (!session) return;
    $('announcement').textContent = overview.announcement;
    $('agreed').checked = false;
    $('consent').hidden = false;
    say([overview.announcement]);
    $('confirmer').focus();
  }

  async function micOn() {
    const request = ++micRequest;
    const sessionId = session.id;
    const { consentId } = await callServer('/briefing/consent', {
      sessionId, confirmer: $('confirmer').value, everyoneAgreed: $('agreed').checked,
    });
    speaker.stop();
    $('consent').hidden = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (error) {
      await callServer('/briefing/consent/withdraw', { sessionId });
      throw new Error(error.name === 'NotAllowedError'
        ? 'Microphone access was refused. Allow it in your browser, or type your questions.'
        : `The microphone could not be opened (${error.name}). You can type your questions.`);
    }
    if (request !== micRequest) { stream.getTracks().forEach(track => track.stop()); return; }
    const context = new AudioContext({ sampleRate: 16000 });
    mic = { stream, context, consentId, sessionId };
    listen(mic);
    renderMic();
  }

  function toBase64(samples) {
    const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  }

  function listen(active) {
    const detector = BriefingClient.createTurnDetector({
      sampleRate: active.context.sampleRate,
      isAssistantSpeaking: () => speaker.busy(),
      onSpeechStart: () => {
        speaker.stop(); // barge-in: silent before a word of it is transcribed
        setState('listening');
        turn = { parts: [], chain: Promise.resolve() };
      },
      onSegment: samples => {
        const mine = turn;
        if (!mine) return;
        mine.chain = mine.chain.then(guard(async () => {
          if (mic !== active) return;
          const { text } = await callServer('/transcribe', {
            source: 'briefing', sessionId: active.sessionId, consentId: active.consentId,
            audio: toBase64(samples), sampleRate: active.context.sampleRate,
          });
          // Whisper writes bracketed notes such as [BLANK_AUDIO] for silence.
          const heard = String(text || '').replace(/\[[^\]]*\]|\([^)]*\)/g, '').trim();
          if (heard) mine.parts.push(heard);
          if (mic === active) $('heard').textContent = mine.parts.join(' ');
        }));
      },
      onTurnEnd: () => {
        const mine = turn;
        if (!mine) return;
        turn = null;
        mine.chain = mine.chain.then(guard(async () => {
          const text = mine.parts.join(' ').slice(0, 1000);
          if (mic !== active) return;
          $('heard').textContent = '';
          if (text && !BriefingClient.isEcho(text, session?.spoken || '')) await send({ text });
        }));
      },
    });
    const source = active.context.createMediaStreamSource(active.stream);
    const processor = active.context.createScriptProcessor(1024, 1, 1);
    processor.onaudioprocess = event => {
      if (mic !== active || (speaker.busy() && !$('bargeIn').checked)) {
        turn = null; // the utterance is dropped, so it must not count as someone still talking
        return detector.reset();
      }
      return detector.push(event.inputBuffer.getChannelData(0));
    };
    source.connect(processor);
    processor.connect(active.context.destination); // silent: nothing is written to the output
  }

  // ── history, settings, schedule ───────────────────────────────
  function showNext(at) {
    $('next').textContent = at ? 'Next briefing: ' + new Date(at).toLocaleString() : 'No next briefing is scheduled.';
    $('nextRow').hidden = !at;
    $('nextRow').dataset.at = at || '';
  }

  function renderHistory(history) {
    $('noHistory').hidden = history.length > 0;
    $('history').replaceChildren(...history.map(entry => {
      const row = document.createElement('li');
      const text = document.createElement('div');
      text.textContent = `${entry.kind === 'weekly' ? 'Weekly' : 'Daily'} · ${new Date(entry.started_at).toLocaleString()}`;
      const saved = document.createElement('ul');
      saved.className = 'plain';
      for (const line of [...entry.decisions.map(d => 'Decision: ' + d),
        ...entry.actions.map(a => `Action: ${a.text}${a.owner ? ' · ' + a.owner : ''}${a.due ? ' · due ' + a.due : ''}`)]) {
        const item = document.createElement('li');
        item.textContent = line;
        saved.appendChild(item);
      }
      text.appendChild(saved);
      const remove = document.createElement('button');
      remove.className = 'danger';
      remove.textContent = 'Delete';
      remove.title = 'Delete this briefing and what it recorded';
      remove.onclick = guard(async () => {
        if (!confirm('Delete this briefing and what it recorded?')) return;
        if (entry.id === session?.id) closeSession();
        await callServer('/briefing/delete', { sessionId: entry.id });
        await refresh();
      });
      row.append(text, remove);
      return row;
    }));
  }

  function closeSession() {
    micOff(false);
    speaker.stop();
    session = null;
    $('live').hidden = true;
    $('mic').disabled = true;
  }

  async function refresh() {
    overview = await callServer('/briefing/overview');
    if (overview.character && !characterRequested) {
      characterRequested = true;
      loadCharacter().catch(error => console.warn('The character could not be loaded:', error.message));
    }
    for (const key of ['bargeIn', 'keepHistory', 'useLocalAi']) $(key).checked = overview.settings[key];
    $('useLocalAi').disabled = !overview.localAiAvailable;
    const chosen = $('project').value;
    $('project').replaceChildren(new Option('All my meetings', ''),
      ...overview.projects.map(p => new Option(p.name, String(p.id))));
    $('project').value = chosen;
    showNext(overview.nextAt);
    renderHistory(overview.history);
  }

  // ── wiring ────────────────────────────────────────────────────
  $('start').onclick = guard(start);
  $('end').onclick = guard(end);
  $('stopTalking').onclick = () => speaker.stop();
  $('mute').onclick = () => { audio.setMuted(!audio.isMuted()); renderMute(); };
  $('mic').onclick = guard(() => (mic ? micOff(true) : askConsent()));
  $('consentYes').onclick = guard(micOn);
  $('consentNo').onclick = () => micOff(false);
  $('ask').onsubmit = event => {
    event.preventDefault();
    const text = $('text').value.trim();
    if (!text) return;
    $('text').value = '';
    guard(send)({ text });
  };
  $('tomorrow').onclick = guard(() => send({ text: 'Schedule the next briefing tomorrow at 9' }));
  $('save').onclick = guard(() => send({ confirm: session.pending, accept: true }));
  $('discard').onclick = guard(() => send({ confirm: session.pending, accept: false }));
  $('ics').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([BriefingClient.briefingIcs($('nextRow').dataset.at, $('kind').value)],
      { type: 'text/calendar' }));
    link.download = 'next-briefing.ics';
    link.click();
    URL.revokeObjectURL(link.href);
  };
  for (const key of ['bargeIn', 'keepHistory', 'useLocalAi']) {
    $(key).onchange = guard(async () => {
      await callServer('/briefing/settings', { [key]: $(key).checked });
      // The announcement describes these settings, so people are asked again.
      if (key !== 'bargeIn') micOff(true);
      await refresh();
    });
  }
  $('deleteAll').onclick = guard(async () => {
    if (!confirm('Delete every saved briefing, with its decisions and action items?')) return;
    closeSession();
    await callServer('/briefing/delete', { all: true });
    await refresh();
  });
  window.addEventListener('pagehide', () => micOff(false));

  renderMute();
  setState();
  guard(refresh)();
})();
