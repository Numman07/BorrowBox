/** English string catalog (localization readiness, Phase 12).
 * New UI copy should land here first so a Bangla catalog can
 * be added without touching components. */
export const en = {
  support: 'Support',
  supportIntro: 'Ask us anything about your account or a booking.',
  newTicket: 'New support ticket',
  yourTickets: 'Your tickets',
  changeEmail: 'Change email',
  notificationEmails: 'Notification emails',
  incomingRequests: 'incoming requests',
} as const;

export type StringKey = keyof typeof en;
