/** Email addresses from free text: commas, semicolons, spaces or new lines between them; lower-cased, once each. */
export const parseEmails = (text: string): ReadonlyArray<string> =>
  [...new Set(text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter((e) => e !== ""))]

/** Whether every address looks like one: the server checks properly. */
export const allLookLikeEmails = (emails: ReadonlyArray<string>): boolean =>
  emails.every((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))
