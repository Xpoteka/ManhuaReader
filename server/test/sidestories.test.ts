import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { numberedExtra, placeSideStories } from '../sidestories.ts';

let id = 0;
const ch = (number: number, title: string | null = null, published_at: string | null = null) => ({ id: ++id, number, title, label: `Chapter ${number}`, published_at, aside: undefined as boolean | undefined });
type C = ReturnType<typeof ch>;
const order = (list: C[]) => [...list].sort((a, b) => a.number - b.number).map((c) => c.label);

describe('side stories (1.47.0)', () => {
  test('names from titles, and titles that only look like it', () => {
    assert.deepEqual(numberedExtra('Side Story 21 { THE END }'), { name: 'Side Story', n: 21, rest: '{ THE END }' });
    assert.deepEqual(numberedExtra('Extra 5: Sanya And The Prince'), { name: 'Extra', n: 5, rest: 'Sanya And The Prince' });
    assert.deepEqual(numberedExtra('(Special Ep. #4)'), { name: 'Special', n: 4, rest: null });
    assert.deepEqual(numberedExtra('SIDE STORY 02'), { name: 'Side Story', n: 2, rest: null });
    for (const t of [null, 'Special Police', 'Extra Extra Large', 'Extra 02/25', 'Extra.150.5', 'Omake', 'Special 3 Kings', 'Spin-Off # 1-4', 'The Side Story 1'])
      assert.equal(numberedExtra(t), null, String(t));
  });

  test('Solo Leveling: 1.1 to 3.1 without a name, as many as the side stories, from after the ending', () => {
    const list = [
      ...[1, 2, 3, 4, 5].map((n) => ch(n, null, '2020-01-01')),
      ...[1, 2, 3].map((n) => ch(5 + n, `Side Story ${n}`, '2023-01-01')),
      ...[1, 2, 3].map((n) => ch(n + 0.1, null, '2026-06-25')),
      ch(3.2, null, '2026-06-25'),
      ch(4.5, null, '2020-01-02'),
    ];
    placeSideStories(list);
    assert.deepEqual(order(list), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 3.2', 'Chapter 4', 'Chapter 4.5', 'Chapter 5', 'Side Story 1', 'Side Story 2', 'Side Story 3', 'Side Story 1', 'Side Story 2', 'Side Story 3']);
    assert.deepEqual(list.filter((c) => c.aside).length, 3);
  });

  test('named ones that start again at 1 go behind the main story', () => {
    const list = [...[1, 2, 3, 4].map((n) => ch(n)), ch(1.1, 'Side Story 1: Rain'), ch(2.1, 'Side Story 2')];
    placeSideStories(list);
    assert.deepEqual(order(list), ['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Side Story 1', 'Side Story 2']);
    assert.equal(list[4].title, 'Rain');
  });

  test('extras between chapters, second halves and extras from before the ending stay in place', () => {
    const omake = [ch(1), ch(1.5, 'Omake'), ch(2), ch(2.5, 'Extra 2'), ch(3), ch(11.3, 'Side Story 3'), ch(12)];
    placeSideStories(omake);
    assert.deepEqual(order(omake), ['Chapter 1', 'Chapter 1.5', 'Chapter 2', 'Extra 2', 'Chapter 3', 'Side Story 3', 'Chapter 12']);
    const halves = [1, 1.1, 2, 2.1, 3, 3.1, 4].map((n) => ch(n, null, '2026-01-01'));
    placeSideStories(halves);
    assert.ok(halves.every((c) => !c.aside));
    const early = [ch(1, null, '2020-01-01'), ch(1.1, 'Extra 1', '2020-01-02'), ch(2, null, '2020-02-01'), ch(2.1, 'Extra 2', '2020-02-02'), ch(3, null, '2021-01-01')];
    placeSideStories(early);
    assert.ok(early.every((c) => !c.aside));
  });

  test('the same name in every volume keeps the chapter numbers', () => {
    const list = [ch(1), ch(1.5, 'Extra 1'), ch(2), ch(2.5, 'Extra 1')];
    placeSideStories(list);
    assert.deepEqual(order(list), ['Chapter 1', 'Chapter 1.5', 'Chapter 2', 'Chapter 2.5']);
    assert.equal(list[1].title, 'Extra 1');
  });

  test('an admin decides for one chapter', () => {
    const list = [ch(1), ch(1.1), ch(2), ch(2.1, 'Extra 1')];
    placeSideStories(list, new Map([[list[1].id, true], [list[3].id, false]]));
    assert.deepEqual(order(list), ['Chapter 1', 'Chapter 2', 'Chapter 2.1', 'Side Story 1.1']);
  });
});
