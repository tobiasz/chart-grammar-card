// The page's sync groups (src/chart/ui/sync.ts): one controller per group name while cards are in it, nothing left once
// the last card leaves, and a press outside every card of a group lets a pinned shared cursor go.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Element, testDocument } from '../../fixtures/dom.ts';
import { joinSync, syncGroups } from '../../../src/chart/ui/sync.ts';

const pinned = { anchor: 'value' as const, value: { x: new Date(0) }, source: 'pointer' as const, pinned: true };

describe('sync groups', () => {
  it('shares a controller by group name; other groups are apart', () => {
    const a = joinSync('living-room', new Element('div'));
    const b = joinSync('living-room', new Element('div'));
    const c = joinSync('garage', new Element('div'));
    assert.equal(a.controller, b.controller);
    assert.notEqual(a.controller, c.controller);
    assert.deepEqual(syncGroups().sort(), ['garage', 'living-room']);
    for (const m of [a, b, c]) m.leave();
  });

  it('drops a group with its last card, and its document listener; leaving twice is once', () => {
    const before = testDocument.listeners('pointerdown');
    const a = joinSync('room', new Element('div'));
    const b = joinSync('room', new Element('div'));
    assert.equal(testDocument.listeners('pointerdown'), before + 1, 'one listener per group');
    a.leave();
    a.leave();
    assert.deepEqual(syncGroups(), ['room'], 'b is still in it');
    b.leave();
    assert.deepEqual(syncGroups(), []);
    assert.equal(testDocument.listeners('pointerdown'), before);
    const again = joinSync('room', new Element('div'));
    assert.notEqual(again.controller, a.controller, 'a new group starts without old state');
    again.leave();
  });

  it('a press outside every card of the group lets a pinned cursor go; inside one it stays', () => {
    const boxA = new Element('div');
    const boxB = new Element('div');
    const a = joinSync('room', boxA);
    const b = joinSync('room', boxB);
    a.controller.setState(pinned);
    testDocument.dispatch('pointerdown', [new Element('svg'), boxB, new Element('ha-card')]);
    assert.equal(a.controller.getState(), pinned, 'pressed in a card of the group');
    testDocument.dispatch('pointerdown', [new Element('button')]);
    assert.equal(a.controller.getState(), null);
    a.controller.setState({ ...pinned, pinned: false });
    testDocument.dispatch('pointerdown', [new Element('button')]);
    assert.equal(a.controller.getState()?.pinned, false, 'an unpinned cursor is the hosts’ own');
    a.leave();
    b.leave();
  });
});
