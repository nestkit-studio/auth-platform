import 'reflect-metadata';
import { Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthPlatformModule } from './auth-platform.module';
import { LegalService } from './legal/legal.service';
import { LegalStore } from './ports/legal-store';
import { TokenRecord, TokenStore } from './ports/token-store';
import { OneTimeTokenService } from './tokens/one-time-token.service';

const PEPPER = Symbol('pepper');

@Injectable()
class FakeLegalStore implements LegalStore {
  async listPublished() {
    return [
      {
        type: 'terms',
        language: 'en',
        version: 2,
        title: 'Terms',
        sections: [],
        effectiveDate: '2026-01-01',
        isPublished: true,
      },
    ];
  }
  async findLatestPublished() {
    return null;
  }
  async getAcceptedVersions() {
    return {};
  }
  async saveAcceptance() {}
}

@Injectable()
class FakeTokenStore implements TokenStore {
  private rows = new Map<string, TokenRecord>();
  async put(r: TokenRecord) {
    this.rows.set(`${r.purpose}:${r.subject}`, r);
  }
  async find(s: string, p: string) {
    return this.rows.get(`${p}:${s}`) ?? null;
  }
  async findByHash() {
    return null;
  }
  async incrementAttempts() {}
  async delete(s: string, p: string) {
    this.rows.delete(`${p}:${s}`);
  }
}

describe('AuthPlatformModule', () => {
  it('forRoot wires both services over the supplied stores', async () => {
    const mod = await Test.createTestingModule({
      imports: [
        AuthPlatformModule.forRoot({
          legalStore: FakeLegalStore,
          tokenStore: FakeTokenStore,
          legal: { requiredTypes: ['terms'] },
          tokens: { pepper: 'test-pepper-0123456789' },
        }),
      ],
    }).compile();

    const status = await mod.get(LegalService).getStatus('u1');
    expect(status.pending).toEqual([
      { type: 'terms', version: 2, effectiveDate: '2026-01-01', changeSummary: null, requiredBy: null, blocking: true },
    ]);

    const tokens = mod.get(OneTimeTokenService);
    const code = await tokens.issueCode('u1', 'verify', { ttlMs: 60_000 });
    await expect(tokens.verifyCode('u1', 'verify', code)).resolves.toBeUndefined();
  });

  it('forRootAsync reads settings from injected providers', async () => {
    @Module({ providers: [{ provide: PEPPER, useValue: 'from-config-0123456789' }], exports: [PEPPER] })
    class ConfigLikeModule {}

    const mod = await Test.createTestingModule({
      imports: [
        AuthPlatformModule.forRootAsync({
          imports: [ConfigLikeModule],
          inject: [PEPPER],
          legalStore: FakeLegalStore,
          tokenStore: FakeTokenStore,
          useFactory: (pepper: string) => ({
            legal: { requiredTypes: [] },
            tokens: { pepper },
          }),
        }),
      ],
    }).compile();

    expect(mod.get(OneTimeTokenService)).toBeInstanceOf(OneTimeTokenService);
  });

  it('fails fast when the pepper is empty', async () => {
    await expect(
      Test.createTestingModule({
        imports: [
          AuthPlatformModule.forRoot({
            legalStore: FakeLegalStore,
            tokenStore: FakeTokenStore,
            legal: { requiredTypes: [] },
            tokens: { pepper: '' },
          }),
        ],
      }).compile(),
    ).rejects.toThrow(/pepper/);
  });
});
