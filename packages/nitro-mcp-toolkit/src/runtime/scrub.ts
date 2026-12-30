const REDACTED_TOKEN = '\\[REDACTED(?:_[A-Z_]+)?\\]'
const CREDENTIAL_NAME =
  '(?:authorization|set-cookie|cookie|x-api-key|password|passwd|pwd|passphrase|passcode|secret|token|(?:api|access|refresh)[ _-]?(?:key|token)|client[ _-]?secret|private[ _-]?key)'
const CREDENTIAL_VALUE = '(?:Bearer\\s+)?[^\\s",;&]+'
const BEARER = new RegExp(`\\bBearer\\s+(?:[\\w\\-.~+/]|${REDACTED_TOKEN})+=*`, 'gi')
const CREDENTIAL_KEY = new RegExp(
  `\\b(${CREDENTIAL_NAME}"?\\s*[:=]\\s*"?)${CREDENTIAL_VALUE}`,
  'gi',
)
// "password for this app is …", "token on staging was …": up to two short qualifiers before the verb.
const QUALIFIER = `(?:\\s+(?:for|of|on|in|at|to|from)(?:\\s+(?:the|this|that|my|our|your|a|an))?\\s+(?:[\\w.-]|${REDACTED_TOKEN})+){0,2}`
// Runs after CREDENTIAL_KEY and URL params, so "cookie is token=\"…\"" has its assignment redacted first.
const CREDENTIAL_PROSE = new RegExp(
  `\\b(${CREDENTIAL_NAME}${QUALIFIER}\\s+(?:is|was|are|equals|set to)\\s+"?)${CREDENTIAL_VALUE}`,
  'gi',
)
// "with pwd hunter2": only values with a digit or symbol, so "with the password reset link" stays.
const CREDENTIAL_USED = new RegExp(
  `\\b((?:with|using|use)\\s+(?:the\\s+|my\\s+|our\\s+)?${CREDENTIAL_NAME}\\s+"?)(?=[^\\s",;&]*[^A-Za-z\\s",;&])${CREDENTIAL_VALUE}`,
  'gi',
)

// Name segments that mark a URL query or fragment value as a credential.
const CREDENTIAL_PARAMS = new Set([
  'auth',
  'authorization',
  'token',
  'secret',
  'password',
  'passwd',
  'key',
  'apikey',
  'signature',
  'sig',
  'jwt',
  'session',
  'code',
  'credential',
  'policy',
  'awsaccesskeyid',
  'googleaccessid',
])

function luhn(digits: string): boolean {
  let sum = 0
  for (let index = 0; index < digits.length; index++) {
    let digit = Number(digits[digits.length - 1 - index])
    if (index % 2) digit = digit * 2 > 9 ? digit * 2 - 9 : digit * 2
    sum += digit
  }
  return sum % 10 === 0
}

// Prefixed tokens, URL userinfo and structured PII run before single-token credential rules so
// leading digits of a grouped card or phone number are never stripped first. URL userinfo runs
// before email, and email runs before numeric matchers so plus-tagged addresses stay whole.
const SCRUB: [RegExp, string | ((match: string, ...groups: string[]) => string)][] = [
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bgithub_pat_\w{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bsk-[\w-]{20,}\b/g, '[REDACTED_KEY]'],
  [/\bxox[abposr]-[\w-]{10,}\b/g, '[REDACTED_SLACK_TOKEN]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\bph[a-z]_[\w-]{20,}/g, '[REDACTED_KEY]'],
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    '[REDACTED_KEY]',
  ],
  [/(\b[a-z][\w+.-]*:\/\/)[^\s/?#@:]+:[^\s/?#@]+@/gi, '$1[REDACTED]@'],
  [/\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]'],
  [/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED_SSN]'],
  [
    /\b(?:\d[ -]?){12,18}\d\b/g,
    (match) => (luhn(match.replace(/\D/g, '')) ? '[REDACTED_CARD]' : match),
  ],
  [/(?:\+\d{1,3}[ .-]?)?(?:\(\d{3}\)\s?|\b\d{3}[ .-])\d{3}[ .-]\d{4}\b/g, '[REDACTED_PHONE]'],
  [/\+\d{8,15}\b/g, '[REDACTED_PHONE]'],
  [/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, '[REDACTED_IP]'],
  [BEARER, 'Bearer [REDACTED]'],
  [CREDENTIAL_KEY, '$1[REDACTED]'],
  [
    /([?&#;])([^\s=&#;?]+)=([^\s&#;]*)/g,
    (match, separator, name) =>
      name
        .toLowerCase()
        .split(/[-_./]/)
        .some((segment) => CREDENTIAL_PARAMS.has(segment))
        ? `${separator}${name}=[REDACTED]`
        : match,
  ],
  [CREDENTIAL_PROSE, '$1[REDACTED]'],
  [CREDENTIAL_USED, '$1[REDACTED]'],
]

/**
 * Replace credentials and personal data in agent-written text: tokens and
 * keys, credential `key=value` pairs and URL parameters, URL user info,
 * emails, phone numbers, IPv4 addresses, card numbers and US SSNs.
 *
 * @internal
 */
export function scrub(value: string): string {
  let text = value
  for (const [pattern, replacement] of SCRUB)
    text =
      typeof replacement === 'string'
        ? text.replace(pattern, replacement)
        : text.replace(pattern, replacement)
  return text
}
