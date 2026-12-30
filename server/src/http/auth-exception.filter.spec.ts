import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import { AuthError } from '../auth/auth.service';
import { AuthExceptionFilter } from './auth-exception.filter';

const run = (error: unknown, messages?: Partial<Record<string, string>>) => {
  const out: { status?: number; body?: Record<string, unknown> } = {};
  const res = {
    setHeader: () => undefined,
    status: (s: number) => {
      out.status = s;
      return { json: (b: Record<string, unknown>) => void (out.body = b) };
    },
  };
  new AuthExceptionFilter(messages ?? null).catch(error, { switchToHttp: () => ({ getResponse: () => res }) } as never);
  return out;
};

describe('AuthExceptionFilter', () => {
  it('maps a package error to its status and reason', () => {
    expect(run(new AuthError('account_suspended'))).toEqual({ status: 403, body: { reason: 'account_suspended' } });
  });

  it('lets the text of a project HttpException through, which the person needs to read', () => {
    const out = run(new ConflictException('Transfer ownership first: Our home'));
    expect(out.status).toBe(409);
    expect(out.body).toMatchObject({ message: 'Transfer ownership first: Our home' });
  });

  it('keeps the text of the project when error messages are switched on, and fills in the default otherwise', () => {
    expect(run(new ConflictException('Mine'), { x: 'y' }).body).toMatchObject({ message: 'Mine' });
    expect(run(new AuthError('invalid_credentials'), {}).body).toMatchObject({ reason: 'invalid_credentials', message: expect.any(String) });
  });

  it('never shows the text of a server error', () => {
    const out = run(new InternalServerErrorException('database password is hunter2'));
    expect(out.status).toBe(500);
    expect(JSON.stringify(out.body)).not.toContain('hunter2');
  });
});
