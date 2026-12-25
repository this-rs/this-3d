# What comes from outside

A scene, a model, a saved game, a message: whatever a host reads from a file or a network
may be cut, damaged, or written by somebody who read another page. The engine takes it, or
says what is wrong with it, before anything of it is used. It does not stumble over it,
wait for it, write into it, or go on with half of it.

`cd web && node --test test/malformed-input.test.mjs` holds it to that, for 33 kinds of
document and 10 of bytes: scenes and worlds, checkpoints, journals and what a world lets be
seen, the records of a catalogue, compositions, edits, cinematics, graphs of poses, stories,
ropes, films, lakes, sand, cloths and tanks, bindings and what a device sends, sounds, letters,
where one may walk, trials, meshes and figures with their strokes; models, tiles of ground,
packs of levels, messages in both codecs.

- Each has one thing in it lost, turned into another, or out of all proportion: a list of five
  thousand, lists in one another a hundred thousand deep, 10³⁰⁸, a name of 200,000 letters,
  `__proto__`, a number that is none. Bytes are cut, stretched, flipped, moved. From a seed:
  what goes wrong once can be drawn again (`web/support/hostile.mjs`). The list without an end
  is besides put in twelve places of each, whatever the seed.
- It is taken, or refused with an error whose words are the engine's. *Cannot read properties
  of undefined* is the code going astray, and fails the test; so does one that lasts three
  seconds, and a document that somebody wrote into.
- Then the same document as it was is taken again.

Every run has 160 of each, 320 for bytes. `HOSTILE=3000` has twenty times that: 150,750 in a
minute on 24 December 2026, 25,669 of them taken and 125,081 refused. Two worlds that are coupled
were not among them: they need a module built from Rust, which the runs of CI have.

## What it found

- **A checkpoint whose bytes were damaged was taken**, two times out of three: 275 of 400
  with one bit flipped or a part lost gave a world, and not the one that was saved. Nobody
  was told. The state of the physics has a **seal** now, over its bytes and over what binds
  them to the world (`web/src/seal.js`), and any change of one word is refused. A row of that
  binding that named no body used to be given the first of them.
- A checkpoint of an earlier build has no seal. What can be looked at in it is, and
  [its migration](checkpoint-producer.md) has to be asked for as before.
- An actor without a size could be put in a `PhysicsWorld`; a clip that moves nothing could
  be approved; a batch of edits nested without end was refused with the words of the
  JavaScript engine.

- **The witness wrote in its own list without an end.** The first case that went into it left it
  short for all that came after, and the run said that nothing stumbles. Nobody writes in it
  now, and it found five that did: a journal, compositions, a story, a trial that was kept, the
  effects of a scene. They were copied, or named in a refusal, before anybody had looked how
  deep they go.
- What edits a mesh was not among the kinds. A face that is none, an edge that is no pair or a
  part of number 10³⁰⁸ were refused in the words of JavaScript.

## Limits

- The seal tells damage, and not intent: whoever writes a state can write its seal. A
  checkpoint is to be taken from those who are trusted with the world. What strangers send
  goes through [a session](world-session.md), which reads commands and never states.
- What is well formed can still be absurd: a cat of a thousand metres is a cat.
- Code is not a document. That of a module runs [in a cell](world-modules.md) or is trusted.
- The state of a rope, a lake or a film is made of numbers that anyone may read and change.
  They are looked at one by one, and have no seal.
