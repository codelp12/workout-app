import { useState } from "react";
import { signOutEverywhere } from "../auth";
import { BottomSheet } from "../components/BottomSheet";
import { syncSoon } from "../sync";
import { button, buttonBase } from "../ui";
import { Section } from "./Sections";

/** Signs out every device, this one included. Queued changes stay local. */
export function SignOutEverywhere() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);

  async function confirm() {
    setBusy(true);
    setDone(false);
    setFailed(false);
    try {
      if (await signOutEverywhere()) {
        setDone(true);
        setOpen(false);
        // The next push gets a 401, which shows the sign-in form again.
        syncSoon();
      } else {
        setFailed(true);
        setOpen(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Devices">
      <p className="text-sm text-fg-muted">
        This signs out every device, including this one. Unsynced changes stay
        on each device until it signs in again.
      </p>
      <BottomSheet
        title="Sign out all devices?"
        description="Every device is signed out, including this one. Unsynced changes stay on each device until it signs in again."
        open={open}
        onOpenChange={setOpen}
        trigger={
          <button
            type="button"
            className={`${button} min-h-tap self-start text-danger`}
          >
            Sign out all devices
          </button>
        }
      >
        <button
          type="button"
          className={`${buttonBase} min-h-tap bg-danger text-bg`}
          disabled={busy}
          onClick={() => void confirm()}
        >
          Sign out all devices
        </button>
        <button
          type="button"
          className={`${button} min-h-tap`}
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </BottomSheet>
      {done && (
        <p role="status" className="text-sm text-fg-muted">
          Signed out everywhere. Sign in again to sync.
        </p>
      )}
      {failed && (
        <p role="alert" className="text-sm text-danger">
          Couldn't sign out. Try again when you're online.
        </p>
      )}
    </Section>
  );
}
