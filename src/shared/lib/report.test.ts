import { afterEach, describe, expect, it, vi } from 'vitest';

import { reportError, setErrorReporter } from './report';

afterEach(() => setErrorReporter(null));

describe('reportError', () => {
  it('writes to the console in development and hands the error to a plugged-in reporter', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reporter = vi.fn();
    setErrorReporter(reporter);
    const e = new Error('boom');
    reportError(e, { where: 'root' });
    expect(log).toHaveBeenCalledWith('[ManhuaReader]', e, { where: 'root' });
    expect(reporter).toHaveBeenCalledWith(e, { where: 'root' });
    log.mockRestore();
  });

  it('never throws, even when the reporter does', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    setErrorReporter(() => {
      throw new Error('reporter down');
    });
    expect(() => reportError(new Error('x'))).not.toThrow();
    log.mockRestore();
  });
});
