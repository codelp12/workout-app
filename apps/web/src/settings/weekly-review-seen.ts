// Device-local, like the onboarding flag: opening or dismissing the review on
// one device shouldn't hide it on another.
const KEY = "workout-app:weekly-review-seen";

/**
 * The Monday of the week this device last surfaced (or dismissed) the weekly
 * review for, or null when it hasn't. Compared with the current week's Monday
 * so the review resurfaces at every rollover until it's opened or dismissed.
 */
export function weeklyReviewSeen(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function markWeeklyReviewSeen(weekStart: string): void {
  try {
    localStorage.setItem(KEY, weekStart);
  } catch {
    // Private mode or storage disabled: the card may show again; harmless.
  }
}
