import { IsEmail, IsNotEmpty, IsObject, IsOptional, IsString, Length, MinLength } from 'class-validator';

export class ForgotPasswordDto {
  @IsEmail()
  email!: string;
}

export class VerifyResetCodeDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Length(4, 10)
  code!: string;
}

export class ResetPasswordDto {
  @IsString()
  @IsNotEmpty()
  resetToken!: string;

  @IsString()
  @MinLength(8)
  newPassword!: string;
}

/** Режим «код»: email + code. Режим «лінк»: token. Проєкт вмикає потрібний. */
export class VerifyEmailDto {
  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @Length(4, 10)
  code?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  token?: string;
}

export class AcceptTermsDto {
  /** { terms: 3, privacy: 2 } */
  @IsObject()
  versions!: Record<string, number>;
}

export class ResendVerificationDto {
  @IsEmail()
  email!: string;
}

