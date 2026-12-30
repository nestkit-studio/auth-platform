/** The colours of an email. All hex (`#2563eb` or `#26e`). */
export interface MailColors {
  /** The page behind the card. */
  background: string;
  /** The card the message sits on. */
  card: string;
  text: string;
  /** Secondary text: notes and the footer. */
  muted: string;
  /** The button, the wordmark and accents. */
  primary: string;
  /** Text on the button. */
  primaryText: string;
  /** The box behind a one-time code. */
  codeBackground: string;
  border: string;
}

/**
 * How the project's emails look. Everything is optional: with no theme the emails are clean and neutral, with one they carry
 * the brand. Every value is checked (colours, URLs, text) before it can reach HTML, so a theme read from configuration or a
 * database cannot inject markup.
 */
export interface MailTheme {
  /** Shown as the wordmark when there is no logo, in the footer, and as the logo's alt text. Defaults to the sender's display name. */
  brandName?: string;
  /** An `https` image, ideally PNG, about twice `logoWidth` wide for sharp screens. SVG is not shown by Gmail or Outlook. */
  logoUrl?: string;
  /** Width in pixels (40 to 320). Default 140. */
  logoWidth?: number;
  colors?: Partial<MailColors>;
  /** Colours for dark mode (clients that support `prefers-color-scheme`). `false` keeps the light look everywhere. */
  darkColors?: Partial<MailColors> | false;
  /** A web-safe stack: `Inter, Helvetica, Arial, sans-serif`. Clients fall back to the next name. */
  fontFamily?: string;
  /** Corner radius of the card and the button, 0 to 24. Default 12. */
  radius?: number;
  /** Width of the card in pixels, 400 to 700. Default 560. */
  width?: number;
  /** Shown in the footer as a mailto link. */
  supportEmail?: string;
  /** A company or postal line for the footer (often a legal requirement for bulk mail). */
  address?: string;
  /** Links in the footer, for example privacy and terms. */
  footerLinks?: { label: string; url: string }[];
}

export interface ResolvedMailTheme {
  /** In dark mode: the colour for links and the wordmark, lightened from the brand colour when you did not choose one, so it stays readable on a dark page. */
  darkAccent: string | null;
  brandName: string;
  logoUrl?: string;
  logoWidth: number;
  colors: MailColors;
  darkColors: MailColors | null;
  fontFamily: string;
  radius: number;
  width: number;
  supportEmail?: string;
  address?: string;
  footerLinks: { label: string; url: string }[];
}

export const DEFAULT_LIGHT: MailColors = {
  background: '#f4f5f7',
  card: '#ffffff',
  text: '#1f2933',
  muted: '#6b7280',
  primary: '#2563eb',
  primaryText: '#ffffff',
  codeBackground: '#f1f5f9',
  border: '#e5e7eb',
};

export const DEFAULT_DARK: MailColors = {
  background: '#0f1115',
  card: '#181b21',
  text: '#e6e8eb',
  muted: '#9aa3af',
  primary: '#2563eb',
  primaryText: '#ffffff',
  codeBackground: '#232833',
  border: '#2a2f3a',
};

const FONT_DEFAULT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function fail(message: string): never {
  throw new Error(`MailTheme: ${message}`);
}

function color(name: string, v: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim());
  if (!m) fail(`${name} must be a hex colour like #2563eb, got "${v.slice(0, 20)}"`);
  const hex = m[1]!.toLowerCase();
  return `#${hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex}`;
}

function colors(name: string, base: MailColors, over: Partial<MailColors> | undefined): MailColors {
  const out = { ...base };
  for (const [k, v] of Object.entries(over ?? {})) {
    if (!(k in base)) fail(`${name}.${k} is not a known colour`);
    if (typeof v === 'string') out[k as keyof MailColors] = color(`${name}.${k}`, v);
  }
  return out;
}

/** Only http(s) URLs, no credentials, no markup-breaking characters. Returns the normalised URL. */
export function safeHttpUrl(v: string, name = 'url'): string {
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    fail(`${name} is not a valid URL`);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') fail(`${name} must be http or https`);
  if (u.username || u.password) fail(`${name} must not contain credentials`);
  return u.toString();
}

function number(name: string, v: number | undefined, min: number, max: number, dflt: number): number {
  if (v === undefined) return dflt;
  if (!Number.isFinite(v) || v < min || v > max) fail(`${name} must be between ${min} and ${max}`);
  return Math.round(v);
}

/** Mixes a colour towards white. Used so a deep brand colour stays legible as text on a dark background. */
export function lighten(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  const out = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix);
  return `#${out.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** Checks a theme and fills in the defaults. Calling it on an already resolved theme is harmless. */
export function resolveMailTheme(t: MailTheme = {}, fallbackBrand = ''): ResolvedMailTheme {
  const brandName = (t.brandName ?? fallbackBrand).trim();
  if (brandName.length > 80 || /[\r\n\u0000-\u001f]/.test(brandName)) fail('brandName must be a single line of at most 80 characters');
  if (t.fontFamily !== undefined && !/^[\w\s,'"-]{1,200}$/.test(t.fontFamily)) fail('fontFamily may contain only letters, digits, spaces, commas, quotes and dashes');
  if (t.supportEmail !== undefined && !/^[^\s@<>"'()\\,;:]+@[^\s@<>"'()\\,;:]+\.[^\s@<>"'()\\,;:]+$/.test(t.supportEmail)) fail('supportEmail is not a valid address');
  if (t.address !== undefined && (t.address.length > 200 || /[\r\n\u0000-\u001f]/.test(t.address))) fail('address must be a single line of at most 200 characters');
  const light = colors('colors', DEFAULT_LIGHT, t.colors);
  const dark = t.darkColors === false ? null : colors('darkColors', { ...DEFAULT_DARK, primary: light.primary, primaryText: light.primaryText }, t.darkColors);
  const darkAccent = dark ? (t.darkColors && t.darkColors.primary ? dark.primary : lighten(light.primary, 0.45)) : null;
  return {
    darkAccent,
    brandName,
    logoUrl: t.logoUrl === undefined ? undefined : safeHttpUrl(t.logoUrl, 'logoUrl'),
    logoWidth: number('logoWidth', t.logoWidth, 40, 320, 140),
    colors: light,
    darkColors: dark,
    fontFamily: t.fontFamily ?? FONT_DEFAULT,
    radius: number('radius', t.radius, 0, 24, 12),
    width: number('width', t.width, 400, 700, 560),
    supportEmail: t.supportEmail,
    address: t.address?.trim() || undefined,
    footerLinks: (t.footerLinks ?? []).slice(0, 6).map((l, i) => {
      if (!l.label || l.label.length > 60 || /[\r\n]/.test(l.label)) fail(`footerLinks[${i}].label must be 1 to 60 characters`);
      return { label: l.label, url: safeHttpUrl(l.url, `footerLinks[${i}].url`) };
    }),
  };
}
