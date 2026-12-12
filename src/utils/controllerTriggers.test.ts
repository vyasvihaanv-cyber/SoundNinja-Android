import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatControllerBinding,
  midiMessageToBinding,
  midiNoteName,
  parseControllerBinding,
} from './controllerTriggers.ts'

describe('controllerTriggers', () => {
  it('converts MIDI Note On and CC press messages into canonical bindings', () => {
    // Ch 1 Note On C4 (60) velocity 100
    assert.equal(midiMessageToBinding([0x90, 60, 100]), 'midi:ch1:note60')
    // Note On velocity 0 is Note Off -> ignored
    assert.equal(midiMessageToBinding([0x90, 60, 0]), null)
    // Ch 3 CC 64 value 127 -> pressed
    assert.equal(midiMessageToBinding([0xb2, 64, 127]), 'midi:ch3:cc64')
    // CC released (< 64) -> ignored
    assert.equal(midiMessageToBinding([0xb2, 64, 0]), null)
  })

  it('parses and formats MIDI and Gamepad bindings cleanly', () => {
    assert.equal(midiNoteName(60), 'C4')
    assert.deepEqual(parseControllerBinding('midi:ch1:note60'), {
      kind: 'midi-note',
      channel: 1,
      number: 60,
    })
    assert.equal(formatControllerBinding('midi:ch1:note60'), 'MIDI Ch1 · C4')
    assert.equal(formatControllerBinding('midi:ch2:cc10'), 'MIDI Ch2 · CC10')
    assert.equal(formatControllerBinding('gp:btn0'), 'Gamepad · Btn 1')
    assert.equal(parseControllerBinding('invalid'), null)
  })
})
