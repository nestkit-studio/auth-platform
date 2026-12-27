import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  Matches,
  Max,
  Min,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/** Межі довжин захищають від надто довгих рядків (DoS на хешуванні й парсингу). */
const PASSWORD_MAX = 256;
const TOKEN_MAX = 4096;

export class RegisterBody {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @MaxLength(PASSWORD_MAX) password!: string;
  @IsOptional() @IsString() @MaxLength(10) locale?: string;
  @IsOptional() @IsObject() acceptedVersions?: Record<string, number>;
}

export class LoginBody {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @IsNotEmpty() @MaxLength(PASSWORD_MAX) password!: string;
}

export class SocialBody {
  @IsString() @IsNotEmpty() @MaxLength(TOKEN_MAX) idToken!: string;
  @IsOptional() @IsString() @MaxLength(256) nonce?: string;
  @IsOptional() @IsObject() acceptedVersions?: Record<string, number>;
  @IsOptional() @IsString() @MaxLength(TOKEN_MAX) authorizationCode?: string;
}

export class RefreshBody {
  @IsString() @IsNotEmpty() @MaxLength(TOKEN_MAX) refreshToken!: string;
}

export class EmailBody {
  @IsEmail() @MaxLength(254) email!: string;
}

export class VerifyEmailBody {
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @Length(4, 10) code?: string;
  @IsOptional() @IsString() @MaxLength(256) token?: string;
}

export class VerifyResetCodeBody {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(4, 10) code!: string;
}

export class ResetPasswordBody {
  @IsString() @IsNotEmpty() @MaxLength(256) resetToken!: string;
  @IsString() @MaxLength(PASSWORD_MAX) newPassword!: string;
}

export class ChangePasswordBody {
  @IsString() @IsNotEmpty() @MaxLength(PASSWORD_MAX) current!: string;
  @IsString() @MaxLength(PASSWORD_MAX) next!: string;
}

export class SocialProofBody {
  @IsIn(['google', 'apple']) provider!: 'google' | 'apple';
  @IsString() @IsNotEmpty() @MaxLength(TOKEN_MAX) idToken!: string;
  @IsOptional() @IsString() @MaxLength(256) nonce?: string;
}

/** Підтвердження особи для видалення акаунта й зміни email. */
export class ReauthBody {
  @IsOptional() @IsString() @MaxLength(PASSWORD_MAX) password?: string;
  @IsOptional() @ValidateNested() @Type(() => SocialProofBody) social?: SocialProofBody;
  /** Код із листа `POST /me/reauth-code`: для акаунта без пароля. */
  @IsOptional() @IsString() @Length(4, 10) emailCode?: string;
  /** Код другого фактора або резервний (`ABCDE-FGHJK`): обов'язковий, якщо в акаунта ввімкнено 2FA. */
  @IsOptional() @IsString() @Length(6, 16) twoFactorCode?: string;
}

export class ChangeEmailBody extends ReauthBody {
  @IsEmail() @MaxLength(254) email!: string;
}

export class ConfirmEmailBody {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @IsNotEmpty() @MaxLength(256) code!: string;
}

export class UpdateProfileBody {
  @IsOptional() @IsString() @MaxLength(10) locale?: string;
}

export class AcceptTermsBody {
  @IsObject() versions!: Record<string, number>;
}

/** Версії документів: до 10 типів, ключі до 32 символів, значення цілі й додатні. */
export function isValidVersions(v: unknown): v is Record<string, number> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const entries = Object.entries(v);
  return (
    entries.length <= 10 &&
    entries.every(([k, n]) => k.length > 0 && k.length <= 32 && Number.isInteger(n) && (n as number) > 0 && (n as number) < 1_000_000)
  );
}

export class LegalDraftBody {
  @IsString() @Length(1, 200) title!: string;
  @IsArray() @ArrayMaxSize(100) sections!: unknown[];
  @IsString() @Matches(/^\d{4}-\d{2}-\d{2}$/) effectiveDate!: string;
  @IsOptional() @IsBoolean() material?: boolean;
  @IsOptional() @IsInt() @Min(0) @Max(365) graceDays?: number;
  @IsOptional() @IsString() @MaxLength(2000) changeSummary?: string | null;
}

export class LegalCreateBody extends LegalDraftBody {
  @IsString() @MaxLength(32) type!: string;
  @IsString() @MaxLength(10) language!: string;
}

export class SetPasswordBody {
  @IsString() @MaxLength(PASSWORD_MAX) newPassword!: string;
  @IsOptional() @ValidateNested() @Type(() => SocialProofBody) social?: SocialProofBody;
  @IsOptional() @IsString() @Length(4, 10) emailCode?: string;
  @IsOptional() @IsString() @Length(6, 16) twoFactorCode?: string;
}

export class ConsentChoicesBody {
  /** `{ analytics: true, ads: false }`: категорії й значення перевіряє `ConsentService`. */
  @IsObject() choices!: Record<string, boolean>;
}

export class LoginCodeRequestBody {
  @IsEmail() @MaxLength(254) email!: string;
  @IsOptional() @IsString() @MaxLength(10) locale?: string;
}
export class LoginCodeVerifyBody {
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @Length(4, 10) code?: string;
  @IsOptional() @IsString() @MaxLength(256) token?: string;
  @IsOptional() @IsString() @MaxLength(10) locale?: string;
  @IsOptional() @IsObject() acceptedVersions?: Record<string, number>;
}

export class TwoFactorLoginBody {
  @IsString() @IsNotEmpty() @MaxLength(256) challenge!: string;
  @IsString() @Length(6, 16) code!: string;
}
export class TwoFactorEnableBody {
  @IsString() @Length(6, 8) code!: string;
}
