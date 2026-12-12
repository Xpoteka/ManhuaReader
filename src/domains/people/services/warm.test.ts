import { describe, expect, it, vi } from 'vitest';

import type { Client } from '@/shared/api/client';
import type { PersonBrief, PersonPage } from '../model/types';
import { cached } from '@/shared/api/cache';
import { completePerson, knownPerson, pageFromBrief, personKey, personLayout, rememberPerson, warmPeople, warmPerson } from './warm';

const brief = (id: number, name = `Person ${id}`): PersonBrief => ({
  id,
  name,
  native: null,
  kind: 'person',
  roles: ['Story'],
  author: true,
  artist: false,
  works: 2,
  image: `/api/people/${id}/picture?v=1&sizes=s`,
});

const page = (id: number, details: PersonPage['details']): PersonPage => ({
  ...pageFromBrief(brief(id)),
  details,
  description: details === 'ready' ? 'About them' : null,
});

/** A server that has looked up the people in `ready` and is still looking up the others. */
function fakeClient(ready: Set<number>) {
  const calls: string[] = [];
  const client = {
    person: vi.fn(async (id: number, wait = 0, ahead = false) => {
      calls.push(`${id} wait=${wait}${ahead ? ' ahead' : ''}`);
      if (id < 0) throw new Error('offline');
      if (wait > 0) ready.add(id); // the request that waits comes back when the look-up is done
      return page(id, ready.has(id) ? 'ready' : 'pending');
    }),
  };
  return { client: client as unknown as Client, calls };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('pages made ready before they are opened', () => {
  it('opens on what a list knew of somebody', () => {
    const { client } = fakeClient(new Set());
    expect(knownPerson(client, 7)).toBeNull();
    rememberPerson(client, brief(7, 'Writer A'));
    const p = pageFromBrief(knownPerson(client, 7)!);
    expect(p.name).toBe('Writer A');
    expect(p.image).toBe('/api/people/7/picture?v=1&sizes=s');
    expect(p.details).toBe('pending');
    expect(p.works).toEqual([]);
    expect(knownPerson(null, 7)).toBeNull();
    rememberPerson(null, brief(8)); // signed out: nothing to keep it for
  });

  it('fetches a page when a finger lands on a name, and waits for details still on their way', async () => {
    const { client, calls } = fakeClient(new Set([1]));
    warmPerson(client, 1);
    await settle();
    expect(calls).toEqual(['1 wait=0']);
    expect(cached<PersonPage>(client, personKey(1))?.data.details).toBe('ready');
    // a second touch a moment later asks for nothing
    warmPerson(client, 1);
    await settle();
    expect(calls).toEqual(['1 wait=0']);

    // somebody the server hasn't looked up: the answer at once, then the request that waits
    warmPerson(client, 2);
    await settle();
    expect(calls.slice(1)).toEqual(['2 wait=0', '2 wait=20']);
    expect(cached<PersonPage>(client, personKey(2))?.data.description).toBe('About them');
    warmPerson(null, 3);
  });

  it('fetches the people of a series one after the other, for later', async () => {
    const { client, calls } = fakeClient(new Set([1, 2]));
    warmPeople(client, [1, 2, 3, 2, 1], 3);
    await settle();
    // each once, in order, marked as "for later"; then the one still being looked up
    expect(calls).toEqual(['1 wait=0 ahead', '2 wait=0 ahead', '3 wait=0 ahead', '3 wait=20 ahead']);
    expect(cached<PersonPage>(client, personKey(3))?.data.details).toBe('ready');
    // no more than asked for, and a failure stops nothing
    const other = fakeClient(new Set([5]));
    warmPeople(other.client, [-1, 5, 6, 7], 2);
    warmPeople(other.client, [], 2);
    await settle();
    expect(other.calls).toEqual(['-1 wait=0 ahead', '5 wait=0 ahead']);
  });

  it('shares the request that waits, and a page that opens asks on its own', async () => {
    const { client, calls } = fakeClient(new Set());
    const [a, b] = await Promise.all([completePerson(client, 4), completePerson(client, 4)]);
    expect(a).toBe(b);
    expect(calls).toEqual(['4 wait=20']);
    await completePerson(client, 4, true);
    expect(calls).toEqual(['4 wait=20', '4 wait=20 ahead']);
  });

  it('knows how big the page draws its pictures', () => {
    expect(personLayout(390)).toEqual({ portrait: 112, cover: 52 });
    expect(personLayout(1280)).toEqual({ portrait: 168, cover: 64 });
  });
});
