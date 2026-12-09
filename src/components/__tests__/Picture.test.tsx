import { act, render } from '@testing-library/react-native';

import { Client } from '@/lib/api';

import { Picture } from '../Picture';

type Shown = { source: { uri: string; cacheKey: string }; placeholder: { uri: string } | null; onError: () => void };

const mockSession: { client: Client | null } = { client: null };
const mockShown: Shown[] = [];

jest.mock('@/lib/session', () => ({ useSession: () => mockSession }));
jest.mock('expo-image', () => ({
  Image: (props: Shown) => {
    mockShown.push(props);
    return null;
  },
}));

const last = () => mockShown[mockShown.length - 1];
const face = '/api/people/9/picture?v=1&sizes=s';

beforeEach(() => {
  jest.useFakeTimers();
  mockSession.client = new Client('http://nas', 'tok');
  mockShown.length = 0;
});
afterEach(() => jest.useRealTimers());

describe('Picture', () => {
  it('loads the copy that fits, kept on the device under a key without the token', async () => {
    await render(<Picture path={face} width={44} />);
    expect(last().source).toEqual({ uri: `http://nas${face}&size=s&token=tok`, cacheKey: `http://nas${face}&size=s` });
    expect(last().placeholder).toBeNull();
  });

  it('shows the small copy first only where asked to', async () => {
    await render(<Picture path={face} width={160} preview />);
    expect(last().source.uri).toBe(`http://nas${face}&token=tok`);
    expect(last().placeholder?.uri).toBe(`http://nas${face}&size=s&token=tok`);
    mockShown.length = 0;
    await render(<Picture path={face} width={160} />);
    expect(last().placeholder).toBeNull();
  });

  it('tries a failed picture once more, then says it is gone', async () => {
    const gone = jest.fn();
    await render(<Picture path={face} width={44} onGone={gone} />);
    const before = mockShown.length;
    await act(async () => last().onError());
    expect(mockShown.length).toBe(before); // nothing yet: the second try comes a moment later
    await act(async () => {
      jest.advanceTimersByTime(1_600);
    });
    expect(last().source.uri).toBe(`http://nas${face}&size=s&token=tok&again=1`);
    expect(last().source.cacheKey).toBe(`http://nas${face}&size=s`);
    expect(gone).not.toHaveBeenCalled();
    const shown = mockShown.length;
    await act(async () => last().onError());
    expect(gone).toHaveBeenCalledTimes(1);
    expect(mockShown.length).toBe(shown); // it draws nothing now: what stands in for it shows
  });

  it('starts afresh when the address changes (a new picture token)', async () => {
    const gone = jest.fn();
    const view = await render(<Picture path={face} width={44} onGone={gone} />);
    await act(async () => last().onError());
    await act(async () => {
      jest.advanceTimersByTime(1_600);
    });
    await act(async () => last().onError());
    expect(gone).toHaveBeenCalledTimes(1);
    // the same picture after a new token: its own two tries
    mockSession.client = new Client('http://nas', 'new');
    await view.rerender(<Picture path={face} width={44} onGone={gone} priority="high" />);
    expect(last().source.uri).toBe(`http://nas${face}&size=s&token=new`);
  });

  it('draws nothing while signed out', async () => {
    mockSession.client = null;
    await render(<Picture path={face} width={44} />);
    expect(mockShown.length).toBe(0);
  });
});
