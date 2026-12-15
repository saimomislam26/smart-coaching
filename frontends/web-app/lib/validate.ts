/** Same rules as the server, checked before sending so people get a precise message instead of a generic one. */
export const strongPassword = (s: string) => s.length >= 8 && /[A-Za-z]/.test(s) && /\d/.test(s);
export const sixDigitCode = (s: string) => /^\d{6}$/.test(s);
