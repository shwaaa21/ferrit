export const formatAlertTime = (sentAt: string): string =>
  new Date(sentAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })