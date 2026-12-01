import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isReelRequest, pickGroups, requestFor, toolsFor } from '../bridge/engine-free.mjs'

test('a reel is one make_reel call: single clips and pictures are not offered for it', () => {
  for (const q of ['make a 2-scene AI video reel of a lion in a suit', 'make a video in three scenes about coffee', 'create a reel about my trip']) {
    assert.ok(isReelRequest(q), q)
    const tools = Object.keys(requestFor(q).options.tools)
    assert.ok(tools.includes('make_reel'), `${q}: make_reel offered`)
    assert.ok(!tools.includes('generate_video_clip') && !tools.includes('generate_image'), `${q}: ${tools.join(',')}`)
  }
  // A single clip or picture still gets its own tool.
  assert.ok(!isReelRequest('generate a short video clip of a cat'))
  assert.ok(Object.keys(requestFor('generate a short video clip of a cat').options.tools).includes('generate_video_clip'))
  assert.ok(Object.keys(requestFor('generate an image of a red car').options.tools).includes('generate_image'))
})

test("every tool's schema, as sent to the local model, is valid: each input has an object schema", () => {
  // One question per group, so every group's tools are built and checked.
  const questions = ['whatsapp message', 'open the browser tab', 'open a file', 'make a reel', 'search the web',
    'convert currency', 'news', 'show on screen', 'change the theme', 'change your voice', 'instagram link', 'look at the camera', 'remind me']
  const bad = []
  const walk = (js, where) => {
    if (!js || typeof js !== 'object') return
    if (js.properties) {
      for (const [name, schema] of Object.entries(js.properties)) {
        if (!schema || typeof schema !== 'object' || Array.isArray(schema)) bad.push(`${where}.${name}`)
        else walk(schema, `${where}.${name}`)
      }
    }
    if (js.items) walk(js.items, `${where}[]`)
    for (const k of ['anyOf', 'oneOf', 'allOf']) for (const s of js[k] ?? []) walk(s, where)
  }
  let n = 0
  for (const q of questions) {
    for (const [name, t] of Object.entries(toolsFor(q).tools)) {
      const js = t.inputSchema?.jsonSchema
      if (js) { n++; walk(js, name) }
    }
  }
  assert.ok(n > 50, `checked ${n} schemas`)
  assert.deepEqual(bad, [])
})
import { currencyCode } from '../bridge/extras.mjs'

test('currency names a small model may send become codes', () => {
  assert.equal(currencyCode('US dollars'), 'USD')
  assert.equal(currencyCode('Indian rupees'), 'INR')
  assert.equal(currencyCode('euros'), 'EUR')
  assert.equal(currencyCode('Australian dollar'), 'AUD')
  assert.equal(currencyCode('gbp'), 'GBP')
  assert.equal(currencyCode('JPY'), 'JPY')
})

// Stand-in groups with the rough token sizes of the real ones.
const groups = {
  assistant: { tokens: 1600 }, pc: { tokens: 5000 }, chrome: { tokens: 2300 }, whatsapp: { tokens: 900 },
  creator: { tokens: 4000 }, customize: { tokens: 2100 }, extras: { tokens: 1300 }, news: { tokens: 400 },
  display: { tokens: 4200 }, skills: { tokens: 1400 }, social: { tokens: 400 }, ui: { tokens: 3200 }, vision: { tokens: 900 },
}

test('a question gets the always-on tools plus the groups its words point to', () => {
  assert.deepEqual(pickGroups('send a whatsapp message to Ravi', groups), ['assistant', 'whatsapp'])
  assert.deepEqual(pickGroups('make a reel about breakfast', groups), ['assistant', 'creator'])
  assert.deepEqual(pickGroups('convert 50 dollars to rupees', groups), ['assistant', 'extras'])
  assert.deepEqual(pickGroups('change the theme to red', groups), ['assistant', 'ui'])
  // Making a website is the creator's job, even with words in between; the
  // browser tools may come too, after it.
  assert.equal(pickGroups('create a simple one-page website for a coffee shop', groups)[1], 'creator')
  assert.equal(pickGroups('build me a portfolio website', groups)[1], 'creator')
  const visit = pickGroups('open the amazon website', groups)
  assert.ok(visit.includes('chrome') && !visit.includes('creator'), visit.join(','))
})

test('the local-time line the bridge adds does not pick tools', () => {
  assert.deepEqual(pickGroups('[Local time: Sunday, 9:10 pm (2026-11-29T21:10)]\nremind me at 7', groups), ['assistant'])
})

test('a question that names nothing gets the PC and the web', () => {
  assert.deepEqual(pickGroups('hmm', groups), ['assistant', 'pc', 'skills'])
})

test('groups stay within the token budget, and a group switched off is never picked', () => {
  const picked = pickGroups('open the video folder, make a reel and show it on screen', groups, 9000)
  const used = picked.filter((n) => n !== 'assistant').reduce((n, g) => n + groups[g].tokens, 0)
  assert.ok(used <= 9000, `used ${used}`)
  const { whatsapp, ...noWhatsapp } = groups
  assert.ok(!pickGroups('send a whatsapp message', noWhatsapp).includes('whatsapp'))
})
