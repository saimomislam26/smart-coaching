/** Same rules as the server, checked before sending so people get a precise message instead of a generic one. */
export const strongPassword = (s: string) => s.length >= 8 && /[A-Za-z]/.test(s) && /\d/.test(s);
export const sixDigitCode = (s: string) => /^\d{6}$/.test(s);
/** Bangladesh mobile: 01X-XXXXXXXX with optional +88 / 88, spaces and dashes ignored. Empty is "not given". */
export const bdPhone = (s: string) => /^(?:\+?88)?01[3-9]\d{8}$/.test(s.replace(/[\s-]/g, ''));
