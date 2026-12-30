'use strict';

// Browser logic of the spoken briefing that needs no page: finding speech in the microphone signal,
// speaking sentence by sentence so it can be interrupted, and the avatar's mouth movement. Served as
// /briefing-client.js and loaded by the tests in Node.
(function expose(root) {
  const DEFAULTS = {
    threshold: 0.015, speakingThreshold: 0.04, // louder while the assistant talks, so its echo is not heard
    onsetMs: 120, segmentPauseMs: 500, endMs: 1400, maxSegmentMs: 8000, preRollMs: 300,
  };

  const rms = frame => Math.sqrt(frame.reduce((sum, x) => sum + x * x, 0) / (frame.length || 1));

  function join(frames) {
    const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
    let at = 0;
    for (const frame of frames) { out.set(frame, at); at += frame.length; }
    return out;
  }

  // Cuts the signal into speech segments as the person talks, so text appears before they finish.
  // onSpeechStart fires first: it is what interrupts the assistant.
  function createTurnDetector({ sampleRate, onSpeechStart, onSegment, onTurnEnd, isAssistantSpeaking = () => false, ...options }) {
    const cfg = { ...DEFAULTS, ...options };
    let speaking = false;
    let frames = [];
    let lead = []; // recent frames kept so the first syllable is not clipped
    let onset = 0;
    let silence = 0;
    let length = 0;
    let voiced = false;

    const ms = frame => (frame.length / sampleRate) * 1000;

    function flush() {
      if (voiced) onSegment(join(frames));
      frames = [];
      length = 0;
      voiced = false;
    }

    function reset() {
      speaking = false;
      frames = [];
      lead = [];
      onset = silence = length = 0;
      voiced = false;
    }

    function push(samples) {
      const frame = Float32Array.from(samples); // the audio engine reuses its buffer
      const loud = rms(frame) >= (isAssistantSpeaking() ? cfg.speakingThreshold : cfg.threshold);
      if (!speaking) {
        lead.push(frame);
        onset = loud ? onset + ms(frame) : 0;
        while (lead.reduce((n, f) => n + ms(f), 0) > cfg.preRollMs + onset) lead.shift();
        if (onset < cfg.onsetMs) return;
        speaking = true;
        frames = lead;
        length = frames.reduce((n, f) => n + ms(f), 0);
        lead = [];
        voiced = true;
        silence = 0;
        onSpeechStart();
        return;
      }
      frames.push(frame);
      length += ms(frame);
      silence = loud ? 0 : silence + ms(frame);
      if (loud) voiced = true;
      if (silence >= cfg.endMs) {
        flush();
        reset();
        onTurnEnd();
      } else if (silence >= cfg.segmentPauseMs || length >= cfg.maxSegmentMs) {
        flush();
      }
    }

    return { push, reset };
  }

  // Short pieces start sooner and stop cleanly.
  function splitSentences(lines) {
    return lines.flatMap(line => String(line).match(/[^.!?;]+(?:[.!?;]+(?=\s|$)|$)|[^.!?;]*[.!?;]+/g) || [])
      .map(s => s.trim()).filter(Boolean);
  }

  // audio: createSpokenAudio()'s result. say() replaces whatever is being said.
  function createSpeaker({ audio, onDone = () => {} }) {
    let generation = 0;
    let busy = false;

    function stop() {
      generation += 1;
      busy = false;
      audio.stop();
    }

    async function say(lines) {
      stop();
      const mine = generation;
      busy = true;
      for (const sentence of splitSentences(lines)) {
        if (mine !== generation || audio.isMuted()) break;
        const clip = await audio.speak(sentence);
        if (clip) await clip.done;
      }
      if (mine !== generation) return;
      busy = false;
      onDone();
    }

    return { say, stop, busy: () => busy };
  }

  const words = text => String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

  // True when what was "heard" is the assistant's own voice coming back through the speakers. Short
  // phrases are never treated as echo, so "stop" or "who owns it" always get through.
  function isEcho(heard, spoken) {
    const said = words(heard);
    if (said.length < 5) return false;
    return (' ' + words(spoken).join(' ') + ' ').includes(' ' + said.join(' ') + ' ');
  }

  // Mouth openness (0-1) for every 50 ms of a clip.
  function lipEnvelope(samples, sampleRate) {
    const step = Math.max(1, Math.round(sampleRate / 20));
    const levels = [];
    for (let at = 0; at < samples.length; at += step) levels.push(rms(samples.subarray(at, at + step)));
    const peak = Math.max(...levels, 0.01);
    return levels.map(level => Math.min(1, level / peak));
  }

  const mouthAt = (envelope, seconds) => envelope[Math.floor(seconds * 20)] || 0;

  // The on-screen assistant. Its states and mouth level are all the page tells it, so another character
  // can replace this drawing without changing the conversation.
  function createAvatar({ figure, mouth, label }) {
    function setMouthLevel(level) {
      const height = 3 + Math.min(1, Math.max(0, level)) * 14;
      mouth.setAttribute('height', String(height));
      mouth.setAttribute('y', String(73.5 - height / 2));
    }
    function setState(name) {
      figure.setAttribute('class', name);
      label.textContent = 'AI assistant · ' + name;
    }
    return { setState, setMouthLevel, stop: () => setMouthLevel(0) };
  }

  // The same states shown by an Avatomic character. It has a talk cycle but takes no mouth level.
  function createCharacterAvatar({ character, label }) {
    let state = '';
    function setState(name) {
      state = name;
      label.textContent = 'AI assistant · ' + name;
      if (name === 'speaking') character.talk();
      else if (name === 'listening') character.listening();
      else character.attend();
    }
    function stop() {
      if (state !== 'speaking') return;
      state = '';
      character.attend();
    }
    return { setState, setMouthLevel: () => {}, stop };
  }

  // A calendar file for the next briefing; `at` is the listener's local time, YYYY-MM-DDTHH:MM.
  function briefingIcs(at, kind) {
    const start = at.replace(/[-:]/g, '') + '00';
    const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Meeteor//Briefing//EN', 'BEGIN:VEVENT',
      `UID:briefing-${start}@meeteor`, 'DTSTAMP:' + stamp, 'DTSTART:' + start, 'DURATION:PT15M',
      `SUMMARY:${kind === 'weekly' ? 'Weekly' : 'Daily'} briefing`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  }

  const exported = {
    createTurnDetector, createSpeaker, splitSentences, isEcho, lipEnvelope, mouthAt, createAvatar, createCharacterAvatar,
    briefingIcs,
  };
  if (typeof module === 'object' && module.exports) module.exports = exported;
  else root.BriefingClient = exported;
})(globalThis);
