/** Full-page navigation to another site (Stripe Checkout / Customer Portal). A module of its own so tests can mock it. */
export function redirectTo(url: string): void {
  window.location.assign(url);
}
